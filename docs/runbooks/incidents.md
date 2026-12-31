# Runbook: Incidents and Their Messages

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
The Lambda `nfm-incidents-judge` looks every minute for a new collection, judges it with the rules
of the operations home, records incidents in the table `nfm-incidents` and sends messages to the
SNS topic `nfm-incidents` (ADR-021). All of it is in the stack `NfmDash-Incidents`. The page is
`/incidents`, the state of the judge is on `/system`.

| Part | Name |
|---|---|
| Messages about network problems | topic `nfm-incidents` |
| Messages about the judge and the collection | topic `nfm-dashboard-alarms`, alarms `nfm-incidents-collection` and `nfm-incidents-messages` |
| Log | `/aws/lambda/nfm-incidents-judge`, 30 days |

## When to Use
- First deployment, or an address has to be added or removed.
- One of the two alarms went off.
- Too many messages, or a message was expected and did not come.

## Prerequisites
- AWS credentials for account `<ACCOUNT_ID>`, region `ap-northeast-2`.
- For a deployment: `npm -w judge run build` first.

## Procedure

### 1. Deploy
```bash
npm -w judge run build
cd infra && npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused
```
The pods need `NfmDash-Eks` with the permission for the table before the page works. The alarm
`nfm-incidents-collection` may be in `ALARM` for the first minutes, because it has no data yet.

### 2. Add an address
Addresses are not in the repository, which is public.
```bash
TOPIC=$(aws cloudformation describe-stacks --stack-name NfmDash-Incidents \
  --query "Stacks[0].Outputs[?OutputKey=='TopicArn'].OutputValue" --output text)
aws sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint <ADDRESS>
aws sns subscribe --topic-arn "${TOPIC%nfm-incidents}nfm-dashboard-alarms" --protocol email --notification-endpoint <ADDRESS>
```
Each address gets a mail with a link that confirms the subscription. Then send a test:
```bash
aws sns publish --topic-arn "$TOPIC" --subject "[NFM] test" --message "Test of the incident messages"
```
Slack: connect the channel in Amazon Q Developer in chat applications and choose this topic. The
messages already carry the format it needs.

### 3. Switch sending on
Read a day of incidents first. On `/incidents`, open those that say "Not sent, because messages are
switched off": these would have been messages. Ten or fewer in a day and the same targets as on the
operations home are as expected. Then write it into
`infra/cdk.json`, so that no later deployment switches it off again, and deploy as in step 1:
```json
"incidentSending": "on"
```
Incidents that would have been a message before are not sent as new. They are in the summary at 09:00
Korean time. One that was only recorded until then is sent as soon as it meets the condition.

### 4. Stop everything at once
```bash
aws cloudwatch disable-alarm-actions --alarm-names nfm-incidents-collection nfm-incidents-messages
aws lambda put-function-concurrency --function-name nfm-incidents-judge --reserved-concurrent-executions 0
```
Pages and collection go on. The history shows what is stored. To start again, use `1` instead of `0`
and `enable-alarm-actions`. To stop the messages only, set `incidentSending` to `off` and deploy.

### 5. Alarm `nfm-incidents-collection`
For more than 25 minutes some category of the flows was not collected, or the judge does not run. Look
at `/system` first. One failed collection makes 22 minutes and no alarm: every category is only read
again after three complete collections.

| What `/system` shows | Next |
|---|---|
| Collection delayed or failed | [Collector errors](incident-response.md), log `/aws/lambda/nfm-dashboard-collector` |
| One in three collections with failed queries | One of the four categories that are queried every third time (Internet, S3, DynamoDB, other Region) fails: log of the collector |
| Collection normal, judge delayed | Log of the judge, below |

### 6. Alarm `nfm-incidents-messages`
SNS did not take a message for more than 10 minutes. Look for `message_not_sent` in the log.

| Error | What happens |
|---|---|
| Name begins with `InvalidParameter`: SNS refuses this one message for its subject, text or size | The messages after it go out. It is tried every minute for 24 hours, then it is given up and the incident says so |
| Anything else: no permission, no topic, no answer | All messages wait and go out when the cause is gone |

### 7. Read the log
CloudWatch, Logs Insights, log group `/aws/lambda/nfm-incidents-judge`:
```text
filter @message like /"event"|ERROR|Task timed out/
| sort @timestamp desc | limit 50
```

| Event | Meaning |
|---|---|
| `judged` | Something changed: collection, open incidents, kinds of changes, waiting messages. No line when nothing changed |
| `message_not_sent` | SNS refused or did not answer; the next minute tries again (step 6) |
| `health_not_read` | CloudWatch did not give the health of the monitors; the next minute tries again |
| `incident_analysis_failed`, `analysis_not_kept` | The message went out without a first analysis |
| `judged_by_somebody_else` | Another run wrote in between. Once is harmless; often means that the function runs twice at a time |
| `ai_usage`, `source` `incident` | Tokens of a first analysis ([cost](ai-usage.md)) |

### 8. A message was expected and did not come
Open the incident on `/incidents`. If it was recorded, the panel says why it was not sent: a surge
only, too short (events in fewer than 3 buckets of five minutes), known problem, more than 20 on that
day, sending off, refused by SNS, or it met the condition before sending was switched on. If it is not there, the operations home did not call it critical in that hour.

### 9. Too many messages
Mark the incident as a known problem (up to 30 days): its targets and kinds are then only counted in
the summary. Before a rule changes, count what the new rule would have sent in the past days:
```bash
npm -w judge run replay -- --days 6.75 --out /tmp/replay.jsonl
```
It only reads. More than 5 a day, or 10 on one day, is too many. The file has names of real services;
do not commit it.

## Verification
- `/system`: the step "Judge" is normal and its age is under 15 minutes.
- Both alarms are `OK`.
- The open incidents at "critical" are the targets that the operations home lists as critical.

## Rollback
- Messages off: `incidentSending` to `off`, deploy. All off: step 4.
- Older code: check out the commit, build `judge`, deploy the stack. The table keeps its form.
- Deleting the stack leaves the table. A new stack then fails because the name exists; take the table
  into it with `cdk import`.
- Lost or damaged data: `aws dynamodb restore-table-to-point-in-time` creates a new table. Copy the rows back.

## Notes
- Last verified: step 1 on 2026-12-31 in production, with sending off, and the page with image `4f51002`. Steps 2 and 3 are not done yet.
- A run takes under 2 seconds when there is something to judge and 300 MB of memory.
- Rows expire 400 days after their last change.

---

<a id="korean"></a>

# 한국어

## 개요
`nfm-incidents-judge` Lambda는 1분마다 새 수집이 있는지 확인하고 운영 홈의 규칙으로 판정합니다. 이상은
`nfm-incidents` 테이블에 기록하고 메시지는 `nfm-incidents` SNS 토픽으로 보냅니다(ADR-021). 모두
`NfmDash-Incidents` 스택에 있습니다. 이력은 `/incidents`에서, 판정 상태는 `/system`에서 봅니다.

| 구성 요소 | 이름 |
|---|---|
| 네트워크 문제 메시지 | 토픽 `nfm-incidents` |
| 판정과 수집의 장애 메시지 | 토픽 `nfm-dashboard-alarms`, 알람 `nfm-incidents-collection`과 `nfm-incidents-messages` |
| 로그 | `/aws/lambda/nfm-incidents-judge`, 30일 보관 |

## 사용 시점
- 처음 배포하거나 받을 주소를 추가하고 뺄 때
- 두 알람 중 하나가 울렸을 때
- 메시지가 너무 많거나 올 메시지가 오지 않았을 때

## 사전 요구사항
- 계정 `<ACCOUNT_ID>`, 리전 `ap-northeast-2`의 AWS 자격 증명
- 배포할 때는 먼저 `npm -w judge run build`

## 절차

### 1. 배포
```bash
npm -w judge run build
cd infra && npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused
```
화면을 쓰려면 테이블 권한이 들어간 `NfmDash-Eks`도 배포해야 합니다. `nfm-incidents-collection` 알람은 처음
몇 분 동안 데이터가 없어 `ALARM`일 수 있습니다.

### 2. 받을 주소 추가
저장소가 공개되어 있으므로 주소는 저장소에 적지 않습니다.
```bash
TOPIC=$(aws cloudformation describe-stacks --stack-name NfmDash-Incidents \
  --query "Stacks[0].Outputs[?OutputKey=='TopicArn'].OutputValue" --output text)
aws sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint <ADDRESS>
aws sns subscribe --topic-arn "${TOPIC%nfm-incidents}nfm-dashboard-alarms" --protocol email --notification-endpoint <ADDRESS>
```
주소마다 구독을 확인하는 링크가 메일로 옵니다. 확인한 뒤 시험 메시지를 보냅니다.
```bash
aws sns publish --topic-arn "$TOPIC" --subject "[NFM] test" --message "Test of the incident messages"
```
Slack은 Amazon Q Developer in chat applications에서 채널을 연결하고 이 토픽을 선택합니다. 메시지에는 필요한
형식이 이미 들어 있습니다.

### 3. 보내기 켜기
먼저 하루치 이상을 확인합니다. `/incidents`에서 "메시지 보내기가 꺼져 있어 보내지 않았습니다"로 나오는 건이
보냈을 메시지입니다. 하루 10건 이하이고 대상이 운영 홈과 같으면 예상한 상태입니다. 그다음 `infra/cdk.json`에 적고 1번처럼 배포합니다. 파일에
적어야 다음 배포에서 다시 꺼지지 않습니다.
```json
"incidentSending": "on"
```
켜기 전에 이미 보내는 조건에 해당한 건은 새 이상으로 보내지 않고 09:00(한국 시간)의 하루 요약에 적습니다.
그때까지 기록만 하던 건은 조건에 해당하는 때에 보냅니다.

### 4. 한 번에 모두 멈추기
```bash
aws cloudwatch disable-alarm-actions --alarm-names nfm-incidents-collection nfm-incidents-messages
aws lambda put-function-concurrency --function-name nfm-incidents-judge --reserved-concurrent-executions 0
```
화면과 수집은 계속 동작하고 이력에는 저장된 내용이 나옵니다. 다시 시작하려면 `0` 대신 `1`을 쓰고
`enable-alarm-actions`를 실행합니다. 메시지만 멈추려면 `incidentSending`을 `off`로 바꿔 배포합니다.

### 5. `nfm-incidents-collection` 알람
25분 넘게 수집하지 못한 범주가 있거나 판정이 실행되지 않는 상태입니다. `/system`을 먼저 봅니다. 수집 한 번이
실패하면 22분까지 늘고 알람은 울리지 않습니다. 세 번 이어서 성공해야 모든 범주를 다시 읽은 것이기 때문입니다.

| `/system`의 표시 | 다음 확인 |
|---|---|
| 수집이 지연이나 실패 | [수집기 오류](incident-response.md), 로그 `/aws/lambda/nfm-dashboard-collector` |
| 수집 세 번에 한 번꼴로 조회 실패 | 세 번에 한 번만 조회하는 범주(인터넷, S3, DynamoDB, 다른 리전)의 실패. 수집기 로그 |
| 수집은 정상이고 판정이 지연 | 아래 판정 로그 |

### 6. `nfm-incidents-messages` 알람
SNS가 10분 넘게 메시지를 받지 않은 상태입니다. 로그에서 `message_not_sent`를 찾습니다.

| 오류 | 동작 |
|---|---|
| 이름이 `InvalidParameter`로 시작: 제목, 본문, 크기 때문에 SNS가 그 메시지 하나를 거절 | 뒤의 메시지는 먼저 나갑니다. 거절된 메시지는 24시간 동안 1분마다 다시 시도한 뒤 포기하고 그 건에 이유를 남깁니다 |
| 그 밖의 오류: 권한 없음, 토픽 없음, 응답 없음 | 모든 메시지가 기다렸다가 원인이 없어지면 나갑니다 |

### 7. 로그 읽기
CloudWatch의 Logs Insights에서 로그 그룹 `/aws/lambda/nfm-incidents-judge`를 선택합니다.
```text
filter @message like /"event"|ERROR|Task timed out/
| sort @timestamp desc | limit 50
```

| 이벤트 | 뜻 |
|---|---|
| `judged` | 바뀐 것이 있음. 수집 시각, 종료되지 않은 건수, 변경 종류, 기다리는 메시지 수. 바뀐 것이 없으면 줄이 없음 |
| `message_not_sent` | SNS가 거절했거나 응답하지 않음. 1분 뒤 다시 시도(6단계) |
| `health_not_read` | CloudWatch에서 모니터 상태를 읽지 못함. 1분 뒤 다시 시도 |
| `incident_analysis_failed`, `analysis_not_kept` | AI 1차 분석 없이 메시지를 보냄 |
| `judged_by_somebody_else` | 그사이 다른 실행이 먼저 씀. 한 번은 문제가 없고 자주 나오면 함수가 동시에 두 번 실행되는 것 |
| `ai_usage`, `source`가 `incident` | AI 1차 분석의 토큰 수([비용](ai-usage.md)) |

### 8. 올 메시지가 오지 않았을 때
`/incidents`에서 그 건을 엽니다. 기록된 건이면 보내지 않은 이유가 패널에 있습니다. 급증만 있었거나, 짧았거나(이벤트가
있는 5분 구간이 3개 미만), 알고 있는 문제이거나, 그날 20건을 넘었거나, 보내기가 꺼져 있었거나, SNS가 거절했거나, 보내기를 켜기
전에 이미 조건에 해당한 경우입니다. 이력에
없으면 그 시간에 운영 홈에서도 "위험"이 아니었습니다.

### 9. 메시지가 너무 많을 때
그 건을 알고 있는 문제로 표시합니다(최대 30일). 그 대상과 종류는 하루 요약에 건수로만 나옵니다. 규칙을 바꾸기
전에는 새 규칙이 지난 며칠 동안 몇 건을 보냈을지 셉니다.
```bash
npm -w judge run replay -- --days 6.75 --out /tmp/replay.jsonl
```
읽기만 합니다. 하루 평균 5건이나 하루 10건을 넘으면 너무 많습니다. 파일에는 실제 서비스 이름이 있으므로
커밋하지 않습니다.

## 검증
- `/system`의 판정 단계가 정상이고 지난 시간이 15분 미만입니다.
- 두 알람이 `OK`입니다.
- 진행 중인 "위험" 건의 대상이 운영 홈에 "위험"으로 나오는 대상과 같습니다.

## 롤백
- 메시지만 끄기: `incidentSending`을 `off`로 바꿔 배포합니다. 모두 끄기: 4번.
- 이전 코드로 되돌리기: 그 커밋에서 `judge`를 빌드하고 스택을 배포합니다. 테이블의 형식은 그대로입니다.
- 스택을 지워도 테이블은 남습니다. 새 스택은 같은 이름이 있어 실패하므로 `cdk import`로 테이블을 스택에 넣습니다.
- 데이터를 잃었을 때: `aws dynamodb restore-table-to-point-in-time`으로 새 테이블을 만들고 행을 다시 복사합니다.

## 참고
- 마지막 확인: 2026-12-31에 운영 환경에서 1번을 실행했고(보내기 꺼짐) 이미지 `4f51002`로 화면을 확인했습니다. 2번과 3번은 아직 하지 않았습니다.
- 판정할 것이 있을 때 한 번 실행하는 데 2초 미만이 걸리고 메모리는 300MB를 씁니다.
- 행은 마지막 변경에서 400일 뒤 지워집니다.
