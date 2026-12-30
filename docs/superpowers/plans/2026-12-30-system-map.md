# "시스템 구조" 메뉴 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/system`에서 대시보드의 수집, 화면 조회, AI 질문 경로를 한 그림에 표시하고 실제 상태와 걸린 시간을 그 위에 적는다.

**Architecture:** 구조는 데이터 파일(`map.ts`)에 정의하고 순수 함수(`state.ts`)가 조회 결과나 이벤트를 노드와 선의 상태로 바꾼다. React 컴포넌트는 두 결과를 받아 SVG와 표를 만든다. 새 API는 `/api/system`과 `/api/system/trace` 두 개이고 `/api/ai`에는 이벤트 두 개를 추가한다.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4, `lucide-react`, vitest 4와 jsdom, Playwright. 새 라이브러리는 추가하지 않는다.

**Spec:** `docs/superpowers/specs/2026-12-30-system-map-design.md` (먼저 읽는다)

## Global Constraints

- 시작 조건: 운영 홈(v0.12.0)이 합쳐진 뒤 새 브랜치 `feat/system-map`에서 만든다. 버전은 v0.13.0이다. push와 배포는 하지 않는다.
- 변경 범위는 `app`, `e2e`, 문서다. `infra`, `collector`, `tools`는 변경하지 않는다.
- 앱 노드의 이름은 배포할 때의 운영 구조를 따른다. EKS 이전이 끝났으면 `앱 (EKS Pod)`, 아니면 `앱 (ECS)`다. Task 1을 시작할 때 확인한다.
- 지연 기준은 900초다(`collection-status.ts`의 `STALE_SECONDS`). 900초는 정상이고 901초부터 지연이다.
- 값을 가져오지 못한 구간은 "확인할 수 없음"이다. 정상으로 표시하거나 이전 값을 현재 값처럼 표시하지 않는다.
- API는 숫자와 식별자만 반환한다. 계정 ID, ARN, 내부 주소, 오류 원문은 반환하지 않는다. 문구는 모두 `t()`로 만들고 `ko.json`과 `en.json`에 함께 추가한다.
- CloudWatch 값이 섞인 응답은 `cachedLens`로 감싸지 않는다. 흐름 조회는 `getFlowsWindow(12)`만 쓴다.
- 색은 `chart-tokens.ts`의 값만 쓴다. 상태는 색과 함께 글자나 아이콘으로 표시한다. 새 글자에 `ink/40`, `white/40`을 쓰지 않는다(최소 `/60`). 깜박임과 그라데이션을 쓰지 않는다.
- `state.ts`와 `map.ts`는 브라우저에서 실행된다. `ddb.ts`, `cw-metrics.ts`, `archive-metrics.ts`에서는 타입만 import한다.
- 코드 주석과 커밋 메시지는 영어로 쓴다. 명령은 저장소 루트에서 실행한다: `npx -w app vitest run [경로]`, `npx -w app tsc --noEmit`, `npm -w app run build`. 전체 vitest와 `tsc`가 통과한 뒤 커밋하며, 아래에서는 "검증 후 커밋"으로 적는다. 테스트 기준값은 Task 1을 시작할 때 측정한다.

### 계획하면서 정한 것

설계와 다르거나 설계가 정하지 않은 항목이다.

| 항목 | 결정 | 이유 |
|---|---|---|
| `/api/ai`의 이벤트 | 설계의 `tool_end`에 `tools_ready`(`{ count, ms }`)를 더해 두 개를 추가한다 | 도구 목록 준비가 끝났다는 신호가 없으면 첫 추론 동안 Gateway가 계속 진행 중으로 표시된다. 기존 채팅은 모르는 이벤트를 무시한다. `status`로 보내면 채팅의 진행 문구에 그대로 표시되므로 쓰지 않는다 |
| 상태 값 | 설계의 여섯 가지에 `idle`("아직 측정하지 않음")을 더한다 | 요청을 보내기 전의 구간은 정상도 아니고 조회 실패도 아니다 |
| 도구 Lambda | 노드 세 개로 나눈다 | 설계 5.3이 target별로 표시하라고 정했다 |
| AI 질문의 단계 | 전송, 준비, 추론, 도구, 답변 | 설계는 이벤트만 정했다 |
| 응답이 중간에 끊긴 경우 | 화면이 `error` 이벤트를 추가해 마지막 구간을 실패로 바꾼다 | `sendSse`는 스트림이 `done` 없이 끝나도 오류를 알리지 않는다 |

### 고정 문구

| 키 | ko | en |
|---|---|---|
| `nav.system` | 시스템 구조 | System map |
| `system.flow.{collect,trace,ask}` | 수집 / 화면 조회 / AI 질문 | Collection / Page load / AI question |
| `system.state.active` | 진행 중 | In progress |
| `system.state.delayed` | 지연 | Delayed |
| `system.state.failed` | 실패 | Failed |
| `system.state.unknown` | 확인할 수 없음 | Not available |
| `system.state.unused` | 쓰지 않음 | Not used |
| `system.state.idle` | 아직 측정하지 않음 | Not measured yet |
| `system.step.collect.{start,query,store,archive}` | 시작 / 조회 / 저장 / 보관 | Start / Query / Store / Archive |
| `system.step.trace.{connect,cache,read,respond}` | 접속 / 캐시 확인 / 조회 / 응답 | Connect / Cache / Read / Respond |
| `system.step.ask.{send,prepare,think,tool,answer}` | 전송 / 준비 / 추론 / 도구 / 답변 | Send / Prepare / Think / Tool / Answer |
| `system.note.stopped` | 수집이 시작되지 않았거나 저장하기 전에 멈췄습니다 | Collection did not start, or stopped before saving |
| `system.note.lastCycle` | 마지막 수집 기준 | As of the last collection |
| `system.note.onePod` | 응답한 Pod 하나의 값입니다 | Values of the pod that answered |
| `system.ask.cost` | Bedrock 사용 비용이 발생합니다 | This uses Bedrock and has a cost |

## Review Focus

1. 조회가 실패한 뒤에도 `usePolling`은 이전 데이터를 유지한다. 그 값이 정상으로 보이면 안 된다. (Task 2, 5)
2. 수집이 멈추면 보관 지표에는 새 값이 생기지 않는다. 값이 없는 노드가 정상으로 보이면 안 된다. (Task 2)
3. AI 응답이 중간에 끊기거나 로그인이 만료되면 "진행 중"이 남지 않아야 한다. (Task 4, 6)
4. 영어 이름과 값이 노드 칸을 넘으면 안 된다. (Task 1)
5. 요청 버튼을 연달아 누르거나 흐름을 바꿔도 요청이 겹치지 않아야 한다. (Task 6)

---

### Task 1: 구조 데이터

**Files:**
- Create: `app/src/lib/system-map/map.ts`, `app/src/lib/system-map/map.test.ts`
- Modify: `app/src/lib/i18n/translations/{ko,en}.json`(노드, 흐름, 단계 이름)

**Interfaces:**
- Produces:

```ts
export const NODE_IDS = ['browser', 'cloudfront', 'alb', 'app', 'cognito', 'bedrock', 'gateway', 'toolNetwork', 'toolNfm',
  'toolDdb', 'cloudwatch', 'dynamodb', 'athena', 's3', 'firehose', 'transform', 'collector', 'scheduler', 'nfm',
  'nfmAgent', 'dnsLogs'] as const;
export type NodeId = (typeof NODE_IDS)[number];
export type FlowId = 'collect' | 'trace' | 'ask';
export interface MapNode { id: NodeId; labelKey: string; x: number; y: number; w: number; h: number }
/** points: the polyline from the border of `from` to the border of `to`. */
export interface MapEdge { id: EdgeId; from: NodeId; to: NodeId; points: [number, number][] }
export interface MapStep { id: string; labelKey: string; bodyKey: string; nodes: NodeId[]; edges: EdgeId[] }
export interface MapFlow { id: FlowId; labelKey: string; steps: MapStep[]; optional: NodeId[] }
export const VIEW_BOX: { width: number; height: number };
export const NODES: readonly MapNode[];
export const EDGES: readonly MapEdge[];
export const FLOWS: Record<FlowId, MapFlow>;
export const LABEL_PX = 14; export const VALUE_PX = 12;
/** Upper estimate without a DOM: 1em per Hangul or full-width character, 0.62em for the rest. */
export function textWidth(s: string, px: number): number;
```

`EdgeId`는 아래 21개의 `<from>-<to>` 문자열 유니언이다: `browser-cloudfront`, `cloudfront-alb`, `alb-app`, `browser-cognito`, `app-bedrock`, `app-gateway`, `gateway-toolNetwork`, `gateway-toolNfm`, `gateway-toolDdb`, `app-cloudwatch`, `app-dynamodb`, `app-athena`, `athena-s3`, `dynamodb-transform`, `transform-firehose`, `firehose-s3`, `scheduler-collector`, `nfmAgent-nfm`, `nfm-collector`, `dnsLogs-collector`, `collector-dynamodb`.

| 흐름 | 단계와 노드 | 선택 경로(`optional`) |
|---|---|---|
| `collect` | `start`: scheduler, collector. `query`: nfmAgent, nfm, dnsLogs, collector. `store`: collector, dynamodb. `archive`: dynamodb, transform, firehose, s3 | 없음 |
| `trace` | `connect`: browser, cloudfront, alb, app. `cache`: app. `read`: app, dynamodb, cloudwatch. `respond`: `connect`와 같음 | cognito, athena |
| `ask` | `send`: browser, cloudfront, alb, app. `prepare`: app, gateway. `think`: app, bedrock. `tool`: app, gateway, 도구 세 개. `answer`: bedrock, app, alb, cloudfront, browser | 없음 |

노드 이름은 다음과 같다(ko / en, 하나만 적은 것은 두 언어가 같다): 브라우저 / Browser, CloudFront, ALB, 앱 (EKS Pod) / App (EKS pod), Cognito, Bedrock, AgentCore Gateway, 네트워크 도구 / Network tools, NFM 도구 / NFM tools, 흐름 조회 도구 / Flow query tools, CloudWatch, DynamoDB, Athena, S3 보관소 / S3 archive, Firehose, 변환 Lambda / Transform Lambda, 수집 Lambda / Collector Lambda, 스케줄러 / Scheduler, Network Flow Monitor, NFM 에이전트 / NFM agent, DNS 로그 / DNS logs.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('defines each of the 21 nodes and 21 edges once and every edge id is <from>-<to>')
it('nodes stay inside the view box and keep at least 12 px between each other')
it('an edge starts and ends on the border of its nodes and crosses no other node')
it('every step uses existing nodes and edges, and both ends of its edges are in the step')
it.each(['ko', 'en'])('labels fit their node with 12 px padding in %s')        // textWidth(label, LABEL_PX) <= w - 12 - icon width
it.each(['ko', 'en'])('the longest value text fits its node in %s')            // the fixed value strings with 4-digit numbers
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/system-map` → FAIL
- [ ] **Step 3: 구현한다.** 배치는 설계 4절의 그림을 따른다. 요청 경로는 위쪽, 수집은 아래쪽, 저장소는 오른쪽이다. 꺾이는 선은 수평과 수직으로만 만든다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(system): define the system map as data`

---

### Task 2: 수집 상태와 `/api/system`

**Files:**
- Create: `app/src/lib/archive-metrics.ts`, `app/src/lib/archive-metrics.test.ts`, `app/src/app/api/system/route.ts`, `app/src/app/api/system/route.test.ts`, `app/src/lib/system-map/state.ts`, `app/src/lib/system-map/state.test.ts`

**Interfaces:**
- Consumes: Task 1의 타입, `getCollectionStatus`, `getCollectionHistory(24)`, `STALE_SECONDS`
- Produces:

```ts
// archive-metrics.ts (server only)
export interface ArchiveMetrics {
  errors: number | null; iteratorAgeMs: number | null; incomingRecords: number | null; freshnessSeconds: number | null;
}
/** Last 15 minutes, reused for 60 s. Never throws: a failed read gives null values and is not kept. */
export function getArchiveMetrics(now?: number): Promise<ArchiveMetrics>;

// state.ts
export type SegmentState = 'ok' | 'active' | 'delayed' | 'failed' | 'unknown' | 'unused' | 'idle';
export interface SegmentText { key: string; vars?: Record<string, string | number> }
export interface SegmentView { state: SegmentState; value: SegmentText | null }
export interface StepView extends SegmentView { note: SegmentText | null }
export interface MapView { nodes: Record<NodeId, SegmentView>; edges: Record<EdgeId, SegmentState>; steps: Record<string, StepView> }
export interface SystemPayload {
  checkedAt: string;
  collect: { cycleTs: string | null; ageSeconds: number | null; stats: CycleStats | null };
  history: { cycleTs: string; stats: CycleStats }[];   // up to 24, oldest first
  archive: ArchiveMetrics;
}
export function collectState(payload: SystemPayload | null, failed: boolean): MapView;
```

| 지표 | 네임스페이스와 차원 | 통계 |
|---|---|---|
| `Errors` | `AWS/Lambda`, `FunctionName=nfm-dashboard-archive-transform` | 15분 합계 |
| `IteratorAge` | 위와 같음 | 최댓값(ms) |
| `IncomingRecords` | `AWS/Firehose`, `DeliveryStreamName=nfm-dashboard-flow-archive` | 15분 합계 |
| `DeliveryToS3.DataFreshness` | 위와 같음 | 최댓값(초) |

상태 규칙은 설계 5.1절의 표다. 한 노드에 지표가 여러 개면 실패, 지연, 확인할 수 없음, 정상 순서로 먼저 맞는 것을 쓴다. 흐름에 없는 노드는 `unused`다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// collectState
it('900 s is ok, 901 s is delayed with system.note.stopped')
it('when start is delayed, query and store are unknown and carry system.note.lastCycle')
it('1 failed query of 60 is delayed with the count; 0 succeeded is failed')
it('retries are shown but do not change the state')
it('a null archive value is unknown, not ok: errors 0 with iteratorAgeMs null is unknown')
it('errors 1 is failed even when the iterator age is missing')
it('0 incoming records is delayed; freshness 901 s is delayed')
it('failed=true makes every collect node unknown even when an earlier payload is given')
it('no collection record yet: start is unknown, not delayed')
// route
it('returns collection, history and archive values')
it('CloudWatch failure: 200 with null archive values')
it('DynamoDB failure: 500 without the error text')
it('the body contains no 12-digit number and no "arn:"')
// archive-metrics
it('asks CloudWatch once within 60 s and again after it')
it('does not keep a failed read')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/system-map src/lib/archive-metrics.test.ts src/app/api/system` → FAIL
- [ ] **Step 3: 구현한다.** 나이는 `/api/status`와 같이 서버 시각으로 계산한다. 저장 단계의 값은 `완료`이고 저장한 행 수는 적지 않는다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(system): report the state of collection and archiving`

---

### Task 3: 화면 조회 측정

**Files:**
- Create: `app/src/app/api/system/trace/route.ts`, `app/src/app/api/system/trace/route.test.ts`
- Modify: `app/src/lib/ddb.ts`, `app/src/lib/ddb.test.ts`, `app/src/lib/system-map/state.ts`, `app/src/lib/system-map/state.test.ts`

**Interfaces:**
- Produces:

```ts
// ddb.ts: read-only, does not fetch, sweep or change the cache. True only for a settled entry of the current version.
export async function isFlowsWindowCached(n: number): Promise<boolean>;
// state.ts
export interface TracePayload {
  serverMs: number;
  dynamodb: { ok: boolean; ms: number; cached: boolean };
  cloudwatch: { ok: boolean; ms: number };
}
export type TraceInput = { status: 'idle' | 'running' | 'failed' }
  | { status: 'done'; totalMs: number; pop: string | null; server: TracePayload };
export function traceState(input: TraceInput): MapView;
```

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// ddb
it('is false before the first read, true after it, false after the 5-minute grid rolls, and never starts a query of its own for flows')
// route
it('runs exactly getCollectionStatus, getFlowsWindow(12) and getNfmMetrics(60)')
it('checks the cache before it reads')
it('one failing source: 200, ok false for it, the other keeps its time')
it('is not cached: Cache-Control no-store')
// traceState
it('network time is total minus server, never below 0')
it('a cached window shows system.v.cacheHit on the app and the DynamoDB read')
it('running: the path from browser to app is active; failed: connect is failed and the rest unknown')
it('idle: every node of the flow is idle')
it('Cognito and Athena are unused')
it('a missing x-amz-cf-pop shows no location')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/ddb.test.ts src/lib/system-map src/app/api/system/trace` → FAIL
- [ ] **Step 3: 구현한다.** 세 조회를 동시에 시작한다. `dynamodb.ms`는 수집 상태와 흐름 조회가 모두 끝날 때까지의 시간이다. CloudFront와 ALB는 나눠 잴 수 없으므로 `connect` 단계의 값 하나로 표시한다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(system): measure one page load step by step`

---

### Task 4: AI 이벤트와 상태

**Files:**
- Modify: `app/src/lib/mcp-client.ts`, `app/src/lib/mcp-client.test.ts`, `app/src/app/api/ai/route.ts`, `app/src/app/api/ai/route.test.ts`, `app/src/lib/use-sse.ts`, `app/src/lib/use-sse.test.ts`, `app/src/lib/system-map/state.ts`, `app/src/lib/system-map/state.test.ts`

**Interfaces:**
- Produces:

```ts
// mcp-client.ts: the only caller is /api/ai
export async function callTool(url: string, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
// use-sse.ts
export interface SseToolsReady { count: number; ms: number }
export interface SseToolEnd { name: string; ok: boolean; ms: number }
// SseHandlers gains onToolsReady?(e: SseToolsReady): void and onToolEnd?(e: SseToolEnd): void
// state.ts; `at` is milliseconds since the question was sent
export type AskEvent = { at: number } & (
  | { type: 'sent' } | { type: 'status'; stage: string } | { type: 'tools_ready'; count: number; ms: number }
  | { type: 'tool_end'; name: string; ok: boolean; ms: number } | { type: 'chunk' }
  | { type: 'done'; elapsedMs: number; model: string; usedTools: string[] } | { type: 'error'; reason: 'auth' | 'cut' | 'server' });
export interface AskLogRow { at: number; text: SegmentText; ok: boolean | null; ms: number | null }
export function askState(events: AskEvent[]): MapView & { log: AskLogRow[] };
```

| 마지막 이벤트 | 진행 중인 구간 |
|---|---|
| `sent` | 브라우저에서 앱까지 |
| `status: connecting` | 앱, Gateway(`prepare`) |
| `tools_ready` | 앱, Bedrock(`think`) |
| `status: fallback` | Gateway는 실패, 이어서 앱과 Bedrock |
| `status: tool:<target>___<tool>` | Gateway와 해당 도구(`network-mcp-target`, `nfm-mcp-target`, `ddb-mcp-target`). 모르는 target이면 Gateway만 |
| `tool_end` | 도구는 정상이나 실패로 바꾸고 앱과 Bedrock |
| `chunk` | Bedrock에서 브라우저까지(`answer`) |
| `done` | 없음 |
| `error` | 없음. 마지막으로 진행 중이던 구간이 실패 |

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// route
it('sends tools_ready once, after the tool list and before the first model call')
it('sends tool_end after each tool with ok and ms, in call order')
it('ok is false when the call throws, when the MCP result has isError and when the tool input is not JSON; the answer continues')
it('the text of an isError result still reaches the model')
it('fallback sends no tools_ready')
// use-sse
it('dispatches tools_ready and tool_end; a stream without handlers for them behaves as before')
// ChatPanel.test.tsx
it('tools_ready and tool_end do not change the chat')
// askState
it('follows a recorded question with two tools, one of them failing, state by state')
it('while the model thinks after tools_ready the gateway is ok, not active')
it('the first chunk gives the time to the first text; later chunks do not change it')
it('keepalive and unknown stages change nothing')
it('no active segment remains after done or error')
it('error before any status fails the path from browser to app')
it('a second call of the same tool keeps the last result and both log rows')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/app/api/ai src/lib src/components/chat` → FAIL
- [ ] **Step 3: 구현한다.** 도구 실행 순서, 모델에 보내는 내용, 기존 이벤트는 바꾸지 않는다. 오류 원문은 `reason`으로만 바꿔 화면에 전달한다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(ai): send tools_ready and tool_end events`

