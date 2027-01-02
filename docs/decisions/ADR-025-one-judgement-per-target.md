# ADR-025: One Judgement per Target

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted, 2027-01-02. Completes the limits for small traffic of [ADR-010](ADR-010-operator-home-by-role.md) and the rules of [ADR-021](ADR-021-incident-judge.md). Design: [screen improvements](../superpowers/specs/2027-01-02-ui-reinforcement-design.md).

## Context

An EC2 instance without a Kubernetes name can have many addresses. The flow rankings had one row for each address. The operations home took the error rate from such a row, and the traffic that decides between a warning and a critical state from all addresses of the instance. So one address with 1.9 MB stood first as critical on the home, while the anomalies and the alerts called the same value a warning.

The alerts page also had windows of its own: half an hour against the half hour before, and the home an hour against the hour before. One problem could be on one page and missing on the other.

| Option | For | Against |
|---|---|---|
| 1. Judge every address on its own, with its own traffic | Small change; shows which address fails | One server with a network problem is ten rows, each with too little traffic to be critical |
| 2. Judge the instance as a whole | One problem is one row, and rate, change and traffic are sums over the same flows | The row does not say which address fails |
| 3. Keep both and explain the difference on the pages | No change of the rules | Operators still have to find out which page is right |

## Decision

- **Option 2.** `entitiesOf(...windows)` in `app/src/lib/analytics/aggregate.ts` is the one place that decides what a target is: a service, a Pod, an address, or an instance with all its addresses. Reliability, anomalies, changes, composite conditions, the operations home and the judge in `judge/` use it. A comparison of two windows passes both, so that a target is the same in both.
- **The alerts page lists the targets of the home.** `/api/alerts` takes them from `attentionNow`, with the same hours, thresholds and minimum traffic. Only alarms, degraded monitors and failed collections are events of its own.
- **One row per target.** A target with three signals is one row with three signals (`target-groups.ts`), grouped by cluster, on the anomalies and the alerts page.
- **The pages say what a rate is based on.** A signal carries its number of events and its traffic, and the chart of the anomalies shows both with the two limits as lines.

## Consequences

- A changed rule still changes pages and messages at once. Deploy the app and `NfmDash-Incidents` together, and run `npm -w judge run replay` first. Over the 6.75 days before 2027-01-02 the new rules would have sent 6.6 messages a day and the old ones 7. Both would have sent 21 on 2027-01-01, the first day of seven new clusters, which is above the limit of 5 a day: count again before sending is switched on.
- Which address of an instance fails is on `/flows` and `/paths`, not in the lists. An instance with one address in the window still shows it in its name.
- Lists with one row per address that do not judge (`instanceNames`) stay as they were.
- The anomalies page follows the chosen range and the alerts page the last hour, so their lists can differ. Both pages name their period.

---

<a id="korean"></a>

# 한국어

## 상태

승인, 2027-01-02. [ADR-010](ADR-010-operator-home-by-role.md)의 적은 전송량 기준과 [ADR-021](ADR-021-incident-judge.md)의 규칙을 보완한다. 설계: [화면 보강](../superpowers/specs/2027-01-02-ui-reinforcement-design.md).

## 배경

Kubernetes 이름이 없는 EC2 인스턴스에는 주소가 여러 개 있을 수 있다. 플로우 순위에는 주소마다 한 줄이 있었다. 운영 홈은 오류율을 그 줄에서 가져오고, 주의와 위험을 나누는 전송량은 인스턴스의 모든 주소를 더해서 썼다. 그래서 전송량이 1.9 MB인 주소 하나가 홈에서는 위험으로 맨 위에 나왔고 이상 징후와 알림에서는 같은 값이 주의였다.

알림 화면은 비교하는 시간도 달랐다. 알림은 30분과 그 앞 30분을, 홈은 1시간과 그 앞 1시간을 비교했다. 같은 문제가 한 화면에는 있고 다른 화면에는 없을 수 있었다.

| 방법 | 장점 | 단점 |
|---|---|---|
| 1. 주소마다 그 주소의 전송량으로 판정한다 | 변경이 작고 어느 주소의 문제인지 보인다 | 네트워크에 문제가 있는 서버 하나가 열 줄이 되고, 줄마다 전송량이 적어 위험이 되지 않는다 |
| 2. 인스턴스 전체를 판정한다 | 문제 하나가 한 줄이고 오류율, 변화, 전송량이 같은 플로우의 합이다 | 어느 주소의 문제인지 줄에 없다 |
| 3. 둘 다 두고 화면에서 차이를 설명한다 | 규칙이 바뀌지 않는다 | 어느 화면이 맞는지 담당자가 계속 확인해야 한다 |

## 결정

- **방법 2로 한다.** 무엇이 한 대상인지는 `app/src/lib/analytics/aggregate.ts`의 `entitiesOf(...windows)`에서만 정한다. 대상은 서비스, Pod, 주소, 또는 모든 주소를 합친 인스턴스다. 신뢰성, 이상 징후, 변화, 복합 조건, 운영 홈, `judge/`의 판정기가 이 함수를 쓴다. 두 창을 비교할 때는 둘 다 넘겨서 양쪽의 대상을 같게 한다.
- **알림 화면은 홈의 대상을 보여준다.** `/api/alerts`는 시간, 기준, 최소 전송량이 같은 `attentionNow`에서 대상을 가져온다. 알람, 상태가 나빠진 모니터, 실패한 수집만 이 화면의 이벤트로 남는다.
- **대상마다 한 줄이다.** 신호가 세 개인 대상은 신호 세 개가 있는 한 줄이다(`target-groups.ts`). 이상 징후와 알림 화면에서 클러스터별로 묶는다.
- **비율의 근거를 화면에 적는다.** 신호마다 발생 건수와 전송량이 있고, 이상 징후의 차트는 두 값을 두 기준선과 함께 표시한다.

## 결과

- 규칙을 바꾸면 화면과 메시지가 함께 바뀌는 것은 전과 같다. app과 `NfmDash-Incidents`를 함께 배포하고 그 전에 `npm -w judge run replay`를 실행한다. 2027-01-02까지 6.75일의 데이터에서 새 규칙은 하루 평균 6.6건, 이전 규칙은 7건을 보냈을 것이다. 새 클러스터 일곱 개의 첫날인 2027-01-01에는 두 규칙 모두 21건으로 하루 5건 기준을 넘는다. 메시지 전송을 켜기 전에 다시 센다.
- 인스턴스의 어느 주소에 문제가 있는지는 목록이 아니라 `/flows`와 `/paths`에서 확인한다. 기간 안에 주소가 하나뿐인 인스턴스는 이름에 그 주소가 나온다.
- 판정하지 않고 주소마다 한 줄을 두는 목록(`instanceNames`)은 그대로다.
- 이상 징후 화면은 선택한 기간을, 알림 화면은 최근 1시간을 판정하므로 두 목록이 다를 수 있다. 두 화면 모두 기간을 적는다.
