# Per-Cluster View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Operators compare all monitored EKS clusters on one page, narrow every analysis to one cluster, and never see two clusters' services of the same name added up.

**Architecture:** A cluster is the monitor that reports its flows, so the cluster filter is a filter on the reports of that monitor. Where all clusters are shown together, `countOnce` puts the cluster on the named ends of a flow and `entityKey`/`entityRef` add it to the name. The names of the clusters come from `MONITORS` alone; with one cluster nothing changes.

**Tech Stack:** TypeScript, Next.js 16, React 19, AWS SDK v3 (DynamoDB, CloudWatch, Athena), vitest, Playwright, CDK v2.

**Spec:** `docs/superpowers/specs/2026-12-31-per-cluster-view-design.md` (approved 2026-12-31). Section 10 (deployment, monitors) is not part of this plan: every step of it needs its own approval.

## Global Constraints

- `MONITORS` stays one text: `name=cluster=containing monitor`, comma separated, the last two parts optional. The version in production reads the first two and ignores the third.
- The separator is `@`: `<namespace>/<name>@<cluster>`, only for pods and services, only in views over two or more configured clusters. Instances and addresses get none.
- With no or one configured cluster every API answers exactly as before, and no page shows the cluster control.
- An unknown cluster answers with an empty result, never with everything.
- A monitor is compared window over window only when both windows hold 0.8 of its parts (the current one with the allowance of `comparable`). Thresholds still hold for it.
- APIs return keys and values. Texts through `t()` in ko and en, without middle dots, dashes, arrows or emoji; numbers and dates only from `lib/format.ts`.
- Rows in memory are shared (`flow-parts.ts`): never change one in place.
- No AWS change, no deployment, no push. Real names, addresses and account ids stay out of code, tests, documents and commits; the names of the eight clusters are configuration and may appear in `infra/cdk.json`, the spec and this plan.

## Review Focus

1. Two clusters with a StatefulSet of the same name and the same peer: two rows, two names, correct sums in every view. (Task 1)
2. A cluster monitor that starts, or fails for an hour, while the others go on: no spike, no "missing" storm, on the home, the anomalies, the movers, the alerts and in the judge. (Task 3)
3. A saved or linked cluster that is no longer configured: an empty view that says so and a control to leave it. (Tasks 2, 6)
4. A page shows figures of all clusters although one is selected (DNS, workload insights, collection status): it says so. (Tasks 5, 6)
5. Links from a name with `@cluster` (topology focus, chat question, incident, report action) still find their target. (Tasks 2, 6, 7, 8)

## Tasks

### Task 1: Clusters in configuration, names and counting

**Files:** Modify `app/src/lib/monitors.ts`, `app/src/lib/count-once.ts`, `app/src/lib/types.ts`, `app/src/lib/analytics/aggregate.ts`, `app/src/lib/analytics/entity-ranking.ts`; create `app/src/lib/cluster-name.ts`; tests next to each.

**Interfaces, produced:**
- `monitors.ts`: `interface MonitorConfig { name: string; cluster: string | null; within: string | null }`, `parseMonitorConfig(env?: string): MonitorConfig[]`, `clusterNames(env?: string): string[]` (sorted, unique), `clusterNamer(env?: string): (monitor: string) => string | undefined` (always `undefined` with fewer than two clusters). `parseMonitorsEnv` stays.
- `cluster-name.ts` (client-safe): `withCluster(name: string, cluster?: string | null): string`, `splitCluster(label: string): { name: string; cluster: string | null }`, `withoutCluster(label: string, cluster: string): string`.
- `types.ts`: `EndpointInfo.cluster?: string`, set by the app only.
- `count-once.ts`: `countOnce(flows: FlowEdge[], clusterOf?: (monitor: string) => string | undefined): FlowEdge[]`.

- [ ] Failing tests: parsing of all three parts and of `nfm-vpc-all=`; `splitCluster('kube-system/coredns@icn-eks-01')`; `countOnce` with two clusters: same hash and other addresses are two rows with their clusters, same addresses are one row with the larger value, no names on either end are one row, the row of the VPC monitor joins the row with its addresses, input rows unchanged; `entityKey`/`entityRef` with `cluster` for service and pod, without for instance, ip and namespace.
- [ ] Implement, run `npx -w app vitest run src/lib/count-once.test.ts src/lib/monitors.test.ts src/lib/analytics`, expected PASS, commit.

### Task 2: Windows of one cluster

**Files:** Modify `app/src/lib/flow-parts.ts`, `app/src/lib/ddb.ts`, `app/src/lib/analytics/filters.ts`, `app/src/lib/hooks/useAnalyticsFilters.ts`, `judge/src/run.ts`, `judge/src/replay.ts`, every route that calls `parseLensParams`, `app/topology/focus-param.ts`, `app/home/ServiceChanges.tsx`, `components/analytics/AnomalyDetailPanel.tsx`.

**Interfaces, produced:**
- `WindowOptions.cluster?: string | null` for `getFlowsWindow` and `getFlowsWindowPair`: `null`, `undefined` and `'all'` mean all.
- `parseLensParams(req)` returns `cluster: string | null` as well; `lensQuery` adds `&cluster=`.
- `/api/topology/map` boxes stay per cluster.

- [ ] Failing tests: `getFlowsWindow(12, { cluster })` returns the reports of that monitor without names changed and asks DynamoDB nothing new after the window of all; the pair does the same; an unknown cluster gives `[]`; with one configured cluster the rows are the same objects as before; every lens route passes the parameter (extend `window-reads.test.ts`); reset of the filters clears the cluster; focus and namespace of a name with `@cluster`.
- [ ] Implement, run app and judge suites, commit.

### Task 3: Comparison per monitor

**Files:** Create `app/src/lib/analytics/comparison.ts`; modify `attention.ts`, `anomalies.ts`, `composite-conditions.ts`, `movers.ts`, `incidents/observe.ts` and the routes attention, anomalies, movers, alerts.

**Interfaces, produced:** `notComparable(pair, buckets): (label: string) => boolean`, true for every `entityKey(e, 'service')` of a flow of a monitor that lacks parts in either window; `AnomalyOpts`, `moversLens` and `attentionItems` take it as `skip?: (label: string) => boolean`. A name without a cluster is skipped too while a cluster monitor is new.

- [ ] Failing tests: a cluster with 3 of 12 prior buckets gives no spike, no composite, no missing and no mover but keeps its threshold signals; a cluster without rows in the current hour gives no missing while the others are compared; one monitor alone behaves as before.
- [ ] Implement, run, commit.

### Task 4: Totals and collection per cluster

**Files:** Modify `overview-metrics.ts`, `api/kpis`, `api/monitors`, `api/analytics/latency/monitors`, `api/analytics/reliability`, `api/analytics/scorecard`, `collector/src/onboard.ts`, `collector/src/dns-collect.ts`, `types.ts` of both.

**Interfaces, produced:** `metricsOf(metrics, config: MonitorConfig[], cluster: string | null)`; `buildOverviewKpis(metrics, { hourly, now, monitors })` uses `within`; `Coverage.eksClusters?: Record<string, number>`; `DnsAggregate.clusters?: string[]`.

- [ ] Failing tests: a monitor outside the configuration does not count; a cluster inside the VPC monitor is not added and one outside is, also when it is smaller; without `within` the rule by size stays; one cluster gives only its monitor; nodes per cluster tag; clusters of the log groups that answered.
- [ ] Implement, run app and collector suites, commit.

### Task 5: The page `/clusters`

**Files:** Create `app/src/lib/clusters.ts` (pure), `api/clusters/route.ts`, `app/clusters/page.tsx`, `components/ClusterContext.tsx`; modify `app/layout.tsx`, `AppShell`, `nav.ts`, `lib/chat/page-analysis.ts`, translations.

**Interfaces, produced:** `clusterRows(input): ClusterRow[]` with `state: 'ok' | 'late' | 'empty' | 'uncollected'`, `critical`, `warn`, `lastSeen`, `nodes`, `dns` and the KPIs; `GET /api/clusters?buckets=` returns `{ buckets, clusters: ClusterRow[], traffic: Series[] }`; `useClusters(): string[]` from the layout.

- [ ] Failing tests for rows, route and page; implement; look at the page in light and dark, ko and en, wide and narrow; commit.

### Task 6: The cluster control on the pages

**Files:** `FilterBar.tsx`, `FacetRail.tsx`, `MapToolbar.tsx`, home, insights, network, cost, anomalies, topology, incidents, flows, monitors, alerts, reports, history, DNS cards.

- [ ] Failing tests: the control appears from two clusters on; the choice reaches every request of the page; attention and incidents filter by cluster and count what they hide; DNS of another cluster says "not collected".
- [ ] Implement, look at the pages, commit.

### Task 7: AI analysis

**Files:** `lib/chat/types.ts`, `scope.ts`, `current-view.ts`, `api/ai/figures.ts`, `page-figures.ts`, `figure-text.ts`, the route and its prompt.

- [ ] Failing tests: the view carries the cluster; a question that names a configured cluster sets it; the figures read the same routes with it; a card is found by its name with and without the cluster.
- [ ] Implement, commit.

### Task 8: Reports and history

**Files:** `lib/report/{sql,load,types,text,tables,markdown}.ts`, `reports/page.tsx`, `api/reports`, `lib/athena.ts`, `history/page.tsx`.

- [ ] Failing tests: with a cluster every query has its monitor; with several clusters and none chosen the names carry the cluster; names with `@` pass from SQL to the links of the actions.
- [ ] Implement, run the queries once against the archive, commit.

### Task 9: Configuration, documents, release

**Files:** `infra/cdk.json`, `infra/lib/data-stack.ts`, `onboarding/`, `docs/decisions/ADR-023-clusters-from-the-monitor.md`, `docs/reference/{data,api,frontend,ui,agent-llm,iac}.md`, module `CLAUDE.md` files, `docs/architecture.md`, a runbook for adding a cluster, `CHANGELOG.md`, `version.ts`, `lib/system-map/map.ts`.

- [ ] Change, run all suites and builds, `npm -w judge run replay`, measure a production build against live data, whole-branch review, fix pass, commit.
