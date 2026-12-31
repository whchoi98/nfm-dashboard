# ADR-014: The Topology as a Map with Fixed Places

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30. Design: [the design document](../superpowers/specs/2026-12-30-topology-map-design.md).

## Context

`/topology` drew every pod, node and IP of the last five minutes as a circle, at places that a force simulation found. On live data that were 210 circles with 379 lines, and between 74 and 226 circles depending on the collection cycle. Names could not be read, a place said nothing, and healthy parts were green, so that a problem did not stand out. Eleven controls were open at the same time.

One hour of the same data has 292 different ends, 242 of them IPs without a name. Grouped by workload, node AZ and kind of outside address they are 35 cards with 57 connections, and the 20 largest connections carry 99% of the traffic.

| Approach | For | Against |
|---|---|---|
| 1. A map of namespaces with fixed places | Structure and problems on one screen; a place has a meaning | The most work |
| 2. A list of problems with a small drawing | Always readable | The structure is not visible |
| 3. Improve the force graph | Done soonest | A place still has no meaning, names can overlap |

## Decision

Approach 1, with the list of approach 2 beside the map.

- The server turns the flows of the period into cards and connections (`/api/topology/map`, `app/src/lib/topology-map/build.ts`). A flow that two monitors report counts once. Every end falls into the first rule that fits: workload, node, S3 or DynamoDB, address without a name, other VPC, other region, unclassified. The total of all connections plus the traffic inside the cards equals the total of the flows.
- Places are computed from the names of the cards alone (`layout.ts`), so server and browser agree and equal cards always have equal places. `reactflow` stays for zoom and pan only; `d3-force` is removed.
- While the page is open no card moves. A card without traffic stays and says so. A new card waits behind a button, because placing it moves others; its problems are in the list at once.
- Grey is the normal state. A warning and a critical state have a color, a sign (`!`, `!!`) and a word. A connection is judged by the worse of retransmissions and timeouts per GB, with the thresholds of the operations home, and only from 10 MB per hour and 5 events on, because otherwise one or two events decide the rate. The number of connections left out for this reason is written under the list. Without recorded traffic there is no rate: five events or more are a warning.
- The map draws the 20 largest connections and every problem. Each of the three view buttons carries its number, so what is hidden is counted.
- A connection has no arrow. The collector stores the two ends in the order of their names, so the data does not say which side started it.

## Consequences

- Given up: dragging cards and saving their places, grouping by AZ or cluster, one circle per pod, hiding small traffic with a slider, and the round trip time as a metric, for which flows carry no value. Pods are listed in the detail of their card, at most 20, with the number of the others.
- The matrix keeps its cluster filter and level, and still shows the latest collection only.
- A single retransmission over 10 to 100 MB is no problem any more: since 2026-12-31 the map, the operations home and the alerts share a minimum of 5 events (ADR-010).
- A name of a Kubernetes object decides the place. Renaming a namespace moves its box.
- Card texts have to fit 132 px. Widths are estimated from the characters, because the server cannot measure text; a test and the check on live data guard this.
- NFM reports the top contributors only. A card says how many pods were seen in the traffic, not how many replicas exist.
- S3, DynamoDB, unclassified traffic and other regions are collected for 5 minutes out of 15. The map shows the recorded values and says so in the detail; it does not scale them.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-30). 설계는 [설계 문서](../superpowers/specs/2026-12-30-topology-map-design.md)에 있습니다.

## Context

기존 `/topology`는 최근 5분의 Pod, 노드, IP를 하나씩 원으로 그리고 자리를 힘 기반 시뮬레이션으로 정했습니다. 운영 데이터에서 원이 210개, 연결이 379개였고 원의 수는 수집 주기에 따라 74개에서 226개까지 바뀌었습니다. 이름을 읽을 수 없었고 위치에 의미가 없었으며 정상도 초록색이라 문제가 눈에 띄지 않았습니다. 조작할 것 열한 개가 모두 펼쳐져 있었습니다.

