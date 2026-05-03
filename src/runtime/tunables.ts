/**
 * Configuration loader.
 *
 * Reads every tunable from the environment once at module load and
 * caches the result. Returns a tagged-union so callers can render a
 * useful diagnostic instead of crashing on bad input.
 */

export interface Tunables {
  upstreamBase: string;
  upstreamAuthority: string;
  routePath: string;
  accessToken: string | null;
  upstreamTimeoutMs: number;
  maxInflight: number;
  uploadBytesPerSec: number;
  downloadBytesPerSec: number;
}

export type LoadResult =
  | { ok: true; value: Tunables }
  | { ok: false; reason: string };

const DEFAULTS = {
  upstreamTimeoutMs: 120_000,
  maxInflight: 24,
  uploadBytesPerSec: 4_587_520,
  downloadBytesPerSec: 4_587_520,
} as const;

const MIN_TOKEN_LEN = 16;
const MIN_TIMEOUT_MS = 1_000;
const MIN_INFLIGHT = 1;
const MIN_BANDWIDTH_BPS = 16_384; // 128 kbps floor

function readVar(name: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string> } })
    .process;
  return (proc?.env?.[name] ?? "").trim();
}

function readInt(name: string, fallback: number, min: number): number {
  const raw = readVar(name);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.trunc(n);
}

function normalisePath(input: string): string {
  if (!input) return "";
  const withSlash = input.startsWith("/") ? input : `/${input}`;
  if (withSlash.length > 1 && withSlash.endsWith("/")) {
    return withSlash.slice(0, -1);
  }
  return withSlash;
}

function parseUpstream(raw: string): { base: string; authority: string } | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return { base: `${url.protocol}//${url.host}`, authority: url.host };
}

export function compileTunables(): LoadResult {
  const upstream = parseUpstream(readVar("UPSTREAM_URL"));
  if (!upstream) {
    return {
      ok: false,
      reason:
        "UPSTREAM_URL is missing or invalid. Provide a full origin like " +
        "https://1.2.3.4:8443 (no trailing path).",
    };
  }

  const route = normalisePath(readVar("ROUTE_PATH"));
  if (!route) {
    return { ok: false, reason: "ROUTE_PATH is required." };
  }
  if (route === "/") {
    return { ok: false, reason: "ROUTE_PATH cannot be '/'." };
  }

  const tokenRaw = readVar("ACCESS_TOKEN");
  let accessToken: string | null = null;
  if (tokenRaw) {
    if (tokenRaw.length < MIN_TOKEN_LEN) {
      return {
        ok: false,
        reason: `ACCESS_TOKEN must be at least ${MIN_TOKEN_LEN} characters.`,
      };
    }
    accessToken = tokenRaw;
  }

  return {
    ok: true,
    value: {
      upstreamBase: upstream.base,
      upstreamAuthority: upstream.authority,
      routePath: route,
      accessToken,
      upstreamTimeoutMs: readInt(
        "UPSTREAM_TIMEOUT_MS",
        DEFAULTS.upstreamTimeoutMs,
        MIN_TIMEOUT_MS,
      ),
      maxInflight: readInt("MAX_INFLIGHT", DEFAULTS.maxInflight, MIN_INFLIGHT),
      uploadBytesPerSec: readInt(
        "MAX_UP_BPS",
        DEFAULTS.uploadBytesPerSec,
        MIN_BANDWIDTH_BPS,
      ),
      downloadBytesPerSec: readInt(
        "MAX_DOWN_BPS",
        DEFAULTS.downloadBytesPerSec,
        MIN_BANDWIDTH_BPS,
      ),
    },
  };
}

let _cached: LoadResult | null = null;
export function getTunables(): LoadResult {
  if (_cached === null) _cached = compileTunables();
  return _cached;
}
