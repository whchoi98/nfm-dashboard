# ADR-023: The Cluster of a Flow Is That of Its Monitor

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted, 2026-12-31. Extends the counting rule of [ADR-014](ADR-014-fixed-topology-map.md) and the incidents of [ADR-021](ADR-021-incident-judge.md). Design: [per-cluster view](../superpowers/specs/2026-12-31-per-cluster-view-design.md).

## Context

The dashboard collected one EKS cluster that exists. Seven more are to follow, and operators want to see one cluster alone, all of them next to each other, and all of them together.

The names were not ready for that. A flow names a namespace and a pod or service, not the cluster. `kube-system/coredns` exists in all eight clusters and would have become one service with the traffic of eight. `edgeHash` is made from the same names, so two flows of two clusters could even count as one.

| Where the cluster of a flow could come from | For | Against |
|---|---|---|
| 1. The monitor that reports it | Every stored row has it, also those of the past | A monitor of VPCs says nothing about the cluster |
| 2. The address of the pod or the instance, looked up in EC2 | Independent of the monitors | New permissions and calls for each address, and addresses are given out again |
| 3. A new column that the collector writes | Simple to read | The rows of the last 7 days and the archive lack it, and the hash stays wrong |

## Decision

Approach 1.

- **One monitor per cluster**, `nfm-eks-<cluster>`. `nfmMonitors` in `infra/cdk.json` is the only list: `name=cluster=containing monitor`. The collector, the judge, the pods and the onboarding stack read it.
- **One place adds the cluster to a name**, `countOnce`. From two configured clusters on, pods and services are called `namespace/name@cluster` in every view of all clusters. Neither Kubernetes nor EKS allows `@` in a name, so the parts can be taken apart again. With one cluster, or when one is chosen, names are what they were.
- **Two rows are one flow** when their pods, ports and both addresses are equal. Rows of different clusters without any pod name are one flow too. A row of a monitor of VPCs joins the cluster whose addresses it has.
- **A flow between two collected clusters is joined by its addresses.** Each monitor names only the Pods of its own cluster, so the two reports have different hashes. Together they give the names of both ends, and the larger value counts. The monitor of VPCs adds its value to such a flow but never a name, because it does not say whose Pod it is. The reports add the archive up in the same way.
- **A gap in one monitor does not rename a service.** When only the monitor of VPCs reports a Pod in some minutes, the Pod gets the cluster that the same Pod at the same address has elsewhere in the window (`knownClusters`).
- **A cluster is chosen** in the filters of the pages (`?cluster=`) and stays selected from page to page. Its data is what its monitor reported, so traffic between two clusters appears in both.
- **The list "needs attention now" is always computed for all clusters** and filtered on the page, with the number of hidden items. Its names have to be those of the incidents, which the judge keeps for all clusters.
- **Nothing is called clear without data.** A cluster whose monitor is silent is "no data", and one that has nodes but no monitor is "not collected". Figures that exist for one cluster only, such as DNS, say so.
- **Each cluster is compared by itself.** Surges and missing services need 80 % of the collections in both periods, per monitor. A new cluster does not look like a surge, and a monitor that stops does not look like the end of its services. The changes of the key metrics leave such a cluster out as well and name it (`notCompared`); their values still count it.
- **Totals add up the configured monitors**, and the third part of the list says which monitor contains which. Before, the size of the values decided that, and a small cluster outside of the VPC monitor was left out.

## Consequences