같은 데이터의 1시간에는 서로 다른 대상이 292개 있고 그중 242개가 이름 없는 IP입니다. 워크로드, 노드의 AZ, 외부 주소의 종류로 묶으면 카드 35개와 연결 57개가 되고, 큰 연결 20개가 전송량의 99%를 차지합니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 자리가 정해진 네임스페이스 지도 | 구조와 문제를 한 화면에서 본다. 위치에 의미가 있다 | 작업량이 가장 많다 |
| 2. 문제 목록과 작은 그림 | 항상 읽을 수 있다 | 구조가 보이지 않는다 |
| 3. 기존 그래프 개선 | 가장 빨리 끝난다 | 위치에 여전히 의미가 없고 이름이 겹칠 수 있다 |

## Decision

1안을 선택하고 2안의 목록을 지도 옆에 둡니다.

- 서버가 선택한 기간의 흐름을 카드와 연결로 만듭니다(`/api/topology/map`, `app/src/lib/topology-map/build.ts`). 두 모니터가 보고한 흐름은 한 번만 셉니다. 양 끝은 워크로드, 노드, S3나 DynamoDB, 이름 없는 IP, 다른 VPC, 다른 리전, 분류되지 않음 가운데 처음 맞는 규칙을 따릅니다. 모든 연결의 합에 카드 안의 통신을 더하면 흐름의 합과 같습니다.
- 자리는 카드의 이름만으로 계산합니다(`layout.ts`). 서버와 브라우저의 결과가 같고, 카드 구성이 같으면 자리도 항상 같습니다. `reactflow`는 확대와 이동에만 쓰고 `d3-force`는 제거합니다.
- 화면을 열어 둔 동안에는 카드가 움직이지 않습니다. 통신이 없어진 카드는 그 사실을 표시한 채 남습니다. 새 카드를 배치하면 다른 카드가 움직이므로 새 카드는 버튼을 누를 때까지 기다리고, 그 카드의 문제는 목록에 바로 표시합니다.
- 정상은 회색입니다. 주의와 위험은 색, 기호(`!`, `!!`), 글자로 함께 표시합니다. 연결은 GB당 재전송과 타임아웃 가운데 더 나쁜 값으로 판정합니다. 기준값은 운영 홈과 같고 1시간에 10MB 이상이면서 5건 이상일 때만 판정합니다. 그보다 적으면 재전송 한두 번이 비율을 정하기 때문입니다. 이 이유로 제외한 연결의 수를 목록 아래에 적습니다. 전송량이 기록되지 않으면 비율을 계산할 수 없으므로 재전송과 타임아웃이 5회 이상일 때 주의로 표시합니다.
- 지도는 큰 연결 20개와 모든 문제를 그립니다. 보기 버튼 세 개에 각각 개수를 적어 숨긴 연결이 있음을 알립니다.
- 연결에 화살표를 그리지 않습니다. 수집기가 양 끝을 이름순으로 저장하므로 어느 쪽이 시작했는지 데이터로 알 수 없습니다.

## Consequences

- 없어진 기능: 카드 끌기와 위치 저장, AZ나 클러스터로 묶기, Pod마다 원 하나, 적은 전송량을 숨기는 슬라이더, 흐름에 값이 없는 왕복 시간 지표. Pod는 카드의 상세에 20개까지 표시하고 나머지는 개수로 적습니다.
- 매트릭스는 클러스터 필터와 집계 수준을 유지하고 지금처럼 최근 수집 한 번만 표시합니다.
- 전송량이 10MB에서 100MB 사이일 때 재전송 한 번은 이제 문제로 표시하지 않습니다. 2026-12-31부터 지도, 운영 홈, 알림이 최소 5건 기준을 함께 씁니다(ADR-010).
- Kubernetes 리소스의 이름이 자리를 정합니다. 네임스페이스의 이름을 바꾸면 상자의 자리도 바뀝니다.
- 카드의 글자는 132px 안에 들어가야 합니다. 서버는 글자 폭을 잴 수 없어 글자 수로 어림하며, 테스트와 운영 데이터 확인으로 점검합니다.
- NFM은 상위 기여자만 보고합니다. 카드에 적힌 수는 통신이 확인된 Pod의 수이며 복제본의 수가 아닙니다.
- S3, DynamoDB, 분류되지 않은 통신, 다른 리전은 15분마다 5분치만 수집합니다. 지도는 기록된 값을 그대로 표시하고 이 사실을 상세에 적으며, 값을 늘려 추정하지 않습니다.
