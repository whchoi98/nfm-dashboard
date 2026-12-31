# API / API 구성 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
The API layer is a set of Next.js App Router route handlers under `app/src/app/api/` — 40 `route.ts` files serving dashboard data, analytics, incidents, auth, health, the SSE AI chat, and the Athena-backed flow archive query. All routes except `/api/health` and `/api/auth/*` are gated by `app/src/middleware.ts`.

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| AI chat (SSE) | `app/src/app/api/ai/route.ts` | Bedrock Converse streaming + MCP tool loop, the figures of the pages before the answer; SSE events, `maxDuration = 300` |
| Auth flow | `app/src/app/api/auth/{login,callback,logout}/route.ts` | Cognito Hosted UI + PKCE session flow |
| Flow data | `app/src/app/api/{flows,topology,paths,workload}/route.ts` | DynamoDB-backed dashboard data via `app/src/lib/ddb.ts` |
| Analytics | `app/src/app/api/analytics/{latency,reliability,cost,dns,dependencies,efficiency,scorecard,movers}/route.ts` | Aggregations via `app/src/lib/analytics/*`; the `dns` route also returns per-source stats (`bySource`: CoreDNS vs Route53 Resolver) for the resolver-compare panel (G3); `movers?named=1` drops `unknown` keys before ranking and, with `namespace`, keeps only that namespace's keys; the operations home reads it for its service changes; `movers` and `/api/anomalies` answer `insufficientPrior: true` at any range when either window holds less than 80% of its parts (up to 36 buckets the current window may always lack one bucket) (`anomalies` still lists threshold rows up to 36 buckets); the `dns` route returns `cycleTs`, the cycle that stored the aggregate (null when none) |
| Namespace map | `app/src/app/api/topology/map/route.ts` | `TopologyMap` (`?buckets=&namespace=&category=`): `windowSeconds`, `cards` (workload per cluster and namespace, EC2 nodes per AZ, and S3, DynamoDB, other VPCs, other regions, unnamed addresses and unclassified; each with traffic to other cards, traffic inside and up to 50 members) and `links` (bytes, retransmissions, timeouts, categories, up to 5 ports and `topEdge` for the path page), built by `app/src/lib/topology-map/build.ts`; the cluster comes from `MONITORS`; `namespace` keeps its cards and their direct peers; no status, the browser judges it |
| Range KPIs | `app/src/app/api/kpis/route.ts` | CloudWatch KPIs, NHI, traffic trend per monitor, collection status and agent coverage for `?buckets=` (default 12); above 3h the points are hourly, DataTransferred is the mean per 5 minutes and the hour in progress is left out of the trends; `metricsAvailable: false` with null values when CloudWatch cannot be read; reads no flows |
| Operations home | `app/src/app/api/home/route.ts` | Per-role summary, rankings and error-rate series from the flows window (`?view=infra\|network\|kubernetes&buckets=&namespace=&category=`, unknown view falls back to network) via `app/src/lib/analytics/entity-ranking.ts`; above 3h the trends are hourly and omit the hour in progress |
| Needs attention | `app/src/app/api/attention/route.ts` | `{ items, observed, compared }` (`observed`: the last hour holds data; `compared`: both hours hold at least 80% of their parts (the last hour may always lack one bucket), else only threshold signals are listed): entities over a threshold, spiking, meeting composite conditions (each only with at least 10 MB transferred in one of the two hours) or no longer observed, via `app/src/lib/analytics/attention.ts`; always the last 12 buckets against the 12 before; `?retrans=&timeout=&sigma=` with the `/api/anomalies` defaults; codes and numbers only; ignores namespace and category |
| Monitors | `app/src/app/api/monitors/route.ts`, `app/src/app/api/monitors/[name]/route.ts` | NFM monitor list/detail (CloudWatch) |
| Ops & diagnostics | `app/src/app/api/{health,insights,diagnose,agents}/route.ts`, `app/src/app/api/nfm/refresh/route.ts` | Healthcheck, workload insights, diagnose context, agent/coverage status, manual refresh |
| Collection status | `app/src/app/api/status/route.ts` | Last collection cycle for the Topbar: `{ cycleTs, stats, ageSeconds }` (all null before the first cycle); `ageSeconds` comes from the server clock; never cached |
| Release notes | `app/src/app/api/releases/route.ts` | `{ en, ko }`, each a list of `{ version, date, intro, changes: [{ kind, text }] }` from `CHANGELOG.md`, newest first; made during the build |
| System map | `app/src/app/api/system/route.ts`, `app/src/app/api/system/trace/route.ts` | `/api/system`: last collection with its age (`null` when the record is dated more than 60 s ahead), the last 24 collections and four CloudWatch metrics of the archive over 15 minutes (`app/src/lib/archive-metrics.ts`, kept 60 s, `null` when they could not be read), and `judge`: the last judged collection, whether messages are sent, since when one waits and when the last one went out (`null` when the table could not be read). `/api/system/trace`: runs three reads of the operations home once, side by side, and returns `serverMs` plus one result each for `record` (the collection record, never cached), `flows` and `cloudwatch`: `ok`, `ms` and, for the last two, `cached`. `flows.ms` includes the check for a new collection, which can read the record itself; a failed read is `ok: false`; `no-store` |
| Incidents | `app/src/app/api/incidents/route.ts`, `app/src/app/api/incidents/[id]/route.ts` | `GET /api/incidents?state=&from=&to=&namespace=` returns `{ items, judge }`: the incidents that overlap the period (default the last 7 days, at most 400), newest first, without figures and analysis. `state=open` returns those that are active or stopped, whatever the period. `GET /api/incidents/<id>` returns `{ incident, owner, events, known }`. `PATCH /api/incidents/<id>` takes `{ action: 'take' \| 'release' \| 'note' \| 'known' \| 'unknown', text?, until? }` in the name of the session and returns the incident as it is afterwards. A note has at most 1,000 characters, `until` lies at most 30 days ahead. Errors: 400 (`state`, `period`, `action`, `note`, `until`, `body`), 401 without a session, 403 when `Origin` is not the dashboard, 404, 409 when somebody else wrote at the same time, 415 without JSON. Never cached |
| New menus (Phase 8) | `app/src/app/api/{alerts,search,anomalies,cost-explorer,network}/route.ts` | Alerts (CloudWatch alarms + derived event feed + G5 composite-condition view via `app/src/lib/analytics/composite-conditions.ts`; `unavailable` names the CloudWatch sources that could not be read, `'alarms'` or `'metrics'`; with `compared: false` (the two windows cannot be compared) `composite` is empty and the feed has no spike events; an event names its entity in `label` and its numbers in `measured` (`{ key, params }`, an i18n key), a composite row lists its `conditions` as `'retrans'` or `'volumeDrop'`, and the page words them), unified entity search, baseline anomaly detection, cost explorer, network (source→dest matrix gains a `port` dest-scope — G1 port/service traffic mix) |
| Flow history (Phase 13) | `app/src/app/api/history/route.ts` | Athena query over the S3/Parquet flow archive (`nfm_dashboard.flows_archive`) via `app/src/lib/athena.ts`; `?from=&to=&monitor=&namespace=&metric=&limit=`, defaults to the last 7 days, injection-safe SQL builder (`buildHistorySql`) |

