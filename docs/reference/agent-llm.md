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
| Bedrock client | `app/src/lib/bedrock.ts` | `MODEL_ID = global.anthropic.claude-sonnet-5-6`, fallback `global.anthropic.claude-sonnet-5-5`; Converse/ConverseStream helpers |
| MCP client | `app/src/lib/mcp-client.ts` | SigV4-signed JSON-RPC 2.0 (streamable HTTP) client for the AgentCore gateway; tool-list cache (5 min TTL) |
| Gateway infra | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: tool Lambdas (Python 3.13, arm64) + `nfm-dashboard-gateway-role` |
| MCP tool Lambdas | `tools/nfm_mcp.py`, `tools/ddb_mcp.py`, `tools/network_mcp.py` | Gateway targets querying NFM, DynamoDB, and network resources |
| Gateway setup | `scripts/setup-gateway.sh`, `tools/create_gateway.py` | Creates the gateway + targets; URL stored in SSM `/nfm-dashboard/gateway-url` (read via `app/src/lib/ssm.ts`) |
| Follow-ups | `app/src/lib/followups.ts` | Suggested follow-up question generation after each answer |
| Writing rules | `app/src/lib/ai-style.ts` | `answerStyle(lang)`: rules for plain answers (result first, no filler, no emoji, no middle dots or arrows in sentences), added to the system prompts of the chat and the diagnosis |

### 3. Key Decisions
<!-- TODO: list 3-5 decisions or link to docs/decisions/ADR-*.md -->

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/app/api/ai/route.ts` — the agent loop: `listTools` → `toBedrockTools` → ConverseStream → `callTool` on tool_use blocks; 15s SSE keepalive; ko/en answer language. When a request ends with a `toolResult`, Bedrock holds the answer back and sends it at once (measured 2026-12-30), so every tool result is followed by a short text turn (`AFTER_TOOLS`). Reasoning blocks are bound to the conversation they were made in: never change or drop an earlier turn
- Events for measuring an answer, used by the system map (`/system`) and ignored by the chat: `tools_ready` (`{ count, ms, cached }`) once the tool list is there, where `ms` includes reading the gateway URL and `cached` says that the list was still in memory, so that nothing was asked of the gateway; `tool_end` (`{ name, ok, delivered, ms }`) after each tool. `ok` is false when the call throws, when the MCP result has `isError`, or when its text is JSON with `statusCode` 400 or above, which is how the tool Lambdas report a failure. `delivered` is false only when `callTool` threw: the gateway did not deliver the call and nothing is known about the tool. Tool input that is not JSON is never sent; it is a failure of the call (`ok: false`), not of the gateway (`delivered: true`). If the tool list cannot be read, `status: fallback` is sent instead of `tools_ready`
- A question that nobody waits for ends on the server. When the request is aborted (Stop in the chat or on `/system`, a closed page) or the stream is cancelled, the running Bedrock call is closed through its abort signal, and no further model call, tool call or follow-up question starts. A tool that is already running ends by itself. Nothing is logged as an error. The app has to learn that the client is gone: whether CloudFront and the ALB pass that on has not been measured, so do not promise that Stop saves cost. `/api/diagnose` does not do this yet
- `app/src/lib/bedrock.ts` — `isModelUnavailable()` decides when to retry with `FALLBACK_MODEL_ID`; both helpers take an abort signal. An aborted stream breaks or just ends like a complete one, so check the signal after reading it
- `app/src/lib/mcp-client.ts` — service `bedrock-agentcore`, region `ap-northeast-2`; TS port of awsops `streamable_http_sigv4.py`
- `tools/prompts/` — prompt assets for the gateway tools

### 5. Cross-references
<!-- TODO -->
- Related modules: `app/src/lib/CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `infra/CLAUDE.md`
- Related ADRs:
- Related runbooks:

<a id="korean"></a>
## 한국어

