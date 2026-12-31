# ADR-020: Prompt Cache and Usage Log of the AI Answers

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Builds on [ADR-016](ADR-016-figures-before-the-answer.md).

## Context

An answer with all tools calls the model 5 to 7 times and sends the whole conversation each time: the 27 tools, the system prompt and every tool result so far. Such a question cost 0.4 to 1.4 USD. Nobody could see it, since the app did not record any tokens, and the bill of the account mixes several projects. A tool call without an answer could also hold a question until the browser gave up, because the gateway call had no time limit.

| Approach | For | Against |
|---|---|---|
| 1. Shorten the tool results | Fewer tokens in every call | The model may miss what was cut off, and each tool needs its own rule |
| 2. Remove old tool results from the conversation | The prompt stops growing | Bedrock refuses the reasoning blocks of a changed conversation, and the app falls back to the older model |
| 3. Mark the prompt for the cache of Bedrock | Same prompt, same answers, a read costs a twentieth | A write costs a quarter more than plain input, and a hit is not promised |

## Decision

Approach 3, with a record of what every answer uses.

- **Marks.** One mark stands after the tools and one at the end of each of the last two requests: a call reads what the call before it wrote. Bedrock looks back about 20 blocks for an entry, and a turn with many tool results can be longer than that, so the end of the request before is marked again.
- **Only with tools.** An answer over figures makes one call. Writing a cache entry that nobody reads would only cost more.
- **One log line per answer.** `ai_usage` holds source, model, form, kind, tool calls, model calls, how it ended and the four kinds of tokens. The question and the answer are not in it. The price is not either: it changes without a release, and the [runbook](../runbooks/ai-usage.md) has the query.
- **Time limits.** The tool list has 10 seconds and a tool 65, five more than the tool Lambdas are allowed. After that the model learns that the tool did not answer and goes on. Stop also ends the wait for a tool; the Lambda itself runs to its end.

## Consequences

- Measured with four real questions on live data (2026-12-31, 5 to 7 model calls each): 46 to 70 % of the prompt was read from the cache, and the four cost 1.30 USD instead of 2.07 USD with the same tokens. The saving per question was 25 to 52 %.
- The prices were checked against the bill of December: 2 USD input, 10 USD output, 2.50 USD cache write and 0.10 USD cache read per million tokens.
- What remains is mostly the first write of long tool results. Approach 1 is the next step if this is still too much.
- The history may only grow, as before. A change of an earlier turn now costs the cache as well as the reasoning.
- Time and ids do not belong in the system prompt or the tool list. The gateway gave the same list, byte for byte, in four calls in a row, so the cache of the tools is also shared between questions.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). [ADR-016](ADR-016-figures-before-the-answer.md)을 바탕으로 합니다.

## Context

모든 도구를 쓰는 답변은 모델을 5~7번 호출하고 그때마다 대화 전체를 보냅니다. 도구 27개의 설명, 시스템 프롬프트, 그때까지 받은 도구 결과가 모두 들어갑니다. 이런 질문 하나에 0.4~1.4 USD가 들었습니다. 앱이 토큰을 기록하지 않았고 계정의 청구서에는 여러 프로젝트가 섞여 있어서 이 비용은 보이지 않았습니다. 게이트웨이 호출에 제한 시간이 없어서 도구가 응답하지 않으면 브라우저가 포기할 때까지 질문이 멈추기도 했습니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 도구 결과를 줄인다 | 모든 호출의 토큰이 줄어든다 | 잘라 낸 내용을 모델이 놓칠 수 있고 도구마다 규칙이 필요하다 |
| 2. 오래된 도구 결과를 대화에서 뺀다 | 프롬프트가 더 커지지 않는다 | 대화가 바뀌면 Bedrock이 추론 블록을 거부하고 앱은 이전 모델로 넘어간다 |
| 3. 프롬프트에 Bedrock 캐시 지점을 표시한다 | 프롬프트와 답변이 같고 읽는 비용은 20분의 1이다 | 쓰는 비용은 일반 입력보다 25% 비싸고 적중이 보장되지 않는다 |

## Decision

방식 3을 선택하고 답변마다 사용량을 기록합니다.

- **캐시 지점.** 도구 목록 뒤에 하나, 최근 두 요청의 끝에 하나씩 표시합니다. 각 호출은 바로 앞의 호출이 쓴 캐시를 읽습니다. Bedrock은 약 20개 블록 앞까지만 캐시를 찾습니다. 도구 결과가 많은 차례는 이보다 길 수 있어서 앞 요청의 끝을 한 번 더 표시합니다.
- **도구를 쓸 때만 적용합니다.** 수치를 설명하는 답변은 모델을 한 번만 호출합니다. 아무도 읽지 않을 캐시를 쓰면 비용만 늘어납니다.
- **답변마다 로그 한 줄.** `ai_usage`에는 출처, 모델, 답변의 형태, 수치의 종류, 도구와 모델의 호출 횟수, 끝난 상태, 네 종류의 토큰 수가 있습니다. 질문과 답변은 남기지 않습니다. 단가는 릴리스와 무관하게 바뀌므로 로그가 아니라 [런북](../runbooks/ai-usage.md)의 쿼리에 있습니다.
- **제한 시간.** 도구 목록은 10초, 도구 호출은 65초입니다. 도구 Lambda의 제한 시간보다 5초 깁니다. 시간이 지나면 모델은 도구가 응답하지 않았다는 결과를 받고 답변을 계속합니다. 사용자가 답변을 멈추면 도구를 기다리는 것도 끝납니다. Lambda 자체는 끝까지 실행됩니다.

## Consequences

- 운영 데이터로 실제 질문 네 개를 측정했습니다(2026-12-31, 모델 호출 5~7회). 프롬프트의 46~70%를 캐시에서 읽었습니다. 같은 토큰을 캐시 없이 썼다면 2.07 USD였을 비용이 1.30 USD였고 질문별 절감은 25~52%입니다.
- 단가는 12월 청구 데이터로 확인했습니다. 100만 토큰당 입력 2 USD, 출력 10 USD, 캐시 쓰기 2.50 USD, 캐시 읽기 0.10 USD입니다.
- 남은 비용은 대부분 긴 도구 결과를 처음 쓰는 비용입니다. 더 줄여야 하면 방식 1이 다음 단계입니다.
- 대화 기록은 지금까지처럼 늘어나기만 해야 합니다. 앞의 내용을 바꾸면 추론뿐 아니라 캐시도 잃습니다.
- 시스템 프롬프트와 도구 목록에 시각이나 ID를 넣지 않습니다. 게이트웨이는 연속된 네 번의 호출에서 완전히 같은 목록을 보냈으므로 도구 목록의 캐시는 다른 질문과도 공유됩니다.
