# Agent · LLM / Agent · LLM 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
The AI chatbot streams Bedrock Converse responses over SSE and lets the model call MCP tools exposed by a Bedrock AgentCore gateway (Python Lambda targets). The app calls the gateway server-side with SigV4 — no local MCP server is involved.

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| Chat endpoint | `app/src/app/api/ai/route.ts` | SSE streaming Converse loop with MCP tool calls + follow-up suggestions |
| Bedrock client | `app/src/lib/bedrock.ts` | `MODEL_ID = global.anthropic.claude-sonnet-5-6`, fallback `global.anthropic.claude-sonnet-5-5`; Converse/ConverseStream helpers; `sendConverseStream(request, signal, cacheEnds)` marks the prompt for the cache (ADR-020) |
| MCP client | `app/src/lib/mcp-client.ts` | SigV4-signed JSON-RPC 2.0 (streamable HTTP) client for the AgentCore gateway; tool-list cache (5 min TTL); 10 s for the list, 65 s for a tool |
| Usage log | `app/src/lib/ai-usage.ts` | One line `ai_usage` per answer of the chat and the diagnosis with its tokens, never with the question; [runbook](../runbooks/ai-usage.md) |
| Gateway infra | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: tool Lambdas (Python 3.13, arm64) + `nfm-dashboard-gateway-role` |
| MCP tool Lambdas | `tools/nfm_mcp.py`, `tools/ddb_mcp.py`, `tools/network_mcp.py` | Gateway targets querying NFM, DynamoDB, and network resources |
| Gateway setup | `scripts/setup-gateway.sh`, `tools/create_gateway.py` | Creates the gateway + targets; URL stored in SSM `/nfm-dashboard/gateway-url` (read via `app/src/lib/ssm.ts`) |
| Plan of an answer | `app/src/app/api/ai/plan.ts` | Which figures come first, how long the answer gets (`short`, `deep`, `full`) and whether it needs tools |
| Decider client | `app/src/lib/chat/decider.ts` | Asks the Strands Decider at `DECIDER_URL` for the kind of a typed question (`POST /v1/systemone`, 1 s, confidence at least 0.6, yes to a yes/no question from 0.5, a pause of 30 s after 3 failures); every trouble is a state, never an exception |
| Figures | `app/src/app/api/ai/figures.ts`, `page-figures.ts`, `figure-parts.ts` (same folder), `app/src/lib/chat/figure-text.ts` | The values of nine kinds of question and six kinds of page, read through the handlers of the pages; one text of them for the chat, the saved files and the model |
| Analysis of a page | `app/src/lib/chat/page-analysis.ts`, `app/src/components/chat/AnalyzeButton.tsx` | Question, kind and filters that the "AI analysis" button of each page sends |
| Prompts | `app/src/app/api/ai/prompt.ts` | System prompt per form of the answer, and the figures as the model reads them |
| Follow-ups | `app/src/lib/followups.ts` | Suggested follow-up question generation after each answer |
| Writing rules | `app/src/lib/ai-style.ts` | `answerStyle(lang)`: rules for plain answers (result first, no filler, no emoji, no middle dots or arrows in sentences), added to the system prompts of the chat and the diagnosis |
| First analysis of an incident | `app/src/lib/incidents/analysis.ts` | Called by the Lambda `nfm-incidents-judge`, not by the pods: one request without tools, from the stored figures, in Korean and English at once, effort `low`. The message waits 25 s for it. `foreignNumbers` lists numbers of an answer that are not in the figures |