### 1. 개요
AI 챗봇은 Bedrock Converse 응답을 SSE로 스트리밍하며, 모델이 Bedrock AgentCore 게이트웨이(Python Lambda 타깃)가 노출하는 MCP 툴을 호출할 수 있다. 앱은 게이트웨이를 서버 사이드에서 SigV4로 호출한다 — 로컬 MCP 서버는 사용하지 않는다.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 채팅 엔드포인트 | `app/src/app/api/ai/route.ts` | MCP 툴 호출 + 후속 질문 제안을 포함한 SSE 스트리밍 Converse 루프 |
| Bedrock 클라이언트 | `app/src/lib/bedrock.ts` | `MODEL_ID = global.anthropic.claude-sonnet-5-6`, 폴백 `global.anthropic.claude-sonnet-5-5`; Converse/ConverseStream 헬퍼 |
| MCP 클라이언트 | `app/src/lib/mcp-client.ts` | AgentCore 게이트웨이용 SigV4 서명 JSON-RPC 2.0(streamable HTTP) 클라이언트; 툴 목록 캐시(TTL 5분) |
| 게이트웨이 인프라 | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: 툴 Lambda(Python 3.13, arm64) + `nfm-dashboard-gateway-role` |
| MCP 툴 Lambda | `tools/nfm_mcp.py`, `tools/ddb_mcp.py`, `tools/network_mcp.py` | NFM·DynamoDB·네트워크 리소스를 조회하는 게이트웨이 타깃 |
| 게이트웨이 셋업 | `scripts/setup-gateway.sh`, `tools/create_gateway.py` | 게이트웨이 + 타깃 생성; URL은 SSM `/nfm-dashboard/gateway-url`에 저장(`app/src/lib/ssm.ts`로 조회) |
| 후속 질문 | `app/src/lib/followups.ts` | 답변 후 후속 질문 제안 생성 |
| 문장 규칙 | `app/src/lib/ai-style.ts` | `answerStyle(lang)`: 결과를 먼저 쓰고 군더더기, 이모지, 문장 속 가운뎃점과 화살표를 쓰지 않게 하는 규칙. 챗봇과 진단의 시스템 프롬프트에 추가 |

### 3. 주요 결정
<!-- TODO: 3-5개 결정 나열 또는 docs/decisions/ADR-*.md 링크 -->

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/app/api/ai/route.ts` — 에이전트 루프: `listTools` → `toBedrockTools` → ConverseStream → tool_use 블록에 `callTool`; 15초 SSE keepalive; 한/영 응답 언어. 요청이 `toolResult`로 끝나면 Bedrock이 답변을 모아 두었다가 한꺼번에 보내므로(2026-12-30 측정) 도구 결과 뒤에 짧은 대화(`AFTER_TOOLS`)를 추가한다. 추론 블록은 그것을 만든 대화에서만 유효하므로 앞의 대화를 바꾸거나 빼지 않는다
- 답변 과정을 측정하는 이벤트. 시스템 구조 화면(`/system`)이 쓰고 채팅은 무시한다. `tools_ready`(`{ count, ms, cached }`)는 도구 목록이 준비되면 보낸다. `ms`에는 게이트웨이 URL을 읽는 시간도 포함된다. `cached`는 목록이 메모리에 남아 있어 게이트웨이에 묻지 않았다는 뜻이다. `tool_end`(`{ name, ok, delivered, ms }`)는 도구가 끝날 때마다 보낸다. 호출이 예외로 끝나거나 MCP 결과에 `isError`가 있거나 결과 텍스트가 `statusCode` 400 이상인 JSON이면 `ok`는 false이다. 도구 Lambda는 실패를 이 JSON으로 알린다. `delivered`는 `callTool`이 예외로 끝났을 때만 false이다. 게이트웨이가 호출을 전달하지 못했으므로 도구의 상태는 알 수 없다. JSON이 아닌 도구 입력은 보내지 않는다. 이때는 호출이 실패한 것이고(`ok: false`) 게이트웨이의 실패가 아니다(`delivered: true`). 도구 목록을 읽지 못하면 `tools_ready` 대신 `status: fallback`을 보낸다
- 기다리는 사람이 없는 질문은 서버에서도 끝난다. 요청이 중단되거나(채팅이나 `/system`의 중지, 닫힌 페이지) 스트림이 취소되면 진행 중인 Bedrock 호출을 abort signal로 닫고 모델 호출, 도구 호출, 후속 질문을 새로 시작하지 않는다. 이미 실행 중인 도구는 스스로 끝난다. 오류로 기록하지 않는다. 앱이 클라이언트의 종료를 알아야 동작한다. CloudFront와 ALB가 이를 전달하는지는 측정하지 않았으므로 중지하면 비용이 줄어든다고 안내하지 않는다. `/api/diagnose`에는 아직 적용하지 않았다
- `app/src/lib/bedrock.ts` — `isModelUnavailable()`이 `FALLBACK_MODEL_ID` 재시도 여부 결정. 두 함수 모두 abort signal을 받는다. 중단된 스트림은 예외로 끝나기도 하고 완성된 것처럼 끝나기도 하므로 다 읽은 뒤 signal을 확인한다
- `app/src/lib/mcp-client.ts` — 서비스 `bedrock-agentcore`, 리전 `ap-northeast-2`; awsops `streamable_http_sigv4.py`의 TS 포팅
- `tools/prompts/` — 게이트웨이 툴용 프롬프트 자산

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/src/lib/CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `infra/CLAUDE.md`
- 관련 ADR:
- 관련 런북:
