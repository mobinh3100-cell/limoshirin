/**
 * Diagnostic endpoint. Hit /_diag in a browser to inspect deployment
 * state without running a real client.
 */

import { currentInflight } from "../control/gate";
import type { LoadResult } from "../runtime/tunables";

export function buildDiag(load: LoadResult): Response {
  if (load.ok) {
    return jsonOf(
      {
        ok: true,
        upstream: load.value.upstreamBase,
        routePath: load.value.routePath,
        accessTokenConfigured: load.value.accessToken !== null,
        upstreamTimeoutMs: load.value.upstreamTimeoutMs,
        maxInflight: load.value.maxInflight,
        currentInflight: currentInflight(),
        uploadBytesPerSec: load.value.uploadBytesPerSec,
        downloadBytesPerSec: load.value.downloadBytesPerSec,
        timestamp: new Date().toISOString(),
      },
      200,
    );
  }
  return jsonOf(
    { ok: false, error: load.reason, timestamp: new Date().toISOString() },
    503,
  );
}

function jsonOf(payload: object, status: number): Response {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
