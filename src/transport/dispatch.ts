/**
 * Upstream dispatch.
 *
 * Performs the fetch with a configurable timeout and applies bandwidth
 * pacing on both directions. Streaming throughout — no buffering.
 */

import { paceStream } from "../control/pace";
import { buildInbound } from "./headers";

const BODYLESS = new Set(["GET", "HEAD"]);

export interface DispatchArgs {
  inbound: Request;
  upstreamUrl: string;
  outboundHeaders: Headers;
  timeoutMs: number;
  uploadBps: number;
  downloadBps: number;
}

export async function dispatch({
  inbound,
  upstreamUrl,
  outboundHeaders,
  timeoutMs,
  uploadBps,
  downloadBps,
}: DispatchArgs): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort("timeout"), timeoutMs);

  const init: RequestInit & { duplex?: "half" } = {
    method: inbound.method,
    headers: outboundHeaders,
    redirect: "manual",
    signal: ctrl.signal,
  };

  // Throttle the upload side: pace the inbound body before handing it
  // to fetch().
  if (!BODYLESS.has(inbound.method) && inbound.body !== null) {
    const paced = paceStream(inbound.body, uploadBps);
    if (paced !== null) {
      init.body = paced;
      init.duplex = "half";
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, init);
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === "AbortError") {
      return plainText("upstream timeout", 504);
    }
    return plainText("upstream unreachable", 502);
  }

  clearTimeout(timer);

  // Throttle the download side: pace the upstream body before sending
  // it to the client.
  const pacedDown = paceStream(upstream.body, downloadBps);

  return new Response(pacedDown, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: buildInbound(upstream.headers),
  });
}

function plainText(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
