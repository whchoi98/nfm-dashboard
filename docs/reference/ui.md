# UI / UI 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
Presentational component layer built on Tailwind CSS v4 with SnowUI design tokens: recharts, `ztd-charts` wrappers and custom SVG chart primitives, a topology map on reactflow, chat UI, and the app shell. Theme variables live in `app/src/app/globals.css`. Chart colors live in `app/src/lib/chart-tokens.ts`.

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| Chart primitives | `app/src/components/charts/` | TimeSeries, Sankey, Heatmap, Treemap, Icicle, Pareto, Gauge, StreamGraph, RegionArcMap, … + `ChartTooltip.tsx`; `RateScatter` (traffic against errors per GB, on logarithmic scales from `lib/log-scale.ts`, shape and color by state) and `HoverTip`, the tooltip of charts that are not Recharts |
| Topology map | `app/src/components/topology/map/` | Namespace map: cards at fixed places, lines whose width is the traffic, the list of connections to check, card and connection detail (ADR-014) |
| Topology matrix | `app/src/components/topology/{AdjacencyMatrix,TopEdgesPanel}.tsx` | Who talks to whom at the latest collection, as traffic or as state |
| System map | `app/src/components/system-map/` | Custom SVG of the services behind the dashboard (`SystemMap`, AWS icons from `app/public/aws-icons/`), step strip with playback, step detail, segment list as the text version, page load and AI question panels, last collections, and what each part does at the end of the page (`RoleList`, ADR-013) |
| Chat UI | `app/src/components/chat/` | `AnalyzeButton` ("AI analysis" beside the title of a page, ADR-019), `FloatingChat`, `ChatPanel`, `ChatMessages`, `ResizeHandle` (size kept per browser), `save-chat` (answer or whole chat as MD or HTML) |
| App shell | `app/src/components/layout/` | `AppShell`, `Sidebar`, `Topbar` (running version as the link to `/releases`, collection time and delay warning, quick jump, chat button, refresh, language, theme), `MobileTabs`, `QuickJump` (Ctrl/Cmd+K), `nav.ts`; `DisplayButtons` (language and theme, also on the login page), `LogoutLink` (below both menus). The sidebar stays on the screen, scrolls by itself and folds to its icons (cookie `nfm-menu`, `lib/menu-state.ts`, so that the server draws the right width) |
| ztd-charts wrappers | `app/src/components/charts/ztd/` | `ZtdProvider`, `ZtdSparkline`, `AzHeatmap`, `ChangeBars` (one bar per row for the change itself, because a small change of a large value is invisible between the two values); the only importer of the library (ADR-011) |
| Status mark | `app/src/components/cards/StatusMark.tsx` | The one way to show a status: a pill with icon and word for `warn` and `danger`, a plain word for `ok` and `unknown` |
| Operations home parts | `app/src/app/home/` | Attention list and panel, KPI row, trend charts (`TrendCards`), role tabs, summary cards, ranking tables, service changes, collection cards |
| Page widgets | `app/src/components/{cards,analytics,monitors}/` | Status and collection cards, analytics views, monitor widgets. `analytics/ClusterSelect.tsx` is the one cluster control: nothing with fewer than two clusters, and a chosen cluster that is not configured stays in the list with that remark |
| Shared pieces | `app/src/components/{FlowTable,SortableHeader,HopPath,Markdown,CodeBlock}.tsx`, `app/src/components/ui/Controls.tsx` (sortable tables via `SortableHeader` + `lib/use-sortable.ts`) | Tables, hop paths, markdown rendering, controls |
| Targets by cluster | `app/src/components/analytics/TargetGroups.tsx` | The list of `/anomalies` and `/alerts`: one row per target with all its signals, grouped by cluster (ADR-025) |
| Clusters charts | `app/src/app/clusters/{TrafficCharts,RetransmissionHours}.tsx` | One small chart per cluster on a common time axis, each with its own maximum in words; retransmissions per GB for each hour of 7 days |
| Incident chart | `app/src/app/incidents/IncidentChart.tsx` | One bar per incident from its start to its last event; only a running one has a color |
| Anomaly detail panel | `app/src/components/analytics/AnomalyDetailPanel.tsx` | Right-hand slide-over on `/anomalies` opened by selecting a row; basic detail + topology/network deep-link buttons; `role=dialog`/`aria-modal`, closes on Escape/backdrop |
| DNS by cluster | `app/src/app/insights/tabs/DnsTab.tsx` (`ByCluster`) | Failure rate, queries, p95 and log of each cluster; a cluster without a log stays as a row; the name opens its figures. Failure rates get their mark from `dnsFailStatus` (`overview-metrics.ts`), on the home too |
| DNS resolver-compare panel | `app/src/app/insights/tabs/DnsTab.tsx` (`ResolverCompare`) | CoreDNS vs Route53 Resolver side-by-side latency (p50/p95) + fail-rate; resolver latency renders "no data" (not 0 ms) when `latencySampleCount === 0`, since Resolver query logs carry no per-query latency; awaiting-data state when `bySource` is absent |
| Alerts composite-conditions section | `app/src/app/alerts/page.tsx` (`CompositeConditions`) | Dashboard signal (not a CloudWatch alarm) listing service entities breaching ≥2 signals at once (high retransmission rate + a large window-over-window volume drop), each with one severity mark |
| App installation | `app/src/components/{InstallCard,ServiceWorker}.tsx` | Card in the settings with the install button or, where the browser has none (iPhone, iPad), the steps; registration of `/sw.js` (ADR-015) |
| Page header | `app/src/components/PageHeader.tsx`, `PageIntro.tsx` | Title, one sentence (i18n `pageintro.<page>`, `data-testid="page-intro"`) and actions of a page |
| Design tokens | `app/src/lib/chart-tokens.ts`, `app/tailwind.config.ts` | SnowUI palette — the two files must stay in sync |

### 3. Text, cards and status
`app/src/lib/ui-rules.test.ts` checks the text, size, label and shadow rules below in every `.tsx` file and has no list of exceptions. It also fails on colors of the Tailwind palette (`text-red-600`), because a status color comes from `StatusMark` or the tokens.

| Role | Class | Light | Dark |
|---|---|---|---|
| Primary text | `text-ink dark:text-white` | ink | white |
| Secondary text | `text-secondary` | #152238 85% | #F1F6FF 88% |
| Muted text, the palest there is | `text-muted` | #1E304F 74% | #D7E3FA 74% |

- The two classes read `--ui-text-secondary` and `--ui-text-muted` (`globals.css`), so they need no `dark:` partner. Both keep at least 4.5:1 on every card. Only placeholders and disabled controls may be paler.
- Sizes: page title 18px on phones and 24px from 640px, big number 24px (`text-2xl`; over 8 characters 20px in a tile narrower than 176px inside), body 14px and card titles 15px, tables and ranked lists 13px (`.ui-table-dense`), small text 12px (`text-xs`). Only chart axes and scales have 11px: `text-axis` in HTML, `AXIS_TEXT` from `chart-tokens.ts` in SVG.
- No uppercase labels, no wide letter spacing, no negative letter spacing under 18px.
- `PageHeader` starts every page: the menu name as title, one sentence, the actions on the right.
- Card: `Card`, `Widget` and `StatDelta` share `.ui-card` (hairline, no shadow, 16 to 20px inside). A `.ui-card` inside another becomes a divider with its content below, not a second box. Only things that float over the page (drawers, dialogs, the chat, tooltips) cast a shadow.
- On the operations home, the issue count links to the list below the two charts. Hover over a time to compare traffic and errors. The role tabs above the summaries change those summaries and rankings. The filters stay in view from 768px.
- Metric tiles hold a name, a number and a change, without a small trend line. A grid of tiles takes `.ui-stat-row`: the tiles of a row share the height of the label line, so that their numbers stand on one line.
- An action that does not fit beside the title of a card goes below it with `wrap` (`Card`, `Widget`), instead of cutting the title.
- A ranked list (`Toplist`) keeps its second text readable with `subFit`: `whole` cuts only the name, `below` puts the text under the name, for paths and sentences. The full name is always in `title`.
- Status: `StatusMark` draws a pill with an icon only for `warn` and `danger`. `ok` and `unknown` are plain words without color. A category is a colored dot and its name (`CategoryChip`).
- A row of a list names its severity once, in front of the name (`StatusMark`), and its value once with the threshold ("재전송 390.4/GB, 기준 10"). Rows are separated by a hairline, not by boxes.
- A change says what it compares with (`compare` of `StatDelta`).
- Buttons (`ui/Controls.tsx`): `PrimaryButton` for the one main action, `SecondaryButton` (outlined) for the others.
- Icons: lucide, 16px, stroke 1.5, and 12 to 14px beside 12px text. The AWS services of the system map are the one exception: official AWS Architecture Icons, unchanged, 24px, as files (`app/public/aws-icons/`, terms in its `NOTICE.txt`).
- Spacing on a 4px grid, 16px between cards.
- Nothing floats over the page: the chat opens from the top bar (`ChatButton`, `data-testid="chat-button"`).
- Lines and points take `lineStyle(i, theme)` from `chart-tokens.ts`: eight colors and a grey with at least 3:1 on a card, and dashes from the tenth line on. The pastel palette is for areas. Amounts as shades take `HEAT_COLORS`.
- A value that is missing looks different from 0: `.ui-no-data` hatches it.
- A table with many rows takes `.ui-long-table`: its column names stay below the top bar, and it shows 50 rows at a time (`useFirstRows` with `ShowMore`). Below the width of its columns it scrolls inside its own box. A ranking shows 10 rows and opens the rest (`ShowAll`, built into `Toplist`).
- A filter group from 15 options on has a search and scrolls inside itself (`FacetRail`).
- Loading, empty and failed say so in their own words at the same height (`LensState`, 128px), so that a card does not jump.
- A document that is printed (`app/src/app/reports/ReportDocument.tsx`, `.report-print-root`) has no `dark:` class: the print rules at the end of `globals.css` hide everything else and set the page, the text roles and `--ui-border` to their light values, whatever the theme. No row, action item or chart is split between two pages, and table heads repeat. The document brings its own `@page` rule with the title, the period and the page number in the margin.
- A chart that must read the same on paper is made of HTML boxes (`app/src/app/reports/DailyChart.tsx`), not of an SVG that is measured in the browser.

