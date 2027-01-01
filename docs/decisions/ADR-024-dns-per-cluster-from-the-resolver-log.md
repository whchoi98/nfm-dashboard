# ADR-024: DNS per Cluster from the Resolver Log

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted, 2027-01-01. Adds DNS to the clusters of [ADR-023](ADR-023-clusters-from-the-monitor.md). Design: [DNS per cluster](../superpowers/specs/2027-01-01-dns-per-cluster-design.md).

## Context

DNS was visible for one cluster, `eksworkshop`. It is the only one whose CoreDNS writes its queries to CloudWatch Logs. The dashboard read the newest 5,000 lines of that log, while 16 minutes have about 900,000, so the figures were those of a few seconds.

| Source of the queries | For | Against |
|---|---|---|
| 1. The CoreDNS log of every cluster | Internal names, cached answers and response times | A change in every cluster, an agent that ships the log, and a log line for each query: about 62 USD a month for `icn-eks-01` alone |
| 2. The Route 53 Resolver query log of every VPC | No change in a cluster; the log has the instance, and a node belongs to one cluster; under 10 USD a month for six more VPCs (estimate) | Only what CoreDNS passes on: no cached answers, no `cluster.local` names, no response times |
| 3. The Prometheus metrics of CoreDNS | Cheap numbers and response times | No names and no clients, and a way to collect them in every cluster |

## Decision

- **Source 2 for every cluster, source 1 where it exists.** `CLUSTER_VPCS` in `infra/lib/dns-stack.ts` has the VPC of each cluster in `nfmMonitors`, and a test compares the two lists. Clusters in one VPC are told apart by the node that asked.
- **One source per cluster.** With a CoreDNS log only that log counts, because a query that CoreDNS passes on is in both. The comparison of the two resolvers on the DNS tab still shows both.
- **The log service counts.** Logs Insights groups by client, name, type and answer code, so every query is in the figures. It reads the same bytes as before. The response times come from the last five minutes.
- **A try of the search list is not a failure.** A Pod asks for `api.example.com.<namespace>.svc.cluster.local` and up to three more before `api.example.com`, and those NXDOMAIN answers belong to every healthy cluster. In the Resolver log on 2027-01-01 they were 119 of 131 failures: 6.5 % failed with them and 0.6 % without. An NXDOMAIN counts only when the same name was not asked for with a later ending or without one (`collector/src/dns-search.ts`). In the CoreDNS log this is judged for each Pod, so that the search of one Pod does not hide a missing service that another one asks for; in the Resolver log the client is a Pod of CoreDNS, so there it is judged for the cluster. Such tries are still queries, but they are in neither part of the failure rate.
- **Only lines of CoreDNS count.** The log group of a cluster has the output of every Pod, so the query asks for the container `coredns` in `kube-system`.
- **One stored item per cluster** (`DNS#latest/<cluster>`) next to `DNS#latest/all`. In the item of all clusters, namespaces and client addresses end with `@<cluster>`, and `byCluster` has the figures of each.
- **All or nothing.** When one query fails, nothing is stored and the last figures stay with their time. A part must not look like the whole. For the same reason the item has `cut` and the page says so when an answer reached the 10,000 rows that Logs Insights lists (about 550 on 2027-01-01).
- **A missing value is not a zero.** A cluster with the Resolver log only has no response times and no share of internal names, and the pages say why. A cluster without any log is listed as such. The collector knows from `DNS_RESOLVER_CLUSTERS` (`CLUSTER_VPCS`) which clusters have the Resolver log, so a cluster that asked nothing is not taken for one without a log. Of all clusters together, the response times are those of the clusters with a CoreDNS log, and the pages name them.

## Consequences

- Shares of the clusters differ in meaning: a failure rate from CoreDNS covers all queries, one from the Resolver only those that left the cluster. The table names the source next to each rate.
- Instances outside of the clusters in the same VPCs are logged as well. They appear as one row and only in the view of all clusters.
- A new cluster needs its VPC in `CLUSTER_VPCS` and a deployment of `NfmDash-Dns`. A VPC can have one association of a configuration, and an account 100 in a region.
- The CoreDNS log stays an option for a cluster that needs internal names. It costs by the query, so look at the query rate first ([onboarding](../runbooks/onboarding.md)).

---

<a id="korean"></a>

# 한국어

## 상태

승인, 2027-01-01. [ADR-023](ADR-023-clusters-from-the-monitor.md)의 클러스터 구분에 DNS를 더한다. 설계: [클러스터별 DNS 수집](../superpowers/specs/2027-01-01-dns-per-cluster-design.md).

## 배경

DNS는 `eksworkshop` 한 클러스터만 보였다. CoreDNS 쿼리를 CloudWatch Logs에 기록하는 클러스터가 이것뿐이기 때문이다. 대시보드는 그 로그의 최근 5,000줄을 읽었는데 16분 동안 쌓이는 로그는 약 90만 줄이므로, 화면의 값은 몇 초 동안의 값이었다.

| 쿼리를 얻는 곳 | 장점 | 단점 |
|---|---|---|
| 1. 모든 클러스터의 CoreDNS 로그 | 내부 이름, 캐시 응답, 응답 시간이 있다 | 클러스터마다 설정을 바꾸고 로그를 보내는 에이전트가 있어야 하며 쿼리 1건마다 로그 1줄이 쌓인다. `icn-eks-01`만 월 약 62 USD다 |
| 2. 모든 VPC의 Route 53 Resolver 쿼리 로그 | 클러스터를 바꾸지 않는다. 로그에 인스턴스가 있고 노드는 한 클러스터에 속한다. VPC 여섯 개를 더해 월 10 USD 이하로 추정한다 | CoreDNS가 전달한 쿼리만 있다. 캐시 응답, `cluster.local` 이름, 응답 시간은 없다 |
| 3. CoreDNS의 Prometheus 지표 | 적은 비용으로 건수와 응답 시간을 얻는다 | 이름과 출발지가 없고 클러스터마다 수집 경로가 필요하다 |

## 결정

- **모든 클러스터에 2를 쓰고 1이 있으면 1을 쓴다.** `infra/lib/dns-stack.ts`의 `CLUSTER_VPCS`에 `nfmMonitors`에 있는 클러스터의 VPC를 적고, 시험이 두 목록을 비교한다. VPC가 같은 클러스터는 쿼리를 보낸 노드로 구분한다.
- **클러스터마다 한 가지 로그만 센다.** CoreDNS가 전달한 쿼리는 두 로그에 모두 있으므로 CoreDNS 로그가 있으면 그것만 센다. DNS 탭의 리졸버 비교에는 둘 다 나온다.
- **건수는 로그 서비스가 센다.** Logs Insights가 출발지, 이름, 유형, 응답 코드별로 묶으므로 모든 쿼리가 값에 들어간다. 읽는 양은 이전과 같다. 응답 시간은 최근 5분의 값이다.
- **검색 도메인을 붙인 시도는 실패가 아니다.** Pod는 `api.example.com`을 묻기 전에 `api.example.com.<namespace>.svc.cluster.local`을 비롯해 최대 네 개의 이름을 먼저 묻고, 그때의 NXDOMAIN은 정상인 클러스터에서도 생긴다. 2027-01-01의 Resolver 로그에서는 실패 131건 중 119건이 이런 시도였다. 넣으면 실패율이 6.5%, 빼면 0.6%다. 같은 이름을 다음 순서의 접미사나 원래 이름으로 다시 묻지 않은 NXDOMAIN만 실패로 센다(`collector/src/dns-search.ts`). CoreDNS 로그에서는 Pod마다 따로 판정하므로 한 Pod의 검색이 다른 Pod가 찾는 없는 서비스를 가리지 않는다. Resolver 로그의 출발지는 CoreDNS Pod이므로 클러스터 단위로 판정한다. 이런 시도도 쿼리 수에는 들어가지만 실패율의 분모와 분자에는 들어가지 않는다.
- **CoreDNS가 쓴 줄만 센다.** 클러스터의 로그 그룹에는 모든 Pod의 출력이 있으므로 `kube-system`의 `coredns` 컨테이너만 조회한다.
- **클러스터마다 항목 하나를 저장한다.** `DNS#latest/all` 옆에 `DNS#latest/<cluster>`를 둔다. 전체 항목에서는 네임스페이스와 출발지 주소 뒤에 `@<cluster>`가 붙고 `byCluster`에 클러스터별 값이 있다.
- **전부 성공하거나 저장하지 않는다.** 조회가 하나라도 실패하면 저장하지 않고 이전 값과 그 시각을 유지한다. 일부를 전체처럼 보이게 하지 않는다. 같은 이유로 답이 Logs Insights의 한도인 10,000행에 이르면 항목에 `cut`을 남기고 화면이 알린다(2027-01-01에는 약 550행).
- **없는 값은 0이 아니다.** Resolver 로그만 있는 클러스터에는 응답 시간과 내부 비율이 없고 화면이 그 이유를 적는다. 로그가 없는 클러스터도 없다고 적는다. 수집기는 Resolver 로그가 있는 클러스터를 `DNS_RESOLVER_CLUSTERS`(`CLUSTER_VPCS`)로 알기 때문에, 쿼리가 없던 클러스터를 로그가 없는 클러스터로 잘못 보지 않는다. 전체를 볼 때 응답 시간은 CoreDNS 로그가 있는 클러스터의 값이고 화면이 그 이름을 적는다.

## 결과

- 클러스터마다 실패율의 뜻이 다르다. CoreDNS의 실패율은 모든 쿼리의 값이고 Resolver의 실패율은 클러스터 밖으로 나간 쿼리의 값이다. 표의 실패율 옆에 로그 종류를 적는다.
- 같은 VPC에 있는 클러스터 밖의 인스턴스도 기록된다. 전체를 볼 때만 한 행으로 나온다.
- 새 클러스터는 `CLUSTER_VPCS`에 VPC를 적고 `NfmDash-Dns`를 배포해야 한다. 한 설정은 VPC마다 한 번 연결하고, 계정은 리전마다 100개까지 연결한다.
- 내부 이름까지 봐야 하는 클러스터는 CoreDNS 로그를 켤 수 있다. 비용이 쿼리 수에 비례하므로 쿼리 수를 먼저 확인한다([온보딩](../runbooks/onboarding.md)).
