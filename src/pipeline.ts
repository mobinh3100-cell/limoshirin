/**
 * Main request pipeline. Pipeline order:
 *
 *   1. Load tunables (memoised). 503 if invalid.
 *   2. /_diag → return diagnostic.
 *   3. Path mismatch → 404 (clean — looks like an empty site).
 *   4. Method not allowed → 405.
 *   5. Token check (if ACCESS_TOKEN configured) → 403 on mismatch.
 *   6. Concurrency gate → 503 if MAX_INFLIGHT exceeded.
 *   7. Build outbound, dispatch, return paced response.
 *   8. Release gate when response stream finishes (or fails).
 */

import { tryAcquire } from "./control/gate";
import { ALLOWED_METHODS, AUTH_HEADER, STATUS_PATH } from "./runtime/constants";
import { buildDiag } from "./runtime/diag";
import { getTunables } from "./runtime/tunables";
import { dispatch } from "./transport/dispatch";
import { buildOutbound, clientAddressOf } from "./transport/headers";
import { pathMatchesRoute, pickPath, pickQuery } from "./transport/url";

function plain(body: string, status: number, extra?: HeadersInit): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

/**
 * Wraps the response body so the gate is released when the stream
 * finishes — whether normally or via an error/cancellation. We use a
 * ReadableStream wrapper rather than a TransformStream because the
 * latter doesn't fire any callback on consumer-side cancellation.
 */
function withGateRelease(
  response: Response,
  release: () => void,
): Response {
  if (response.body === null) {
    release();
    return response;
  }

  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    release();
  };

  const reader = response.body.getReader();
  const tracked = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          releaseOnce();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (err) {
        releaseOnce();
        controller.error(err);
      }
    },
    cancel(reason) {
      releaseOnce();
      reader.cancel(reason).catch(() => {});
    },
  });

  return new Response(tracked, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export async function runPipeline(request: Request): Promise<Response> {
  const load = getTunables();
  const pathname = pickPath(request.url);

  if (pathname === STATUS_PATH) {
    return buildDiag(load);
  }

  if (!load.ok) {
    return plain(`misconfigured: ${load.reason}`, 503);
  }

  const cfg = load.value;

  if (!pathMatchesRoute(pathname, cfg.routePath)) {
    return plain("not found", 404);
  }

  if (!ALLOWED_METHODS.has(request.method)) {
    return plain("method not allowed", 405, { allow: "GET, HEAD, POST" });
  }

  if (cfg.accessToken !== null) {
    const presented = request.headers.get(AUTH_HEADER) ?? "";
    if (presented !== cfg.accessToken) {
      return plain("forbidden", 403);
    }
  }

  const acquisition = tryAcquire(cfg.maxInflight);
  if (acquisition === null) {
    return plain("capacity exceeded", 503, {
      "retry-after": "1",
    });
  }

  try {
    const outbound = buildOutbound({
      source: request.headers,
      authority: cfg.upstreamAuthority,
      clientAddr: clientAddressOf(request.headers),
      authHeaderName: AUTH_HEADER,
    });

    const upstreamUrl = cfg.upstreamBase + pathname + pickQuery(request.url);

    const response = await dispatch({
      inbound: request,
      upstreamUrl,
      outboundHeaders: outbound,
      timeoutMs: cfg.upstreamTimeoutMs,
      uploadBps: cfg.uploadBytesPerSec,
      downloadBps: cfg.downloadBytesPerSec,
    });

    return withGateRelease(response, () => acquisition.release());
  } catch (err) {
    acquisition.release();
    throw err;
  }
}