### 3. Key Decisions
- Figures before the answer, and a Decider that can fail without harm: [ADR-016](../decisions/ADR-016-figures-before-the-answer.md)
- One button per page, and kinds of pages that the Decider does not know: [ADR-019](../decisions/ADR-019-ai-analysis-from-every-menu.md)
- The prompt of an answer with tools is cached, and every answer logs its tokens: [ADR-020](../decisions/ADR-020-prompt-cache-and-usage-log.md)
- The model gets `effort` through `additionalModelRequestFields.output_config`: `low` for a short answer, `medium` for a deep one and for every answer with all tools

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/app/api/ai/route.ts` — the agent loop: `listTools` → `toBedrockTools` → ConverseStream → `callTool` on tool_use blocks; 15s SSE keepalive; ko/en answer language. When a request ends with a `toolResult`, Bedrock holds the answer back and sends it at once (measured 2026-12-30), so every tool result is followed by a short text turn (`AFTER_TOOLS`). Reasoning blocks are bound to the conversation they were made in: never change or drop an earlier turn
- Request body besides `messages` and `lang`: `view` (range, cluster, namespace, category and thresholds of the page; names that cannot be Kubernetes or EKS names are dropped, because they reach the model), `hint` (`{ kind, deep?, focus?, view?, exact?, report? }` of a button; the Decider is not asked; with `exact` the words of the question change no filter; `report` is the period, cluster and namespace of the kind `report`; a question that contains the name of a configured cluster sets the cluster), `detail: true` ("Analyze in detail": `medium` and all tools). All are optional, and wrong fields get the defaults
- `decision` (`{ by, state, kind, confidence, deep, resources, ms }`) says how the kind was found: `by` is `rule` or `decider`, `state` is `answered`, `unsure`, `not_configured`, `timeout`, `error` or `paused`. `figures` (`{ state, figures, ms }`, state `shown`, `none`, `timeout` or `error`) comes only for a kind other than `none`. Types in `app/src/lib/chat/types.ts`. Without a kind or without figures the answer is made as before, with all tools
- The figures of the last question go into its user message (`<dashboard_figures>`). The browser sends those of earlier answers back as text in the history, so "the second one" can be understood
- Events for measuring an answer, used by the system map (`/system`) and ignored by the chat: `tools_ready` (`{ count, ms, cached }`) once the tool list is there, where `ms` includes reading the gateway URL and `cached` says that the list was still in memory, so that nothing was asked of the gateway; `tool_end` (`{ name, call, ok, delivered, ms }`) after each tool. The tools that the model asks for in one turn run at the same time and end in any order; `call` is the number of the call within the answer, also in the `status` event `tool:<name>`. The results go back to the model in the order in which it asked. `ok` is false when the call throws, when the MCP result has `isError`, or when its text is JSON with `statusCode` 400 or above, which is how the tool Lambdas report a failure. `delivered` is false only when `callTool` threw: the gateway did not deliver the call and nothing is known about the tool. Tool input that is not JSON is never sent; it is a failure of the call (`ok: false`), not of the gateway (`delivered: true`). If the tool list cannot be read, `status: fallback` is sent instead of `tools_ready`
- A question that nobody waits for ends on the server. When the request is aborted (Stop in the chat or on `/system`, a closed page) or the stream is cancelled, the running Bedrock call is closed through its abort signal, the wait for a tool ends as well, and no further model call, tool call or follow-up question starts. The tool Lambda itself runs to its end. Nothing is logged as an error. The app has to learn that the client is gone: whether CloudFront and the ALB pass that on has not been measured, so do not promise that Stop saves cost. `/api/diagnose` does not do this yet
- `app/src/lib/bedrock.ts` — `isModelUnavailable()` decides when to retry with `FALLBACK_MODEL_ID`; both helpers take an abort signal. An aborted stream breaks or just ends like a complete one, so check the signal after reading it
- `app/src/lib/mcp-client.ts` — service `bedrock-agentcore`, region `ap-northeast-2`; TS port of awsops `streamable_http_sigv4.py`
- `tools/prompts/` — prompt assets for the gateway tools

### 5. Cross-references
<!-- TODO -->
- Related modules: `app/src/lib/CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `infra/CLAUDE.md`
- Related ADRs: ADR-013 (system map), ADR-016 (figures before the answer), ADR-019 (AI analysis from every menu), ADR-020 (prompt cache and usage log), ADR-021 (incidents)
- Related runbooks: `docs/runbooks/ai-usage.md`, `docs/runbooks/decider.md`, `docs/runbooks/incidents.md`

<a id="korean"></a>
## 한국어

### 1. 개요
AI 챗봇은 Bedrock Converse 응답을 SSE로 스트리밍하며, 모델이 Bedrock AgentCore 게이트웨이(Python Lambda 타깃)가 노출하는 MCP 툴을 호출할 수 있다. 앱은 게이트웨이를 서버 사이드에서 SigV4로 호출한다 — 로컬 MCP 서버는 사용하지 않는다.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 채팅 엔드포인트 | `app/src/app/api/ai/route.ts` | MCP 툴 호출 + 후속 질문 제안을 포함한 SSE 스트리밍 Converse 루프 |
| Bedrock 클라이언트 | `app/src/lib/bedrock.ts` | `MODEL_ID = global.anthropic.claude-sonnet-5-6`, 폴백 `global.anthropic.claude-sonnet-5-5`; Converse/ConverseStream 헬퍼. `sendConverseStream(request, signal, cacheEnds)`가 프롬프트에 캐시 지점을 표시한다(ADR-020) |
| MCP 클라이언트 | `app/src/lib/mcp-client.ts` | AgentCore 게이트웨이용 SigV4 서명 JSON-RPC 2.0(streamable HTTP) 클라이언트; 툴 목록 캐시(TTL 5분). 제한 시간은 목록 10초, 도구 호출 65초 |
| 사용량 로그 | `app/src/lib/ai-usage.ts` | 챗봇과 AI 진단의 답변마다 토큰 수를 `ai_usage` 한 줄로 남긴다. 질문은 남기지 않는다. [런북](../runbooks/ai-usage.md) |
| 게이트웨이 인프라 | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: 툴 Lambda(Python 3.13, arm64) + `nfm-dashboard-gateway-role` |
| MCP 툴 Lambda | `tools/nfm_mcp.py`, `tools/ddb_mcp.py`, `tools/network_mcp.py` | NFM·DynamoDB·네트워크 리소스를 조회하는 게이트웨이 타깃 |
| 게이트웨이 셋업 | `scripts/setup-gateway.sh`, `tools/create_gateway.py` | 게이트웨이 + 타깃 생성; URL은 SSM `/nfm-dashboard/gateway-url`에 저장(`app/src/lib/ssm.ts`로 조회) |
| 답변 계획 | `app/src/app/api/ai/plan.ts` | 먼저 보여 줄 수치, 답변 길이(`short`, `deep`, `full`), 도구 사용 여부를 결정 |
| Decider 클라이언트 | `app/src/lib/chat/decider.ts` | 직접 입력한 질문의 종류를 `DECIDER_URL`의 Strands Decider에 물음(`POST /v1/systemone`, 1초, 확신도 0.6 이상, 예와 아니요는 0.5부터 예, 3회 연속 실패하면 30초 동안 호출하지 않음). 문제가 생기면 예외 대신 상태로 알림 |
| 수치 | `app/src/app/api/ai/figures.ts`, 같은 폴더의 `page-figures.ts`와 `figure-parts.ts`, `app/src/lib/chat/figure-text.ts` | 질문 9종과 화면 6종의 값을 화면의 핸들러로 읽음. 채팅, 저장 파일, 모델이 같은 텍스트를 사용 |
| 화면 분석 | `app/src/lib/chat/page-analysis.ts`, `app/src/components/chat/AnalyzeButton.tsx` | 각 화면의 "AI 분석" 버튼이 보내는 질문, 종류, 필터 |
| 프롬프트 | `app/src/app/api/ai/prompt.ts` | 답변 형식별 시스템 프롬프트와 모델이 읽는 수치 |
| 후속 질문 | `app/src/lib/followups.ts` | 답변 후 후속 질문 제안 생성 |
| 문장 규칙 | `app/src/lib/ai-style.ts` | `answerStyle(lang)`: 결과를 먼저 쓰고 군더더기, 이모지, 문장 속 가운뎃점과 화살표를 쓰지 않게 하는 규칙. 챗봇과 진단의 시스템 프롬프트에 추가 |
| 이상의 1차 분석 | `app/src/lib/incidents/analysis.ts` | Pod가 아니라 Lambda `nfm-incidents-judge`가 호출한다. 저장한 수치로 도구 없이 한 번 요청해 한국어와 영어를 함께 받는다. effort는 `low`이고 메시지는 25초까지 기다린다. `foreignNumbers`는 답변에서 수치에 없는 숫자를 찾는다 |

