# ADR-019: AI Analysis From Every Menu

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-31. Builds on [ADR-016](ADR-016-figures-before-the-answer.md).

## Context

The assistant knew ten kinds of analysis, and only a few buttons used them. On most pages an operator had to open the chat and describe what was already on the screen. Six pages (topology, anomalies, agents, workload, insights scorecard, report) had no kind of their own, so a question about them was answered with all tools, in half a minute and for more money.

| Approach | For | Against |
|---|---|---|
| 1. Send what the page shows to the model as text | No new code per page | The model reads formatted text, the values are not checked by any test, and long tables cost tokens |
| 2. A text of the AI on every page, made when the page opens | Nothing to click | Every visit costs money and waits for a model, whether someone reads it or not |
| 3. One button per page that sends a fixed question with its kind and filters to the chat | One way for all pages, figures from the page's own API, an answer only when asked for | Each page needs its question and, where it is new, a reader for its figures |

## Decision

Approach 3.

- **One button.** `AnalyzeButton` stands beside the title of each page of the menu except search, settings and AI diagnosis, which is an AI page itself. `PAGE_TOPICS` in `app/src/lib/chat/page-analysis.ts` names the kind of each page. A test reads the menu and fails when a page has no button.
- **A click sends.** The button asks a question that is known in full, so it is sent at once. "Ask AI" on a single row still only types the question in, because people often add to it.
- **Kinds of pages apart from kinds of questions.** `PAGE_KINDS` holds the six new kinds. They are not offered to the Decider: its ten kinds and their wording were measured, and a longer list would make that measurement void.
- **The filters are exact.** A hint of a button carries `exact: true`. The words of its question then change no filter. Without it a monitor or Pod name in the question was read as a namespace.
- **The report as a source.** The report and the history page ask for the figures of `/api/reports/period` with the period on the page. Athena needs up to 30 seconds, so this kind has 35 seconds where the others have 10.
- **The form of the answer** is `deep`: `medium` effort over the figures, without tools. "Analyze in detail" below the answer uses all tools.

## Consequences

- Measured on live data with six pages (2026-12-31): the figures came after 0.2 to 0.5 seconds with a warm cache and the answer was complete after 9.6 to 14.6 seconds.
- The analysis sees the figures and not the whole page. It names what is missing and how to look it up.
- The button of the history page counts whole Korean days and does not know the monitor and metric chosen there. It is off, with the reason in its tooltip, while the chosen days are not closed or are more than 31.
- A new page of the menu needs an entry in `PAGE_TOPICS`, a text `analyze.q.<topic>` in both languages and the button. A new kind also needs a reader in `app/src/app/api/ai/page-figures.ts`.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-31). [ADR-016](ADR-016-figures-before-the-answer.md)을 바탕으로 합니다.

## Context

AI 어시스턴트에는 분석 10종이 있었지만 이를 쓰는 버튼은 일부 화면에만 있었습니다. 나머지 화면에서는 운영자가 채팅을 열고 화면에 이미 보이는 내용을 다시 설명해야 했습니다. 토폴로지, 이상 징후, 에이전트, 워크로드, 인사이트의 스코어카드, 리포트에는 해당하는 분석 종류가 없어서 모든 도구를 쓰는 답변으로 진행했습니다. 이 답변은 30초쯤 걸리고 비용도 더 듭니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 화면에 보이는 내용을 텍스트로 모델에 보낸다 | 화면별 코드가 필요 없다 | 모델이 서식이 적용된 글자를 읽고, 값을 확인하는 테스트가 없고, 긴 표는 토큰을 많이 쓴다 |
| 2. 화면을 열 때마다 AI 분석을 만들어 보여 준다 | 누를 것이 없다 | 읽는 사람이 없어도 방문할 때마다 비용이 들고 모델을 기다린다 |
| 3. 화면마다 버튼 하나를 두고 정해진 질문을 분석 종류와 필터와 함께 채팅으로 보낸다 | 모든 화면의 방식이 같고 수치는 그 화면의 API에서 나오며 요청할 때만 답변한다 | 화면마다 질문이 필요하고 새 종류에는 수치를 읽는 코드가 필요하다 |

## Decision

방식 3을 선택했습니다.

- **버튼 하나.** `AnalyzeButton`을 메뉴의 각 화면 제목 옆에 둡니다. 검색과 설정, 그 자체가 AI 화면인 AI 진단은 제외합니다. 화면별 분석 종류는 `app/src/lib/chat/page-analysis.ts`의 `PAGE_TOPICS`에 있습니다. 메뉴의 화면에 버튼이 없으면 테스트가 실패합니다.
- **누르면 바로 보냅니다.** 질문이 완성되어 있으므로 바로 보냅니다. 표의 한 줄에 있는 "AI에 질문"은 내용을 덧붙이는 경우가 많아 지금처럼 입력란에 적어 주기만 합니다.
- **화면의 종류와 질문의 종류를 나눕니다.** 새 종류 6개는 `PAGE_KINDS`에 있고 Decider에는 알려 주지 않습니다. Decider의 종류 10개와 설명문은 측정으로 확인한 것이라 목록을 늘리면 그 측정 결과를 쓸 수 없습니다.
- **필터는 그대로 적용합니다.** 버튼이 보내는 힌트에는 `exact: true`가 있어 질문의 단어가 필터를 바꾸지 않습니다. 이 값이 없을 때는 질문에 있는 모니터나 Pod 이름을 네임스페이스로 읽었습니다.
- **리포트도 출처로 씁니다.** 리포트와 히스토리 화면은 그 화면의 기간으로 `/api/reports/period`의 수치를 읽습니다. Athena 조회에 최대 30초가 걸리므로 다른 종류의 제한 시간은 10초이고 이 종류는 35초입니다.
- **답변 형식**은 `deep`입니다. 도구 없이 수치를 `medium`으로 분석합니다. 답변 아래의 "자세히 분석"은 모든 도구를 씁니다.

## Consequences

- 실제 데이터로 화면 6개를 측정했습니다(2026-12-31). 캐시가 있을 때 수치는 0.2초에서 0.5초 사이에 나왔고 답변은 9.6초에서 14.6초 사이에 끝났습니다.
- AI는 화면 전체가 아니라 수치를 봅니다. 없는 정보는 없다고 밝히고 확인하는 방법을 안내합니다.
- 히스토리 화면의 버튼은 한국 시간의 하루 단위로 계산하며 그 화면에서 선택한 모니터와 지표를 반영하지 않습니다. 선택한 날짜가 끝나지 않았거나 31일을 넘으면 버튼을 쓸 수 없고 이유를 도움말로 보여 줍니다.
- 메뉴에 화면을 추가하면 `PAGE_TOPICS` 항목, 두 언어의 `analyze.q.<topic>` 문구, 버튼이 필요합니다. 새 종류에는 `app/src/app/api/ai/page-figures.ts`의 읽기 코드도 필요합니다.
