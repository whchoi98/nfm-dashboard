# ADR-016: Figures from the Pages Before the Answer of the Model

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Design: [the design document](../superpowers/specs/2026-12-30-chatbot-decider-design.md). The Decider server itself is not deployed: without `DECIDER_URL` a typed question is answered as before.

## Context

A question to the chat took 33.6 seconds and about 0.22 USD on average (five questions, 2026-12-30). Most of that went into tool calls that read what the dashboard already holds in memory, and the user saw no number until the end. The same value could also differ from the one on the page, because the model added it up itself.

| Approach | For | Against |
|---|---|---|
| 1. A faster or smaller model for everything | Little code | The tool calls stay, and so do the numbers added up by a model |
| 2. The model picks one of a few figure tools | One path for all questions | One more model call before the first number |
| 3. A classifier picks one of ten analyses, code computes the figures, the model explains them | The first number needs no language model, and it equals the page | A classifier has to run somewhere, and it can be wrong |

## Decision

Approach 3, with a fallback to the way before it at every step.

- **Kind.** A question of a button (suggested question, "Ask AI") brings its kind along. A typed question goes to the Strands Decider at `DECIDER_URL`, which answers three questions in one request: the kind out of ten, whether deep reasoning is needed, whether AWS resources have to be looked up.
- **The Decider never blocks an answer.** It has 1 second. A missing URL, a timeout, an error, a confidence below 0.6 or the kind `none` lead to the answer with all tools. After three failures in a row it is not asked for 30 seconds. The log holds state, kind, confidence and time, never the question.
- **Figures.** `app/src/app/api/ai/figures.ts` calls the route handlers of the pages in the process, with the query string the page would send. Function, cache and value are therefore those of the page. Where no path has an RTT, the RTT per monitor of the last hour is read from CloudWatch, and a note says so. Range, namespace and category come from the question by fixed rules, otherwise from the filters of the page. A range that the data does not have gives no figures instead of others. The limit is 10 seconds.
- **Shown first.** The figures are their own event (`figures`) and stand above the answer with a link to the page that shows the same values. They are keys and raw numbers, translated in the browser, and they are part of the saved Markdown and HTML.
- **Answer.** Sonnet explains the figures: `low` and at most five sentences for a simple question, `medium` for a deep one, tools only if resources have to be looked up. "Analyze in detail" asks the same question again with `medium` and all tools.
- **Two unclear answers mean yes.** If the Decider is not sure whether deep reasoning or a lookup is needed, both are taken: the cost is time, while a shallow answer costs trust.

## Consequences

- Measured on live data with the correct kind given (20 questions, 2026-12-31): the first number after 0.2 seconds in the median (up to 8 seconds for 7 days with a cold cache), the end of a short answer after 4.9 seconds and about 0.01 USD. Of 525 numbers in 40 answers none was wrong.
- `low` had the right conclusion in 19 of 20 questions. The miss was a list of AWS resources with one entry missing, a question that the app answers with `medium` and all tools.
- The hit rate of the Decider on these ten descriptions has not been measured. An earlier trial with other wording had 11 of 12. Measure it before `DECIDER_URL` is set in production.
- A wrong kind shows figures for another question. Their title says what they are, the model is told to say so, and "Analyze in detail" is one click away.
- A change of a page API is a change of the figures. `figures.test.ts` runs the real handlers, so a renamed field fails there.
- The map knows links between groups only. For one Pod or one node of a larger group the figures show its own values first, and the peers are those of the group, which a note says.
- Questions that need tools stay slow and cost 0.4 to 1.4 USD, since tool results are sent again with every call.
- `/system` shows the Decider and the step of the figures. Not configured is shown as unused, never as normal.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). 설계는 [설계 문서](../superpowers/specs/2026-12-30-chatbot-decider-design.md)에 있습니다. Decider 서버는 아직 배포하지 않았습니다. `DECIDER_URL`이 없으면 직접 입력한 질문은 이전과 똑같이 답합니다.

## Context

챗봇의 답변에는 평균 33.6초와 약 0.22 USD가 들었습니다(질문 5개, 2026-12-30). 대부분은 대시보드가 이미 메모리에 가지고 있는 값을 도구로 다시 읽는 시간이었고 사용자는 끝날 때까지 수치를 보지 못했습니다. 모델이 직접 더한 값이라 화면의 값과 다를 수도 있었습니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 모든 질문에 더 빠르거나 작은 모델을 쓴다 | 코드가 적다 | 도구 호출과 모델이 더한 수치가 그대로 남는다 |
| 2. 모델이 수치 도구 몇 개 중 하나를 고른다 | 모든 질문의 경로가 하나이다 | 첫 수치 전에 모델 호출이 한 번 더 필요하다 |
| 3. 분류기가 분석 10종 중 하나를 고르고 코드가 수치를 계산하고 모델이 설명한다 | 첫 수치에 언어 모델이 필요 없고 화면의 값과 같다 | 분류기를 운영해야 하고 분류가 틀릴 수 있다 |