### 3. 주요 결정
- 답변보다 수치를 먼저 보여 주고 Decider가 실패해도 답변에 영향이 없게 함: [ADR-016](../decisions/ADR-016-figures-before-the-answer.md)
- 화면마다 버튼 하나를 두고 화면의 종류는 Decider에 알려 주지 않음: [ADR-019](../decisions/ADR-019-ai-analysis-from-every-menu.md)
- 도구를 쓰는 답변의 프롬프트를 캐시하고 모든 답변의 토큰 수를 기록: [ADR-020](../decisions/ADR-020-prompt-cache-and-usage-log.md)
- 모델의 `effort`는 `additionalModelRequestFields.output_config`로 전달. 짧은 답변은 `low`, 깊은 답변과 모든 도구를 쓰는 답변은 `medium`

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/app/api/ai/route.ts` — 에이전트 루프: `listTools` → `toBedrockTools` → ConverseStream → tool_use 블록에 `callTool`; 15초 SSE keepalive; 한/영 응답 언어. 요청이 `toolResult`로 끝나면 Bedrock이 답변을 모아 두었다가 한꺼번에 보내므로(2026-12-30 측정) 도구 결과 뒤에 짧은 대화(`AFTER_TOOLS`)를 추가한다. 추론 블록은 그것을 만든 대화에서만 유효하므로 앞의 대화를 바꾸거나 빼지 않는다
- 요청 body에는 `messages`와 `lang` 외에 `view`(화면의 기간, 클러스터, 네임스페이스, 범주, 임계값. 모델에 전달되므로 쿠버네티스나 EKS 이름이 될 수 없는 값은 버림), `hint`(버튼이 보내는 `{ kind, deep?, focus?, view?, exact?, report? }`. Decider에 묻지 않음. `exact`가 있으면 질문의 단어가 필터를 바꾸지 않음. `report`는 종류가 `report`일 때의 기간, 클러스터, 네임스페이스. 질문에 설정된 클러스터의 이름이 있으면 그 클러스터로 정함), `detail: true`("자세히 분석". `medium`과 모든 도구)가 있다. 모두 선택 항목이고 잘못된 필드에는 기본값을 쓴다
- `decision`(`{ by, state, kind, confidence, deep, resources, ms }`)은 종류를 어떻게 정했는지 알린다. `by`는 `rule`이나 `decider`, `state`는 `answered`, `unsure`, `not_configured`, `timeout`, `error`, `paused` 중 하나이다. `figures`(`{ state, figures, ms }`, state는 `shown`, `none`, `timeout`, `error`)는 종류가 정해졌고 `none`이 아닐 때만 보낸다. 타입은 `app/src/lib/chat/types.ts`에 있다. 종류나 수치가 없으면 이전처럼 모든 도구로 답한다
- 마지막 질문의 수치는 그 사용자 메시지에 포함한다(`<dashboard_figures>`). 앞선 답변의 수치는 브라우저가 대화 기록에 텍스트로 다시 보내므로 "두 번째 것" 같은 질문도 이해한다
- 답변 과정을 측정하는 이벤트. 시스템 구조 화면(`/system`)이 쓰고 채팅은 무시한다. `tools_ready`(`{ count, ms, cached }`)는 도구 목록이 준비되면 보낸다. `ms`에는 게이트웨이 URL을 읽는 시간도 포함된다. `cached`는 목록이 메모리에 남아 있어 게이트웨이에 묻지 않았다는 뜻이다. `tool_end`(`{ name, call, ok, delivered, ms }`)는 도구가 끝날 때마다 보낸다. 모델이 한 번에 요청한 도구는 동시에 실행되고 끝나는 순서는 정해져 있지 않다. `call`은 답변 안에서의 호출 번호이며 `status` 이벤트 `tool:<name>`에도 있다. 결과는 모델이 요청한 순서대로 돌려준다. 호출이 예외로 끝나거나 MCP 결과에 `isError`가 있거나 결과 텍스트가 `statusCode` 400 이상인 JSON이면 `ok`는 false이다. 도구 Lambda는 실패를 이 JSON으로 알린다. `delivered`는 `callTool`이 예외로 끝났을 때만 false이다. 게이트웨이가 호출을 전달하지 못했으므로 도구의 상태는 알 수 없다. JSON이 아닌 도구 입력은 보내지 않는다. 이때는 호출이 실패한 것이고(`ok: false`) 게이트웨이의 실패가 아니다(`delivered: true`). 도구 목록을 읽지 못하면 `tools_ready` 대신 `status: fallback`을 보낸다
- 기다리는 사람이 없는 질문은 서버에서도 끝난다. 요청이 중단되거나(채팅이나 `/system`의 중지, 닫힌 페이지) 스트림이 취소되면 진행 중인 Bedrock 호출을 abort signal로 닫고 도구를 기다리는 것도 끝낸다. 모델 호출, 도구 호출, 후속 질문을 새로 시작하지 않는다. 도구 Lambda 자체는 끝까지 실행된다. 오류로 기록하지 않는다. 앱이 클라이언트의 종료를 알아야 동작한다. CloudFront와 ALB가 이를 전달하는지는 측정하지 않았으므로 중지하면 비용이 줄어든다고 안내하지 않는다. `/api/diagnose`에는 아직 적용하지 않았다
- `app/src/lib/bedrock.ts` — `isModelUnavailable()`이 `FALLBACK_MODEL_ID` 재시도 여부 결정. 두 함수 모두 abort signal을 받는다. 중단된 스트림은 예외로 끝나기도 하고 완성된 것처럼 끝나기도 하므로 다 읽은 뒤 signal을 확인한다
- `app/src/lib/mcp-client.ts` — 서비스 `bedrock-agentcore`, 리전 `ap-northeast-2`; awsops `streamable_http_sigv4.py`의 TS 포팅
- `tools/prompts/` — 게이트웨이 툴용 프롬프트 자산

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/src/lib/CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `infra/CLAUDE.md`
- 관련 ADR: ADR-013(시스템 구조), ADR-016(답변보다 먼저 보여 주는 수치), ADR-019(모든 메뉴의 AI 분석), ADR-020(프롬프트 캐시와 사용량 로그), ADR-021(이상 이력)
- 관련 런북: `docs/runbooks/ai-usage.md`, `docs/runbooks/decider.md`, `docs/runbooks/incidents.md`