### 3. Key Decisions
- Flow windows count a flow once although two overlapping monitors report it (`app/src/lib/count-once.ts`). Tables per monitor (`cost-explorer` `byMonitor`, `analytics/scorecard`, `network` with `src=monitor` or `dst=monitor`) list every report, so their rows can add up to more than the total. `/api/flows` returns the stored rows, one per monitor.
- `GET /api/reports/period?type=week|month|custom&from=&to=&ns=` returns the operations report (`PeriodReport` in `app/src/lib/report/types.ts`): `period`, `coverage`, `daily`, `namespaces`, `pairs`, `actions`, `cloudwatch`. Days are Korean dates. Without `from` it is the last closed week or month, and `to` counts for `custom` only. 400 `{ error }` with `format` (not a date or an unknown type), `start` (a week starts on Monday, a month on the first), `length` (more than 31 days), `open` (not finished yet), `archive` (before 2026-07-12) or `namespace`. A part that could not be read is `null` in a 200 answer, and `cloudwatch` is `"scoped"` with `ns`. Finished reports stay in memory (up to 40), incomplete ones do not (ADR-017).
- The 11 pure flow-lens routes (analytics cost/dependencies/efficiency/latency/movers, home, attention, anomalies, network, cost-explorer, topology/map) wrap their compute in `cachedLens(lensCacheKey(route, req.url), …)` — responses are cached in-process until the collector writes a new cycle or the 5-min grid rolls, and shared across users (ADR-007). Routes mixing CloudWatch alarms/metrics or user-specific data (reliability, scorecard, alerts, kpis, search, system) are never response-cached, and neither is `system/trace`, which measures its own reads.
- Interactive lens ranges cover 15m–7d: `parseLensParams` clamps `?buckets` to [1, 2016]; requests over 36 buckets (>3h) are hour-quantized — served from closed-hour HFLOW rollups plus a live 5-minute tail instead of a raw fan-out (ADR-009, superseding ADR-008's 24h cap). Beyond-7-day / arbitrary-date-range analysis is served by the Athena-backed `/api/history`.

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/app/api/ai/route.ts` — SSE stream with 15s keepalive `status` events; other stages: `connecting`, `fallback`, `deciding` (the Decider is asked), `figures` (values are computed), `tool:<name>`, `analyzing` (the model reads tool results, or answers without tools); `tools_ready` and `tool_end` report the tool list and the end of each tool and `decision` and `figures` the kind of the question and its values, and `done.form` the form of the answer (fields and the optional body fields `view`, `hint`, `detail` in [Agent and LLM](agent-llm.md)); an aborted request ends the work, with no new model or tool call; language pick order: body `lang` → `Accept-Language` → `'ko'`
- `app/src/lib/sse.ts` — `sseEvent()` helper used by streaming routes
- `app/src/middleware.ts` — public paths (`/login`, `/api/health`, `/api/auth/*`) and origin-verify enforcement for everything else

### 5. Cross-references
<!-- TODO -->
- Related modules: `app/src/app/api/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- Related ADRs:
- Related runbooks:

<a id="korean"></a>
## 한국어

### 1. 개요
API 계층은 `app/src/app/api/` 아래 Next.js App Router route handler 모음이다 — 40개의 `route.ts`가 대시보드 데이터, 분석, 이상 이력, 인증, 헬스체크, SSE AI 채팅, Athena 기반 flow 아카이브 조회를 제공한다. `/api/health`와 `/api/auth/*`를 제외한 모든 라우트는 `app/src/middleware.ts`가 보호한다.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| AI 채팅(SSE) | `app/src/app/api/ai/route.ts` | Bedrock Converse 스트리밍 + MCP 툴 루프, 답변보다 먼저 보내는 화면의 수치; SSE 이벤트, `maxDuration = 300` |
| 인증 플로우 | `app/src/app/api/auth/{login,callback,logout}/route.ts` | Cognito Hosted UI + PKCE 세션 플로우 |
| Flow 데이터 | `app/src/app/api/{flows,topology,paths,workload}/route.ts` | `app/src/lib/ddb.ts` 기반 DynamoDB 대시보드 데이터 |
| 분석 | `app/src/app/api/analytics/{latency,reliability,cost,dns,dependencies,efficiency,scorecard,movers}/route.ts` | `app/src/lib/analytics/*` 기반 집계; `dns` 라우트는 resolver 비교 패널(G3)을 위해 소스별 통계(`bySource`: CoreDNS vs Route53 Resolver)도 반환; `movers?named=1`은 순위를 매기기 전에 `unknown` 키를 빼고, `namespace`가 있으면 그 네임스페이스의 키만 남김; 운영 홈의 서비스별 증감이 이 응답을 씀; `movers`와 `/api/anomalies`는 어느 기간이든 두 창 중 하나가 구간의 80% 미만이면(36 bucket까지의 최근 창은 bucket 하나가 없어도 됨) `insufficientPrior: true`를 반환(`anomalies`는 36 bucket까지 임계값 행을 남김); `dns`는 집계를 저장한 주기 `cycleTs`를 반환(없으면 null) |
| 네임스페이스 지도 | `app/src/app/api/topology/map/route.ts` | `TopologyMap`(`?buckets=&namespace=&category=`): `windowSeconds`, `cards`(클러스터와 네임스페이스별 워크로드, AZ별 EC2 노드, S3, DynamoDB, 다른 VPC, 다른 리전, 이름 없는 IP, 분류되지 않음; 카드마다 다른 카드와의 통신, 내부 통신, 구성원 50개까지)와 `links`(전송량, 재전송, 타임아웃, 범주, 포트 5개까지, 경로 화면에 쓰는 `topEdge`). `app/src/lib/topology-map/build.ts`가 만듭니다. 클러스터는 `MONITORS`에서 정하고, `namespace`를 고르면 그 카드와 직접 통신하는 상대만 남깁니다. 상태는 브라우저에서 판정합니다 |
| 기간별 KPI | `app/src/app/api/kpis/route.ts` | `?buckets=`(기본 12) 기간의 CloudWatch KPI, NHI, 모니터별 트래픽 추이, 수집 상태, 에이전트 커버리지. 3시간을 넘으면 1시간 단위로 조회하고 DataTransferred는 5분 평균으로 바꾸며 추이에서 진행 중인 시간은 뺍니다. CloudWatch를 읽지 못하면 `metricsAvailable: false`와 null 값을 반환합니다. 흐름 데이터는 읽지 않습니다 |
| 운영 홈 | `app/src/app/api/home/route.ts` | 흐름 데이터로 계산한 관점별 요약, 순위, 오류율 추이(`?view=infra\|network\|kubernetes&buckets=&namespace=&category=`, 잘못된 view는 network로 처리). `app/src/lib/analytics/entity-ranking.ts` 사용. 3시간을 넘으면 추이를 1시간 단위로 묶고 진행 중인 시간은 뺍니다 |
| 확인할 것 | `app/src/app/api/attention/route.ts` | `{ items, observed, compared }`(`observed`: 최근 1시간에 데이터가 있음, `compared`: 두 시간 모두 구간의 80% 이상(최근 1시간은 bucket 하나가 없어도 됨)이며 아니면 임계값 신호만): 임계값 초과, 급증, 복합 조건(셋 모두 두 시간 중 한 시간이라도 10 MB 이상 전송한 대상만), 미관측 대상. `app/src/lib/analytics/attention.ts` 사용. 항상 최근 12개 버킷을 그 앞 12개와 비교; `?retrans=&timeout=&sigma=`의 기본값은 `/api/anomalies`와 같음; 코드와 숫자만 반환; namespace와 category는 적용하지 않음 |
| 모니터 | `app/src/app/api/monitors/route.ts`, `app/src/app/api/monitors/[name]/route.ts` | NFM 모니터 목록/상세(CloudWatch) |
| 운영·진단 | `app/src/app/api/{health,insights,diagnose,agents}/route.ts`, `app/src/app/api/nfm/refresh/route.ts` | 헬스체크, workload insights, 진단 컨텍스트, 에이전트/커버리지 상태, 수동 갱신 |
| 수집 상태 | `app/src/app/api/status/route.ts` | 상단 막대용 마지막 수집 주기: `{ cycleTs, stats, ageSeconds }`(첫 수집 전에는 모두 null); `ageSeconds`는 서버 시계로 계산; 캐시하지 않음 |
| 릴리스 정보 | `app/src/app/api/releases/route.ts` | `{ en, ko }`. 각각 `CHANGELOG.md`의 `{ version, date, intro, changes: [{ kind, text }] }` 목록이며 최신 버전이 먼저; 빌드할 때 생성 |
| 시스템 구조 | `app/src/app/api/system/route.ts`, `app/src/app/api/system/trace/route.ts` | `/api/system`: 마지막 수집과 지난 시간(기록의 시각이 60초보다 더 미래이면 `null`), 최근 수집 24건, 최근 15분의 보관 단계 CloudWatch 지표 네 개(`app/src/lib/archive-metrics.ts`, 60초 동안 재사용, 읽지 못하면 `null`), `judge`(마지막으로 판정한 수집, 메시지를 보내는지, 기다리는 메시지가 언제 생겼는지, 마지막으로 보낸 시각. 테이블을 읽지 못하면 `null`). `/api/system/trace`: 운영 홈의 조회 세 개를 동시에 한 번 실행해 `serverMs`와 `record`(수집 기록, 캐시하지 않음), `flows`, `cloudwatch`의 결과를 반환. 결과마다 `ok`와 `ms`가 있고 뒤의 둘에는 `cached`도 있음. `flows.ms`에는 새 수집이 있는지 확인하는 시간도 포함되며 이때 수집 기록을 읽기도 함. 실패한 조회는 `ok: false`이며 `no-store` |
| 이상 이력 | `app/src/app/api/incidents/route.ts`, `app/src/app/api/incidents/[id]/route.ts` | `GET /api/incidents?state=&from=&to=&namespace=`은 `{ items, judge }`를 반환. 기간(기본 최근 7일, 최대 400일)과 겹치는 이상을 최신순으로 반환하며 수치와 분석은 제외. `state=open`은 기간과 관계없이 진행 중이거나 멈춘 이상을 반환. `GET /api/incidents/<id>`는 `{ incident, owner, events, known }`을 반환. `PATCH /api/incidents/<id>`는 `{ action: 'take' \| 'release' \| 'note' \| 'known' \| 'unknown', text?, until? }`를 로그인한 사용자의 이름으로 처리하고 바뀐 이상을 반환. 메모는 1,000자까지, `until`은 30일 뒤까지. 오류: 400(`state`, `period`, `action`, `note`, `until`, `body`), 401(세션 없음), 403(`Origin`이 대시보드가 아님), 404, 409(다른 사용자가 동시에 저장), 415(JSON이 아님). 캐시하지 않음 |
| 신규 메뉴 (Phase 8) | `app/src/app/api/{alerts,search,anomalies,cost-explorer,network}/route.ts` | 알림(CloudWatch 알람 + 파생 이벤트 피드 + `app/src/lib/analytics/composite-conditions.ts` 기반 G5 복합 조건 뷰; `unavailable`은 읽지 못한 CloudWatch 소스 `'alarms'`, `'metrics'`; 두 창을 비교할 수 없으면 `compared: false`이며 `composite`는 비고 이벤트 피드에 급증이 없음; 이벤트는 대상 이름을 `label`에, 수치를 `measured`(`{ key, params }`, i18n 키)에 담고 복합 조건 행은 `conditions`에 `'retrans'`, `'volumeDrop'`을 반환하며 문장은 화면이 만듦), 통합 엔티티 검색, baseline 이상 탐지, 비용 탐색, network(source→dest 매트릭스에 `port` 목적지 스코프 추가 — G1 포트/서비스 트래픽 믹스) |
| Flow 히스토리 (Phase 13) | `app/src/app/api/history/route.ts` | `app/src/lib/athena.ts`를 통해 S3/Parquet flow 아카이브(`nfm_dashboard.flows_archive`)를 Athena로 조회; `?from=&to=&monitor=&namespace=&metric=&limit=`, 기본값은 최근 7일, SQL 인젝션 방어 빌더(`buildHistorySql`) |

### 3. 주요 결정
- 흐름 창은 겹치는 두 모니터가 보고한 흐름을 한 번만 셉니다(`app/src/lib/count-once.ts`). 모니터별 표(`cost-explorer`의 `byMonitor`, `analytics/scorecard`, `src=monitor`나 `dst=monitor`인 `network`)는 모든 보고를 나열하므로 행의 합이 전체보다 클 수 있습니다. `/api/flows`는 저장된 행을 모니터마다 반환합니다.
- `GET /api/reports/period?type=week|month|custom&from=&to=&ns=`는 운영 리포트(`app/src/lib/report/types.ts`의 `PeriodReport`)를 반환합니다. 항목은 `period`, `coverage`, `daily`, `namespaces`, `pairs`, `actions`, `cloudwatch`이고 날짜는 한국 날짜입니다. `from`이 없으면 가장 최근에 끝난 주나 달이며 `to`는 `custom`에서만 씁니다. 400 `{ error }`의 값은 `format`(날짜가 아니거나 모르는 종류), `start`(주는 월요일, 달은 1일에 시작), `length`(31일 초과), `open`(아직 끝나지 않음), `archive`(2026-07-12 이전), `namespace`입니다. 읽지 못한 부분은 200 응답에서 `null`이고 `ns`가 있으면 `cloudwatch`는 `"scoped"`입니다. 완성한 리포트는 메모리에 40개까지 두고 빠진 부분이 있는 리포트는 두지 않습니다(ADR-017).
- 순수 flow-lens 라우트 11개(analytics cost/dependencies/efficiency/latency/movers, home, attention, anomalies, network, cost-explorer, topology/map)는 계산을 `cachedLens(lensCacheKey(route, req.url), …)`로 감쌉니다 — 응답은 수집기가 새 사이클을 기록하거나 5분 그리드가 넘어갈 때까지 인프로세스에 캐시되며 사용자 간 공유됩니다(ADR-007). CloudWatch 알람/메트릭 또는 사용자별 데이터가 섞인 라우트(reliability, scorecard, alerts, kpis, search, system)는 응답 캐시 대상에서 제외합니다. 자기 조회의 시간을 재는 `system/trace`도 캐시하지 않습니다.
- 인터랙티브 lens 범위는 15m–7d: `parseLensParams`가 `?buckets`를 [1, 2016]으로 클램프; 36버킷(3시간) 초과 요청은 시간 단위로 양자화되어 — 원시 fan-out 대신 마감된 시간 HFLOW rollup + 실시간 5분 tail로 서빙됩니다(ADR-009, ADR-008의 24h 상한을 대체). 7일 초과/임의 날짜 범위 분석은 Athena 기반 `/api/history`가 담당합니다.

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/app/api/ai/route.ts` — 15초 keepalive `status` 이벤트를 포함한 SSE 스트림; 그 밖의 단계: `connecting`, `fallback`, `deciding`(Decider에 묻는 중), `figures`(수치를 계산하는 중), `tool:<name>`, `analyzing`(모델이 도구 결과를 읽거나 도구 없이 답하는 중); `tools_ready`와 `tool_end`는 도구 목록의 준비와 각 도구의 종료를, `decision`과 `figures`는 질문의 종류와 그 수치를, `done.form`은 답변 형식을 알림(필드와 선택 body 필드 `view`, `hint`, `detail`은 [Agent와 LLM](agent-llm.md) 참고); 요청이 중단되면 작업을 끝내고 모델이나 도구를 새로 호출하지 않음; 언어 결정 순서: body `lang` → `Accept-Language` → `'ko'`
- `app/src/lib/sse.ts` — 스트리밍 라우트가 쓰는 `sseEvent()` 헬퍼
- `app/src/middleware.ts` — 공개 경로(`/login`, `/api/health`, `/api/auth/*`)와 그 외 전 경로의 origin-verify 강제

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/src/app/api/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- 관련 ADR:
- 관련 런북:
