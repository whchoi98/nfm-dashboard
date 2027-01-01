# Data / 데이터 구성 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
The collector Lambda queries CloudWatch Network Flow Monitor every 5 minutes and writes flow edges, topology snapshots, DNS aggregates, and cycle metadata to two DynamoDB tables (`nfm-dashboard-flows`, `nfm-dashboard-meta`); the app reads them back on a shared 5-minute bucket grid, plus live CloudWatch metrics.

**Flow archive (Phase 13-②):** every flow write is captured before the 7-day DynamoDB TTL deletes it. A DynamoDB Stream (`NEW_IMAGE`) on `nfm-dashboard-flows` triggers the `nfm-dashboard-archive-transform` Lambda (`collector/src/archive-transform.ts`), which unmarshalls each edge, flattens `a_*`/`b_*` endpoints, serializes `traversed_constructs`, derives `dt = bucket[0:10]`, and `PutRecordBatch`es flat JSON to Firehose `nfm-dashboard-flow-archive`. Firehose converts to Parquet (via the Glue schema), dynamic-partitions by `dt`, and writes `s3://nfm-dashboard-flow-archive-<ACCOUNT_ID>/flows/dt=YYYY-MM-DD/`. A Glue database `nfm_dashboard` + external table `flows_archive` (partition projection on `dt`, no crawler) catalogs it; the Athena workgroup `nfm-dashboard` (results → `nfm-dashboard-athena-results-<ACCOUNT_ID>`, 2 GB per-query scan cap) queries it. The `flows_archive` columns MUST match the transform Lambda's `FlatFlowRow` exactly (minus `dt`) or Firehose silently routes records to the `errors/` prefix.

**Incidents (ADR-021):** the table `nfm-incidents` keeps problems for 400 days after their last change. The judge and people write different rows, and no role can delete.

| `pk`, `sk` | Written by | Content |
|---|---|---|
| `INC#<id>`, `info` | Judge | State, start and last time, targets, kinds, highest rates, figures of the start, first analysis |
| `INC#<id>`, `people` | People | Owner |
| `INC#<id>`, `EV#<time>#<kind>[#<seq>]` | Judge, and people for notes | One line of the timeline with the time it was sent or the reason why not |
| `KNOWN`, `<target>#<kind>` | People | A known problem and its last day |
| `STATE`, `judge` | Judge | Last judged collection, which incident a target belongs to, open incidents, waiting messages, a revision that every write has as its condition |

The index `byMonth` (`month` = `MONTH#<yyyy-mm>`, `start`) serves the lists.

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| Dashboard read path | `app/src/lib/ddb.ts` | DynamoDB reads (topology snapshot, flow buckets); `recentBuckets()` 5-min grid keys; 512-socket keep-alive agent + version-aligned in-process cache (valid per collector cycle + 5-min grid) incl. the `cachedLens` lens-response cache (ADR-007); below it `flow-parts.ts` keeps every bucket and hour of the windows in memory and `readAhead` reads them before anybody asks (ADR-022); `windowPlan`/`windowPairPlan` route windows >36 buckets (>3h) to HFLOW rollups (ADR-009), read by at most 4 queries at a time per pod and without the network path unless the caller needs it (`{ paths: false }`) |
| Hourly rollup rows | `collector/src/rollup.ts` + `collector/src/rollup-store.ts` | Hour-grain `HFLOW#<hour>#<monitor>` rows written by the collector's hour-close step after each closed hour (marker `HROLL#done` in meta), read by `windowPlan` for windows >3h |
| Collector write path | `collector/src/storage.ts` | `writeCycle` / `buildTopology`: persists edges, snapshots, cycle stats |
| Collector entry | `collector/src/handler.ts` | Lambda handler: NFM query matrix, workload insights, DNS collection, hourly rollup per cycle |
| NFM queries | `collector/src/nfm-query.ts` | `runQueryMatrix` — top-contributor queries per metric |
| CloudWatch metrics | `app/src/lib/cw-metrics.ts` | Monitor metrics reads (`listMonitorNames`, series) |
| Archive metrics | `app/src/lib/archive-metrics.ts` | CloudWatch metrics of the transform Lambda and Firehose for the system map, over 15 minutes, kept 60 s |
| Incidents | `app/src/lib/incidents/store.ts` | The only reader and writer of `nfm-incidents`, used by the judge and the API |
| Archive transform | `collector/src/archive-transform.ts` | DDB Stream (`NEW_IMAGE`) → `flattenFlowImage` (→ `FlatFlowRow`) → Firehose `PutRecordBatch` |
| Data stack | `infra/lib/data-stack.ts` | `NfmDash-Data`: DynamoDB tables + collector Lambda + schedule + flow-archive pipeline (Streams + S3×2 + Glue db/table + Athena WG + Firehose + transform Lambda) |

### 3. Key Decisions
- **A flow counts once, whichever monitors report it.** `nfm-vpc-all` also sees the traffic of the `nfm-eks-*` monitors, and both rows of a flow carry the same value. The rows stay apart in DynamoDB and in the archive (the key has the monitor). `getFlowsWindow` and `getFlowsWindowPair` return one row per bucket, metric, category and `edgeHash` (`app/src/lib/count-once.ts`, the largest value under the name of the cluster monitor). With several clusters, the two reports of a flow between two of them have different hashes and are joined by their addresses, and a Pod that only the VPC monitor saw gets the cluster it has elsewhere in the window (`knownClusters`); a table per monitor (cost by monitor, scorecard, network by monitor) and the search, which lists monitor names, read `{ everyMonitor: true }`. `buildTopology` takes the largest report per category. The fleet KPIs add the monitors of the configuration only, and leave a cluster monitor out when its entry names a containing monitor with a value at least as large (`metricsOf` and `MonitorConfig.within` in `app/src/lib/monitors.ts`, ADR-023). `/api/flows` and `/api/history` list the stored rows, one per monitor.
- **The cluster of a flow is the cluster of its monitor** (ADR-023). `MONITORS` has one entry `name=cluster=containing monitor` each, the last two parts optional; the source is `nfmMonitors` in `infra/cdk.json`. From two clusters on, every name of a Pod or service that leaves `getFlowsWindow` ends with `@<cluster>` (`app/src/lib/cluster-name.ts`), so equal names stay apart in every lens. Stored rows, namespaces and instance IDs carry no cluster. With `{ cluster }` only the monitors of that cluster are read, and names stay plain. What only a VPC monitor reports has no cluster. The topology snapshot and the search keep the stored names.
- **A window ends with the last finished collection, not with the clock** (`windowEnd` in `app/src/lib/ddb.ts`). A collection finishes about 2 minutes after its 5-minute boundary, and until then the newest bucket is empty or half written. When the collector is more than 15 minutes behind, the window follows the clock again, so that the gap is seen.
- **Sums of the archive and of the hourly rollups differ slightly.** A rollup keeps the 200 largest flows per monitor, metric, category and hour, and the archive keeps every row the collector wrote. Measured on 2026-12-31 over 167 closed hours: bytes were equal in 81 hours and up to 0.05% smaller in the rollups in 86, together 0.007%. The archive has a few rows twice (0.05% of the rows of a week, when a collection wrote a bucket again); the largest value per bucket, metric, category and `edge_hash` is right for them too, a plain sum is not.
- **The report adds up closed Korean days from the archive** (`app/src/lib/report/sql.ts`, ADR-017). A bucket from 15:00 UTC on belongs to the next Korean day, so a query names the UTC partitions around the period and then the exact buckets.
- **The archive keeps its small files (288 a day).** Merging them into one file a day was measured on 2026-12-31 with copies of 60 days. It lowered what Athena reads (375 MB to 62 MB for one query of a four-week report) but the longest query of the report took 7.3 to 9.1 s instead of 4.6 to 4.9 s. A similar query was as slow with eight files a day, and the history took about the same time. An engine that reads local files (DuckDB) gains from merged files, Athena does not.

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/lib/ddb.ts` — `recentBuckets()` doc comment: the bucket formula `Math.floor(t/300000)*300000 → ISO (no ms)` MUST match the collector exactly; meta key example `pk: 'TOPO#latest', sk: 'snapshot'`
- `collector/src/handler.ts` — same bucket formula; query window `now-7min → now-2min`; monitor→cluster map from `MONITORS` env. `COVERAGE#latest.eksClusters` holds the running nodes per cluster (from the tag `kubernetes.io/cluster/<name>`), and `DNS#latest` has one item per cluster (`sk` is its name, TTL 7 days) and `all`, with `clusters` (those with a query log), `byCluster` (queries, failure rate, p95 and log of each) and `minutes`, the counted time (ADR-024)
- `collector/src/types.ts` and `app/src/lib/types.ts` — shared shapes (`FlowEdge`, `TopologySnapshot`, `DnsAggregate`, `Coverage`, …) kept aligned by hand
- `app/src/lib/cw-metrics.ts` — CloudWatch side of the data layer (NFM monitor metrics)

### 5. Cross-references
<!-- TODO -->
- Related modules: `collector/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- Related ADRs:
- Related runbooks:

<a id="korean"></a>
## 한국어

### 1. 개요
collector Lambda가 5분마다 CloudWatch Network Flow Monitor를 조회해 flow edge, 토폴로지 스냅샷, DNS 집계, 사이클 메타데이터를 DynamoDB 두 테이블(`nfm-dashboard-flows`, `nfm-dashboard-meta`)에 기록하고, 앱은 동일한 5분 버킷 그리드로 읽어온다. 실시간 지표는 CloudWatch 메트릭으로 보강한다.

**Flow 아카이브 (Phase 13-②):** 7일 DynamoDB TTL로 삭제되기 전에 모든 flow 쓰기를 보존한다. `nfm-dashboard-flows`의 DynamoDB 스트림(`NEW_IMAGE`)이 `nfm-dashboard-archive-transform` Lambda(`collector/src/archive-transform.ts`)를 트리거하고, 각 edge를 unmarshall해 `a_*`/`b_*` 엔드포인트를 평탄화하고 `traversed_constructs`를 직렬화하며 `dt = bucket[0:10]`을 도출한 뒤 flat JSON을 Firehose `nfm-dashboard-flow-archive`로 `PutRecordBatch`한다. Firehose는 (Glue 스키마 기반) Parquet로 변환하고 `dt`로 동적 파티셔닝해 `s3://nfm-dashboard-flow-archive-<ACCOUNT_ID>/flows/dt=YYYY-MM-DD/`에 기록한다. Glue database `nfm_dashboard` + 외부 테이블 `flows_archive`(`dt` 파티션 프로젝션, crawler 불필요)가 카탈로그하고, Athena 워크그룹 `nfm-dashboard`(결과 → `nfm-dashboard-athena-results-<ACCOUNT_ID>`, 쿼리당 2 GB 스캔 상한)가 조회한다. `flows_archive` 컬럼은 transform Lambda의 `FlatFlowRow`와 정확히 일치해야 하며(`dt` 제외), 어긋나면 Firehose가 레코드를 `errors/` 프리픽스로 조용히 보낸다.

**이상 이력(ADR-021):** `nfm-incidents` 테이블이 문제를 마지막 변경에서 400일 동안 보관한다. 판정 Lambda와 사람은 서로 다른 행에 쓰고 삭제 권한은 어느 역할에도 없다.

| `pk`, `sk` | 쓰는 쪽 | 내용 |
|---|---|---|
| `INC#<id>`, `info` | 판정 Lambda | 상태, 시작과 마지막 시각, 대상, 종류, 가장 높은 비율, 시작할 때의 수치, 1차 분석 |
| `INC#<id>`, `people` | 사용자 | 담당자 |
| `INC#<id>`, `EV#<시각>#<종류>[#<순번>]` | 판정 Lambda, 메모는 사용자 | 경과 한 줄. 보낸 시각이나 보내지 않은 이유 포함 |
| `KNOWN`, `<대상>#<종류>` | 사용자 | 알고 있는 문제와 끝나는 날 |
| `STATE`, `judge` | 판정 Lambda | 마지막으로 판정한 수집, 대상이 속한 이상, 종료되지 않은 이상, 기다리는 메시지, 모든 쓰기가 조건으로 거는 번호 |

목록은 색인 `byMonth`(`month` = `MONTH#<yyyy-mm>`, `start`)로 읽는다.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 대시보드 읽기 경로 | `app/src/lib/ddb.ts` | DynamoDB 읽기(토폴로지 스냅샷, flow 버킷); `recentBuckets()` 5분 그리드 키; 512-소켓 keep-alive agent + 버전 정렬 인프로세스 캐시(수집기 사이클 + 5분 그리드 단위 유효) 및 `cachedLens` lens 응답 캐시(ADR-007); 그 아래에서 `flow-parts.ts`가 윈도우의 버킷과 시간 합계를 메모리에 보관하고 `readAhead`가 요청 전에 미리 읽음(ADR-022); `windowPlan`/`windowPairPlan`이 36버킷(3시간) 초과 윈도우를 HFLOW rollup으로 라우팅(ADR-009). 이 조회는 Pod마다 동시에 4개까지만 실행하고, 필요하지 않으면 네트워크 경로를 읽지 않음(`{ paths: false }`) |
| 시간별 rollup row | `collector/src/rollup.ts` + `collector/src/rollup-store.ts` | 매 시간 마감 후 수집기의 hour-close 단계가 기록하는 시간 단위 `HFLOW#<hour>#<monitor>` row(meta의 `HROLL#done` 마커), 3시간 초과 윈도우에서 `windowPlan`이 읽음 |
| collector 쓰기 경로 | `collector/src/storage.ts` | `writeCycle` / `buildTopology`: edge·스냅샷·사이클 통계 저장 |
| collector 엔트리 | `collector/src/handler.ts` | Lambda 핸들러: 사이클마다 NFM query matrix, workload insights, DNS 수집, 시간별 rollup |
| NFM 쿼리 | `collector/src/nfm-query.ts` | `runQueryMatrix` — 메트릭별 top-contributor 쿼리 |
| CloudWatch 메트릭 | `app/src/lib/cw-metrics.ts` | 모니터 메트릭 조회(`listMonitorNames`, 시계열) |
| 아카이브 지표 | `app/src/lib/archive-metrics.ts` | 시스템 구조 화면이 쓰는 변환 Lambda와 Firehose의 CloudWatch 지표. 최근 15분의 값을 60초 동안 재사용 |
| 이상 이력 | `app/src/lib/incidents/store.ts` | `nfm-incidents`를 읽고 쓰는 유일한 모듈. 판정 Lambda와 API가 함께 사용 |
| 아카이브 transform | `collector/src/archive-transform.ts` | DDB 스트림(`NEW_IMAGE`) → `flattenFlowImage`(→ `FlatFlowRow`) → Firehose `PutRecordBatch` |
| Data 스택 | `infra/lib/data-stack.ts` | `NfmDash-Data`: DynamoDB 테이블 + collector Lambda + 스케줄 + flow 아카이브 파이프라인(Streams + S3×2 + Glue db/table + Athena WG + Firehose + transform Lambda) |

