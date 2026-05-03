/**
 * Header sanitisation.
 *
 * Outbound: allowlist. Only headers known to be safe for HTTP/2
 * forwarding pass through. Platform-injected metadata is dropped.
 *
 * Inbound: drops a small set of framing headers; everything else
 * passes through.
 */

const ALLOWED_EXACT = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "content-length",
  "content-type",
  "pragma",
  "range",
  "referer",
  "user-agent",
]);

const ALLOWED_PREFIXES = ["sec-ch-", "sec-fetch-"];

const RESPONSE_DROPS = new Set([
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
]);

function isAllowed(name: string): boolean {
  if (ALLOWED_EXACT.has(name)) return true;
  for (const prefix of ALLOWED_PREFIXES) {
    if (name.startsWith(prefix)) return true;
  }
  return false;
}

interface OutboundArgs {
  source: Headers;
  authority: string;
  clientAddr: string | null;
  authHeaderName: string;
}

export function buildOutbound({
  source,
  authority,
  clientAddr,
  authHeaderName,
}: OutboundArgs): Headers {
  const out = new Headers();
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === authHeaderName) return;
    if (!isAllowed(lower)) return;
    out.set(lower, value);
  });
  out.set("host", authority);
  if (clientAddr) out.set("x-forwarded-for", clientAddr);
  return out;
}

export function buildInbound(source: Headers): Headers {
  const out = new Headers();
  source.forEach((value, key) => {
    if (RESPONSE_DROPS.has(key.toLowerCase())) return;
    out.set(key, value);
  });
  return out;
}

export function clientAddressOf(headers: Headers): string | null {
  const real = headers.get("x-real-ip");
  if (real) return real;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const [first] = xff.split(",");
    if (first) return first.trim();
  }
  return null;
}
