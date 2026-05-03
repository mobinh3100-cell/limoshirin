/**
 * Concurrency gate.
 *
 * Tracks the number of in-flight requests in this isolate. Requests
 * past the cap are rejected with 503. Lives at module scope so the
 * counter survives across invocations within a warm isolate.
 *
 * Note: serverless isolates aren't a global lock — each isolate has
 * its own counter. Vercel may run multiple isolates concurrently, so
 * this caps per-isolate, not globally. That's the same model as the
 * original ECO project.
 */

let inflight = 0;

export interface GateAcquisition {
  release(): void;
}

export function tryAcquire(limit: number): GateAcquisition | null {
  if (inflight >= limit) return null;
  inflight += 1;
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      inflight = Math.max(0, inflight - 1);
    },
  };
}

export function currentInflight(): number {
  return inflight;
}
