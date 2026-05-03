# edge-throttle

A streaming HTTP forwarder for Vercel Edge with built-in bandwidth
pacing and concurrency limits. Accepts requests on a configured route,
optionally checks an access token, and streams the body to a configured
origin server while keeping resource usage predictable.

Useful when you want a Vercel-fronted entrypoint in front of an
existing HTTP origin, but need to keep upload/download throughput
bounded — for cost predictability, Vercel quota safety, or
multi-tenant fairness.

## Features

- **Bidirectional streaming** via WebStreams. No buffering.
- **Bandwidth pacing.** Token-bucket on both directions, configurable
  bytes-per-second per direction.
- **Concurrency cap.** Per-isolate in-flight counter rejects excess
  with 503.
- **Path gating.** Only the configured prefix is forwarded; everything
  else returns 404.
- **Optional pre-shared token** via `x-edge-token` header.
- **Method allowlist** (GET / HEAD / POST).
- **Configurable timeout** with `AbortController`.
- **Conservative header policy** — allowlist outbound, minimal stripping
  inbound.
- **Built-in `/_diag`** endpoint for self-check.

## Layout

```
.
├── api/
│   └── [[...slug]].ts          catch-all entrypoint
├── src/
│   ├── pipeline.ts             request orchestrator
│   ├── control/
│   │   ├── gate.ts             concurrency limiter
│   │   └── pace.ts             bandwidth-paced TransformStream
│   ├── runtime/
│   │   ├── tunables.ts         env parsing
│   │   ├── constants.ts        shared constants
│   │   └── diag.ts             /_diag endpoint
│   └── transport/
│       ├── headers.ts          header policy
│       ├── url.ts              URL parts extraction
│       └── dispatch.ts         upstream fetch + pacing
├── tsconfig.json
├── package.json
├── .env.example
├── .gitignore
├── LICENSE
└── README.md
```

## Configuration

| Name | Required | Default | Notes |
|---|---|---|---|
| `UPSTREAM_URL` | yes | — | Full origin URL: scheme + host + port. No path. |
| `ROUTE_PATH` | yes | — | Path prefix to accept. Must start with `/`. Cannot be `/`. |
| `ACCESS_TOKEN` | no | none | Pre-shared token, ≥16 chars. Sent in `x-edge-token`. |
| `UPSTREAM_TIMEOUT_MS` | no | `120000` | Upstream timeout in ms. Min `1000`. |
| `MAX_INFLIGHT` | no | `24` | Per-isolate concurrency cap. Min `1`. |
| `MAX_UP_BPS` | no | `4587520` | Client → upstream cap, bytes/sec. Min `16384`. |
| `MAX_DOWN_BPS` | no | `4587520` | Upstream → client cap, bytes/sec. Min `16384`. |

### Bandwidth conversion

`MAX_UP_BPS` and `MAX_DOWN_BPS` are bytes per second. To convert from
Mbps:

```
bytes_per_sec = mbps × 131072
```

Quick reference:

| Mbps | Bytes/sec |
|---|---|
| 5 | `655360` |
| 10 | `1310720` |
| 12 | `1572864` |
| 15 | `1966080` |
| 20 | `2621440` |
| 35 | `4587520` |
| 50 | `6553600` |

### Tuning presets

Pick the row that matches your usage. Adjust based on log behaviour.

| Preset | `MAX_INFLIGHT` | `MAX_UP_BPS` | `MAX_DOWN_BPS` |
|---|---|---|---|
| Single user, prioritise speed | `16` | `1310720` | `1310720` |
| Balanced | `48` | `1572864` | `1572864` |
| Many users, low per-user speed | `128` | `786432` | `786432` |
| High concurrency, stability over speed | `192` | `655360` | `655360` |
| Survival mode, lowest resource use | `256` | `524288` | `524288` |

If you see frequent `503` responses in logs, you're hitting
`MAX_INFLIGHT` — bump it up or reduce per-request bandwidth so
requests complete faster.