**Dates and numbers** are written by `app/src/lib/format.ts` only; `ui-rules.test.ts` fails on `toLocale…` and `Intl` anywhere else. They follow the language of the app, times are in the browser's time zone, and a missing or broken value is a dash.

| Function | Korean | English |
|---|---|---|
| `formatDateTime(at, lang, { zone? })` | 2026. 12. 30. 15:45 | Dec 30, 2026, 15:45 |
| `formatDate(at, lang)`, `shortDate(at, lang)` | 2026. 12. 30., 12. 30. | Dec 30, 2026, Dec 30 |
| `clockTime(at)` | 15:45 | 15:45 |
| `formatInteger(n, lang)` | 15,552 | 15,552 |
| `formatNumber(n, decimals = 1)`, `formatRate(perGb)` | 15,552.6, 15,552.6/GB | the same |
| `formatMillis(ms)` | 0.14 ms, 42 ms | 0.14 ms, 42 ms |
| `formatUsd(n, t)` below one cent, else | 0.01달러 미만, $1,234.56 | less than $0.01, $1,234.56 |

- `t()` adds the thousands separators to a parameter that is a number, so pass the number itself. Text parameters stay as they are.
- Time charts of a cost use `formatUsdExact`, because every tick below one cent would read the same.
- `zone: true` is for reports and saved chats, which are read in other places. CSV files keep raw numbers.
- The server does not know the time zone of the browser. Show a date only with data that the browser fetched, or after mount (`app/src/lib/i18n/server-render.test.tsx` checks all pages).

### 4. Key Decisions
- `ztd-charts` is used where one accent color is enough; category-colored and multi-series charts stay on Recharts and custom SVG (ADR-011).
- Status is shown with an icon or a word as well as color, and color appears only where something is wrong.

### 5. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `app/src/lib/chart-tokens.ts` — header comment: pastel palette is not fully CVD/contrast safe, so dual-encoding (legend + tooltip/value labels/tables) is mandatory; mirrors `app/tailwind.config.ts`
- `app/src/components/charts/ChartTooltip.tsx` — shared tooltip used across chart primitives
- `app/src/components/charts/charts-recharts.test.tsx`, `charts-custom.test.tsx` — chart test suites (co-located vitest)

### 6. Cross-references
<!-- TODO -->
- Related modules: `app/src/components/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- Related ADRs:
- Related runbooks:

<a id="korean"></a>
## 한국어

### 1. 개요
Tailwind CSS v4 + SnowUI 디자인 토큰 기반 프레젠테이션 컴포넌트 계층: recharts, `ztd-charts` 래퍼, 커스텀 SVG 차트 프리미티브, reactflow 위에 그리는 토폴로지 지도, 채팅 UI, 앱 셸로 구성. 테마 변수는 `app/src/app/globals.css`에, 차트 색상은 `app/src/lib/chart-tokens.ts`에 정의한다.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 차트 프리미티브 | `app/src/components/charts/` | TimeSeries, Sankey, Heatmap, Treemap, Icicle, Pareto, Gauge, StreamGraph, RegionArcMap 등 + `ChartTooltip.tsx`; `RateScatter`(전송량과 GB당 오류. `lib/log-scale.ts`의 로그 눈금을 쓰고 상태를 모양과 색으로 구분)와 Recharts가 아닌 차트의 툴팁 `HoverTip` |
| 토폴로지 지도 | `app/src/components/topology/map/` | 네임스페이스 지도. 자리가 정해진 카드, 굵기가 전송량인 연결선, 확인할 연결 목록, 카드와 연결의 상세(ADR-014) |
| 토폴로지 매트릭스 | `app/src/components/topology/{AdjacencyMatrix,TopEdgesPanel}.tsx` | 최근 수집에서 누가 누구와 통신했는지 전송량이나 상태로 표시 |
| 시스템 구조 | `app/src/components/system-map/` | 대시보드를 이루는 서비스를 그린 커스텀 SVG(`SystemMap`, AWS 아이콘은 `app/public/aws-icons/`), 재생할 수 있는 단계 띠, 단계 설명, 그림과 같은 내용을 글자로 적은 구간 목록, 화면 조회와 AI 질문 패널, 최근 수집, 화면 하단의 구성 요소별 역할 소개(`RoleList`, ADR-013) |
| 채팅 UI | `app/src/components/chat/` | `AnalyzeButton`(화면 제목 옆의 "AI 분석", ADR-019), `FloatingChat`, `ChatPanel`, `ChatMessages`, `ResizeHandle`(크기를 브라우저에 기억), `save-chat`(답변 하나 또는 대화 전체를 MD나 HTML로 저장) |
| 앱 셸 | `app/src/components/layout/` | `AppShell`, `Sidebar`, `Topbar`(사용 중인 버전과 `/releases` 링크, 수집 시각과 지연 알림, 빠른 이동, 채팅 버튼, 새로고침, 언어, 테마), `MobileTabs`, `QuickJump`(Ctrl/Cmd+K), `nav.ts`; `DisplayButtons`(언어와 테마, 로그인 화면에서도 사용), `LogoutLink`(두 메뉴의 아래). 사이드바는 화면에 고정되고 따로 스크롤되며 아이콘만 남기고 접을 수 있다(쿠키 `nfm-menu`, `lib/menu-state.ts`. 서버가 처음부터 맞는 폭으로 그린다) |
| ztd-charts 래퍼 | `app/src/components/charts/ztd/` | `ZtdProvider`, `ZtdSparkline`, `AzHeatmap`, `ChangeBars`(줄마다 변화량을 막대 하나로 표시. 이전 값과 현재 값을 그리면 큰 값의 작은 변화가 보이지 않음). 라이브러리를 import하는 유일한 위치(ADR-011) |
| 상태 표시 | `app/src/components/cards/StatusMark.tsx` | 상태를 표시하는 유일한 부품. `warn`과 `danger`는 아이콘과 글자가 있는 알약 모양, `ok`와 `unknown`은 글자만 표시 |
| 운영 홈 구성 요소 | `app/src/app/home/` | 확인할 것 목록과 패널, 핵심 지표 줄, 추이 차트(`TrendCards`), 관점 탭, 요약 카드, 순위 표, 서비스별 증감, 수집 카드 |
| 페이지 위젯 | `app/src/components/{cards,analytics,monitors}/` | 상태와 수집 카드, 분석 뷰, 모니터 위젯. 클러스터 선택은 `analytics/ClusterSelect.tsx` 하나만 쓴다. 클러스터가 둘보다 적으면 표시하지 않고, 선택한 클러스터가 설정에 없으면 그 사실을 적어 목록에 남긴다 |
| 공용 컴포넌트 | `app/src/components/{FlowTable,SortableHeader,HopPath,Markdown,CodeBlock}.tsx`, `app/src/components/ui/Controls.tsx` (sortable tables via `SortableHeader` + `lib/use-sortable.ts`) | 테이블, hop 경로, 마크다운 렌더링, 컨트롤 |
| 클러스터별 대상 목록 | `app/src/components/analytics/TargetGroups.tsx` | `/anomalies`와 `/alerts`의 목록. 대상마다 한 줄에 모든 신호를 모으고 클러스터별로 묶음(ADR-025) |
| 클러스터 차트 | `app/src/app/clusters/{TrafficCharts,RetransmissionHours}.tsx` | 시간축이 같은 클러스터별 작은 차트. 최댓값은 글로 적음. 최근 7일의 시간별 GB당 재전송 |
| 이상 이력 차트 | `app/src/app/incidents/IncidentChart.tsx` | 이상마다 시작부터 마지막 발생까지 막대 하나. 진행 중인 것만 색을 씀 |
| 이상 탐지 상세 패널 | `app/src/components/analytics/AnomalyDetailPanel.tsx` | `/anomalies`에서 행 선택 시 열리는 우측 슬라이드 오버; 기본 상세 정보 + 토폴로지/네트워크 딥링크 버튼; `role=dialog`/`aria-modal`, Escape/배경 클릭으로 닫힘 |
| 클러스터별 DNS | `app/src/app/insights/tabs/DnsTab.tsx` (`ByCluster`) | 클러스터별 실패율, 쿼리 수, p95, 로그 종류; 로그가 없는 클러스터도 행으로 남고 이름을 선택하면 그 클러스터의 값이 열림. 실패율의 상태는 홈과 같은 `dnsFailStatus`(`overview-metrics.ts`)로 정함 |
| DNS resolver 비교 패널 | `app/src/app/insights/tabs/DnsTab.tsx` (`ResolverCompare`) | CoreDNS vs Route53 Resolver 지연(p50/p95) + 실패율 나란히 비교; Resolver 쿼리 로그에는 쿼리별 지연이 없으므로 `latencySampleCount === 0`이면 지연을 0 ms가 아닌 "데이터 없음"으로 표기; `bySource` 부재 시 데이터 대기 상태 |
| Alerts 복합 조건 섹션 | `app/src/app/alerts/page.tsx` (`CompositeConditions`) | CloudWatch 알람이 아닌 대시보드 신호로, 동시에 2개 이상 신호(높은 재전송률 + 윈도우 대비 큰 트래픽 급감)를 위반한 서비스 엔티티를 심각도와 함께 나열 |
| 앱 설치 | `app/src/components/{InstallCard,ServiceWorker}.tsx` | 설정 화면의 설치 카드. 설치 버튼을 표시하고, 브라우저에 설치 기능이 없으면(iPhone, iPad) 방법을 안내함. `/sw.js` 등록(ADR-015) |
| 화면 제목 | `app/src/components/PageHeader.tsx`, `PageIntro.tsx` | 화면의 제목, 한 문장 설명(i18n `pageintro.<page>`, `data-testid="page-intro"`), 버튼 |
| 디자인 토큰 | `app/src/lib/chart-tokens.ts`, `app/tailwind.config.ts` | SnowUI 팔레트 — 두 파일은 항상 동기화 유지 |

### 3. 글자, 카드, 상태 표시
아래의 글자색, 크기, 레이블, 그림자 규칙은 `app/src/lib/ui-rules.test.ts`가 모든 `.tsx` 파일에서 검사하며 예외 목록은 없다. Tailwind 팔레트의 색(`text-red-600`)을 써도 실패한다. 상태의 색은 `StatusMark`나 토큰에서 가져온다.

| 역할 | 클래스 | 라이트 | 다크 |
|---|---|---|---|
| 기본 글자 | `text-ink dark:text-white` | ink | white |
| 보조 글자 | `text-secondary` | #152238 85% | #F1F6FF 88% |
| 흐린 글자. 이보다 흐린 글자는 없음 | `text-muted` | #1E304F 74% | #D7E3FA 74% |

- 두 클래스는 `globals.css`의 `--ui-text-secondary`와 `--ui-text-muted`를 읽으므로 `dark:` 클래스를 함께 쓰지 않는다. 모든 카드 위에서 대비 4.5:1 이상이다. 입력 예시와 비활성 컨트롤만 더 흐려도 된다.
- 크기: 화면 제목은 모바일에서 18px, 너비 640px부터 24px, 큰 숫자 24px(`text-2xl`, 8자를 넘고 카드 안쪽 폭이 176px보다 좁으면 20px), 본문 14px, 카드 제목 15px, 표와 순위 목록 13px(`.ui-table-dense`), 보조 글자 12px(`text-xs`). 차트의 축과 눈금만 11px이고 HTML에서는 `text-axis`, SVG에서는 `chart-tokens.ts`의 `AXIS_TEXT`를 쓴다.
- 대문자 변환과 넓은 자간을 쓰지 않는다. 18px보다 작은 글자에는 좁은 자간도 쓰지 않는다.
- 모든 화면은 `PageHeader`로 시작한다. 메뉴 이름과 같은 제목, 설명 한 문장, 오른쪽의 버튼으로 이루어진다.
- 카드: `Card`, `Widget`, `StatDelta`는 `.ui-card` 하나를 함께 쓴다(1px 테두리, 그림자 없음, 안쪽 여백 16~20px). `.ui-card` 안의 `.ui-card`는 상자가 되지 않고 구분선과 내용만 남는다. 화면 위에 겹쳐 나오는 것(드로어, 대화 상자, 채팅, 툴팁)에만 그림자를 쓴다.
- 운영 홈 상단에서 확인할 항목 수를 누르면 차트 아래의 목록으로 이동한다. 차트 위에 마우스를 올리면 같은 시점의 전송량과 오류율을 비교할 수 있다. 요약 위의 역할 탭을 고르면 요약과 순위가 바뀐다. 필터는 너비 768px부터 상단에 고정된다.
- 지표 카드에는 이름, 숫자, 증감만 두고 작은 추세선은 넣지 않는다. 지표 카드를 모은 grid에는 `.ui-stat-row`를 쓴다. 한 줄에 있는 카드의 이름 부분 높이가 같아져 숫자가 한 줄에 놓인다.
- 카드 제목 옆에 다 들어가지 않는 버튼이나 값은 `wrap`(`Card`, `Widget`)을 써서 제목을 자르지 않고 아래 줄로 내린다.
- 순위 목록(`Toplist`)의 보조 글자는 `subFit`으로 잘리지 않게 한다. `whole`은 이름만 자르고, `below`는 보조 글자를 이름 아래 줄로 내린다. 경로와 문장에는 `below`를 쓴다. 전체 이름은 항상 `title`에 있다.
- 상태: `StatusMark`는 `warn`과 `danger`에만 아이콘이 있는 알약 모양을 쓴다. `ok`와 `unknown`은 색 없는 글자다. 분류는 색 점과 이름으로 표시한다(`CategoryChip`).
- 목록의 한 줄에는 이름 앞에 심각도를 한 번(`StatusMark`), 값을 기준과 함께 한 번만 쓴다("재전송 390.4/GB, 기준 10"). 줄은 상자가 아니라 가는 선으로 나눈다.
- 증감에는 무엇과 비교한 값인지 쓴다(`StatDelta`의 `compare`).
- 버튼(`ui/Controls.tsx`): 가장 중요한 동작 하나에 `PrimaryButton`, 나머지에 테두리만 있는 `SecondaryButton`을 쓴다.
- 아이콘: lucide, 16px, 선 굵기 1.5. 12px 글자 옆에서는 12~14px. 시스템 구조 화면의 AWS 서비스만 예외로 공식 AWS Architecture Icons 파일을 바꾸지 않고 24px로 쓴다(`app/public/aws-icons/`, 조건은 그 폴더의 `NOTICE.txt`).
- 간격은 4px 격자에 맞추고 카드 사이는 16px로 한다.
- 화면 위에 떠 있는 버튼은 없다. 채팅은 상단 바에서 연다(`ChatButton`, `data-testid="chat-button"`).
- 선과 점의 색은 `chart-tokens.ts`의 `lineStyle(i, theme)`을 쓴다. 여덟 색과 회색 하나이고 카드 위에서 대비 3:1 이상이며 열 번째 선부터 파선이다. 파스텔 팔레트는 면에 쓴다. 양을 명암으로 나타낼 때는 `HEAT_COLORS`를 쓴다.
- 없는 값은 0과 다르게 표시한다. `.ui-no-data`가 빗금을 그린다.
- 행이 많은 표에는 `.ui-long-table`을 쓴다. 열 이름이 상단 바 아래에 남고 50줄씩 보여 준다(`useFirstRows`와 `ShowMore`). 열의 폭보다 좁은 화면에서는 표의 상자 안에서 옆으로 스크롤된다. 순위는 10줄을 보여 주고 나머지를 펼친다(`Toplist`에 있는 `ShowAll`).
- 항목이 15개 이상인 필터 그룹에는 검색이 있고 목록은 그 안에서 스크롤된다(`FacetRail`).
- 로딩, 데이터 없음, 실패는 같은 높이(`LensState`, 128px)에서 각자의 문구로 알리므로 카드의 크기가 바뀌지 않는다.
- 인쇄하는 문서(`app/src/app/reports/ReportDocument.tsx`, `.report-print-root`)에는 `dark:` 클래스를 쓰지 않는다. `globals.css` 끝의 인쇄 규칙이 나머지를 숨기고 테마와 관계없이 바탕, 글자색 역할, `--ui-border`를 라이트 값으로 바꾼다. 표의 행, 조치 항목, 차트는 두 쪽으로 나뉘지 않고 표의 머리글은 쪽마다 반복된다. 여백의 제목, 기간, 쪽 번호는 문서가 직접 넣는 `@page` 규칙이 만든다.
- 종이에서도 똑같이 보여야 하는 차트는 브라우저가 크기를 재는 SVG가 아니라 HTML 상자로 만든다(`app/src/app/reports/DailyChart.tsx`).

**날짜와 숫자**는 `app/src/lib/format.ts`에서만 만든다. 다른 곳에서 `toLocale…`이나 `Intl`을 쓰면 `ui-rules.test.ts`가 실패한다. 언어는 앱에서 선택한 언어를, 시간대는 브라우저를 따르고 값이 없거나 잘못되었으면 대시로 표시한다.

| 함수 | 한국어 | 영어 |
|---|---|---|
| `formatDateTime(at, lang, { zone? })` | 2026. 12. 30. 15:45 | Dec 30, 2026, 15:45 |
| `formatDate(at, lang)`, `shortDate(at, lang)` | 2026. 12. 30., 12. 30. | Dec 30, 2026, Dec 30 |
| `clockTime(at)` | 15:45 | 15:45 |
| `formatInteger(n, lang)` | 15,552 | 15,552 |
| `formatNumber(n, decimals = 1)`, `formatRate(perGb)` | 15,552.6, 15,552.6/GB | 같음 |
| `formatMillis(ms)` | 0.14 ms, 42 ms | 0.14 ms, 42 ms |
| `formatUsd(n, t)`, 앞은 0.01달러보다 작을 때 | 0.01달러 미만, $1,234.56 | less than $0.01, $1,234.56 |

- `t()`는 숫자로 받은 인자에 천 단위 구분을 붙이므로 숫자를 그대로 넘긴다. 글자로 넘긴 인자는 바꾸지 않는다.
- 비용의 시간 차트는 `formatUsdExact`를 쓴다. `formatUsd`를 쓰면 0.01달러보다 작은 눈금이 모두 같은 글자가 된다.
- `zone: true`는 다른 곳에서도 읽는 리포트와 저장한 대화에 쓴다. CSV 파일의 숫자는 원래 값 그대로 둔다.
- 서버는 브라우저의 시간대를 모른다. 날짜는 브라우저가 받아 온 데이터와 함께, 또는 마운트한 다음에만 표시한다(`app/src/lib/i18n/server-render.test.tsx`가 모든 화면을 검사한다).

### 4. 주요 결정
- 강조색 하나로 충분한 곳에 `ztd-charts`를 쓰고 범주 색을 쓰는 차트와 여러 계열 차트는 Recharts와 커스텀 SVG를 유지한다(ADR-011).
- 상태는 색과 함께 아이콘이나 글자로 표시하고 색은 문제가 있는 곳에만 쓴다.

### 5. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `app/src/lib/chart-tokens.ts` — 헤더 주석: 파스텔 팔레트는 CVD/명도 대비를 완전히 만족하지 못하므로 이중 인코딩(범례 + 툴팁/값 라벨/테이블) 필수; `app/tailwind.config.ts`를 미러링
- `app/src/components/charts/ChartTooltip.tsx` — 차트 프리미티브 공용 툴팁
- `app/src/components/charts/charts-recharts.test.tsx`, `charts-custom.test.tsx` — 차트 테스트 스위트(코-로케이티드 vitest)

### 6. 상호 참조
<!-- TODO -->
- 관련 모듈: `app/src/components/CLAUDE.md`, `app/src/lib/CLAUDE.md`
- 관련 ADR:
- 관련 런북:
