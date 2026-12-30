# app/src/app/api — API Module

## Role
Next.js route handlers — the dashboard's entire API surface. All routes are protected by `app/src/middleware.ts` (Cognito session cookie + CloudFront origin-verify) except `/api/health` and `/api/auth/*`. The session-cookie half can be temporarily disabled via `AUTH_DISABLED=1` (infra `authDisabled` context, ADR-005); origin-verify always applies.

## Endpoints
- `ai/route.ts` — AI chat: SSE stream, Bedrock Converse loop with AgentCore MCP tools (`maxDuration = 300`). Every tool result is followed by a short extra turn (`AFTER_TOOLS`): without it Bedrock sends the whole answer at once. The history must keep every turn unchanged, or Bedrock refuses the reasoning blocks and the route falls back to the older model. `tools_ready` (`{ count, ms }`, once the tool list is there; not sent after `fallback`) and `tool_end` (`{ name, ok, ms }`, after every tool) are for `/system`; the chat ignores them. `ok` is false for a thrown call, for `isError` and for a result text with `statusCode` 400 or above
- `auth/{login,callback,logout}/route.ts` — Cognito Hosted UI + PKCE session flow
- `flows`, `topology`, `paths`, `workload` — DynamoDB-backed dashboard data (via `app/src/lib/ddb.ts`)
- `kpis/route.ts` — `KpisPayload` for the selected range (`?buckets=`): CloudWatch KPIs, NHI, DataTransferred trend per monitor, collection status and coverage; over 36 buckets it reads hourly points (bytes as a 5-min mean) plus a 1 h 5-min call for the NHI; `metricsAvailable` is false when a CloudWatch call failed; reads no flows, never cached
- `home/route.ts` — operations home: per-role summary, rankings and error-rate series from the flows window (`?view=infra|network|kubernetes&buckets=&namespace=&category=`, unknown view → network), via `app/src/lib/analytics/entity-ranking.ts`; returns numbers and i18n keys, no sentences
- `attention/route.ts` — `{ items, observed, compared }` for "needs attention now": entities over a threshold, spiking, meeting composite conditions (each only with >= 10 MB transferred in one of the two hours, `ATTENTION_MIN_BYTES`) or no longer observed, always over the 12-bucket window pair (`?retrans=&timeout=&sigma=`), via `app/src/lib/analytics/attention.ts`; codes and numbers only; namespace is filtered by the screen. `observed`: the last hour holds data; with `compared: false` (the two hours are not comparable) only threshold signals are listed
- `analytics/{latency,reliability,cost,dns,dependencies,efficiency,movers,scorecard}` — flow-lens aggregations (via `app/src/lib/analytics/*`); `movers?named=1` (used by the operations home) drops `unknown` keys before ranking and, with `namespace`, keeps only that namespace's keys
- Flow windows count a flow once although two monitors report it (`count-once.ts`); `cost-explorer`, `analytics/scorecard`, and `network` with `src` or `dst` = `monitor` also read `{ everyMonitor: true }`, both windows in one `Promise.all`, so that they share one load; `search` reads only `{ everyMonitor: true }`
- `cost-explorer`, `network`, `anomalies` — cost-explorer / network-analytics (source→dest) / anomaly-detection lenses over the flows window; `anomalies` and `analytics/movers` add `insufficientPrior: true` when the two windows cannot be compared (no comparison is made then), and `analytics/dns` returns `cycleTs`, the collector cycle of its DNS figures
- `alerts/route.ts` — derived alert-event feed (CW alarms + reliability breaches + collector failures + window-over-window spikes) + G5 composite-condition view (entities breaching >=2 signals at once, via `app/src/lib/analytics/composite-conditions.ts`) — a dashboard signal, not a CloudWatch alarm; `unavailable` lists the CloudWatch sources that could not be read (`'alarms'`, `'metrics'`); with `compared: false` (the two windows are not comparable) `composite` is empty and the feed has no spike events
- `reports/route.ts` — `ReportData` for the /reports export page (KPIs + top talkers + breaches + anomalies from one shared window); spikes are looked for only when the two hours are comparable, otherwise the payload carries `insufficientPrior: true`
- `search/route.ts` — unified entity search across topology / recent flows / monitors / DNS
- `monitors/route.ts`, `monitors/[name]/route.ts` — NFM monitor list/detail (CloudWatch)
- `insights`, `diagnose`, `agents` — workload insights, diagnose context, agent/coverage status
- `nfm/refresh/route.ts` — manual collection refresh trigger
- `health/route.ts` — unauthenticated ALB healthcheck
- `status/route.ts` — last collection cycle for the Topbar: `{ cycleTs, stats, ageSeconds }` (all null before the first cycle); age is computed on the server, never cached
- `system/route.ts` — `SystemPayload` for the system map: last collection with its age, the last 24 collections (oldest first), four archive metrics (`null` when CloudWatch could not be read); 500 when DynamoDB could not be read
- `system/trace/route.ts` — runs the collection status, `getFlowsWindow(12)` and `getNfmMetrics(60)` once and returns `{ serverMs, dynamodb, cloudwatch }`, each source with `ok`, `ms` and `cached`; a failed source is `ok: false`, not an error status; `no-store`
- `history/route.ts` — Athena-backed query over the S3/Parquet flow archive (`nfm_dashboard.flows_archive`) via `app/src/lib/athena.ts`; `?from=&to=&monitor=&namespace=&metric=&limit=`, defaults to the last 7 days

## Rules
- Handlers stay thin: parse/validate input, call `app/src/lib/*`, shape the response. No business logic in routes.
- PURE flow-lens routes (analytics cost/dependencies/efficiency/latency/movers, home, attention, anomalies, network, cost-explorer) wrap their compute in `cachedLens(lensCacheKey(route, req.url), …)` (`app/src/lib/ddb.ts`) — cached until the collector writes a new cycle or the 5-min grid rolls, shared across users. NEVER wrap a route that mixes CloudWatch alarms/metrics or user-specific data (reliability/scorecard/alerts/kpis/reports/search/system stay unwrapped; `system/trace` must measure its own reads).
- Streaming responses use `app/src/lib/sse.ts` helpers (`sseEvent`); send keepalives on long streams (see `ai/route.ts`).
- New endpoint => update this file and `docs/reference/api.md`; UI-facing strings still go through i18n on the client side.
- Tests for route logic live next to the extracted lib code in `app/src/lib` (keep routes trivially thin).