## Deploying

The recommended path is **CLI deploy from a local workstation** —
this avoids Vercel's import-time abuse signals that flag forks of
known-flagged repos. Don't fork anything; create a fresh repo or
deploy directly from your filesystem.

### From a Linux/Mac/WSL workstation

```sh
# Install the CLI
npm install -g vercel

# In this project's directory:
npm install            # devDependencies (TypeScript)
vercel login           # opens a browser to authenticate
vercel deploy          # initial deploy. Pick "Other" framework.
```

When the CLI asks for the project name, **don't accept `edge-throttle`
verbatim**. Pick something neutral like `edge-router-7f3a`,
`web-bridge-9a2b`, your initials + numbers — anything that doesn't
look like a relay project.

### Setting environment variables

After the first deploy, go to the Vercel dashboard:

1. Your project → **Settings** → **Environment Variables**.
2. Add `UPSTREAM_URL`, `ROUTE_PATH`, and any optional ones.
3. After saving, click **Redeploy** in the banner that appears at
   the bottom of the page.

Or via CLI:

```sh
vercel env add UPSTREAM_URL production
vercel env add ROUTE_PATH production
# ... etc
vercel deploy --prod
```

### Verifying

```
https://YOUR-DEPLOYMENT.vercel.app/_diag
```

Expected on success:

```json
{
  "ok": true,
  "upstream": "https://1.2.3.4:8443",
  "routePath": "/edge-route-7f3a",
  "accessTokenConfigured": true,
  "upstreamTimeoutMs": 120000,
  "maxInflight": 24,
  "currentInflight": 0,
  "uploadBytesPerSec": 4587520,
  "downloadBytesPerSec": 4587520,
  "timestamp": "2026-04-30T..."
}
```

If `ok` is `false`, the `error` field describes the configuration
problem.

The root path returns 404 — that's correct, only `ROUTE_PATH` is
forwarded.

### Local development

```sh
cp .env.example .env
# edit .env
npm install
npx vercel dev
```

## Status codes

| Code | Meaning |
|---|---|
| 200–299 | Successful upstream response |
| 403 | Wrong or missing `x-edge-token` |
| 404 | Path doesn't match `ROUTE_PATH` |
| 405 | Method not in `GET, HEAD, POST` |
| 502 | Upstream unreachable (DNS / TLS / connection failure) |
| 503 | Either: misconfigured (env), or `MAX_INFLIGHT` reached |
| 504 | Upstream timeout |

## How it works

1. The catch-all `api/[[...slug]].ts` receives every URL.
2. `getTunables()` parses env vars once and caches the result.
3. `/_diag` returns deployment status as JSON.
4. The pipeline checks: route match → method → token → concurrency gate.
5. The outbound request is built (allowlist headers + Host + XFF) and
   the inbound body is wrapped in a paced TransformStream capped at
   `MAX_UP_BPS`.
6. `fetch()` opens the upstream connection with the timeout signal and
   `duplex: "half"` for streaming bodies.
7. The upstream response body is wrapped in another paced
   TransformStream capped at `MAX_DOWN_BPS` and returned.
8. The concurrency gate is released when the response stream finishes
   (success, cancel, or abort).

## Limitations

- **Per-isolate limits.** `MAX_INFLIGHT` is enforced within one
  isolate; Vercel may run multiple isolates concurrently, so the real
  global cap can be higher than the configured number under load.
- **Edge runtime only.** Relies on WebStreams `fetch` + `duplex: "half"`.
- **No WebSocket.** Vercel Edge doesn't expose protocol upgrade.
- **Token-bucket pacing has burstiness.** A 100 ms tick means up to one
  tick's worth of data can arrive in a burst before pacing kicks in.
  For most workloads this is invisible; for bit-precise rate limits it
  isn't suitable.
- **Bandwidth doubles on Vercel's transfer meter.** Every byte counts
  twice (client ↔ Vercel, Vercel ↔ origin).

## License

[MIT](./LICENSE).
