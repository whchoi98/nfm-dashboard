# Frontend / Frontend 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
Next.js 16 App Router frontend (React 19): one page per dashboard view under `app/src/app/`, bilingual ko/en UI via a `t()` i18n context, data fetched from the in-app API routes via polling/SSE hooks.

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| Pages | `app/src/app/` | Views: operations home (`page.tsx`, parts in `home/`), system, clusters, network, anomalies, cost, alerts, incidents, reports, search, settings, flows, topology, paths, workload, monitors, history, insights, diagnose, agents, chat-popup, login |
| Root layout | `app/src/app/layout.tsx` | App shell wiring, providers, global styles (`globals.css`) |
| i18n | `app/src/lib/i18n/` | `LanguageContext.tsx` + `translations/{ko,en}.json`; every UI string via `t()` |
| Data hooks | `app/src/lib/use-sse.ts`, `app/src/lib/use-polling.ts`, `app/src/lib/refresh-bus.ts`, `app/src/lib/hooks/useAnalyticsFilters.ts` | SSE / polling data fetching, page-wide refresh and filter state |
| View logic | `app/src/lib/{topology,flow-aggregates,overview-metrics,recent-paths,format}.ts`, `app/src/lib/topology-map/` | Client-safe transforms feeding the components |
| Route protection | `app/src/middleware.ts` | Redirects unauthenticated page requests to `/login` |

### 3. Key Decisions
- The operations home has a view per role; only summaries and rankings change with the role (ADR-010).
- The system map draws structure that is defined as data (`app/src/lib/system-map/`), and a value that could not be read never looks normal (ADR-013).
- Every page of the menu except search, settings and AI diagnosis has an "AI analysis" button beside its title that asks the chat about this page with its filters (ADR-019).
- The topology is a map with fixed places: outside and AWS on the left, a box for each namespace in the middle, EC2 nodes by AZ on the right (ADR-014).
- Range, cluster, namespace and category are shared by the home, insights, network, cost, anomalies and the topology map (`useAnalyticsFilters`: URL, then `sessionStorage`, then the default range from settings). Flows, history, alerts, incidents and reports share only the cluster (`useClusterChoice`, same store). Monitors always opens with all clusters and keeps its choice to itself (`useClusterChoice({ shared: false })`), because its list is the comparison. The root layout reads the clusters from `MONITORS` into `ClusterContext`; with fewer than two no page shows the control and the choice is ignored (ADR-023). A page whose figures cannot be divided says that they are of all clusters.
- The home view is `?view=infra|network|kubernetes`, then `localStorage` `nfm-view`, then `network`.
- The server renders the language from the `nfm-lang` cookie, or from `Accept-Language` without one. The theme is `localStorage` `nfm-theme`, or the OS theme until one is chosen.
- `/login` and `/chat-popup` have no app shell: no menu, top bar, tab bar, quick jump or chat. `AppShell` decides it by the path, on the server too, so nothing appears and goes away. `/login` is the name, one sentence and the login button.
- The report (`/reports`) is a document of a closed period, and its address holds the period, the cluster and the namespace, so a link opens the same document again. Lists of periods appear after mount, because the server must not send a date (ADR-017).
- `/incidents` shows what the judge recorded and computes nothing itself, so it says the same as the messages. Its times are Korean like theirs; other pages use the time zone of the browser. The home adds since when a target is critical and who looks at it (`incidentByTarget`), and keeps its list when the incidents cannot be read (ADR-021).
- The dashboard can be installed as an app (ADR-015). The service worker answers page navigations with `/offline.html` when the network call fails and stores nothing else, so an old number is never shown as a current one.

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/app/layout.tsx` — root layout; new pages register navigation in `app/src/components/layout/nav.ts`
- `app/src/lib/i18n/LanguageContext.tsx` — language state + `t()`; add keys to BOTH `translations/ko.json` and `translations/en.json`
- `app/src/lib/use-sse.ts` — client consumption of SSE endpoints (AI chat, diagnose, system map)
- Deep links, each a no-op when absent: `/?view=`, `/topology?focus=<ns/service, Pod or instance ID>` (a name may end with `@<cluster>`; `app/src/app/topology/focus-param.ts`), `/network?ns=<namespace>` (overrides the shared namespace), `/paths?edge=<edgeHash>`, `/search?q=`, `/insights?tab=`, `/flows?ns=&pod=`, `/reports?type=&from=&to=&ns=&cluster=` (without `cluster` the document is of all clusters), `cluster=` on every page with that filter, `/incidents?id=<id>` (opens the incident; messages link here), `/history?from=&to=&namespace=` (fills the form, the query starts with the button)
- `app/src/app/home/links.ts` — links from the operations home; path rankings open `/paths?edge=` and DNS client IPs open `/insights?tab=dns`
- `app/src/lib/analytics/network-analytics.ts` (`Scope`/`SCOPES`) + `app/src/app/network/page.tsx` — the source→dest matrix adds a `port` dest-scope (G1 port/service traffic mix) alongside service/namespace/subnet/az/vpc/category/monitor; well-known port labels come from `app/src/lib/analytics/port-mix.ts`
- `app/src/app/manifest.ts`, `app/public/sw.js`, `app/public/offline.html`, `app/src/lib/install-prompt.ts` — the installed app; a change to `offline.html` needs the new cache name in `sw.js` (`app/src/sw.test.ts` prints it)
- `app/src/components/PageIntro.tsx` — one sentence under the `<h1>` of every page; i18n `pageintro.<page>` (ko and en)

### 5. Cross-references
<!-- TODO -->
- Related modules: `app/CLAUDE.md`, `app/src/components/CLAUDE.md`
- Related ADRs:
- Related runbooks:

<a id="korean"></a>
## 한국어

### 1. 개요
Next.js 16 App Router 프론트엔드(React 19): `app/src/app/` 아래 대시보드 뷰별 페이지, `t()` i18n 컨텍스트 기반 한/영 이중 UI, polling/SSE 훅으로 인앱 API 라우트에서 데이터 조회.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 페이지 | `app/src/app/` | 뷰: 운영 홈(`page.tsx`, 구성 요소는 `home/`), system, clusters, network, anomalies, cost, alerts, incidents, reports, search, settings, flows, topology, paths, workload, monitors, history, insights, diagnose, agents, chat-popup, login |
| 루트 레이아웃 | `app/src/app/layout.tsx` | 앱 셸 연결, 프로바이더, 전역 스타일(`globals.css`) |
| i18n | `app/src/lib/i18n/` | `LanguageContext.tsx` + `translations/{ko,en}.json`; 모든 UI 문자열은 `t()` 경유 |
| 데이터 훅 | `app/src/lib/use-sse.ts`, `app/src/lib/use-polling.ts`, `app/src/lib/refresh-bus.ts`, `app/src/lib/hooks/useAnalyticsFilters.ts` | SSE/polling 데이터 조회, 화면 전체 새로고침, 필터 상태 |
| 뷰 로직 | `app/src/lib/{topology,flow-aggregates,overview-metrics,recent-paths,format}.ts`, `app/src/lib/topology-map/` | 컴포넌트에 공급되는 클라이언트-세이프 변환 |
| 라우트 보호 | `app/src/middleware.ts` | 비인증 페이지 요청을 `/login`으로 리다이렉트 |

### 3. 주요 결정
- 운영 홈은 관점별 화면을 두며 관점에 따라 바뀌는 것은 요약과 순위뿐이다(ADR-010).
- 시스템 구조 화면은 데이터로 정의한 구조(`app/src/lib/system-map/`)를 그리며 읽지 못한 값을 정상으로 표시하지 않는다(ADR-013).
- 검색, 설정, AI 진단을 뺀 메뉴의 모든 화면은 제목 옆에 "AI 분석" 버튼이 있고 그 화면의 필터로 채팅에 질문한다(ADR-019).
- 토폴로지는 자리가 정해진 지도다. 왼쪽은 외부와 AWS, 가운데는 네임스페이스마다 상자 하나, 오른쪽은 AZ별 EC2 노드다(ADR-014).
- 기간, 클러스터, 네임스페이스, 범주는 운영 홈, insights, network, cost, anomalies, 토폴로지 지도가 함께 쓴다(`useAnalyticsFilters`: URL, `sessionStorage`, 설정의 기본 기간 순서). flows, history, alerts, incidents, reports는 클러스터만 함께 쓴다(`useClusterChoice`, 같은 저장소). monitors는 목록이 곧 비교이므로 언제나 모든 클러스터로 열리고 선택을 이 화면에만 적용한다(`useClusterChoice({ shared: false })`). 루트 레이아웃이 `MONITORS`의 클러스터를 `ClusterContext`에 넣고, 둘보다 적으면 어느 화면도 이 컨트롤을 표시하지 않으며 선택을 무시한다(ADR-023). 클러스터로 나눌 수 없는 수치를 보여 주는 화면은 모든 클러스터 기준이라고 알린다.
- 홈의 관점은 `?view=infra|network|kubernetes`, `localStorage`의 `nfm-view`, `network` 순서로 정한다.
- 서버는 `nfm-lang` 쿠키의 언어로 그리고 쿠키가 없으면 `Accept-Language`를 따른다. 테마는 `localStorage`의 `nfm-theme`이며 고르기 전에는 OS 테마를 따른다.
- `/login`과 `/chat-popup`에는 앱 셸(메뉴, 상단 바, 하단 탭, 빠른 이동, 채팅)이 없다. `AppShell`이 서버에서도 경로로 판단하므로 메뉴가 잠깐 보였다가 사라지지 않는다. `/login`은 이름, 설명 한 문장, 로그인 버튼으로 이루어진다.
- 리포트(`/reports`)는 끝난 기간의 문서다. 주소에 기간, 클러스터, 네임스페이스가 있어 링크를 열면 같은 문서가 다시 나온다. 서버가 날짜를 보내면 안 되므로 기간 목록은 마운트한 뒤에 표시한다(ADR-017).
- `/incidents`는 판정 Lambda가 기록한 내용만 보여 주고 따로 계산하지 않으므로 메시지와 내용이 같다. 시각도 메시지처럼 한국 시간이며 다른 화면은 브라우저의 시간대를 쓴다. 운영 홈은 언제부터 위험했는지와 담당자를 더해 보여 주고(`incidentByTarget`) 이상 이력을 읽지 못해도 목록은 그대로 표시한다(ADR-021).
- 대시보드를 앱으로 설치할 수 있다(ADR-015). 서비스 워커는 네트워크 호출이 실패한 화면 이동에만 `/offline.html`로 답하고 다른 것은 저장하지 않으므로 지난 값이 현재 값처럼 표시되지 않는다.

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/app/layout.tsx` — 루트 레이아웃; 새 페이지는 `app/src/components/layout/nav.ts`에 내비게이션 등록
- `app/src/lib/i18n/LanguageContext.tsx` — 언어 상태 + `t()`; 키는 `translations/ko.json`과 `translations/en.json` 양쪽에 추가
- `app/src/lib/use-sse.ts` — SSE 엔드포인트(AI 채팅, 진단, 시스템 구조)의 클라이언트 소비
- 딥링크 파라미터(없으면 아무 동작도 하지 않음): `/?view=`, `/topology?focus=<ns/service, Pod, 인스턴스 ID>`(이름 뒤에 `@<cluster>`를 붙일 수 있음. `app/src/app/topology/focus-param.ts`), `/network?ns=<namespace>`(공통 네임스페이스를 덮어씀), `/paths?edge=<edgeHash>`, `/search?q=`, `/insights?tab=`, `/flows?ns=&pod=`, `/reports?type=&from=&to=&ns=&cluster=`(`cluster`가 없으면 모든 클러스터의 문서), 클러스터 필터가 있는 모든 화면의 `cluster=`, `/incidents?id=<id>`(그 이상을 연다. 메시지의 링크가 여기로 온다), `/history?from=&to=&namespace=` (입력란만 채우고 조회는 버튼으로 시작)
- `app/src/app/home/links.ts` — 운영 홈의 링크. 경로 순위는 `/paths?edge=`로, DNS 클라이언트 IP는 `/insights?tab=dns`로 연결
- `app/src/lib/analytics/network-analytics.ts` (`Scope`/`SCOPES`) + `app/src/app/network/page.tsx` — source→dest 매트릭스에 `port` 목적지 스코프 추가(G1 포트/서비스 트래픽 믹스); service/namespace/subnet/az/vpc/category/monitor와 함께 제공되며 잘 알려진 포트 라벨은 `app/src/lib/analytics/port-mix.ts`에서 나옴
- `app/src/app/manifest.ts`, `app/public/sw.js`, `app/public/offline.html`, `app/src/lib/install-prompt.ts` — 설치한 앱. `offline.html`을 고치면 `sw.js`의 캐시 이름도 바꿔야 한다(`app/src/sw.test.ts`가 새 이름을 알려 줌)
- `app/src/components/PageIntro.tsx` — 모든 페이지의 `<h1>` 아래에 표시하는 한 문장 소개; i18n `pageintro.<page>`(ko, en)

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/CLAUDE.md`, `app/src/components/CLAUDE.md`
- 관련 ADR:
- 관련 런북:
