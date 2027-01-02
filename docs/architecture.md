# Architecture

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## System Overview

NFM Dashboard (v0.23.0) is an AWS-native, serverless network-observability system built on CloudWatch Network Flow Monitor (NFM). A collector Lambda runs every 5 minutes to pull NFM top-contributor flows, Workload Insights (11 flow categories) and DNS logs into a DynamoDB single-table store; a Next.js application (EKS pods behind CloudFront, a VPC origin and an internal ALB, Cognito-gated) reads that store and the CloudWatch metrics, computes analytics in-app, and renders a full-width, grouped-sidebar dashboard (an operations home with a view per operator role, and the pages of the sidebar) alongside a Bedrock AgentCore AI chatbot. A second data path archives every flow record out of DynamoDB before its 7-day TTL — via DynamoDB Streams → transform Lambda → Kinesis Firehose (Parquet) → S3 → Glue/Athena — so the History page can run arbitrary-date-range queries beyond the hot window. All infrastructure is defined as AWS CDK stacks, plus the Kubernetes manifest in `k8s/`.

## Components by Layer

- **Ingestion** — `collector` Lambda (`nfm-dashboard-collector`, every 5 min via EventBridge Scheduler): async NFM `MonitorTopContributors` (flows) + `WorkloadInsightsTopContributors` (11 categories) queries and the DNS queries of each cluster, counted by CloudWatch Logs Insights in the Route 53 Resolver log or, where it exists, the CoreDNS log (ADR-024). Concurrency 5 + exponential backoff; partial failures tolerated.
- **Storage (hot)** — DynamoDB single-table design: `nfm-dashboard-flows` (flow records, 7-day TTL, GSI for pod/edge time series, DynamoDB Stream `NEW_IMAGE`) plus a second, hour-grain rollup tier on the same table (`HFLOW#<hour>#<monitor>` rows, no GSI attrs, top-200 cap, 15-day TTL, written by the collector's hour-close step — ADR-009) and `nfm-dashboard-meta` (topology snapshots, collection status/history, coverage, `WI#latest`, `DNS#latest`, `HROLL#done` rollup markers). Key-based access only.
- **Archive / Long-term Analytics (cold)** — `nfm-dashboard-flows` DynamoDB Stream → `archive-transform` Lambda (`collector/src/archive-transform.ts`, esbuild bundle `collector/dist/archive-transform.mjs`) → Kinesis Firehose (`nfm-dashboard-flow-archive`, Parquet conversion via the Glue schema, dynamic partitioning by `dt`) → S3 archive bucket `nfm-dashboard-flow-archive-<ACCOUNT_ID>` (`flows/dt=YYYY-MM-DD/*.parquet`) → Glue Data Catalog (`nfm_dashboard.flows_archive`, partition projection on `dt`, no crawler) → Athena workgroup `nfm-dashboard` (results in `nfm-dashboard-athena-results-<ACCOUNT_ID>`). Captures flows before the 7-day TTL deletes them, enabling >7-day / arbitrary-date-range history queries.
- **Processing** — In-app analytics lenses (`app/src/lib/analytics/*`): cost, reliability, latency, dependencies, dns — pure functions over recent flow windows. No DB-side aggregation. Network-parity lenses (2026-07): port/service traffic mix (`port-mix.ts`, exposed as a `port` dest-scope on the network matrix), a composite-condition signal (`composite-conditions.ts` — flags service entities breaching ≥2 signals at once: high retransmission rate + a large window-over-window volume drop), and per-source DNS stats (`bySource`, computed collector-side in `aggregateDns` — CoreDNS vs Route53 Resolver).
- **Incidents** — `nfm-incidents-judge` Lambda (`judge/`, every minute via EventBridge Scheduler): judges each new collection with the rules of the operations home, groups the readings into problems in the DynamoDB table `nfm-incidents`, and sends messages to the SNS topic `nfm-incidents` once `incidentSending` is switched on in `infra/cdk.json` (ADR-021).
- **AI** — `/api/ai` and `/api/diagnose` stream answers of Bedrock ConverseStream; the tools come from the AgentCore Gateway `nfm-gateway` (three tool Lambdas in `tools/`, SigV4). The Strands Decider (`k8s/decider.yaml`, one pod on a GPU node of its own, `NfmDash-Decider`) names the kind of a typed question. It is optional: without it the chat answers with all tools (ADR-016, ADR-018).
- **Query** — Next.js route handlers (`app/src/app/api/*`): kpis (CloudWatch, never cached), home and attention (flow lenses in `entity-ranking.ts` and `attention.ts`, cached per collector cycle), status, flows, topology, paths, insights, analytics/{cost,reliability,latency,dependencies,dns}, monitors, workload, agents, ai, diagnose, health, auth, anomalies, network, alerts, cost-explorer, search, clusters, incidents, releases, system (collection record and archive metrics) and system/trace (one timed page load), and **history** (on-demand Athena query via `app/src/lib/athena.ts` — `buildHistorySql` injection-guarded + `runHistoryQuery`) and **reports/period** (the operations report: four or five Athena queries at the same time over closed Korean days, `app/src/lib/report/`, ADR-017). Interactive analytics ranges cover 15m–7d (`app/src/lib/analytics/filters.ts`: `MAX_BUCKETS` 2016); ranges over 3h (36 buckets) read hour-grain HFLOW rollups plus a live 5-minute tail instead of a raw fan-out (ADR-009 supersedes the ADR-008 24h cap) — beyond-7-day / arbitrary-date-range analysis is served by `/history`. `app/src/lib/ddb.ts` fans the per-bucket flow queries out through a bounded-concurrency pool (K=40) over a 512-socket keep-alive agent, behind a version-aligned in-process cache (valid per collector cycle + 5-min grid) with a `cachedLens` response cache on the pure flow-lens routes (ADR-007). Under it every pod keeps the buckets and hours of the longest ranges in memory and reads only new ones, starting with the server (`app/src/instrumentation.ts`, ADR-022).
- **Presentation** — Next.js 16 App-Router dashboard with a full-width layout and a grouped **left sidebar** (`app/src/components/layout/Sidebar.tsx`, 6 groups — Overview / Network / Analysis / Operations / Business / Tools, all 20 menus exposed) that folds to its icons, plus a slim `Topbar.tsx` (collection time, quick jump, AI chat, refresh / lang / theme); nav source is `nav.ts` (`NAV_GROUPS` → `NAV_ITEMS`), mobile handled by `MobileTabs.tsx`. Pages: the operations home (ADR-010: role tabs for infrastructure / network / Kubernetes over a shared "needs attention now" list and CloudWatch KPIs; range, cluster, namespace and category are shared with insights, network, cost and anomalies; `ztd-charts` wrappers for sparklines, the AZ heatmap and the change bars, ADR-011), the clusters (`/clusters`, ADR-023: every EKS cluster with state, problems and KPIs), the system map (`/system`, ADR-013: the services behind the dashboard with the state of collection, a page load and an AI question), the topology map (ADR-014), insights hub, per-monitor, workload, flows/paths/agents, the History page (`app/src/app/history/page.tsx`, Analysis group), the `/anomalies` page's `AnomalyDetailPanel` (`app/src/components/analytics/AnomalyDetailPanel.tsx` — right slide-over, `role=dialog`/`aria-modal`, live-updates with the polling anomaly list and auto-closes if the selected anomaly resolves out of it, with deep-link buttons to `/topology?focus=<ns/name>` and `/network?ns=<namespace>`), + AI chatbot (floating drawer + `/chat-popup`), ko/en i18n, SnowUI tokens, light/dark, mobile responsive. `/topology` is a namespace map with fixed places (ADR-014): the server groups the flows of the chosen period into cards (workloads per namespace, EC2 nodes per AZ, AWS services and outside addresses) and connections (`/api/topology/map`, `app/src/lib/topology-map/`), the browser judges them and draws the largest 20 and every problem (`app/src/components/topology/map/`), and a list beside the map names the connections to check. A matrix view (`app/src/app/topology/MatrixView.tsx`) shows the latest collection as traffic or as state (`app/src/lib/analytics/edge-health.ts`). A shared **sortable-table/list** primitive (`app/src/lib/use-sortable.ts`: `useSortableRows` + `compareBy` — type-aware string/number/boolean, null-last, sorts RAW values not formatted text — with `SortableHeader.tsx` for `aria-sort`) makes the raw `<table>`s sortable, the dynamic Athena history table included (`app/src/app/history/history-sort.ts` finds out whether a column holds numbers or text); an opt-in `sortable` prop on the shared `Toplist` (`app/src/components/analytics/Toplist.tsx`) extends the same behavior to the ranked lists (cost / DNS / hotspots / pareto / scorecard / movers / slowest / efficiency / …), while compact teasers keep a fixed top-N. Insights·DNS adds a **resolver-comparison panel** (CoreDNS vs Route53 Resolver latency/fail-rate; resolver latency shows "no data" rather than 0 ms when it has no samples, since Resolver query logs carry no per-query latency), and `/alerts` adds a **composite-conditions** section listing multi-signal breaches (a dashboard highlight, not a CloudWatch alarm). Every page of the sidebar also says in one sentence under its title what it is for (`app/src/components/PageIntro.tsx`; i18n `pageintro.<page>`).
- **Observability** — `NfmDash-Ops` CloudWatch alarms (collector errors, ALB no-healthy-hosts, ALB 5xx) → SNS `nfm-dashboard-alarms`. The same topic gets two alarms of `NfmDash-Incidents` (`nfm-incidents-collection`, `nfm-incidents-messages`) and one of `NfmDash-Decider` (`nfm-dashboard-decider-fallback`); collection status surfaced on `/agents`.
- **Security** — Cognito user pool + Hosted UI (Authorization Code + PKCE), JWT verification in Next.js middleware, `X-Origin-Verify` header (CloudFront-only ALB access), SigV4/AWS_IAM to the AgentCore MCP gateway, secrets in Secrets Manager. The Cognito session gate can be temporarily disabled via the `authDisabled` CDK context → task env `AUTH_DISABLED=1` (the `x-origin-verify` perimeter always stays enforced; currently OFF — login is enforced); see ADR-005. The context reaches the ECS task only: the pods have no such variable.

## Architecture Diagram

The collector writes one cycle every 5 minutes to DynamoDB and the pods serve it to the users. The archive, the incidents and the AI chat branch off from that line.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/architecture/build/01-architecture-en_16x9_dark.png">
  <img src="images/architecture/build/01-architecture-en_16x9_light.png" alt="Network Flow Monitor and DNS query logs, EventBridge Scheduler, collector Lambda, DynamoDB, EKS pods with Next.js, internal ALB, VPC origin, CloudFront, users; CloudWatch metrics, Cognito; DynamoDB Stream, archive-transform Lambda, Data Firehose, S3, Glue and Athena; judge Lambda, DynamoDB nfm-incidents, SNS; Amazon Bedrock, AgentCore Gateway, Decider">
</picture>

## Data Flow Summary

NFM/DNS sources ▶ Collector Lambda (5 min) ▶ DynamoDB single-table (hot) ▶ Next.js API + in-app analytics (+ CloudWatch metrics, read by the API) ▶ dashboard UI / AI chatbot (Bedrock + AgentCore gateway).

Archive branch (cold): DynamoDB Stream (NEW_IMAGE) ▶ archive-transform Lambda ▶ Kinesis Firehose (Parquet, dt-partition) ▶ S3 archive ▶ Glue `nfm_dashboard.flows_archive` ▶ Athena workgroup `nfm-dashboard` ▶ `/api/history` ▶ History page.

Incident branch: EventBridge Scheduler (1 min) ▶ Lambda `nfm-incidents-judge` (judges each new collection with the rules of the operations home) ▶ DynamoDB `nfm-incidents` ▶ `/api/incidents` ▶ page `/incidents`; messages go to the SNS topic `nfm-incidents`, a first analysis comes from Bedrock.

## Infrastructure

| Stack | Purpose | Key resources |
|-------|---------|---------------|
| `NfmDash-Data` | Storage + ingestion + archive | DynamoDB `nfm-dashboard-flows` / `nfm-dashboard-meta` (TTL, `flows` Stream `NEW_IMAGE`), Collector Lambda, EventBridge Scheduler (5 min); flow-archive pipeline: `archive-transform` Lambda, Kinesis Firehose `nfm-dashboard-flow-archive` (Parquet), S3 `nfm-dashboard-flow-archive-<ACCOUNT_ID>`, Glue `nfm_dashboard.flows_archive`, Athena workgroup `nfm-dashboard` (results `nfm-dashboard-athena-results-<ACCOUNT_ID>`) |
| `NfmDash-Onboarding` | NFM rollout for the clusters in `nfmMonitors` (ADR-023) | NFM Scope, one monitor per cluster + `nfm-vpc-all`, EKS add-on `aws-network-flow-monitoring-agent` per cluster (Pod Identity), SSM Distributor + State Manager Association for EC2 |
| `NfmDash-AgentCore` | AI tool backend | 3 MCP tool Lambdas (network/nfm/ddb), AgentCore Gateway `nfm-gateway` (AWS_IAM/SigV4, ~27 tools; created out-of-band by `setup-gateway.sh`) |
| `NfmDash-App` | Entry point and login | CloudFront distribution (alias `nfm.whchoi.net`), Cognito user pool, ECR (immutable tags). Also the former runtime, ECS Fargate behind a public ALB: it still runs without user traffic, as the way back, until step 6 of the [cutover](runbooks/eks-cutover.md) deletes it |
| `NfmDash-Eks` | Web application runtime | Internal ALB and target group in `icn-vpc-01`, CloudFront VPC origin, Pod Identity role (DynamoDB, CloudWatch, Bedrock, Athena/Glue/S3). The pods come from `k8s/nfm-dashboard.yaml` and register through a `TargetGroupBinding` |
| `NfmDash-Decider` | Question routing of the chat | S3 copy of the model, ECR repository `nfm-decider`, pod role, 1 CloudWatch alarm. The pod and its `g6e.xlarge` node come from `k8s/decider.yaml` ([ADR-018](decisions/ADR-018-decider-on-its-own-gpu-node.md)) |
| `NfmDash-Incidents` | Incidents and their messages | DynamoDB `nfm-incidents` (400 days, point-in-time recovery, kept when the stack is deleted), Lambda `nfm-incidents-judge` with its own role, EventBridge Scheduler (1 min), SNS `nfm-incidents`, 2 CloudWatch alarms ([ADR-021](decisions/ADR-021-incident-judge.md)) |
| `NfmDash-Ops` | Alarms | 3 CloudWatch alarms + SNS `nfm-dashboard-alarms` |
| `NfmDash-Dns` | DNS visibility | Route53 Resolver query logging for the VPC of every cluster + CoreDNS log plugin (reversible) |

## Key Design Decisions

- **DDB-hot + Athena-cold two-tier storage** — DynamoDB is the *hot* operational store: bursty 5-min writes, key-based recent-window reads, single-digit-ms latency, 7-day TTL, fully serverless. The S3 + Parquet + Athena archive is the *cold*, long-term analytics tier: a DynamoDB Stream (`NEW_IMAGE`) fans every flow record through a transform Lambda into Firehose (Parquet, `dt`-partitioned) before the TTL deletes it, so ad-hoc history over weeks/months is queryable via Athena (`/api/history`) without burdening the hot path. Splitting the tiers keeps each optimized for its access pattern and cost profile.
- **In-app analytics lenses (not DB aggregation)** — The lenses are pure functions over recent flow windows, so the DB stays a simple key-value store and single-digit-ms reads keep the UI responsive. Time-series charts read CloudWatch metrics directly.
- **EKS pods behind a VPC origin** — CloudFront reaches an internal ALB in `icn-vpc-01`, so the application has no public address of its own. CDK owns the ALB and the target group, Kubernetes only registers the pod IPs. See `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`.
- **System map as data** — `/system` keeps nodes, lines and steps in one data file and React draws the SVG, so both languages and themes share one definition. States come only from what was recorded or measured. See `docs/decisions/ADR-013-system-map-as-data.md`.
- **Topology with fixed places** — the map groups flows into about 35 cards on the server and computes their places from the names alone, so the picture stays the same as long as the parts do. Dragging, saved places and grouping levels were given up for it. See `docs/decisions/ADR-014-fixed-topology-map.md`.
- **Installable app without stored data** — a manifest and a service worker let the dashboard be installed. The worker stores one notice for the case without a connection and never a page or an answer, so no old number looks current and nothing stays readable after a logout. See `docs/decisions/ADR-015-pwa-stores-only-an-offline-notice.md`.
- **Figures before the answer of the AI chat** — For nine kinds of questions the app computes the values with the handlers of the pages and shows them at once; the model explains them. The kind comes from the button or from an optional classifier (`DECIDER_URL`), and any doubt leads to the answer with all tools. See `docs/decisions/ADR-016-figures-before-the-answer.md`.
- **Reports from the archive over closed days** — A report covers closed Korean weeks, months or chosen days and compares daily means with the period of the same length before it. Athena only adds up; the findings come from four rules in code and not from a model, and page, PDF, Markdown and CSV are made of the same sentences and tables. See `docs/decisions/ADR-017-reports-from-the-archive.md`.
- **Decider on a GPU node of its own** — One pod runs on one on-demand `g6e.xlarge` that no other work of the cluster can use, with its own copies of model and image. There is one replica: while its node is replaced, the chat answers with all tools. See `docs/decisions/ADR-018-decider-on-its-own-gpu-node.md`.
- **AI analysis from every menu** — One button beside the title of a page sends a complete question with the filters of that page. The new kinds of pages are not offered to the Decider, whose ten kinds were measured. See `docs/decisions/ADR-019-ai-analysis-from-every-menu.md`.
- **Prompt cache and one usage line per answer** — In an answer with tools, marks after the tool list and at the end of the last two requests let each model call read what the call before it wrote. Every answer logs its tokens as `ai_usage`, without the question and the answer. See `docs/decisions/ADR-020-prompt-cache-and-usage-log.md`.
- **Incidents judged by a Lambda of their own** — A Lambda judges each new collection with the functions of the operations home, so page and message never disagree. It groups readings into problems, stores them before it sends anything, and an alarm goes off when it or the collection falls silent. Neither the collector nor the pods depend on it. See `docs/decisions/ADR-021-incident-judge.md`.
- **Parts of the flow windows kept in memory** — Every window is put together from 5-minute buckets and hours that each pod keeps and reads ahead, so a new collection costs only its new parts. The collector decides when a part is final. See `docs/decisions/ADR-022-flow-parts-in-memory.md`.
- **The cluster of a flow is that of its monitor** — `nfmMonitors` in `infra/cdk.json` is the only list of monitors and clusters. From two clusters on, the names of pods and services end with `@<cluster>`, and a cluster without data is never called clear. See `docs/decisions/ADR-023-clusters-from-the-monitor.md`.
- **DNS per cluster from one log each** — A cluster is counted from the Route 53 Resolver log of its VPC, or from its CoreDNS log where one exists, and never from both. When one query fails, nothing is stored and the last figures stay with their time. See `docs/decisions/ADR-024-dns-per-cluster-from-the-resolver-log.md`.
- **One judgement per target** — A service, a Pod, an address or an instance with all its addresses is one target. The operations home, the anomalies, the alerts and the messages take it from one function, so they cannot disagree about a value. See `docs/decisions/ADR-025-one-judgement-per-target.md`.
- **SigV4 gateway call from the app (not AgentCore Runtime)** — The Next.js `/api/ai` route calls the AgentCore MCP gateway directly with SigV4, avoiding an extra runtime hop while keeping IAM-scoped access.
- **5-minute collection cadence** — Matches NFM's aggregation grid; bounds query volume (≤ concurrency 5) and cost while keeping the dashboard near-real-time.
- **NFM 11-category Workload Insights** — The live NFM API accepts 11 `destinationCategory` values (incl. INTERNET, AWS_SERVICE, TRANSIT_GATEWAY, LOCAL_ZONE); the collector queries all 11 each cycle so `/workload` reflects the full flow taxonomy.
- **Immutable per-commit ECR image tags** — Each commit is a new tag; deploys pin the SHA, so pod restarts never swap the image and rollback is a redeploy of the prior tag.
- **Pre-1.0 version scheme (0.x)** — The version was renumbered from 1.x back to 0.x to signal the project is still pre-release; `APP_VERSION` (`app/src/lib/version.ts`) and `app/package.json` always hold the same version.
- **Temporary auth-disable toggle (reversible, env-only)** — The Cognito session gate is skippable via the `authDisabled` CDK context / `AUTH_DISABLED=1` task env instead of being removed from the code path; the `x-origin-verify` perimeter is always retained regardless of the toggle. See `docs/decisions/ADR-005-temporary-auth-disable-toggle.md`.

## Operations

| Runbook | Use it for |
|---|---|
| [deploy](runbooks/deploy.md) | Build, deployment and rollback of the app and the stacks |
| [onboarding](runbooks/onboarding.md) | Adding a cluster or a monitor |
| [eks-cutover](runbooks/eks-cutover.md) | The move from ECS to the pods, its rollback and the remaining step |
| [incident-response](runbooks/incident-response.md) | An alarm of the dashboard itself or a failing page |
| [incidents](runbooks/incidents.md) | The judge, its messages and its alarms |
| [decider](runbooks/decider.md) | Creating, pausing and removing the GPU node of the chat |
| [flow-archive-ops](runbooks/flow-archive-ops.md) | Firehose, S3, Glue and Athena of the archive |
| [ai-usage](runbooks/ai-usage.md) | Tokens and cost of the AI answers |

Live coordinates, alarms, and the collection cycle are documented in `README.md` (Operations section) and surfaced on the `/agents` page.

---

<a id="korean"></a>

# 한국어

## 시스템 개요

NFM Dashboard(v0.23.0)는 CloudWatch Network Flow Monitor(NFM) 기반의 AWS 네이티브 서버리스 네트워크 관측 시스템입니다. Collector Lambda가 5분마다 NFM 상위 기여자 플로우, Workload Insights(흐름 범주 11종), DNS 로그를 DynamoDB 단일 테이블 스토어로 수집합니다. Next.js 애플리케이션(CloudFront, VPC Origin, 내부 ALB 뒤의 EKS Pod, Cognito 게이트)이 이 스토어와 CloudWatch 지표를 읽어 앱 내부에서 분석을 계산하고, 전체 너비(full-width)·그룹형 사이드바 대시보드(담당자 관점별 운영 홈과 사이드바의 화면)와 Bedrock AgentCore AI 챗봇을 렌더링합니다. 두 번째 데이터 경로는 DynamoDB의 7일 TTL이 삭제하기 전에 모든 플로우 레코드를 아카이브합니다 — DynamoDB Streams → 변환 Lambda → Kinesis Firehose(Parquet) → S3 → Glue/Athena — 그래서 History 페이지가 핫 윈도우를 넘어 임의 날짜 범위 쿼리를 실행할 수 있습니다. 모든 인프라는 AWS CDK 스택과 `k8s/`의 Kubernetes 매니페스트로 정의됩니다.

## 계층별 구성 요소

- **수집(Ingestion)** — `collector` Lambda(`nfm-dashboard-collector`, EventBridge Scheduler로 5분마다): 비동기 NFM `MonitorTopContributors`(플로우) + `WorkloadInsightsTopContributors`(범주 11종) 쿼리, CloudWatch Logs Insights가 Route 53 Resolver 로그(있으면 CoreDNS 로그)에서 세는 클러스터별 DNS 쿼리(ADR-024). 동시성 5 + 지수 백오프, 부분 실패 허용.
- **저장(Storage, 핫)** — DynamoDB 단일 테이블 설계: `nfm-dashboard-flows`(플로우 레코드, 7일 TTL, pod/edge 시계열 GSI, DynamoDB Stream `NEW_IMAGE`) + 동일 테이블의 두 번째 시간 단위 rollup 계층(`HFLOW#<hour>#<monitor>` row, GSI 속성 없음, top-200 상한, 15일 TTL, 수집기 hour-close 단계가 기록 — ADR-009)와 `nfm-dashboard-meta`(토폴로지 스냅샷, 수집 상태/이력, 커버리지, `WI#latest`, `DNS#latest`, `HROLL#done` rollup 마커). 키 기반 접근만 사용.
- **아카이브 / 장기 분석(Archive / Long-term Analytics, 콜드)** — `nfm-dashboard-flows` DynamoDB Stream → `archive-transform` Lambda(`collector/src/archive-transform.ts`, esbuild 번들 `collector/dist/archive-transform.mjs`) → Kinesis Firehose(`nfm-dashboard-flow-archive`, Glue 스키마 기반 Parquet 변환, `dt` 동적 파티셔닝) → S3 아카이브 버킷 `nfm-dashboard-flow-archive-<ACCOUNT_ID>`(`flows/dt=YYYY-MM-DD/*.parquet`) → Glue Data Catalog(`nfm_dashboard.flows_archive`, `dt` 파티션 프로젝션, 크롤러 없음) → Athena 워크그룹 `nfm-dashboard`(결과는 `nfm-dashboard-athena-results-<ACCOUNT_ID>`). 7일 TTL이 삭제하기 전에 플로우를 포착하여 7일 초과 / 임의 날짜 범위 히스토리 쿼리를 가능하게 합니다.
- **처리(Processing)** — 앱 내부 분석 렌즈(`app/src/lib/analytics/*`): 비용, 신뢰성, 지연, 의존성, DNS — 최근 플로우 윈도우에 대한 순수 함수. DB 측 집계 없음. 네트워크 패리티 렌즈(2026-07): 포트/서비스 트래픽 믹스(`port-mix.ts`, 네트워크 매트릭스의 `port` 목적지 스코프로 노출), 복합 조건 신호(`composite-conditions.ts` — 동시에 2개 이상 신호를 위반한 서비스 엔티티 표시: 높은 재전송률 + 윈도우 대비 큰 트래픽 급감), 소스별 DNS 통계(`aggregateDns`에서 수집기 측 계산되는 `bySource` — CoreDNS vs Route53 Resolver).
- **이상(Incidents)** — `nfm-incidents-judge` Lambda(`judge/`, EventBridge Scheduler로 1분마다): 새 수집을 운영 홈의 규칙으로 판정하고 측정값을 문제 단위로 묶어 DynamoDB 테이블 `nfm-incidents`에 저장합니다. `infra/cdk.json`의 `incidentSending`을 켜면 SNS 토픽 `nfm-incidents`로 메시지를 보냅니다(ADR-021).
- **AI** — `/api/ai`와 `/api/diagnose`가 Bedrock ConverseStream의 답변을 스트리밍합니다. 도구는 AgentCore Gateway `nfm-gateway`(`tools/`의 도구 Lambda 3개, SigV4)에서 가져옵니다. Strands Decider(`k8s/decider.yaml`, 전용 GPU 노드의 Pod 하나, `NfmDash-Decider`)는 직접 입력한 질문의 종류를 정합니다. 선택 항목이라서 없으면 챗봇이 모든 도구를 쓰는 답변으로 진행합니다(ADR-016, ADR-018).
- **쿼리(Query)** — Next.js 라우트 핸들러(`app/src/app/api/*`): kpis(CloudWatch, 캐시하지 않음), home과 attention(`entity-ranking.ts`와 `attention.ts`의 플로우 렌즈, 수집 주기 단위 캐시), status, flows, topology, paths, insights, analytics/{cost,reliability,latency,dependencies,dns}, monitors, workload, agents, ai, diagnose, health, auth, anomalies, network, alerts, cost-explorer, search, clusters, incidents, releases, system(수집 기록과 보관 지표), system/trace(화면 조회 한 번의 시간 측정), 그리고 **history**(`app/src/lib/athena.ts`를 통한 온디맨드 Athena 쿼리 — 인젝션 방어된 `buildHistorySql` + `runHistoryQuery`)와 **reports/period**(운영 리포트. 끝난 한국 날짜를 Athena 쿼리 4개나 5개로 동시에 집계, `app/src/lib/report/`, ADR-017). 인터랙티브 분석 범위는 15m–7d(`app/src/lib/analytics/filters.ts`: `MAX_BUCKETS` 2016); 3시간(36버킷) 초과 범위는 원시 fan-out 대신 시간 단위 HFLOW rollup + 실시간 5분 tail을 읽습니다(ADR-009가 ADR-008의 24h 상한을 대체) — 7일 초과/임의 날짜 범위 분석은 `/history`가 담당. `app/src/lib/ddb.ts`는 버킷별 플로우 쿼리를 512소켓 keep-alive agent 위의 경계 동시성 풀(K=40)로 팬아웃하며, 버전 정렬 인프로세스 캐시(수집기 사이클 + 5분 그리드 단위 유효)와 순수 flow-lens 라우트의 `cachedLens` 응답 캐시가 앞단에 있습니다(ADR-007). 그 아래에서 Pod마다 가장 긴 기간의 버킷과 시간 합계를 메모리에 보관하고, 서버가 시작할 때부터 새 구간만 읽습니다(`app/src/instrumentation.ts`, ADR-022).
- **표현(Presentation)** — Next.js 16 App-Router 대시보드, 전체 너비 레이아웃 + 그룹형 **왼쪽 사이드바**(`app/src/components/layout/Sidebar.tsx`, 6개 그룹 — Overview / Network / Analysis / Operations / Business / Tools, 20개 메뉴 전부 노출, 아이콘만 남기고 접을 수 있음) + 슬림 `Topbar.tsx`(수집 시각, 빠른 이동, AI 채팅, 새로고침 / 언어 / 테마); 내비게이션 소스는 `nav.ts`(`NAV_GROUPS` → `NAV_ITEMS`), 모바일은 `MobileTabs.tsx`가 담당. 페이지: 운영 홈(ADR-010: 공통 "지금 확인할 것" 목록과 CloudWatch 핵심 지표 아래에 인프라 / 네트워크 / 쿠버네티스 관점 탭; 기간, 클러스터, 네임스페이스, 범주는 인사이트, 네트워크, 비용, 이상 징후와 공유; 추세선, AZ 히트맵, 증감 막대는 `ztd-charts` 래퍼 사용, ADR-011), 클러스터(`/clusters`, ADR-023: EKS 클러스터별 상태, 문제, KPI), 시스템 구조(`/system`, ADR-013: 대시보드를 이루는 서비스와 수집, 화면 조회, AI 질문의 상태), 토폴로지 지도(ADR-014), 인사이트 허브, per-monitor, workload, flows/paths/agents, History 페이지(`app/src/app/history/page.tsx`, Analysis 그룹), `/anomalies` 페이지의 `AnomalyDetailPanel`(`app/src/components/analytics/AnomalyDetailPanel.tsx` — 오른쪽 슬라이드오버, `role=dialog`/`aria-modal`, 폴링되는 이상 탐지 목록과 실시간 연동되어 선택한 항목이 목록에서 사라지면 자동으로 닫힘, `/topology?focus=<ns/name>`과 `/network?ns=<namespace>`로 이동하는 딥링크 버튼 포함) + AI 챗봇(플로팅 드로어 + `/chat-popup`), ko/en i18n, SnowUI 토큰, 라이트/다크, 모바일 반응형. `/topology`는 자리가 정해진 네임스페이스 지도(ADR-014). 서버가 선택한 기간의 흐름을 카드(네임스페이스별 워크로드, AZ별 EC2 노드, AWS 서비스와 외부 주소)와 연결로 묶고(`/api/topology/map`, `app/src/lib/topology-map/`), 브라우저가 상태를 판정해 큰 연결 20개와 모든 문제를 그리며(`app/src/components/topology/map/`), 지도 옆 목록에 확인할 연결을 적음. 매트릭스 보기(`app/src/app/topology/MatrixView.tsx`)는 최근 수집 한 번을 전송량이나 상태로 표시(`app/src/lib/analytics/edge-health.ts`). 공유 **정렬 가능 테이블/리스트(sortable-table/list)** 프리미티브(`app/src/lib/use-sortable.ts`의 `useSortableRows` + `compareBy` — 문자열/숫자/불리언 타입 인지, null 후순위, 포맷된 텍스트가 아닌 원시 값 정렬 — 와 `aria-sort`용 `SortableHeader.tsx`)로 원시 `<table>`을 정렬 가능하게 함. 컬럼이 그때그때 달라지는 Athena 히스토리 테이블도 포함(`app/src/app/history/history-sort.ts`가 컬럼이 숫자인지 문자열인지 판별). 공유 `Toplist`(`app/src/components/analytics/Toplist.tsx`)의 `sortable` prop 옵트인으로 동일한 동작을 순위 리스트(cost / DNS / hotspots / pareto / scorecard / movers / slowest / efficiency / …)까지 확장하며, 컴팩트 티저는 고정 top-N을 유지. Insights·DNS에 **resolver 비교 패널**(CoreDNS vs Route53 Resolver 지연/실패율; Resolver 쿼리 로그에는 쿼리별 지연이 없으므로 샘플이 없으면 지연을 0 ms가 아닌 "데이터 없음"으로 표시), `/alerts`에 다중 신호 위반을 나열하는 **복합 조건** 섹션 추가(CloudWatch 알람이 아닌 대시보드 하이라이트). 또한 사이드바의 모든 페이지가 제목 아래에 무엇을 하는 화면인지 한 문장으로 설명(`app/src/components/PageIntro.tsx`; i18n `pageintro.<page>`).
- **관측성(Observability)** — `NfmDash-Ops` CloudWatch 알람(collector 오류, ALB no-healthy-hosts, ALB 5xx) → SNS `nfm-dashboard-alarms`. `NfmDash-Incidents`의 알람 2종(`nfm-incidents-collection`, `nfm-incidents-messages`)과 `NfmDash-Decider`의 알람 1종(`nfm-dashboard-decider-fallback`)도 같은 토픽으로 보냄; 수집 상태는 `/agents`에 표시.
- **보안(Security)** — Cognito 사용자 풀 + Hosted UI(Authorization Code + PKCE), Next.js 미들웨어의 JWT 검증, `X-Origin-Verify` 헤더(CloudFront 경유만 ALB 접근), AgentCore MCP 게이트웨이에 대한 SigV4/AWS_IAM, Secrets Manager의 비밀. Cognito 세션 게이트는 `authDisabled` CDK 컨텍스트 → 태스크 env `AUTH_DISABLED=1`로 임시 비활성화할 수 있습니다(`x-origin-verify` 경계는 항상 유지; 현재는 OFF — 로그인 강제 중). ADR-005 참고. 이 컨텍스트는 ECS 태스크에만 적용되고 Pod에는 이 변수가 없습니다.

## 아키텍처 다이어그램

수집기가 5분마다 한 번의 수집 결과를 DynamoDB에 저장하고 Pod가 그 값을 사용자에게 보여 줍니다. 아카이브, 이상 이력, AI 챗봇은 이 흐름에서 갈라져 나옵니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/architecture/build/01-architecture-ko_16x9_dark.png">
  <img src="images/architecture/build/01-architecture-ko_16x9_light.png" alt="Network Flow Monitor와 DNS 쿼리 로그, EventBridge Scheduler, 수집 Lambda, DynamoDB, Next.js가 동작하는 EKS Pod, 내부 ALB, VPC Origin, CloudFront, 사용자; CloudWatch 지표, Cognito; DynamoDB Stream, archive-transform Lambda, Data Firehose, S3, Glue와 Athena; 판정 Lambda, DynamoDB nfm-incidents, SNS; Amazon Bedrock, AgentCore Gateway, Decider">
</picture>

## 데이터 흐름 요약

NFM/DNS 소스 ▶ Collector Lambda(5분) ▶ DynamoDB 단일 테이블(핫) ▶ Next.js API + 앱 내부 분석(+ API가 읽는 CloudWatch 지표) ▶ 대시보드 UI / AI 챗봇(Bedrock + AgentCore 게이트웨이).

아카이브 분기(콜드): DynamoDB Stream(NEW_IMAGE) ▶ archive-transform Lambda ▶ Kinesis Firehose(Parquet, dt 파티션) ▶ S3 아카이브 ▶ Glue `nfm_dashboard.flows_archive` ▶ Athena 워크그룹 `nfm-dashboard` ▶ `/api/history` ▶ History 페이지.

이상 분기: EventBridge Scheduler(1분) ▶ Lambda `nfm-incidents-judge`(새 수집을 운영 홈의 규칙으로 판정) ▶ DynamoDB `nfm-incidents` ▶ `/api/incidents` ▶ `/incidents` 화면. 메시지는 SNS 토픽 `nfm-incidents`로 보내고 1차 분석은 Bedrock으로 만듭니다.

## 인프라

| 스택 | 목적 | 주요 리소스 |
|-------|---------|---------------|
| `NfmDash-Data` | 저장 + 수집 + 아카이브 | DynamoDB `nfm-dashboard-flows` / `nfm-dashboard-meta`(TTL, `flows` Stream `NEW_IMAGE`), Collector Lambda, EventBridge Scheduler(5분); 플로우 아카이브 파이프라인: `archive-transform` Lambda, Kinesis Firehose `nfm-dashboard-flow-archive`(Parquet), S3 `nfm-dashboard-flow-archive-<ACCOUNT_ID>`, Glue `nfm_dashboard.flows_archive`, Athena 워크그룹 `nfm-dashboard`(결과 `nfm-dashboard-athena-results-<ACCOUNT_ID>`) |
| `NfmDash-Onboarding` | `nfmMonitors`에 있는 클러스터의 NFM 롤아웃(ADR-023) | NFM Scope, 클러스터마다 모니터 하나와 `nfm-vpc-all`, 클러스터마다 EKS 애드온 `aws-network-flow-monitoring-agent`(Pod Identity), EC2용 SSM Distributor + State Manager Association |
| `NfmDash-AgentCore` | AI 도구 백엔드 | MCP 도구 Lambda 3개(network/nfm/ddb), AgentCore Gateway `nfm-gateway`(AWS_IAM/SigV4, 약 27개 도구; `setup-gateway.sh`가 별도 생성) |
| `NfmDash-App` | 진입점과 로그인 | CloudFront 배포판(별칭 `nfm.whchoi.net`), Cognito 사용자 풀, ECR(불변 태그). 이전 런타임인 공개 ALB 뒤의 ECS Fargate도 이 스택에 있으며, [전환 런북](runbooks/eks-cutover.md) 6단계에서 삭제할 때까지 되돌릴 때 쓰려고 사용자 요청 없이 계속 동작합니다 |
| `NfmDash-Eks` | 웹 애플리케이션 런타임 | `icn-vpc-01`의 내부 ALB와 대상 그룹, CloudFront VPC Origin, Pod Identity 역할(DynamoDB, CloudWatch, Bedrock, Athena/Glue/S3). Pod는 `k8s/nfm-dashboard.yaml`로 만들고 `TargetGroupBinding`으로 등록합니다 |
| `NfmDash-Decider` | 챗봇의 질문 분류 | 모델의 S3 복사본, ECR 저장소 `nfm-decider`, Pod 역할, CloudWatch 알람 1개. Pod와 `g6e.xlarge` 노드는 `k8s/decider.yaml`로 만듭니다([ADR-018](decisions/ADR-018-decider-on-its-own-gpu-node.md)) |
| `NfmDash-Incidents` | 이상 이력과 메시지 | DynamoDB `nfm-incidents`(400일 보관, 시점 복구, 스택을 지워도 남음), 전용 역할을 쓰는 Lambda `nfm-incidents-judge`, EventBridge Scheduler(1분), SNS `nfm-incidents`, CloudWatch 알람 2종([ADR-021](decisions/ADR-021-incident-judge.md)) |
| `NfmDash-Ops` | 알람 | CloudWatch 알람 3종 + SNS `nfm-dashboard-alarms` |
| `NfmDash-Dns` | DNS 가시성 | 모든 클러스터 VPC의 Route53 Resolver 쿼리 로깅 + CoreDNS log 플러그인(가역적) |

## 주요 설계 결정

- **DDB-핫 + Athena-콜드 2계층 스토리지** — DynamoDB는 *핫* 운영 스토어입니다: 5분마다의 버스티 쓰기, 키 기반 최근 윈도우 읽기, 한 자릿수 ms 지연, 7일 TTL, 완전 서버리스. S3 + Parquet + Athena 아카이브는 *콜드* 장기 분석 계층입니다: DynamoDB Stream(`NEW_IMAGE`)이 TTL 삭제 전에 모든 플로우 레코드를 변환 Lambda를 통해 Firehose(Parquet, `dt` 파티션)로 팬아웃하므로, 수주·수개월에 걸친 애드혹 히스토리를 핫 경로에 부담을 주지 않고 Athena(`/api/history`)로 쿼리할 수 있습니다. 계층을 분리하면 각각 자신의 접근 패턴과 비용 프로파일에 최적화된 상태를 유지합니다.
- **앱 내부 분석 렌즈(DB 집계 아님)** — 렌즈는 최근 플로우 윈도우에 대한 순수 함수이므로 DB는 단순 키-값 스토어로 유지되고, 한 자릿수 ms 읽기가 UI 반응성을 보장합니다. 시계열 차트는 CloudWatch 지표를 직접 읽습니다.
- **VPC Origin 뒤의 EKS Pod** — CloudFront가 `icn-vpc-01`의 내부 ALB에 연결하므로 애플리케이션에는 자체 공개 주소가 없습니다. ALB와 대상 그룹은 CDK가 관리하고 Kubernetes는 Pod IP만 등록합니다. `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md` 참고.
- **데이터로 정의한 시스템 구조** — `/system`은 노드, 선, 단계를 데이터 파일 하나에 정의하고 React가 SVG를 그립니다. 그래서 두 언어와 두 테마가 같은 정의를 씁니다. 상태는 기록하거나 측정한 값으로만 정합니다. `docs/decisions/ADR-013-system-map-as-data.md` 참고.
- **자리가 정해진 토폴로지** — 서버가 흐름을 카드 35개 정도로 묶고 이름만으로 자리를 계산하므로 구성이 같으면 그림도 같습니다. 대신 카드 끌기, 위치 저장, 묶는 단계 선택은 없앴습니다. `docs/decisions/ADR-014-fixed-topology-map.md`를 참고하세요.
- **데이터를 저장하지 않는 설치형 앱** — 매니페스트와 서비스 워커로 대시보드를 앱으로 설치할 수 있습니다. 워커는 연결이 없을 때의 안내 하나만 저장하고 화면과 응답은 저장하지 않습니다. 그래서 지난 값이 현재 값처럼 보이지 않고 로그아웃한 뒤에 읽을 수 있는 데이터도 남지 않습니다. `docs/decisions/ADR-015-pwa-stores-only-an-offline-notice.md`를 참고하십시오.
- **AI 챗봇의 답변보다 먼저 보여 주는 수치** — 질문 9종은 앱이 화면의 핸들러로 값을 계산해 바로 보여 주고 모델은 그 값을 설명합니다. 종류는 버튼이나 선택 항목인 분류기(`DECIDER_URL`)로 정하고 확실하지 않으면 모든 도구를 쓰는 답변으로 진행합니다. `docs/decisions/ADR-016-figures-before-the-answer.md`를 참고하십시오.
- **끝난 날짜를 아카이브에서 집계하는 리포트** — 리포트는 끝난 한국 날짜의 주, 월 또는 직접 고른 기간을 다루고 바로 앞의 같은 길이 기간과 하루 평균으로 비교합니다. Athena는 합계만 구합니다. 조치 항목은 모델이 아니라 코드에 있는 네 규칙으로 찾습니다. 화면, PDF, Markdown, CSV는 같은 문장과 표로 만듭니다. `docs/decisions/ADR-017-reports-from-the-archive.md`를 참고하십시오.
- **전용 GPU 노드의 Decider** — 클러스터의 다른 작업이 쓸 수 없는 On-Demand `g6e.xlarge` 한 대에서 Pod 하나가 동작합니다. 모델과 이미지는 자체 복사본을 씁니다. replica가 하나이므로 노드를 교체하는 동안 챗봇은 모든 도구를 쓰는 답변으로 진행합니다. `docs/decisions/ADR-018-decider-on-its-own-gpu-node.md`를 참고하십시오.
- **모든 메뉴의 AI 분석** — 화면 제목 옆의 버튼 하나가 그 화면의 필터와 함께 완성된 질문을 보냅니다. 새로 만든 화면 종류는 Decider에 알려 주지 않습니다. Decider의 열 가지 종류는 정확도를 측정한 것이기 때문입니다. `docs/decisions/ADR-019-ai-analysis-from-every-menu.md`를 참고하십시오.
- **프롬프트 캐시와 답변마다 남기는 사용량** — 도구를 쓰는 답변에서는 도구 목록 뒤와 최근 두 요청의 끝에 캐시 지점을 표시합니다. 그래서 모델을 호출할 때마다 바로 앞의 호출이 쓴 캐시를 읽습니다. 답변마다 토큰 수를 `ai_usage`로 기록하고 질문과 답변은 남기지 않습니다. `docs/decisions/ADR-020-prompt-cache-and-usage-log.md`를 참고하십시오.
- **별도 Lambda가 판정하는 이상** — Lambda가 새 수집마다 운영 홈의 함수로 판정하므로 화면과 메시지의 판정이 같습니다. 측정값을 문제 단위로 묶어 저장한 뒤에 메시지를 보내고, 판정이나 수집이 멈추면 알람이 울립니다. 수집기와 Pod는 이 Lambda 없이도 동작합니다. `docs/decisions/ADR-021-incident-judge.md`를 참고하십시오.
- **메모리에 보관하는 플로우 구간** — 모든 윈도우를 Pod가 메모리에 보관하고 미리 읽는 5분 버킷과 시간 합계로 만듭니다. 그래서 새 수집이 있어도 새 구간만 읽습니다. 구간이 확정되는 시점은 수집기의 동작으로 정합니다. `docs/decisions/ADR-022-flow-parts-in-memory.md`를 참고하십시오.
- **모니터로 정하는 플로우의 클러스터** — 모니터와 클러스터의 목록은 `infra/cdk.json`의 `nfmMonitors` 하나입니다. 클러스터가 둘 이상이면 Pod와 서비스 이름 끝에 `@<cluster>`가 붙습니다. 데이터가 없는 클러스터는 정상이라고 하지 않습니다. `docs/decisions/ADR-023-clusters-from-the-monitor.md`를 참고하십시오.
- **클러스터마다 로그 하나로 세는 DNS** — 클러스터의 DNS 쿼리는 VPC의 Route 53 Resolver 로그로 세고 CoreDNS 로그가 있으면 그 로그로만 셉니다. 조회가 하나라도 실패하면 저장하지 않고 이전 값과 그 시각을 유지합니다. `docs/decisions/ADR-024-dns-per-cluster-from-the-resolver-log.md`를 참고하십시오.
- **대상마다 하나인 판정** — 서비스, Pod, 주소, 또는 모든 주소를 합친 인스턴스를 한 대상으로 봅니다. 운영 홈, 이상 징후, 알림, 메시지가 같은 함수를 쓰므로 같은 값의 판정이 서로 다를 수 없습니다. `docs/decisions/ADR-025-one-judgement-per-target.md`를 참고하십시오.
- **앱에서 SigV4 게이트웨이 호출(AgentCore Runtime 아님)** — Next.js `/api/ai`가 AgentCore MCP 게이트웨이를 SigV4로 직접 호출하여 런타임 홉을 줄이면서 IAM 범위 접근을 유지합니다.
- **5분 수집 주기** — NFM 집계 그리드에 맞추고, 쿼리 볼륨(동시성 ≤ 5)과 비용을 제한하면서 대시보드를 준실시간으로 유지합니다.
- **NFM 11범주 Workload Insights** — 라이브 NFM API는 11개 `destinationCategory` 값(INTERNET, AWS_SERVICE, TRANSIT_GATEWAY, LOCAL_ZONE 포함)을 받으며, 수집기가 매 주기 11종을 모두 쿼리하여 `/workload`가 전체 흐름 분류를 반영합니다.
- **커밋별 불변 ECR 이미지 태그** — 각 커밋이 새 태그이며, 배포가 SHA를 고정하므로 Pod 재시작이 이미지를 바꾸지 않고 롤백은 이전 태그 재배포로 처리됩니다.
- **1.0 이전(0.x) 버전 체계** — 프로젝트가 아직 정식 릴리스 이전임을 나타내기 위해 버전을 1.x에서 0.x로 다시 매겼습니다. `APP_VERSION`(`app/src/lib/version.ts`)과 `app/package.json`은 항상 같은 버전입니다.
- **임시 인증 비활성화 토글(가역적, env 전용)** — Cognito 세션 게이트는 코드 경로에서 제거하는 대신 `authDisabled` CDK 컨텍스트 / `AUTH_DISABLED=1` 태스크 env로 건너뛸 수 있으며, 토글 여부와 무관하게 `x-origin-verify` 경계는 항상 유지됩니다. `docs/decisions/ADR-005-temporary-auth-disable-toggle.md` 참고.

## 운영

| 런북 | 쓰는 때 |
|---|---|
| [deploy](runbooks/deploy.md) | 앱과 스택의 빌드, 배포, 롤백 |
| [onboarding](runbooks/onboarding.md) | 클러스터나 모니터 추가 |
| [eks-cutover](runbooks/eks-cutover.md) | ECS에서 Pod로 옮긴 절차, 되돌리기, 남은 단계 |
| [incident-response](runbooks/incident-response.md) | 대시보드 자체의 알람이나 열리지 않는 화면 |
| [incidents](runbooks/incidents.md) | 판정 Lambda와 메시지, 알람 |
| [decider](runbooks/decider.md) | 챗봇 GPU 노드의 생성, 일시 중지, 삭제 |
| [flow-archive-ops](runbooks/flow-archive-ops.md) | 아카이브의 Firehose, S3, Glue, Athena |
| [ai-usage](runbooks/ai-usage.md) | AI 답변의 토큰 수와 비용 |

라이브 좌표·알람·수집 주기는 `README.md`(운영 섹션)에 문서화되어 있으며 `/agents` 페이지에 표시됩니다.
