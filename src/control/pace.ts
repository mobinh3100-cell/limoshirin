/**
 * Bandwidth-paced TransformStream.
 *
 * Wraps a ReadableStream and emits chunks no faster than the configured
 * bytes-per-second budget. Implementation: token-bucket with a small
 * sleep between bursts. Chunks are split when needed so we never emit
 * more than the per-tick budget at once.
 *
 * Used to throttle both directions:
 *   - request body uploaded to upstream  →  capped at uploadBytesPerSec
 *   - response body sent back to client  →  capped at downloadBytesPerSec
 */

const TICK_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Builds a TransformStream that paces traffic at `bytesPerSecond`.
 * If the input stream is null (e.g. GET with no body), returns null
 * so callers can skip the wrapping entirely.
 */
export function paceStream(
  source: ReadableStream<Uint8Array> | null,
  bytesPerSecond: number,
): ReadableStream<Uint8Array> | null {
  if (source === null) return null;

  const bytesPerTick = Math.max(
    1024,
    Math.floor((bytesPerSecond * TICK_MS) / 1000),
  );

  let budget = bytesPerTick;
  let lastRefill = Date.now();

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      let offset = 0;

      while (offset < chunk.byteLength) {
        if (budget <= 0) {
          const elapsed = Date.now() - lastRefill;
          const waitFor = TICK_MS - elapsed;
          if (waitFor > 0) await sleep(waitFor);
          budget = bytesPerTick;
          lastRefill = Date.now();
        }

        const remaining = chunk.byteLength - offset;
        const take = Math.min(budget, remaining);
        controller.enqueue(chunk.subarray(offset, offset + take));
        offset += take;
        budget -= take;
      }
    },
  });

  return source.pipeThrough(transform);
}