### 3. 주요 결정
- **흐름은 몇 개의 모니터가 보고하든 한 번만 센다.** `nfm-vpc-all`은 `nfm-eks-*` 모니터의 통신도 함께 보고, 두 행의 값은 같다. DynamoDB와 아카이브에는 따로 저장한다(키에 모니터가 들어간다). `getFlowsWindow`와 `getFlowsWindowPair`는 버킷, 지표, 범주, `edgeHash`마다 한 행을 반환한다(`app/src/lib/count-once.ts`, 가장 큰 값, 이름은 클러스터 모니터). 클러스터가 여러 개이면 두 클러스터 사이의 흐름은 두 보고의 해시가 달라서 주소로 합치고, VPC 모니터만 본 Pod에는 같은 창의 다른 시각에 확인된 클러스터를 붙인다(`knownClusters`). 모니터별 표(모니터별 비용, 스코어카드, 모니터 기준의 네트워크 분석)와 모니터 이름을 찾는 검색은 `{ everyMonitor: true }`로 읽는다. `buildTopology`는 범주마다 가장 큰 보고를 쓴다. 전체 KPI는 설정에 있는 모니터만 더하고, 설정에 포함하는 모니터가 적힌 클러스터 모니터는 그 모니터의 값이 같거나 크면 뺀다(`app/src/lib/monitors.ts`의 `metricsOf`, `MonitorConfig.within`, ADR-023). `/api/flows`와 `/api/history`는 저장된 행을 모니터마다 보여 준다.
- **흐름의 클러스터는 그 모니터의 클러스터다**(ADR-023). `MONITORS`의 항목은 `이름=클러스터=포함하는 모니터` 형식이고 뒤의 두 값은 생략할 수 있다. 원본은 `infra/cdk.json`의 `nfmMonitors`다. 클러스터가 둘 이상이면 `getFlowsWindow`가 반환하는 Pod와 서비스 이름이 모두 `@<cluster>`로 끝나므로(`app/src/lib/cluster-name.ts`) 모든 분석에서 같은 이름이 섞이지 않는다. 저장된 행, 네임스페이스, 인스턴스 ID에는 클러스터를 붙이지 않는다. `{ cluster }`를 주면 그 클러스터의 모니터만 읽고 이름은 그대로 둔다. VPC 모니터만 보고한 대상에는 클러스터가 없다. 토폴로지 스냅샷과 검색은 저장된 이름을 쓴다.
- **구간의 끝은 현재 시각이 아니라 마지막으로 끝난 수집이다**(`app/src/lib/ddb.ts`의 `windowEnd`). 수집은 5분 경계에서 약 2분 뒤에 끝나고 그때까지 가장 새 버킷은 비어 있거나 일부만 기록되어 있다. 수집기가 15분 넘게 늦으면 다시 현재 시각을 따르므로 빠진 구간이 드러난다.
- **아카이브와 시간별 집계의 합계는 조금 다르다.** 시간별 집계는 모니터, 지표, 범주, 시간마다 큰 흐름 200개만 저장하고 아카이브는 수집기가 쓴 행을 모두 저장한다. 2026-12-31에 끝난 167시간을 비교했을 때 전송량은 81시간에서 같고 86시간에서 시간별 집계가 최대 0.05% 작았으며 전체로는 0.007%였다. 아카이브에는 같은 행이 두 번 있는 경우가 조금 있다(한 주의 행 중 0.05%, 수집이 같은 버킷을 다시 기록한 경우). 버킷, 지표, 범주, `edge_hash`마다 가장 큰 값을 쓰면 이때도 맞지만 단순 합계는 맞지 않는다.
- **리포트는 아카이브에서 끝난 한국 날짜를 집계한다**(`app/src/lib/report/sql.ts`, ADR-017). UTC 15:00부터의 버킷은 다음 한국 날짜에 속하므로 쿼리에 기간을 포함하는 UTC 파티션을 먼저 쓰고 정확한 버킷 범위를 이어서 쓴다.
- **아카이브는 작은 파일(하루 288개)을 그대로 둔다.** 하루 한 파일로 합친 60일치 사본으로 2026-12-31에 측정했다. Athena가 읽는 양은 줄었지만(4주 리포트의 질의 하나가 375MB에서 62MB) 리포트에서 가장 오래 걸리는 질의는 4.6~4.9초에서 7.3~9.1초로 늘었다. 비슷한 질의는 하루 여덟 파일로 나눠도 똑같이 느렸고 히스토리 조회 시간은 비슷했다. 합친 파일은 로컬 파일을 읽는 엔진(DuckDB)에서만 빨랐다.

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/lib/ddb.ts` — `recentBuckets()` 주석: 버킷 공식 `Math.floor(t/300000)*300000 → ISO(ms 제거)`는 collector와 반드시 일치해야 함; meta 키 예시 `pk: 'TOPO#latest', sk: 'snapshot'`
- `collector/src/handler.ts` — 동일한 버킷 공식; 쿼리 윈도우 `now-7분 → now-2분`; `MONITORS` env로 모니터→클러스터 매핑. `COVERAGE#latest.eksClusters`는 클러스터별 실행 중인 노드 수(태그 `kubernetes.io/cluster/<name>` 기준), `DNS#latest`에는 클러스터마다 항목 하나(`sk`가 클러스터 이름, TTL 7일)와 `all`이 있고, `all`에는 `clusters`(쿼리 로그가 있는 클러스터), `byCluster`(클러스터별 쿼리 수, 실패율, p95, 로그 종류), 집계한 시간 `minutes`가 있다(ADR-024)
- `collector/src/types.ts`, `app/src/lib/types.ts` — 공유 타입(`FlowEdge`, `TopologySnapshot`, `DnsAggregate`, `Coverage` 등) 수동 동기화
- `app/src/lib/cw-metrics.ts` — 데이터 계층의 CloudWatch 측(NFM 모니터 메트릭)

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `collector/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- 관련 ADR:
- 관련 런북:
