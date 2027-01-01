# collector — NFM Data Collector Lambda

## Role
Scheduled Lambda (5-minute cycle) that queries CloudWatch Network Flow Monitor (query matrix + workload insights), discovers onboarding coverage (EC2/IAM), collects CoreDNS data, and writes flow edges / topology snapshots / cycle metadata to DynamoDB (`nfm-dashboard-flows`, `nfm-dashboard-meta`). Deployed by the `NfmDash-Data` stack.

## Key Files
- `src/handler.ts` — Lambda entry: computes the 5-min bucket, orchestrates one collection cycle
- `src/nfm-query.ts` — NFM `runQueryMatrix` (top-contributors queries per metric)
- `src/normalize.ts` — a raw NFM row to a `FlowEdge`. `edgeHashOf` does not depend on the direction (both ends are sorted), and `count-once.ts` and the report queries of the app recognize a flow that two monitors report by this hash
- `src/wi-query.ts` — workload insights collection
- `src/dns-collect.ts` — DNS per cluster every third cycle (ADR-024): Logs Insights counts the queries of the last 16 minutes in the Route 53 Resolver log (given to a cluster by the node that asked, `clusterNodes` in `onboard.ts`) and in the CoreDNS log groups of `DNS_CORE_GROUPS`; a cluster counts from its CoreDNS log, else from the Resolver, never from both. `DNS_RESOLVER_CLUSTERS` names the clusters with the Resolver log, so that one without a query is kept with zero queries; `cut` marks figures whose query reached the 10,000 rows of Logs Insights. `storeDns` writes `DNS#latest/<cluster>` and `DNS#latest/all`; when one query fails nothing is stored
- `src/dns-parse.ts` — one counted row to a `DnsRecord`; `CORE_LINE` is the expression of the query and of the tests. `src/dns-search.ts` — `markSearched`: an NXDOMAIN that was followed by the next name of a Pod's search list is a query, but no failure (judged per Pod in the CoreDNS log, per cluster in the Resolver log). `src/dns.ts` — `aggregateDns`: the figures, kept below the 400 KB of an item, and `bySource` (CoreDNS and Resolver side by side; the Resolver log has no response times, so its `latencySampleCount` is 0 and the UI says "no data")
- `src/storage.ts` — `writeCycle` / `buildTopology` (a flow that two monitors report counts once: maximum, not sum): DynamoDB write path
- `src/rollup.ts` — hour-close rollup pure helpers: `hourBucketOf`, `fiveMinBucketsOfHour`, `eligibleMissingHours`, `mergeHourEdges` (sum counters / mean RTT, top-200 cap)
- `src/rollup-store.ts` — hour-close rollup I/O: `runRollupStep` reads `HROLL#done` markers + raw 5-min partitions, writes `HFLOW#<hour>#<monitor>` rows and the completion marker (idempotent, ≤6 hours/cycle newest-first, 7d auto-backfill)
- `src/categories.ts` — destination-category classification per cycle
- `src/onboard.ts` — onboarding coverage discovery (EC2/IAM) and the running nodes per EKS cluster (`eksClusters`, tag `kubernetes.io/cluster/<name>`)
- `src/types.ts` — shared types (keep aligned with `app/src/lib/types.ts`)
- `src/archive-transform.ts` — DynamoDB Streams (`nfm-dashboard-flows` NEW_IMAGE) → flat JSON → Firehose `PutRecordBatch` (Phase 13 flow archive; `flattenFlowImage` is pure, `handler` is the stream Lambda entry)

## Rules
- Build: `npm -w collector run build` (esbuild → `dist/handler.mjs` AND `dist/archive-transform.mjs`, two entrypoints in one script). ALWAYS build before deploying `NfmDash-Data` (root script `npm run deploy:data` does both).
- Test: `npm -w collector run test` (vitest, co-located `*.test.ts`).
- The 5-minute bucket formula `new Date(Math.floor(t/300000)*300000).toISOString().replace(/\.\d+Z/,'Z')` MUST stay identical to `recentBuckets()` in `app/src/lib/ddb.ts`.
- The hour bucket formula (`src/rollup.ts` `hourBucketOf`) is the same shape at a 3,600,000 ms grain — `new Date(Math.floor(t/3600000)*3600000).toISOString().replace(/\.\d+Z/,'Z')` — and MUST stay in lockstep with `windowPlan`/`windowPairPlan` in `app/src/lib/ddb.ts` (ADR-009).
- `HFLOW#` rows are excluded from the archive stream automatically: `archive-transform.ts`'s `pk.startsWith('FLOW#')` guard only matches the 5-min raw prefix, so hourly rollup rows never reach Firehose/S3 — the Parquet archive stays raw-only.
- Monitor→cluster mapping comes from the `MONITORS` env var (`name=cluster=containing monitor,...`, the last two optional, ADR-023; source: `nfmMonitors` in `infra/cdk.json`). Each monitor costs 12 queries per cycle and 28 in every third; a monitor in the list that does not exist fails its queries in every cycle, so create it first. Table names from `TABLE_FLOWS` / `TABLE_META` env vars.
