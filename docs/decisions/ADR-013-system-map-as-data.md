# ADR-013: The System Map as Data, Drawn by React

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30. Design: [the design document](../superpowers/specs/2026-12-30-system-map-design.md).

## Context

The page `/system` draws the AWS services behind the dashboard and follows three flows on them: collection, page load and AI question. The drawing has to carry real states and times, in two languages and two themes, and it changes while a question is being answered. The requested example, `ow-on-gpu`, animates SVG files that a script prepares.

| Approach | For | Against |
|---|---|---|
| 1. Define the structure as data and let React draw the SVG | One definition for both languages and themes; a change of the structure is a change of the data; the states can be tested without a screen | Coordinates and bends are set by hand |
| 2. Add classes to a prepared SVG, as in `ow-on-gpu` | A working example exists | One SVG per language, made again by a script after every change |
| 3. Use `reactflow`, as `/topology` does | Has zoom and pan | A fixed structure does not need them, and the steps would have to be built anyway |

## Decision

Approach 1.

- `app/src/lib/system-map/map.ts` holds the nodes, the lines with their bends, the flows and the steps. `app/src/lib/system-map/state.ts` turns server answers and events into a state and a value for each part. Neither knows React. `app/src/components/system-map/` draws the result and says the same in words.
- A state comes only from what was recorded or measured: the collection record, four CloudWatch metrics of the archive, the times that the browser and the server took for one page load, the events of `/api/ai`. A value that could not be read is shown as "Not available" and never as normal, and after a failed read, or when the last answer is more than 120 seconds old, the older values are not shown as current ones. Nothing records the state of the NFM agents and the DNS logs, so both always read "Not available".
- What cannot be measured apart is not shown apart. The browser cannot tell the time in CloudFront from the time in the ALB, so both carry one value, "network": the total time minus the time in the server. The login check and the waiting in a busy pod come before the server starts its clock, so "network" contains them, and the page says so.
- What can be measured apart is not mixed. A page load times the collection record, the flows and CloudWatch one by one. DynamoDB shows the slowest of its reads, and "cache used" is said only of what was in memory.
- `/api/ai` sends two more events, `tools_ready` (`{ count, ms, cached }`) and `tool_end` (`{ name, ok, delivered, ms }`). Until now it announced only the start of a tool, so a failed tool looked like one that worked. `delivered` tells a gateway that did not pass the call on from a tool that failed. A client that does not know the events ignores them.
- `/api/system/trace` runs only reads that the operations home uses as well, once per click, so the page adds no new kind of load.

## Consequences

- A new service or step is a change to `map.ts`, `state.ts` and both translation files. A service also needs its icon in `SystemMap.tsx`; since v0.17.0 AWS services have the official AWS Architecture Icons.
- Coordinates are set by hand, and tests guard them: every label and value fits its node in both languages, no line crosses a node or another line.
- The map shows the structure that is written in `map.ts`. It does not read it from AWS, so a change of the infrastructure has to be entered there.
- There is no zoom. In windows below about 1400 px the drawing scrolls inside its box. The segment list has the same information as text.
- The cache and the times of a page load are those of the pod that answered. The other pod can answer differently (ADR-012).
- A question calls Amazon Bedrock and has a cost, so it is sent only when the user presses the button.

---

<a id="korean"></a>

# 한국어

## Status

승인됨(2026-12-30). 설계는 [설계 문서](../superpowers/specs/2026-12-30-system-map-design.md)에 있습니다.

## Context

`/system` 페이지는 대시보드를 이루는 AWS 서비스를 그리고 그 위에 수집, 화면 조회, AI 질문의 세 흐름을 표시합니다. 그림에는 실제 상태와 시간을 두 언어와 두 테마로 적어야 하고 질문에 답하는 동안에도 그림이 바뀝니다. 요청에서 예로 든 `ow-on-gpu`는 스크립트로 미리 만든 SVG 파일을 움직입니다.

| 방식 | 장점 | 단점 |
|---|---|---|
| 1. 구조를 데이터로 정의하고 React가 SVG를 그린다 | 언어와 테마가 달라도 정의가 하나다. 구조가 바뀌면 데이터만 고친다. 상태 계산을 화면 없이 시험할 수 있다 | 좌표와 선이 꺾이는 점을 직접 정해야 한다 |
| 2. `ow-on-gpu`처럼 미리 만든 SVG에 클래스를 붙인다 | 이미 동작하는 예가 있다 | 언어마다 SVG가 따로 있고 바뀔 때마다 스크립트로 다시 만들어야 한다 |
| 3. `/topology`처럼 `reactflow`를 쓴다 | 확대와 이동이 있다 | 고정된 구조에는 필요 없는 기능이고 단계 표시는 따로 만들어야 한다 |

## Decision

방식 1을 선택했습니다.

- `app/src/lib/system-map/map.ts`에 노드, 선과 꺾이는 점, 흐름, 단계를 정의합니다. `app/src/lib/system-map/state.ts`는 서버의 응답과 이벤트를 구간별 상태와 값으로 바꿉니다. 두 파일은 React를 쓰지 않습니다. `app/src/components/system-map/`이 그 결과를 그림으로 그리고 같은 내용을 글자로도 표시합니다.
- 상태는 기록하거나 측정한 것으로만 정합니다. 수집 기록, 보관 단계의 CloudWatch 지표 네 개, 화면 조회 한 번을 브라우저와 서버가 각각 잰 시간, `/api/ai`의 이벤트가 근거입니다. 읽지 못한 값은 정상으로 표시하지 않고 "확인할 수 없음"으로 표시합니다. 조회가 실패하거나 마지막 응답이 120초보다 오래되면 이전 값을 현재 값처럼 보여 주지 않습니다. NFM 에이전트와 DNS 로그는 상태를 기록하는 곳이 없어 항상 "확인할 수 없음"입니다.
- 나눠 잴 수 없는 구간은 나눠 표시하지 않습니다. 브라우저는 CloudFront와 ALB에서 걸린 시간을 구분할 수 없으므로 두 노드에 같은 값 "네트워크"를 적습니다. 전체 시간에서 서버 시간을 뺀 값입니다. 로그인 확인과 바쁜 Pod 안에서 기다린 시간은 서버가 시간을 재기 전에 지나가므로 "네트워크"에 포함되며 화면에도 그렇게 적습니다.
- 나눠 잴 수 있는 것은 섞지 않습니다. 화면 조회는 수집 기록, 흐름, CloudWatch의 시간을 따로 잽니다. DynamoDB에는 가장 오래 걸린 조회의 시간을 적고 "캐시 사용"은 메모리에 있던 데이터에만 표시합니다.
- `/api/ai`가 이벤트 두 개를 더 보냅니다. `tools_ready`(`{ count, ms, cached }`)와 `tool_end`(`{ name, ok, delivered, ms }`)입니다. 지금까지는 도구의 시작만 알려서 실패한 도구가 성공한 도구와 똑같이 보였습니다. `delivered`는 게이트웨이가 호출을 전달하지 못한 경우와 도구가 실패한 경우를 구분합니다. 이 이벤트를 모르는 클라이언트는 무시합니다.
- `/api/system/trace`는 운영 홈도 쓰는 조회만 버튼을 누를 때마다 한 번 실행합니다. 새로운 종류의 부하는 생기지 않습니다.

## Consequences

- 서비스나 단계를 추가하려면 `map.ts`, `state.ts`, 번역 파일 두 개를 고칩니다. 서비스는 `SystemMap.tsx`에 아이콘도 추가합니다. v0.17.0부터 AWS 서비스에는 공식 AWS Architecture Icons를 씁니다.
- 좌표는 직접 정하고 테스트로 확인합니다. 두 언어의 이름과 값이 모두 노드 안에 들어가는지, 선이 노드나 다른 선을 지나지 않는지 검사합니다.
- 그림은 `map.ts`에 적힌 구조를 보여 줍니다. AWS에서 구조를 읽지 않으므로 인프라가 바뀌면 이 파일도 고쳐야 합니다.
- 확대 기능은 없습니다. 창 너비가 약 1400px보다 작으면 그림만 가로로 스크롤합니다. 구간 목록이 같은 정보를 글자로 제공합니다.
- 화면 조회의 캐시 여부와 시간은 응답한 Pod의 값입니다. 다른 Pod의 응답은 다를 수 있습니다(ADR-012).
- 질문은 Amazon Bedrock을 호출해 비용이 발생하므로 사용자가 버튼을 누를 때만 보냅니다.
