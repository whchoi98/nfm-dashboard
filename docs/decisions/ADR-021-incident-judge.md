# ADR-021: Incidents Judged by a Lambda of Their Own

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Design with all measurements: [2026-12-31-alerts-and-incidents-design.md](../superpowers/specs/2026-12-31-alerts-and-incidents-design.md). Builds on [ADR-010](ADR-010-operator-home-by-role.md) and [ADR-016](ADR-016-figures-before-the-answer.md).

## Context

A network problem was known only to somebody who had the dashboard open, and an hour later nobody could tell that it had been there: every page computed its warnings anew and stored nothing. There was no place for "I am looking at this". Two facts about the data shaped the solution (6.75 days, 1,944 collections):

- "Critical" is not rare. One target was critical 98 % of the time. A message for each time would have been 88 a day.
- A problem goes and comes back. Of 8 problems that were gone for 30 minutes, 6 were there again within a day. "Solved" after half an hour would mostly be wrong.

| Where to judge | For | Against |
|---|---|---|
| A. At the end of the collector | No new part | A slow or failing judgement or model call harms the collection, and the collector needs the permissions for messages and models |
| B. A Lambda of its own, every minute | Neither collection nor pages are affected. One stack to deploy and to take back. A failed run is made up for a minute later | One more Lambda and stack |
| C. In the pods | Shares the cache of the pages | Two pods need a lock, and without pods there are no messages |

## Decision

Approach B: the stack `NfmDash-Incidents`.

- **One judgement for page and message.** The judge imports the functions of the operations home (`attentionItems`, same hours, default thresholds). The rules, the texts and the table live in `app/src/lib/incidents/` without React, and `judge/` holds only the order of a run.
- **An incident is a problem, not a reading.** Both ends of a connection are one incident. It stops after 30 minutes without the problem and ends after 24 hours. What comes back before that goes on. This and three buckets of five minutes with events brought 88 messages a day down to 1.9.
- **Everything critical is recorded, less is sent.** Surges, short problems and known ones are only in the history, each with the reason why it was not sent. The end of an incident is not a message either; it stands in the summary at 09:00.
- **Stored before sent.** State, incidents and events are written in one transaction with the revision of the state as its condition. Messages wait in the state until SNS has taken them. A run that is cut off can send a message twice but never lose one. Only a message that SNS refuses for its content is given up, after a day, and the incident says so.
- **People and the judge write different rows.** Owner, notes and known problems are rows of their own, so that neither can undo the other. No role can delete.
- **What could not be read is not gone.** Four categories are queried every third time only, so one collection does not show that everything was read. A service is missing only after an hour of complete collections, a surge needs two, and an incident comes closer to its end only after three in a row.
- **Silence is an alarm.** A run that worked writes how long ago every category had been read. When that is over 25 minutes (one failed collection makes 22), or no run worked, the topic of the operators hears of it. This also covers a collector that is never started, which no alarm saw before.
- **The model only explains.** The first analysis gets the stored figures and no tools. It has 25 seconds, then the message goes out without it.
- **Sending starts switched off** (`incidentSending`), so that a day of real data can be read before anybody gets a message.

## Consequences

- Replayed over 6.75 days with the code of production: 1.9 messages a day, 4 on the worst day, 3.3 recorded incidents a day. Before a rule changes, `npm -w judge run replay` gives these numbers again. More than 5 a day, or 10 on one day, is too many.
- About 5.50 USD a month (estimate), most of it for reading the flows.
- The table has a name outside `nfm-dashboard-*`, since older roles may read and delete everything with that prefix. It stays when the stack is deleted, and it can be restored to any second of the last 35 days.
- Every logged-in user may take an incident and write notes. There are two users and no groups. Before more people get access, groups have to be decided.
- Personal thresholds from the settings do not change what is recorded or sent. The settings say so.
- Services with the same name in several clusters are judged together, as on the home. The message names the clusters.
- Not covered: thresholds per namespace, changes in Kubernetes beside an incident, DNS failure rates, escalation.
- Operation: [runbook](../runbooks/incidents.md).

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). 측정값을 포함한 설계는 [2026-12-31-alerts-and-incidents-design.md](../superpowers/specs/2026-12-31-alerts-and-incidents-design.md)에 있습니다. [ADR-010](ADR-010-operator-home-by-role.md)과 [ADR-016](ADR-016-figures-before-the-answer.md)을 바탕으로 합니다.

## Context

네트워크 문제는 대시보드를 열어 둔 사람만 알 수 있었고 한 시간이 지나면 그 문제가 있었는지도 알 수 없었습니다. 화면마다 경고를 새로 계산하고 저장하지 않았기 때문입니다. 누가 확인하고 있는지 남길 곳도 없었습니다. 6.75일의 수집 1,944회에서 확인한 두 가지 사실이 설계를 정했습니다.

- "위험"은 드문 상태가 아닙니다. 한 대상은 98%의 시간 동안 "위험"이었습니다. "위험"이 될 때마다 보내면 하루 88건입니다.
- 문제는 사라졌다가 다시 나타납니다. 30분 동안 없었던 문제 8건 중 6건이 하루 안에 다시 나타났습니다. 30분 뒤에 "해결"을 보내면 대부분 틀립니다.

| 판정하는 곳 | 장점 | 단점 |
|---|---|---|
| A. 수집기의 마지막 단계 | 구성 요소가 늘지 않는다 | 판정이나 모델 호출이 느리거나 실패하면 수집에 영향을 주고 수집기에 메시지와 모델 권한이 필요하다 |
| B. 1분마다 실행하는 별도 Lambda | 수집과 화면에 영향을 주지 않는다. 스택 하나로 배포하고 되돌린다. 실패해도 1분 뒤의 실행이 이어서 처리한다 | Lambda와 스택이 하나씩 늘어난다 |
| C. 대시보드 Pod | 화면의 캐시를 함께 쓴다 | Pod가 두 개라 잠금이 필요하고 Pod가 없으면 메시지도 없다 |

## Decision

방식 B를 선택해 `NfmDash-Incidents` 스택을 만듭니다.

- **화면과 메시지의 판정이 같습니다.** 운영 홈의 함수(`attentionItems`), 같은 두 시간, 기본 임계값을 그대로 씁니다. 규칙, 문구, 테이블은 React가 없는 `app/src/lib/incidents/`에 있고 `judge/`에는 한 번 실행하는 순서만 있습니다.
- **건 하나는 측정값 하나가 아니라 문제 하나입니다.** 연결의 양쪽 끝은 한 건입니다. 30분 동안 없으면 멈춤, 24시간 동안 없으면 종료이고 그 전에 다시 나타나면 같은 건으로 이어집니다. 이 규칙과 이벤트가 있는 5분 구간 3개 조건으로 하루 88건이 1.9건으로 줄었습니다.
- **"위험"은 모두 기록하고 일부만 보냅니다.** 급증, 짧은 문제, 알고 있는 문제는 이력에만 남기고 보내지 않은 이유를 함께 적습니다. 종료도 따로 보내지 않고 09:00의 하루 요약에 적습니다.
- **저장한 뒤에 보냅니다.** 상태, 건, 경과를 한 트랜잭션으로 쓰고 상태의 번호를 조건으로 겁니다. 메시지는 SNS가 받을 때까지 상태에 남아 있습니다. 실행이 중간에 끊기면 메시지가 두 번 갈 수는 있어도 없어지지는 않습니다. SNS가 내용 때문에 거절한 메시지만 하루 뒤에 포기하고 그 건에 이유를 남깁니다.
- **사람과 판정 Lambda는 서로 다른 행에 씁니다.** 담당자, 메모, 알고 있는 문제는 별도 행이라 서로의 값을 덮어쓰지 않습니다. 삭제 권한은 어느 역할에도 없습니다.
- **읽지 못한 것을 사라진 것으로 보지 않습니다.** 네 범주는 세 번에 한 번만 조회하므로 수집 하나가 성공해도 모두 읽었다고 할 수 없습니다. 사라진 서비스는 1시간, 급증은 2시간의 수집이 모두 성공했을 때만 판정하고, 멈춤과 종료로 가는 시간은 세 번 이어서 성공했을 때만 셉니다.
- **조용하면 알람입니다.** 성공한 실행은 모든 범주를 마지막으로 읽은 것이 몇 분 전인지 남깁니다. 25분(수집 한 번이 실패하면 22분)을 넘거나 성공한 실행이 없으면 운영 토픽으로 알립니다. 지금까지 어떤 알람도 찾지 못한, 수집기가 아예 실행되지 않는 경우도 여기에 포함됩니다.
- **모델은 설명만 합니다.** AI 1차 분석은 저장한 수치만 받고 도구를 쓰지 않습니다. 25초 안에 끝나지 않으면 분석 없이 보냅니다.
- **보내기는 꺼진 채로 시작합니다**(`incidentSending`). 메시지를 받기 전에 하루치 실제 데이터를 확인할 수 있습니다.

## Consequences

- 운영과 같은 코드로 6.75일을 다시 계산하면 하루 1.9건, 가장 많은 날 4건을 보내고 하루 3.3건을 기록합니다. 규칙을 바꾸기 전에 `npm -w judge run replay`로 다시 셉니다. 하루 평균 5건이나 하루 10건을 넘으면 너무 많습니다.
- 한 달 약 5.50 USD로 추정합니다. 대부분 플로우를 읽는 비용입니다.
- 테이블 이름은 `nfm-dashboard-*`에 해당하지 않습니다. 이전 역할들이 그 접두어의 모든 테이블을 읽고 일부는 지울 수 있기 때문입니다. 스택을 지워도 테이블은 남고 최근 35일의 어느 시점으로든 복구할 수 있습니다.
- 로그인한 사용자는 모두 담당자를 맡고 메모를 쓸 수 있습니다. 지금은 사용자가 2명이고 그룹이 없습니다. 사용자를 늘리기 전에 그룹을 정해야 합니다.
- 설정 화면의 개인 임계값은 기록과 발송에 영향을 주지 않으며 설정 화면에도 그렇게 적혀 있습니다.
- 여러 클러스터에 이름이 같은 서비스가 있으면 운영 홈처럼 함께 판정합니다. 메시지에 클러스터 이름을 적습니다.
- 다루지 않는 것: 네임스페이스별 임계값, 이상과 함께 보는 Kubernetes 변경, DNS 실패율, 에스컬레이션.
- 운영 방법: [런북](../runbooks/incidents.md).