## Decision

방식 3을 선택했고 단계마다 이전 방식으로 돌아갈 수 있게 했습니다.

- **분석 종류.** 버튼으로 보내는 질문(추천 질문, "AI에 질문")은 종류를 함께 보냅니다. 직접 입력한 질문은 `DECIDER_URL`의 Strands Decider에 보냅니다. 요청 한 번으로 분석 종류 10개 중 하나, 깊은 추론이 필요한지, AWS 리소스를 조회해야 하는지를 받습니다.
- **Decider는 답변을 막지 않습니다.** 제한 시간은 1초입니다. URL이 없거나 시간이 지났거나 오류가 났거나 확신도가 0.6 미만이거나 종류가 `none`이면 모든 도구를 쓰는 답변으로 진행합니다. 세 번 연속 실패하면 30초 동안 호출하지 않습니다. 로그에는 상태, 종류, 확신도, 시간만 남기고 질문은 남기지 않습니다.
- **수치.** `app/src/app/api/ai/figures.ts`가 화면의 라우트 핸들러를 같은 프로세스에서 화면과 같은 쿼리 문자열로 호출합니다. 따라서 함수, 캐시, 값이 화면과 같습니다. RTT가 있는 경로가 없으면 최근 1시간의 모니터별 RTT를 CloudWatch에서 읽고 그렇게 안내합니다. 기간, 네임스페이스, 범주는 정해진 규칙으로 질문에서 읽고 없으면 화면의 필터를 씁니다. 데이터에 없는 기간을 물으면 다른 기간의 수치를 대신 보여 주지 않습니다. 제한 시간은 10초입니다.
- **먼저 표시합니다.** 수치는 별도 이벤트(`figures`)로 보내고 답변 위에 같은 값을 보여 주는 화면의 링크와 함께 표시합니다. 키와 원래 숫자만 보내고 번역은 브라우저가 합니다. 저장한 Markdown과 HTML에도 포함됩니다.
- **답변.** Sonnet이 수치를 설명합니다. 단순한 질문은 `low`와 다섯 문장 이내, 깊은 질문은 `medium`이며 도구는 리소스를 조회해야 할 때만 씁니다. "자세히 분석"은 같은 질문을 `medium`과 모든 도구로 다시 답합니다.
- **확실하지 않으면 필요하다고 봅니다.** 깊은 추론이나 조회가 필요한지 Decider가 확신하지 못하면 둘 다 필요한 것으로 처리합니다. 시간이 더 들지만 얕은 답변은 신뢰를 떨어뜨립니다.

## Consequences

- 올바른 종류를 지정하고 운영 데이터로 측정했습니다(질문 20개, 2026-12-31). 첫 수치는 중앙값 0.2초(캐시가 없는 7일은 최대 8초), 짧은 답변은 4.9초에 끝났고 비용은 약 0.01 USD였습니다. 답변 40개에 나온 수치 525개 중 틀린 값은 없었습니다.
- `low`는 20개 중 19개에서 결론이 맞았습니다. 틀린 하나는 AWS 리소스 목록에서 한 항목이 빠진 답변이며 앱은 이런 질문을 `medium`과 모든 도구로 답합니다.
- 이 10개 설명으로 Decider의 적중률을 측정하지 않았습니다. 다른 문구를 쓴 이전 시험에서는 12개 중 11개가 맞았습니다. 운영에 `DECIDER_URL`을 설정하기 전에 측정해야 합니다.
- 종류가 틀리면 다른 질문의 수치가 표시됩니다. 표의 제목에 무엇의 수치인지 나오고 모델은 질문과 맞지 않으면 그렇게 말하도록 지시받으며 "자세히 분석"으로 다시 물을 수 있습니다.
- 화면 API를 바꾸면 수치도 바뀝니다. `figures.test.ts`가 실제 핸들러를 실행하므로 필드 이름이 바뀌면 테스트가 실패합니다.
- 지도에는 묶음 사이의 연결만 있습니다. 큰 묶음에 속한 Pod나 노드 하나를 물으면 그 대상의 값을 먼저 보여 주고 통신 상대는 묶음 전체의 값이라고 안내합니다.
- 도구가 필요한 질문은 여전히 느리고 0.4~1.4 USD가 듭니다. 도구 결과를 호출할 때마다 다시 보내기 때문입니다.
- `/system`에 Decider와 수치 계산 단계가 나옵니다. 설정하지 않은 상태는 정상이 아니라 사용하지 않음으로 표시합니다.