---

### Task 5: 그림, 메뉴, 수집 흐름

**Files:**
- Create: `app/src/components/system-map/{SystemMap,StepStrip,StepDetail,SegmentTable,CycleBars}.tsx`와 테스트, `app/src/components/system-map/CLAUDE.md`, `app/src/app/system/page.tsx`, `app/src/app/system/page.test.tsx`
- Modify: `app/src/components/layout/nav.ts`, `app/src/components/layout/QuickJump.test.tsx`(메뉴 17개에서 18개), `app/src/app/globals.css`, `app/src/lib/i18n/translations/{ko,en}.json`(`pageintro.system.*` 포함)

**Interfaces:**
- Consumes: Task 1, 2의 결과, `usePolling<SystemPayload>('/api/system', 60000)`
- Produces:

```ts
export function SystemMap(p: { flow: FlowId; view: MapView; step: string | null }): JSX.Element;
export function StepStrip(p: { flow: FlowId; view: MapView; step: string; onSelect: (id: string) => void }): JSX.Element; // includes play
export function StepDetail(p: { flow: FlowId; view: MapView; step: string; checkedAt: string | null }): JSX.Element;
export function SegmentTable(p: { flow: FlowId; view: MapView }): JSX.Element;
export function CycleBars(p: { history: SystemPayload['history'] }): JSX.Element;
```

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('/system shows the last collection, the query counts and the archive lag without a click')
it('a failed refetch turns the nodes to 확인할 수 없음 although usePolling keeps the old data')
it('selecting a step dims the other nodes; ArrowRight and ArrowLeft move the selection and stop at the ends')
it('the detail of a step shows its text, its values, where they come from and when they were read')
it('play advances every 2.6 s, stops on the last step and never starts by itself')
it('the table names every segment of the flow with its state in words')
it('the drawing has role img and a summary sentence')
it('with prefers-reduced-motion nothing moves')
it('CycleBars gives time and succeeded/started of each cycle as text')
it('the menu and the quick jump contain 시스템 구조 directly below the home')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/components/system-map src/app/system src/components/layout` → FAIL
- [ ] **Step 3: 구현한다.** 메뉴 아이콘은 `Workflow`다. 흐름 선택은 홈의 관점 탭과 같은 `tablist` 방식을 쓴다. 움직이는 선은 `globals.css`의 `stroke-dashoffset` 애니메이션이며 `prefers-reduced-motion`이면 끄고 굵은 선으로 바꾼다. 390px에서는 그림을 감싼 요소만 가로로 스크롤한다. `failed`에는 `polling.error !== null`을 전달한다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(system): add the system map page with the collection flow`

---

### Task 6: 화면 조회와 AI 질문 흐름

**Files:**
- Create: `app/src/components/system-map/{TracePanel,AskPanel}.tsx`와 테스트
- Modify: `app/src/app/system/page.tsx`, `app/src/app/system/page.test.tsx`, `app/src/lib/i18n/translations/{ko,en}.json`

**Interfaces:**
- Consumes: `traceState`, `askState`, `sendSse`
- Produces: `TracePanel({ input, onChange })`, `AskPanel({ events, onChange })`. 상태는 페이지가 보관해 흐름을 바꿔도 유지한다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('요청 보내기 calls /api/system/trace once and is disabled until it ends')
it('total time runs from the click to the parsed body, and x-amz-cf-pop is read from the response')
it('a second request replaces the first result')
it('질문 보내기 posts one prepared question in the current language and shows the cost note')
it('the map follows the events; the log lists them with their times')
it('done shows the total time, the model, the tools and that follow-up questions are included in the time')
it('a stream that ends without done or error is shown as failed (reason cut)')
it('401 is shown as a login problem, not as a server failure')
it('leaving the page aborts the question; switching the flow does not')
it('the question is not written to the chat history')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/components/system-map src/app/system` → FAIL
- [ ] **Step 3: 구현한다.** 연속된 `chunk`는 한 번만 기록한다. 준비된 질문은 도구를 쓰는 질문 두 개와 쓰지 않는 질문 하나다.
- [ ] **Step 4: 검증 후 커밋한다.** `feat(system): show a measured page load and a live AI question`

---

### Task 7: 확인, e2e, 문서, 버전

**Files:**
- Modify: `e2e/smoke.spec.ts`, 버전 세 곳(`app/package.json`, `package-lock.json`, `app/src/lib/version.ts`), `CHANGELOG.md`, `README.md`, 루트 `CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `app/src/lib/CLAUDE.md`, `app/src/components/CLAUDE.md`, `docs/architecture.md`, `docs/reference/{api,frontend,ui,agent-llm}.md`
- Create: `docs/decisions/ADR-013-system-map-as-data.md`(번호는 그때의 최댓값에 1을 더한다)

- [ ] **Step 1: 로컬 서버를 운영 데이터(읽기 전용)에 연결한다.** 운영 홈 계획의 Task 13 Step 1과 같은 방법을 쓴다. AI 질문은 Bedrock 비용이 발생하므로 이 단계에서는 보내지 않는다.
- [ ] **Step 2: 값을 대조한다.** 마지막 수집 시각, 성공 수, 행 수를 `/api/status`와 비교하고 보관 지표 네 개를 같은 시각의 CloudWatch 값과 비교한다. "요청 보내기"를 두 번 눌러 두 번째에 캐시 사용이 표시되는지 확인한다.
- [ ] **Step 3: 화면을 확인한다.** 한국어와 영어, 흰색과 어두운 테마, 390px과 1440px의 조합 8장을 스크래치 디렉터리에 저장하고 한 장씩 연다. 글자가 칸을 넘거나 선이 노드를 지나지 않는지, 페이지가 가로로 넘치지 않는지 본다. 키보드만으로 흐름과 단계를 선택해 본다.
- [ ] **Step 4: e2e를 추가하고 로컬 서버에서 실행한다.**

```ts
test('/system shows the last collection without a click')
test('a page load can be measured and shows the network, DynamoDB and CloudWatch times')
```

- [ ] **Step 5: 문서와 버전을 갱신한다.** 세 곳의 버전을 `0.13.0`으로 맞춘다. 메뉴 수를 17에서 18로 고친다(README의 영어와 한국어, `PageIntro.tsx`의 주석, `docs/reference/frontend.md`). `docs/reference/agent-llm.md`에 새 이벤트 두 개를 적는다.
- [ ] **Step 6: 설계 7절의 완료 기준 8개를 하나씩 대조해 근거와 함께 보고한다.** 4번(실제 AI 질문의 이벤트 순서)은 배포 후 사용자 승인을 받아 확인한다. 그 전까지는 확인하지 못한 항목으로 적는다.
- [ ] **Step 7: 검증 후 커밋한다.** `docs: document the system map and release v0.13.0`

## 설계 대응

| 설계 | 작업 |
|---|---|
| 4절 화면, 4.1 상태 표시 | Task 1, 5 |
| 5.1 수집 | Task 2, 5 |
| 5.2 화면 조회 | Task 3, 6 |
| 5.3 AI 질문 | Task 4, 6 |
| 7절 완료 기준 1, 2 / 3 / 4 / 5 / 6, 7 / 8 | Task 2와 5 / 3과 6 / 4와 6 / 1과 7 / 5 / 5 |
