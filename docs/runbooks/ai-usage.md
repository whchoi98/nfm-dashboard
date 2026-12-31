# Runbook: What the AI Answers Cost

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
Every answer of the chat and of the AI diagnosis writes one line with its tokens to the log of
the pods (ADR-020). The question and the answer are never in it. The first analysis of an incident
(`source` `incident`) writes the same line to the log of its Lambda, `/aws/lambda/nfm-incidents-judge`.

```json
{"event":"ai_usage","source":"chat","model":"global.anthropic.claude-sonnet-5-6","form":"full","kind":null,"tools":21,"ended":"done","calls":6,"input":1285,"cacheRead":135240,"cacheWrite":56054,"output":5513}
```

| Field | Meaning |
|---|---|
| `source` | `chat`, `diagnose`, or `incident` (only in the log of the Lambda) |
| `form`, `kind` | Form of the answer (`short`, `deep`, `full`) and kind of the figures shown before it; only `chat` |
| `tools` | Tool calls; only `chat` |
| `ended` | `done`, `error`, or `stopped` when the user stopped it or left. The tokens of a call that was cut off are missing |
| `calls` | Model calls, with the one for the follow-up questions |
| `input`, `cacheRead`, `cacheWrite` | The prompt in three parts that never overlap: not cached, read from the cache, written to it |

## When to Use
- The Bedrock bill is higher than expected.
- The prompt, the tools or the model changed and the effect on cost has to be seen.
- `cacheRead` has to be checked after a change of the agent loop.

## Prerequisites
- Read access to CloudWatch Logs in `ap-northeast-2`, log group `/aws/containerinsights/icn-eks-01/application` (kept 30 days).

## Procedure

### 1. Cost per day
CloudWatch, Logs Insights, the log group above:
```text
filter kubernetes.namespace_name = "nfm-dashboard" and log_processed.event = "ai_usage"
| stats count(*) as answers, sum(log_processed.calls) as calls, sum(log_processed.output) as output,
    (sum(log_processed.input) * 2 + sum(log_processed.cacheRead) * 0.1 + sum(log_processed.cacheWrite) * 2.5
      + sum(log_processed.output) * 10) / 1000000 as usd
  by bin(1d) as day, log_processed.source as source, log_processed.form as form
| sort day desc, usd desc
```
The four numbers are USD per million tokens of Claude Sonnet 5.6 and 5.5 with global cross-Region
inference, taken from the bill of December 2026. Read them again when the model changes:
```bash
aws ce get-cost-and-usage --region us-east-1 --time-period Start=2026-12-01,End=2026-12-31 \
  --granularity MONTHLY --metrics UnblendedCost UsageQuantity --group-by Type=DIMENSION,Key=USAGE_TYPE \
  --query "ResultsByTime[].Groups[?contains(Keys[0], 'claude-sonnet-5-6')]"
```
Cost divided by quantity is the price of 1,000 tokens. Other projects use the same account, so the
bill shows more tokens than the log.

In the log group of the Lambda the fields have no prefix:
```text
filter event = "ai_usage"
| stats count(*) as analyses, (sum(input) * 2 + sum(output) * 10) / 1000000 as usd by bin(1d) as day
| sort day desc
```

### 2. Is the cache read?
```text
filter kubernetes.namespace_name = "nfm-dashboard" and log_processed.event = "ai_usage" and log_processed.tools > 0
| stats count(*) as answers, avg(log_processed.calls) as calls,
    100 * sum(log_processed.cacheRead) / (sum(log_processed.input) + sum(log_processed.cacheRead) + sum(log_processed.cacheWrite)) as read_percent
  by bin(1d) as day
| sort day desc
```
46 to 70 % were read in four questions with 5 to 7 calls (2026-12-31).

### 3. The share is close to 0
The start of the prompt differs from call to call. Look for a time, an id or an unsorted list that
came into the tools, the system prompt or an earlier turn. An answer with a single call has nothing
to read, which is normal.

## Verification
- An answer in the chat is followed by one `ai_usage` line within about a minute.

## Rollback
- The cache is switched off by leaving out the third argument of `sendConverseStream` in
  `app/src/app/api/ai/route.ts`. Answers stay the same, only the cost rises.

## Notes
- Amazon Bedrock does not promise a cache hit, least of all with cross-Region inference.
- An entry of the cache lives for 5 minutes after its last use.

---

<a id="korean"></a>

# 한국어

## 개요
챗봇과 AI 진단은 답변마다 사용한 토큰 수를 Pod 로그에 한 줄로 남깁니다(ADR-020). 질문과 답변의
내용은 남기지 않습니다. 이상의 1차 분석(`source`가 `incident`)은 같은 줄을 Lambda의 로그
`/aws/lambda/nfm-incidents-judge`에 남깁니다.

```json
{"event":"ai_usage","source":"chat","model":"global.anthropic.claude-sonnet-5-6","form":"full","kind":null,"tools":21,"ended":"done","calls":6,"input":1285,"cacheRead":135240,"cacheWrite":56054,"output":5513}
```

| 필드 | 의미 |
|---|---|
| `source` | `chat`(챗봇), `diagnose`(AI 진단), `incident`(이상의 1차 분석, Lambda의 로그에만 있음) |
| `form`, `kind` | 답변의 형태(`short`, `deep`, `full`)와 먼저 보여 준 수치의 종류. `chat`에만 있음 |
| `tools` | 도구 호출 횟수. `chat`에만 있음 |
| `ended` | `done`, `error`, 사용자가 멈추거나 화면을 떠난 `stopped`. 중간에 끊긴 호출의 토큰은 빠짐 |
| `calls` | 모델 호출 횟수. 이어서 물을 질문을 만드는 호출도 포함 |
| `input`, `cacheRead`, `cacheWrite` | 프롬프트를 겹치지 않게 나눈 세 부분. 캐시를 쓰지 않은 토큰, 캐시에서 읽은 토큰, 캐시에 쓴 토큰 |

## 사용 시점
- Bedrock 청구액이 예상보다 많을 때
- 프롬프트, 도구, 모델을 바꾼 뒤 비용의 변화를 확인할 때
- 도구 호출 반복 구조를 바꾼 뒤 `cacheRead`를 확인할 때

## 사전 요구사항
- `ap-northeast-2`의 CloudWatch Logs 읽기 권한. 로그 그룹은 `/aws/containerinsights/icn-eks-01/application`이고 30일 동안 보관합니다.

## 절차

### 1. 날짜별 비용
CloudWatch의 Logs Insights에서 위 로그 그룹을 선택하고 실행합니다.
```text
filter kubernetes.namespace_name = "nfm-dashboard" and log_processed.event = "ai_usage"
| stats count(*) as answers, sum(log_processed.calls) as calls, sum(log_processed.output) as output,
    (sum(log_processed.input) * 2 + sum(log_processed.cacheRead) * 0.1 + sum(log_processed.cacheWrite) * 2.5
      + sum(log_processed.output) * 10) / 1000000 as usd
  by bin(1d) as day, log_processed.source as source, log_processed.form as form
| sort day desc, usd desc
```
숫자 네 개는 글로벌 교차 리전 추론으로 쓰는 Claude Sonnet 5.6과 5.5의 100만 토큰당 단가(USD)이며
2026년 12월 청구 데이터에서 확인했습니다. 모델을 바꾸면 다시 확인합니다.
```bash
aws ce get-cost-and-usage --region us-east-1 --time-period Start=2026-12-01,End=2026-12-31 \
  --granularity MONTHLY --metrics UnblendedCost UsageQuantity --group-by Type=DIMENSION,Key=USAGE_TYPE \
  --query "ResultsByTime[].Groups[?contains(Keys[0], 'claude-sonnet-5-6')]"
```
비용을 사용량으로 나눈 값이 1,000토큰의 단가입니다. 같은 계정을 다른 프로젝트도 쓰므로 청구
데이터의 토큰은 로그보다 많습니다.

Lambda의 로그 그룹에서는 필드 이름에 접두어가 없습니다.
```text
filter event = "ai_usage"
| stats count(*) as analyses, (sum(input) * 2 + sum(output) * 10) / 1000000 as usd by bin(1d) as day
| sort day desc
```

### 2. 캐시를 읽고 있는지 확인
```text
filter kubernetes.namespace_name = "nfm-dashboard" and log_processed.event = "ai_usage" and log_processed.tools > 0
| stats count(*) as answers, avg(log_processed.calls) as calls,
    100 * sum(log_processed.cacheRead) / (sum(log_processed.input) + sum(log_processed.cacheRead) + sum(log_processed.cacheWrite)) as read_percent
  by bin(1d) as day
| sort day desc
```
모델을 5~7번 호출한 질문 네 개에서 46~70%를 캐시에서 읽었습니다(2026-12-31).

### 3. 비율이 0에 가까울 때
호출마다 프롬프트의 앞부분이 달라진 것입니다. 도구 목록, 시스템 프롬프트, 이전 대화에 시각이나 ID,
순서가 바뀌는 목록이 들어갔는지 확인합니다. 모델을 한 번만 호출한 답변은 읽을 캐시가 없으므로
정상입니다.

## 검증
- 챗봇이 답변하면 1분쯤 안에 `ai_usage` 로그가 한 줄 생깁니다.

## 롤백
- `app/src/app/api/ai/route.ts`에서 `sendConverseStream`의 세 번째 인자를 빼면 캐시를 쓰지 않습니다.
  답변은 같고 비용만 늘어납니다.

## 참고
- Amazon Bedrock은 캐시 적중을 보장하지 않습니다. 교차 리전 추론에서는 적중률이 더 낮아질 수 있습니다.
- 캐시는 마지막으로 쓴 뒤 5분 동안 유지됩니다.