- No stored row changes, and the history of a cluster can be read back to the day its monitor was made.
- Everything that matches names has to know the `@`. `app/src/lib/cluster-name.ts` is the only module that puts it on or takes it off.
- The first deployment with two or more clusters renames the targets of the open incidents. The problem starts again under the new name. The old entry gets no more data: it is shown as stopped after 30 minutes and ends after 24 hours, and a missing service stays active for these 24 hours. Until then each of these problems is listed twice.
- The names of two places come from the last topology snapshot, which has no cluster: the topology matrix and the search. Pods of the same name, as in a StatefulSet, are one entry there.
- A flow without any pod name between two collected clusters is counted once, for the first of them.
- A collection asks for more: 108 queries instead of 60, and 252 instead of 140 in every third one. In proportion to the 24.6 s before the change that would be about 45 s and 105 s. The first three collections after the deployment of 2027-01-01 took 14 s and 23 s with 108 queries and 39 s with 252, without a failed or throttled query; the limit is 270 s.
- The onboarding stack touches the clusters of the list only. Before, a new run would have installed the agent on every cluster of the account.
- A new cluster needs an agent, a monitor and an entry in the list: [runbook](../runbooks/onboarding.md).

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). [ADR-014](ADR-014-fixed-topology-map.md)의 집계 규칙과 [ADR-021](ADR-021-incident-judge.md)의 이상 이력을 확장합니다. 설계 문서는 [클러스터별 화면](../superpowers/specs/2026-12-31-per-cluster-view-design.md)입니다.

## Context

대시보드가 수집하던 EKS 클러스터 가운데 실제로 있는 것은 하나였습니다. 여기에 7개를 더합니다. 운영 담당자는 클러스터 하나만 보거나, 여러 클러스터를 나란히 비교하거나, 전체를 함께 볼 수 있어야 합니다.

기존 이름으로는 그렇게 할 수 없었습니다. 플로우에는 네임스페이스와 Pod 또는 서비스 이름만 있고 클러스터가 없습니다. `kube-system/coredns`는 8개 클러스터에 모두 있으므로 통신량이 합쳐진 서비스 하나로 표시됩니다. `edgeHash`도 같은 이름으로 만들기 때문에 서로 다른 클러스터의 플로우가 하나로 집계될 수도 있었습니다.

| 클러스터를 알아내는 방법 | 장점 | 단점 |
|---|---|---|
| 1. 플로우를 보고한 모니터 | 과거의 행을 포함해 저장된 모든 행에 있다 | VPC 모니터의 행으로는 클러스터를 알 수 없다 |
| 2. Pod나 인스턴스의 주소를 EC2에서 조회 | 모니터와 관계없이 알 수 있다 | 권한과 주소별 호출이 추가로 필요하고 주소는 다시 할당된다 |
| 3. 수집기가 새 열에 기록 | 읽기 쉽다 | 최근 7일의 행과 보관 데이터에는 없고 해시 문제가 그대로 남는다 |

## Decision

1번 방식을 선택했습니다.

- **클러스터마다 모니터 하나**를 둡니다. 이름은 `nfm-eks-<클러스터>`입니다. 목록은 `infra/cdk.json`의 `nfmMonitors` 하나이며 형식은 `이름=클러스터=포함하는 모니터`입니다. 수집기, 판정 Lambda, Pod, 온보딩 스택이 이 목록을 읽습니다.
- **이름에 클러스터를 붙이는 곳은 `countOnce` 하나**입니다. 설정에 클러스터가 둘 이상이면 전체 보기에서 Pod와 서비스를 `네임스페이스/이름@클러스터`로 표시합니다. Kubernetes와 EKS의 이름에는 `@`를 쓸 수 없으므로 다시 나눌 수 있습니다. 클러스터가 하나이거나 하나를 선택하면 이름은 전과 같습니다.
- Pod, 포트, 양쪽 주소가 모두 같으면 **두 행은 같은 플로우**입니다. 서로 다른 클러스터의 행에 Pod 이름이 하나도 없을 때도 같은 플로우로 봅니다. VPC 모니터의 행은 주소가 같은 클러스터의 행에 합칩니다.
- **수집 중인 두 클러스터 사이의 플로우는 주소로 합칩니다.** 모니터는 자기 클러스터의 Pod 이름만 알기 때문에 두 보고의 해시가 서로 다릅니다. 합치면 양쪽 끝의 이름을 모두 알 수 있고 값은 큰 쪽을 씁니다. VPC 모니터는 어느 클러스터의 Pod인지 알려 주지 않으므로 이런 플로우에 값만 더하고 이름은 더하지 않습니다. 리포트도 보관 데이터를 같은 방법으로 집계합니다.
- **한 모니터의 수집이 잠시 빠져도 서비스 이름은 바뀌지 않습니다.** 몇 분 동안 VPC 모니터만 어떤 Pod를 보고하면, 같은 창의 다른 시각에 주소가 같은 그 Pod의 클러스터를 씁니다(`knownClusters`).
- **클러스터는 화면의 필터에서 선택**하고(`?cluster=`) 메뉴를 옮겨도 유지됩니다. 선택한 클러스터의 데이터는 그 모니터가 보고한 행입니다. 그래서 두 클러스터 사이의 통신은 양쪽에 모두 나옵니다.
- **"지금 확인이 필요한 항목"은 항상 전체 클러스터로 계산**하고 화면에서 고르며 숨긴 수를 표시합니다. 판정 Lambda가 전체 클러스터로 기록하는 이상 이력과 이름이 같아야 하기 때문입니다.
- **데이터가 없으면 정상이라고 하지 않습니다.** 모니터에서 값이 오지 않는 클러스터는 "자료 없음", 노드는 있지만 모니터가 없는 클러스터는 "수집 안 함"입니다. DNS처럼 한 클러스터의 값만 있으면 그렇게 표시합니다.
- **비교는 클러스터마다 따로** 합니다. 급증과 사라진 서비스는 두 기간 모두 그 모니터의 수집이 80% 이상 있을 때만 판정합니다. 새 클러스터가 급증으로 나오거나 모니터가 멈췄을 때 서비스가 모두 사라진 것으로 나오지 않습니다. 핵심 지표의 증감에서도 그런 클러스터를 제외하고 이름을 알려 줍니다(`notCompared`). 지표의 값에는 그대로 더합니다.
- **합계는 설정에 있는 모니터만** 더합니다. 어느 모니터가 어느 모니터를 포함하는지는 목록의 세 번째 칸에 적습니다. 전에는 값의 크기로 추측해서 VPC 모니터 밖에 있는 작은 클러스터가 빠졌습니다.

## Consequences

- 저장된 행은 바뀌지 않습니다. 모니터를 만든 날까지의 클러스터별 과거 데이터를 조회할 수 있습니다.
- 이름을 비교하는 코드는 모두 `@`를 알아야 합니다. 붙이고 떼는 일은 `app/src/lib/cluster-name.ts`에서만 합니다.
- 클러스터가 둘 이상인 설정을 처음 배포하면 진행 중인 이상의 대상 이름이 바뀝니다. 문제는 새 이름으로 다시 시작합니다. 이전 항목은 데이터가 더 들어오지 않으므로 30분 뒤 멈춤으로 표시되고 24시간 뒤 종료되며, 사라진 서비스 항목은 그 24시간 동안 진행 중으로 남습니다. 그때까지 이 문제들은 목록에 두 번씩 나옵니다.
- 토폴로지 행렬과 검색은 이름을 마지막 토폴로지 스냅샷에서 읽으며 여기에는 클러스터가 없습니다. StatefulSet처럼 이름이 같은 Pod는 두 곳에서 하나로 표시됩니다.
- 수집 중인 두 클러스터 사이의 플로우에 Pod 이름이 하나도 없으면 첫 번째 클러스터의 것으로 한 번만 셉니다.
- 수집할 때 조회가 60건에서 108건으로, 세 번마다 140건에서 252건으로 늘어납니다. 변경 전의 24.6초에 비례하면 약 45초와 105초가 됩니다. 2027-01-01 배포 뒤 처음 세 번의 수집은 조회 108건에 14초와 23초, 252건에 39초가 걸렸고 실패하거나 제한된 조회는 없었습니다. 제한은 270초입니다.
- 온보딩 스택은 목록에 있는 클러스터만 처리합니다. 전에는 다시 실행하면 계정의 모든 클러스터에 에이전트를 설치했습니다.
- 클러스터를 추가하려면 에이전트, 모니터, 목록의 항목이 필요합니다([런북](../runbooks/onboarding.md)).
