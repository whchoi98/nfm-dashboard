# API Reference

Next.js route handlers under `app/src/app/api/*`. All handlers are `dynamic = 'force-dynamic'` (never statically cached); CloudFront additionally pins `/api/*` to `CACHING_DISABLED`.

## Base URL

- Production: `https://dv4r4bnlhlpcx.cloudfront.net/api`
- Local dev: `http://localhost:3000/api` (`AUTH_DISABLED=1 npm -w app run dev`)

## Authentication

Cognito Hosted UI (authorization code + PKCE, public client). The Next.js middleware verifies the `nfm_id_token` cookie on every request and the `X-Origin-Verify` header injected by CloudFront. Browser flows use `/api/auth/login` → Cognito → `/api/auth/callback`. `/api/health` is unauthenticated (ALB health check).

## Endpoints

### Dashboard data (DynamoDB / CloudWatch reads)

| Method | Path | Purpose | Key response shape |
|--------|------|---------|--------------------|
| GET | `/api/kpis` | Fleet KPIs, NHI, traffic trend per monitor and of all together next to the day or week before, collection status and agent coverage for the selected range. Query: `buckets`. Reads CloudWatch and the meta table, no flows | `{ buckets, kpis, rttP50, rttP95, nhi, traffic[], total, status, coverage, metricsAvailable }` (`KpisPayload`) |
| GET | `/api/home` | Summary, rankings and error-rate series of one role view from the flows window. Query: `view` (`infra` \| `network` \| `kubernetes`, unknown falls back to `network`), `buckets`, `namespace`, `category` | `{ view, buckets, errorRates[], ... }` (`HomePayload`) |
| GET | `/api/attention` | Items for "needs attention now": the last 12 buckets against the 12 before. Query: `retrans`, `timeout`, `sigma`. It always answers for all clusters and the page filters. `observed` says whether the last hour holds data, `compared` whether the two hours can be compared | `{ items[], observed, compared, notCompared[], observedIn[] }` |
| GET | `/api/status` | Last collection cycle and its age in seconds; all null before the first cycle | `{ cycleTs, stats, ageSeconds }` |
| GET | `/api/system` | State of the system map: last collection and its age (`null` when the record is dated more than 60 s ahead), the last 24 collections (oldest first), four CloudWatch metrics of the archive over 15 minutes (`null` when they could not be read) | `{ checkedAt, collect: { cycleTs, ageSeconds, stats }, history[], archive }` (`SystemPayload`) |
| GET | `/api/system/trace` | Runs three reads of the operations home once, side by side, and times each: the collection record, the flows and the CloudWatch metrics. Sent with `no-store`; a failed read is `ok: false`, not an error status | `{ serverMs, record: { ok, ms }, flows: { ok, ms, cached }, cloudwatch: { ok, ms, cached } }` (`TracePayload`) |
| GET | `/api/flows` | Flow edges for a 5-min bucket, or a pod's flows. Query: `bucket`, `monitor`, `ns`+`pod` (must be paired, else 400), `limit` (1–1000, default 200) | `{ flows: FlowEdge[] }` |
| GET | `/api/paths` | Time series for one edge. Query: `edge` (required, else 400); returns up to 288 bucket#metric items (~6h of 5-min buckets, newest first) | `{ series[], latest }` |
| GET | `/api/topology` | Latest topology snapshot | `{ generatedAt, nodes[], edges[] }` |
| GET | `/api/topology/map` | Cards and links of the namespace map for a range. Query: `buckets`, `cluster`, `namespace`, `category` | `{ windowSeconds, cards[], links[] }` (`TopologyMap`) |
| GET | `/api/clusters` | Every EKS cluster with its state (`ok`, `late`, `empty`, `uncollected`), its problems and its KPIs. Query: `buckets` | `{ buckets, clusters[], traffic[], metricsAvailable }` (`ClustersPayload`) |
| GET | `/api/clusters/hours` | Retransmissions and bytes of every EKS cluster for each hour of the last 7 days, from CloudWatch. No query | `ClusterHours` (`app/src/lib/clusters.ts`) |
| GET | `/api/search` | Search for pods, services, addresses and domains. Query: `q` (at least 2 characters, else an empty list) | `{ results: { type, label, sublabel?, href }[] }` |
| GET | `/api/incidents` | Incidents that overlap a period, newest first (default the last 7 days, at most 400). Query: `state` (`open`: active or stopped, whatever the period), `from`, `to`, `namespace` | `{ items[], judge }` |
| GET | `/api/incidents/[id]` | One incident with its owner, its timeline and what is known about it (404 when there is none) | `{ incident, owner, events[], known }` |
| PATCH | `/api/incidents/[id]` | Take, release, comment or mark an incident in the name of the session. Body: `{ action: 'take' \| 'release' \| 'note' \| 'known' \| 'unknown', text?, until? }`; a note has at most 1,000 characters, `until` lies at most 30 days ahead. Errors: 400, 401, 403 (`Origin` is not the dashboard), 404, 409 (somebody else wrote at the same time), 415 | The incident as it is afterwards |
| GET | `/api/releases` | Changes of every version from `CHANGELOG.md`, made during the build | `{ en[], ko[] }`, each `{ version, date, intro, changes[] }` |
| GET | `/api/insights` | Workload Insights totals per destination category (11 categories); falls back to aggregating the topology snapshot when `WI#latest` is absent | `{ byCategory: Record<DestCategory, {dataTransferred, retransmissions, timeouts}>, rows[] }` |
| GET | `/api/workload` | Latest Workload Insights top-contributors snapshot (`WI#latest/all`) | `{ rows[], cycleTs }` |
| GET | `/api/monitors` | NFM monitor list built from CloudWatch metrics, sorted by traffic desc | `{ monitors: MonitorListItem[] }` |
| GET | `/api/monitors/[name]` | Detail for one monitor (404 when the name has no metrics) | `MonitorDetail` |
| GET | `/api/agents` | Agent/onboarding coverage, collection status and history | `{ coverage, status, history }` |
| POST | `/api/nfm/refresh` | Manually invoke the collector Lambda (`InvocationType: Event`, fire-and-forget) | `{ triggered: true }` |
| GET | `/api/health` | Liveness probe (unauthenticated; ALB target health check) | `{ ok: true }` |

### Analytics lenses (computed in-app over a flows window)

Lens routes accept `buckets` (5-minute buckets, 1 to 2016, default 12), `cluster`, `namespace` and `category`, parsed by `parseLensParams`. The ranges of the pages are `15m`, `1h`, `3h`, `24h` and `7d`; above 36 buckets the answer comes from the hourly rollups (ADR-009).

| Method | Path | Purpose | Key response shape |
|--------|------|---------|--------------------|
| GET | `/api/analytics/cost` | Cross-AZ/inter-region transfer cost estimate ($0.01/GB heuristic) | `{ totalUsd, monthFactor, byCategory, top[], series[], regionArcs[], stream[] }` (`CostLensResult`) |
| GET | `/api/analytics/reliability` | Retransmission/timeout hotspots + CloudWatch HealthIndicator lanes (CW failure degrades to flows-only, never 500) | `{ hotspots[], breaches[], nhi, nhiSwimlanes[], scatter[] }` (`ReliabilityLensResult`) |
| GET | `/api/analytics/latency` | RTT percentiles, intra vs inter AZ, slowest paths, trend, distribution, hour heatmap | `{ overall, intra, inter, slowest[], trend, distribution[], hourHeatmap[] }` (`LatencyLensResult`) |
| GET | `/api/analytics/dependencies` | Service dependency sankey, ports, namespaces, categories, hop counts, path tree | `{ sankey, sankeyTruncated, ports[], namespaces[], categories[], hops[], pathTree, pathTreeTruncated }` |
| GET | `/api/analytics/latency/monitors` | RTT per monitor from CloudWatch, the slowest first. Query: `buckets`, `cluster`; namespace and category do not apply | `{ hourly, monitors: { name, min, p50, p95, points[] }[] }` |
| GET | `/api/analytics/dns` | Latest DNS aggregate (`DNS#latest/all`, or `DNS#latest/<cluster>` with `cluster`), counted per cluster from its CoreDNS log or else from the Route53 Resolver log (ADR-024); empty-but-valid shape when absent. Without `cluster` it also has `byCluster[]` | `{ enabled, topDomains[], failures[], latency{p50,p90,p95,max,count}, queryTypes[], resolution{nodes,links}, nameFlow[], clusters[], bySource{coredns,resolver}, minutes, cut, cycleTs }` (`DnsAggregate`) |
| GET | `/api/analytics/efficiency` | Billed against free traffic and its cost | `{ totalBytes, billedBytes, freeBytes, billedRatio, byCategory, windowUsd, monthlyUsdRunRate, monthFactor, topCrossAz[], trend }` (`EfficiencyResult`) |
| GET | `/api/analytics/movers` | Largest changes against the window before. Query: also `named=1`, which leaves out names without a namespace. `insufficientPrior: true` when the two windows cannot be compared | `{ dataTransferred[], retransmissions[], timeouts[], silent[], insufficientPrior? }` (`MoversResult`) |
| GET | `/api/analytics/scorecard` | Score per monitor from the health indicator and the error rates, the worst first | `{ monitors[], overall, breachTimeline[], worst[] }` (`ScorecardResult`) |
| GET | `/api/network` | Traffic matrix between two scopes. Query: also `src` and `dst` (`service`, `namespace`, `subnet`, `az`, `vpc`, `category`, `monitor`, `port`; default `service`) and `metric` (`volume`, `throughput`, `retransmits`, `rtt`; default `volume`) | `{ pairs[], totalBytes, totalRetrans, retransRateOverall, sourceScope, destScope, metric }` (`NetworkAnalyticsResult`) |
| GET | `/api/cost-explorer` | Transfer cost by cluster, namespace, category and monitor, with savings | `{ totalUsd, monthlyRunRate, monthFactor, byCluster[], byNamespace[], byCategory, byMonitor[], savings[], trend }` (`CostExplorerResult`) |
| GET | `/api/anomalies` | Thresholds and spikes against the window before. Query: also `retrans`, `timeout`, `sigma` | `{ anomalies[], rates?, insufficientPrior? }`. `rates` has the targets with an error and with traffic (`ErrorRates`) |
| GET | `/api/alerts` | CloudWatch alarms, degraded monitors and failed collections (`events`), and the targets of the last hour to check, the same as in `/api/attention`. Query: `cluster`, `retrans`, `timeout`, `sigma`. `unavailable` names the CloudWatch sources that could not be read | `{ alarms[], events[], targets[], hidden, observed, compared, notCompared[], silent[], unavailable[] }` |

### Flow archive (Athena)

| Method | Path | Purpose | Key response shape |
|--------|------|---------|--------------------|
| GET | `/api/history` | Rows of the flow archive for a period, beyond the 7 days of DynamoDB. Query: `from`, `to` (default the last 7 days), `cluster`, `monitor`, `namespace`, `metric`, `limit`. A 400 has a `code` for the wrong field | `{ columns[], rows[][], scannedBytes, queryId }` |
| GET | `/api/reports/period` | Operations report over closed Korean days. Query: `type` (`week` \| `month` \| `custom`), `from`, `to`, `ns`, `cluster`. A 400 has the reason in `error`; a part that could not be read is `null` in a 200 answer | `{ period, coverage, daily, namespaces, pairs, actions, cloudwatch, ... }` (`PeriodReport`) |

### AI (Bedrock, SSE streaming)

Both routes return `text/event-stream` (`maxDuration = 300`) with events: `status` (stages incl. `keepalive` every 15s, `tool:<name>`, `fallback`), `chunk` (`{delta}`), `followups` (`{questions[]}`), `done` (`{content, elapsedMs, model, ...}`), `error` (`{message}`). `/api/ai` also sends `tools_ready` (`{count, ms, cached}`) once the tool list is there and `tool_end` (`{name, ok, delivered, ms}`) after each tool, where `delivered: false` means that the gateway did not deliver the call; clients ignore events they do not know. `decision` says how the kind of the question was found and `figures` carries the values that are shown before the answer (ADR-016; fields in [Agent and LLM](reference/agent-llm.md)). When the client aborts the request, `/api/ai` closes the running model call and starts no other model or tool call. `lang` resolves body field → `Accept-Language` → `ko`.

| Method | Path | Purpose | Request body |
|--------|------|---------|--------------|
| POST | `/api/ai` | AI chatbot: Bedrock ConverseStream agent loop (max 8 turns) with MCP tools from the AgentCore gateway (SigV4); gateway/SSM failure degrades to a tool-less answer. `done` also carries `usedTools[]` (deduplicated) | `{ messages: {role:'user'\|'assistant', content}[], lang?: 'ko'\|'en', view?, hint?, detail? }` (400 on invalid JSON / empty messages). `view` holds the filters of the page, `hint` the kind that a button sends, `detail: true` asks for the detailed answer with all tools |
| POST | `/api/diagnose` | One-shot LLM network diagnosis: topology + collection status + top anomaly edges injected as context into ConverseStream | `{ focus?: string, lang?: 'ko'\|'en', regenerate?: boolean }` |

### Auth (Cognito Hosted UI, PKCE)

| Method | Path | Purpose | Response |
|--------|------|---------|----------|
| GET | `/api/auth/login` | Start login: generates PKCE verifier, CSRF state and OIDC nonce, sets HttpOnly transient cookies, redirects to Cognito authorize URL | `302` → Cognito |
| GET | `/api/auth/callback` | Exchange `code` for tokens (public client, PKCE `code_verifier`), validate state/nonce, verify `id_token`, set session cookie; any failure redirects to `/login?error=1`. Transient cookies cleared either way | `302` → `/` or `/login?error=1` |
| GET | `/api/auth/logout` | Clear the session cookie and redirect to the Cognito logout URL | `302` → Cognito logout |

## Error Codes

| Code | Description |
|------|-------------|
| 400 | Bad Request — invalid JSON body, missing/unpaired query params (`edge`, `ns`+`pod`, `messages[]`) |
| 404 | Not Found — `/api/monitors/[name]` with no matching metrics |
| 500 | Internal error — logged server-side as `[api/<route>]`; body is always `{ "error": "internal error" }` |

SSE routes never return HTTP 5xx after the stream starts; failures are emitted as an `error` event on the stream.

## Rate Limits

No application-level rate limiting. Upstream constraints: Bedrock ConverseStream account quotas, NFM query concurrency (collector-side), CloudFront/ALB defaults. `POST /api/nfm/refresh` triggers a full collector cycle — avoid tight polling.
