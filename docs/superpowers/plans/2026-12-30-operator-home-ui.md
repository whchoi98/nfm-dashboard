# 담당자별 운영 홈과 공통 UI 개편 (1단계) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/`를 인프라, 네트워크, 쿠버네티스 담당자가 자기 단위로 보는 운영 홈으로 바꾸고, 필터, 새로고침, 언어, 테마를 모든 화면에서 일관되게 동작시킨다.

**Architecture:** 공통 기반(언어 쿠키, `ThemeContext`, `ztd-charts` 래퍼, 새로고침 신호, 공통 필터)을 먼저 만든다. 그 위에 순수 함수(`entity-ranking.ts`, `attention.ts`)와 API 네 개(`/api/status`, `/api/home`, `/api/attention`, `/api/kpis`)를 추가하고 마지막에 홈 화면을 조립한다. 카드마다 따로 조회하고 따로 실패한다.

**Tech Stack:** Next.js 16.2.10 App Router, React 19.2.4, Tailwind v4, vitest 4와 jsdom, `ztd-charts` 0.14.0(신규), 기존 recharts 3, Playwright

**Spec:** `docs/superpowers/specs/2026-12-30-operator-home-ui-design.md` (먼저 읽는다)

## Global Constraints

- 변경 범위는 `app`, `e2e`, 문서다. `collector`, `infra`, `tools`, `NetworkGraph.tsx`는 변경하지 않는다.
- 작업 브랜치는 `feat/operator-home`이고 `fix/guardduty-agent-pull`의 최신 커밋에서 만든다. push와 배포는 하지 않는다.
- 버전은 v0.12.0이다. `ztd-charts`는 `0.14.0`으로 고정한다(`^` 없음).
- 흐름 조회는 `getFlowsWindow`와 `getFlowsWindowPair`만 쓴다. 홈이 동시에 시작하는 흐름 조회는 최대 네 건이다.
- `cachedLens`는 흐름 데이터만 쓰는 라우트(`/api/home`, `/api/attention`)에만 쓴다. CloudWatch 값이 섞이면 쓰지 않는다.
- 모든 문구는 `t()`를 쓰고 `ko.json`과 `en.json`에 함께 추가한다. API는 문장을 반환하지 않는다.
- 색은 `app/src/lib/chart-tokens.ts`에만 정의한다. `ztd-charts`는 `app/src/components/charts/ztd/`에서만 import한다.
- 상태는 색과 함께 아이콘이나 글자로 표시한다. 새 글자에 `ink/40`, `white/40`을 쓰지 않는다(최소 `/60`). 그라데이션, 깜박임, 장식용 배지를 쓰지 않는다.
- `data-testid` 유지: `kpi-dataTransferred`, `kpi-retransmissions`, `kpi-timeouts`, `kpi-rtt`, `nhi-badge`
- 코드 주석과 커밋 메시지는 영어로 쓴다. 테스트는 소스 옆에 두고, vitest 전역이 없으므로 `afterEach(cleanup)`을 직접 쓴다.
- 명령은 저장소 루트에서 실행한다: `npx -w app vitest run [경로]`, `npx -w app tsc --noEmit`, `npm -w app run build`. 기준값은 테스트 파일 75개, 테스트 615개 통과다.
- 각 작업의 마지막 단계는 전체 vitest와 `tsc --noEmit`이 통과한 뒤 커밋하는 것이다. 아래에서는 "검증 후 커밋"으로 적는다.

### 고정 문구

| 키 | ko | en |
|---|---|---|
| `nav.overview` | 운영 홈 | Operations home |
| `common.collectedAt` | 수집 {time} | Collected {time} |
| `common.collectionDelayed` | 수집 지연 | Collection delayed |
| `filter.reset` | 필터 초기화 | Reset filters |
| `common.insufficientPrior` | 비교할 이전 기간의 데이터가 부족합니다 | Not enough data in the prior period to compare |
| `home.attention.title` | 지금 확인할 것 | Needs attention now |
| `home.basis.hourPair` | 최근 1시간과 직전 1시간 | Last hour vs. the hour before |
| `home.attention.empty` | 확인할 항목이 없습니다 | Nothing needs attention |
| `home.attention.failed` | 확인하지 못했습니다 | Could not check |
| `home.attention.stale` | 수집이 지연되어 확인하지 못했습니다 | Could not check because collection is delayed |
| `home.attention.alertsFailed` | CloudWatch 경보를 확인하지 못했습니다 | Could not check CloudWatch alarms |
| `home.attention.hidden` | 필터 때문에 표시하지 않은 항목 {n}건 | {n} items hidden by the filter |
| `home.attention.missing` | 전송량이 관측되지 않음 | No traffic observed |
| `home.basis.fleet` | 전체 기준 | All traffic |
| `home.basis.fleetHour` | 전체, 최근 1시간 | All traffic, last hour |
| `home.basis.fleetLatest` | 전체, 최신 집계 | All traffic, latest snapshot |
| `home.excluded.k8s` | 쿠버네티스 이름이 없는 전송량 {p}% | {p}% of traffic has no Kubernetes name |

## Review Focus

1. **사용자 PC의 시계가 15분 이상 틀림:** 수집이 정상이면 "수집 지연"이 나오지 않아야 한다. 서버가 계산한 경과 시간을 쓴다. (Task 4)
2. **느린 조회 중에 관점이나 기간을 바꿈:** `usePolling`은 URL이 바뀌어도 이전 데이터를 유지한다. 이전 관점의 응답으로 새 관점을 그려 오류가 나거나 1시간 값을 7일 값처럼 보여 주면 안 된다. (Task 12)
3. **CloudWatch 조회 실패:** 핵심 지표가 `0`이 아니라 `—`로 보여야 한다. 지금 코드는 `value ?? 0`이라 `0 B`로 표시한다. (Task 9, 11)
4. **채팅 창이나 상세 패널이 열린 상태에서 빠른 이동을 열고 `Escape`를 누름:** 빠른 이동만 닫혀야 한다. 채팅 창은 `document`, 상세 패널은 `window`에서 `Escape`를 듣고 있다. (Task 6)
5. **저장값이나 링크 값이 잘못됨(`nfm-lang=fr`, `?view=abc`, 손상된 `sessionStorage`):** 화면이 기본값으로 열려야 한다. (Task 1, 5, 11)

## 설계 문서를 구체화하면서 정한 것

검토할 때 바꿀 수 있다. 앞의 두 항목은 설계 문서의 문장과 다르다.

- **서비스별 증감은 항상 `/api/analytics/movers`로 조회한다.** 설계는 `/api/attention`에 포함하고 범주 필터가 있을 때만 `movers`를 쓰도록 했다. 두 경로를 두면 같은 표의 계산이 갈라지므로 하나로 합친다. 두 API는 같은 1시간 비교 데이터(`p:12`)를 캐시에서 공유해 흐름 조회는 늘지 않는다. 쿠버네티스 이름이 없는 대상이 상위 8개를 차지하지 않도록 `named=1` 쿼리를 추가한다.
- **`/api/status`는 `ageSeconds`를 함께 반환한다.** Review Focus 1 때문이다.
- AZ 히트맵은 서로 다른 AZ 쌍만 칸으로 표시한다. 같은 AZ 안의 전송량이 색 범위를 차지하지 않도록 카드 아래에 비율로 적는다.
- 3,600초 주기에서도 NHI는 최근 1시간의 300초 값으로 판단한다. 1시간 최댓값을 쓰면 이미 회복한 모니터가 저하로 보인다.
- "원인 보기" 링크의 `range=1h`와 `?ns=`는 공통 필터에 저장된다. URL이 우선이라는 규칙을 그대로 따른 결과다.

## File Structure

| 파일 | 역할 |
|---|---|
| `app/src/lib/i18n/lang.ts` | 언어 결정과 쿠키 문자열(서버와 브라우저 공용, 순수) |
| `app/src/lib/theme/ThemeContext.tsx` | 테마 상태 한 곳 관리 |
| `app/src/components/charts/ztd/{theme.ts,ZtdProvider.tsx,ZtdSparkline.tsx,AzHeatmap.tsx,ChangeDumbbell.tsx}` | `ztd-charts` 래퍼 |
| `app/src/lib/refresh-bus.ts` | 새로고침 신호와 진행 중 조회 수 |
| `app/src/lib/collection-status.ts` | `/api/status` 타입, 지연 판정, 조회 훅 |
| `app/src/lib/hooks/{useAnalyticsFilters,useNamespaceOptions}.ts` | 공통 필터, 네임스페이스 목록 |
| `app/src/components/layout/QuickJump.tsx` | 빠른 이동 |
| `app/src/lib/analytics/{entity-ranking,attention}.ts` | 순위와 신호 계산(순수) |
| `app/src/lib/chat-launcher.ts` | 채팅 창 열기 신호 |
| `app/src/app/home/` | 홈 전용 컴포넌트: `useHomeView.ts`, `ViewTabs.tsx`, `AttentionCard.tsx`, `AttentionPanel.tsx`, `KpiRow.tsx`, `RankTable.tsx`, `InfraView.tsx`, `NetworkView.tsx`, `KubernetesView.tsx`, `ServiceChanges.tsx`, `links.ts` |
| `app/src/app/api/{status,home,attention,kpis}/route.ts` | 신규 API |

`app/src/app/home/`에는 `page.tsx`를 두지 않으므로 URL이 생기지 않는다.

---

### Task 1: 언어를 쿠키로 옮기고 첫 응답부터 맞는 언어로 그리기

**Files:**
- Create: `app/src/lib/i18n/lang.ts`, `app/src/lib/i18n/lang.test.ts`
- Modify: `app/src/lib/i18n/LanguageContext.tsx`, `app/src/app/layout.tsx`, `app/src/components/layout/AppShell.tsx`, `app/src/lib/i18n/i18n.test.tsx`

**Interfaces:**
- Produces: `type Lang = 'ko' | 'en'`, `LANG_COOKIE = 'nfm-lang'`, `resolveLang(cookie: string | undefined, acceptLanguage: string | null): Lang`, `langCookie(lang: Lang): string`, `LanguageProvider({ children, initialLang?: Lang })`(기본 `'ko'`), `AppShell({ children, initialLang: Lang })`

- [ ] **Step 1: 브랜치를 만들고 승인된 문서를 커밋한다**

```bash
git switch -c feat/operator-home
git add docs/superpowers/specs/2026-12-30-operator-home-ui-design.md docs/superpowers/plans/2026-12-30-operator-home-ui.md
git commit -m "docs: add operator home design and plan"
```

- [ ] **Step 2: 실패하는 테스트를 작성한다**

```ts
// lang.test.ts
expect(resolveLang('en', 'ko-KR,ko;q=0.9')).toBe('en');      // cookie wins
expect(resolveLang(undefined, 'ko-KR,ko;q=0.9')).toBe('ko');
expect(resolveLang(undefined, 'en-US,ko;q=0.8')).toBe('en'); // starts with ko only
expect(resolveLang(undefined, null)).toBe('en');
expect(resolveLang('fr', 'ko')).toBe('ko');                  // invalid cookie ignored
expect(langCookie('en')).toBe('nfm-lang=en; Max-Age=31536000; Path=/; SameSite=Lax');

// i18n.test.tsx
it('renders initialLang on the first render')            // initialLang="en" → t('common.refresh') is English before effects
it('migrates localStorage to the cookie when the cookie is missing') // localStorage 'en', no cookie → lang 'en', document.cookie contains nfm-lang=en
it('ignores localStorage when the cookie exists')        // cookie ko, localStorage en → 'ko'
it('ko and en have the same keys and the same {placeholders}')
```

- [ ] **Step 3: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/i18n` → FAIL (`./lang` 없음)

- [ ] **Step 4: 구현한다.** `setLang`은 쿠키와 `localStorage`를 모두 쓴다. 이전 버전으로 되돌려도 선택이 유지되게 하기 위해서다. `RootLayout`은 `async`로 바꾸고 `await cookies()`, `await headers()`로 `resolveLang`을 호출해 `<html lang>`과 `AppShell`에 전달한다. `AppShell`은 `/chat-popup` 분기를 포함해 `LanguageProvider`에 `initialLang`을 전달한다.

- [ ] **Step 5: 첫 응답을 확인한다.** `AUTH_DISABLED=1 npm -w app run dev`를 실행한 상태에서

```bash
curl -s -H 'Cookie: nfm-lang=en' localhost:3000/settings | grep -o '<html lang="[a-z]*"'   # → <html lang="en"
curl -s -H 'Accept-Language: ko-KR' localhost:3000/settings | grep -o '<html lang="[a-z]*"' # → <html lang="ko"
```

- [ ] **Step 6: 검증 후 커밋한다.** `feat(i18n): render the saved language from a cookie on the server`

---

### Task 2: ThemeContext

**Files:**
- Create: `app/src/lib/theme/ThemeContext.tsx`, `app/src/lib/theme/ThemeContext.test.tsx`
- Modify: `app/src/app/layout.tsx`(초기화 스크립트), `app/src/components/layout/AppShell.tsx`, `app/src/components/layout/Topbar.tsx`

**Interfaces:**
- Produces: `type Theme = 'light' | 'dark'`, `ThemeProvider({ children })`, `useTheme(): { theme: Theme; toggleTheme: () => void }`. 공급자 밖에서는 예외 없이 `'light'`를 반환한다(기존 테스트 20여 개가 공급자 없이 차트를 그린다).

- [ ] **Step 1: 실패하는 테스트를 작성한다** (`matchMedia`는 스텁)

```ts
it('uses the OS theme when nothing is saved')              // matches: true → theme 'dark'
it('uses the saved theme over the OS theme')               // saved 'light', OS dark → 'light'
it('follows an OS change only while nothing is saved')
it('toggleTheme updates the class, localStorage and context together')
it('useTheme outside a provider returns light')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/theme` → FAIL

- [ ] **Step 3: 구현한다.** 초기화 스크립트는 저장값이 있으면 그 값을, 없으면 `matchMedia('(prefers-color-scheme: dark)').matches`를 쓴다. 공급자는 마운트할 때 `<html>`의 `dark` 클래스를 읽어 스크립트와 판단이 갈라지지 않게 한다. `Topbar`의 `useState(dark)`와 `toggleTheme`은 제거하고 `useTheme`을 쓴다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(theme): follow the OS theme and share it through a context`

---

### Task 3: ztd-charts 래퍼와 StatDelta 추세선 교체

**Files:**
- Modify: `app/package.json`, `package-lock.json`, `app/src/lib/chart-tokens.ts`, `app/src/components/charts/StatDelta.tsx`, `app/src/components/layout/AppShell.tsx`
- Create: `app/src/components/charts/ztd/{theme.ts,ZtdProvider.tsx,ZtdSparkline.tsx,AzHeatmap.tsx,ChangeDumbbell.tsx}`, `app/src/components/charts/ztd/ztd.test.tsx`

**Interfaces:**
- Consumes: `useTheme()` (Task 2), `useLanguage()`
- Produces:
  - `chart-tokens.ts`: `CARD_BG = { light: '#F7F9FB', dark: '#272727' }`(다크는 `white/5`를 `ink` 위에 합성한 값), `ZTD_OVERRIDES: Record<'light' | 'dark', { panel: string; neutral: string; dim: string }>`
  - `theme.ts`: `ztdTheme(theme: Theme): ChartTheme`
  - `ZtdSparkline({ values: number[]; color?: string; width?: number; height?: number })`: 장식 요소(`aria-hidden`), 값이 2개 미만이면 `null`
  - `AzHeatmap({ cells: { a: string; b: string; bytes: number }[]; onSelect?: () => void })`
  - `ChangeDumbbell({ rows: { label: string; prior: number; current: number }[]; format: (v: number) => string; onSelect?: (label: string) => void })`

- [ ] **Step 1: 패키지를 추가한다.** `npm install ztd-charts@0.14.0 --save-exact -w app` → `app/package.json`에 `"ztd-charts": "0.14.0"`, 다른 의존성의 버전은 바뀌지 않아야 한다(`git diff package-lock.json`으로 확인).

- [ ] **Step 2: 실패하는 테스트를 작성한다**

```ts
import { contrastRatio } from 'ztd-charts';
for (const mode of ['light', 'dark'] as const) {
  const th = ztdTheme(mode);
  expect(th.panel).toBe(CARD_BG[mode]);
  expect(contrastRatio(th.neutral, CARD_BG[mode])).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(th.dim, CARD_BG[mode])).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(th.accent, CARD_BG[mode])).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(th.muted, CARD_BG[mode])).toBeGreaterThanOrEqual(4.5);
}
it('ZtdSparkline renders an svg, and nothing for fewer than 2 values')
it('ChangeDumbbell renders every label, including a row whose prior is 0')
it('AzHeatmap renders an empty notice for no cells')
it('only components/charts/ztd imports ztd-charts')  // scan src/**/*.{ts,tsx} for "from 'ztd-charts'"
```

- [ ] **Step 3: 실행해 실패를 확인한다.** `npx -w app vitest run src/components/charts` → FAIL

- [ ] **Step 4: 구현한다.** `ztdTheme`은 `{ ...minimalLightTheme 또는 minimalDarkTheme, ...ZTD_OVERRIDES[mode] }`다. `ZtdProvider`는 `ThemeProvider`에 이 테마와 `locale`(`ko-KR` 또는 `en-US`)을 전달하고 `AppShell`의 두 분기를 모두 감싼다. `ZtdSparkline`은 `showValue={false}`, `mark="none"`, `tooltip={false}`, `animate={false}`로 고정한다. `AzHeatmap`은 `highlight={[]}`, `ChangeDumbbell`은 `arrow`, `sort={false}`, `highlight={[]}`를 쓰고 둘 다 `replayKey`를 전달하지 않는다. 그러면 30초마다 값이 바뀌어도 처음부터 재생되지 않고 이어서 움직인다.

- [ ] **Step 5: `StatDelta`의 Recharts 추세선을 `ZtdSparkline`으로 바꾼다.** 속성, 상태 점, `data-testid`는 그대로 둔다. 색은 지금처럼 `status`가 있으면 `STATUS[status]`, 없으면 `SERIES_COLORS[0]`이다. `charts-recharts.test.tsx`의 기존 `StatDelta` 테스트가 수정 없이 통과해야 한다.

- [ ] **Step 6: 검증 후 커밋한다.** `npm -w app run build`도 통과해야 한다. `feat(charts): add ztd-charts wrappers and use them for stat sparklines`

---

### Task 4: 새로고침 신호, `/api/status`, 상단 막대

**Files:**
- Create: `app/src/lib/refresh-bus.ts`, `app/src/lib/collection-status.ts`, `app/src/app/api/status/route.ts`, `app/src/lib/use-polling.test.tsx`, `app/src/lib/collection-status.test.ts`, `app/src/app/api/status/route.test.ts`, `app/src/components/layout/Topbar.test.tsx`
- Modify: `app/src/lib/use-polling.ts`, `app/src/components/layout/Topbar.tsx`

**Interfaces:**
- Produces:
  - `refresh-bus.ts`: `requestRefresh(): void`, `onRefresh(cb: () => void): () => void`, `trackRequest(): () => void`(반환 함수가 종료를 알린다), `usePendingRequests(): number`
  - `usePolling<T>(url: string | null, ms?, enabled?)`: `null`이면 조회하지 않고 `loading`은 `true`로 유지한다("아직 준비되지 않음")
  - `collection-status.ts`: `interface StatusPayload { cycleTs: string | null; stats: CycleStats | null; ageSeconds: number | null }`, `STALE_SECONDS = 900`, `isStale(s: StatusPayload): boolean`, `useCollectionStatus(enabled?: boolean): Polling<StatusPayload>`

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// use-polling.test.tsx (fetch mocked)
it('requestRefresh() refetches every mounted poller')           // two hooks → fetch count 2 → 4
it('a paused poller (enabled=false) is not refetched')
it('url=null does not fetch and stays loading; setting a url fetches')
it('usePendingRequests returns to 0 after success, failure and unmount')

// collection-status.test.ts
expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 900 })).toBe(false);
expect(isStale({ cycleTs: 'x', stats: null, ageSeconds: 901 })).toBe(true);
expect(isStale({ cycleTs: null, stats: null, ageSeconds: null })).toBe(true);

// api/status/route.test.ts (getCollectionStatus mocked, fake timers)
it('returns ageSeconds computed from the server clock')         // cycle 10 min ago → 600
it('returns nulls when no cycle was recorded, 500 when the read fails')

// Topbar.test.tsx
it('does not show the delay label when the browser clock is 1 h fast but ageSeconds is 60')
it('shows 수집 지연 when ageSeconds is 901')
it('does not request /api/status on /login')
it('the refresh button refetches pollers and shows progress with aria-busy')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/use-polling.test.tsx src/lib/collection-status.test.ts src/app/api/status src/components/layout` → FAIL

- [ ] **Step 3: 구현한다.** 새로고침 버튼은 `router.refresh()` 대신 `requestRefresh()`를 호출한다. 진행 표시는 아이콘 회전이며 `motion-reduce:animate-none`을 함께 쓴다. 수집 시각은 브라우저 시간대의 `HH:mm`으로 표시하고 390px에서는 시각만 남긴다. `/api/status`는 `cachedLens`로 감싸지 않는다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(topbar): show collection time and make refresh refetch data`

---

### Task 5: 화면 다섯 개가 같은 필터를 쓰게 하기

**Files:**
- Modify: `app/src/lib/hooks/useAnalyticsFilters.ts`, `app/src/components/analytics/FilterBar.tsx`, `app/src/app/{insights,network,cost,anomalies}/page.tsx`, `app/src/app/insights/tabs/MoversTab.tsx`, `app/src/lib/analytics/movers.ts`(응답 타입), `app/src/app/anomalies/page.test.tsx`
- Create: `app/src/lib/hooks/useNamespaceOptions.ts`, `app/src/lib/hooks/useAnalyticsFilters.test.tsx`, `app/src/app/insights/tabs/MoversTab.test.tsx`

**Interfaces:**
- Consumes: `usePolling(null)` (Task 4)
- Produces:
  - `useAnalyticsFilters(override?: Partial<AnalyticsFilters>): { filters; setFilter; resetFilters: () => void; isDefault: boolean; ready: boolean }`
  - `FilterBar`에 `onReset?: () => void`, `isDefault?: boolean` 추가
  - `useNamespaceOptions(): string[]` (`/api/topology`를 5분마다 조회)
  - `MoversResult.insufficientPrior?: true`

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// useAnalyticsFilters.test.tsx (next/navigation mocked)
it('priority is override > URL > sessionStorage > settings.defaultRange > DEFAULT_FILTERS')
it('is not ready on the first render and ready after mount')
it('persists filters that came from the URL, so the next menu keeps them')
it('two setFilter calls in one tick both apply')                 // range then namespace
it('setFilter and resetFilters remove ?ns= and keep other params such as ?tab=')
it('resetFilters goes back to settings.defaultRange, not 1h')
it('corrupted sessionStorage falls back to the defaults')        // '{bad'
// FilterBar.test.tsx
it('keeps a selected namespace that is not in the list')
it('shows 필터 초기화 only when isDefault is false')
// anomalies/page.test.tsx
it('shows the insufficientPrior message instead of the empty message')
it('requests namespace and category from the shared filters')
// insights/tabs/MoversTab.test.tsx
it('shows the insufficientPrior message instead of insights.movers.empty')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/hooks src/components/analytics/FilterBar.test.tsx src/app/anomalies src/app/insights` → FAIL

- [ ] **Step 3: 훅을 구현한다.** 첫 렌더는 URL 값만 반영하고 `ready=false`다. 마운트 효과에서 `sessionStorage`와 설정을 읽어 확정하고 저장한 뒤 `ready=true`로 바꾼다. 서버와 브라우저의 첫 화면이 같아지고, 기본 기간으로 한 번 조회했다가 취소하는 낭비가 없어진다. `isDefault`는 기간, 네임스페이스, 범주만 비교한다.

- [ ] **Step 4: 화면을 연결한다.** 각 화면은 `usePolling(ready ? url : null)`로 조회하고 `<Suspense>`로 감싼다. 네트워크는 `useAnalyticsFilters({ namespace: searchParams.get('ns') ?? undefined })`를 쓰고 `FacetRail`과 기간 선택이 같은 값을 읽고 쓴다. `initialFacetSel`과 `ns-param.ts`는 쓰는 곳이 없어지면 테스트와 함께 삭제한다. 비용과 이상 징후는 `FilterBar`(`hide={['cluster','metric']}`)를 추가하고 요청에 `lensQuery(filters)`를 쓴다. `FilterBar`의 `sticky top-0`은 높이 56px인 상단 막대에 가려지므로 `top-14`로 바꾼다.

- [ ] **Step 5: 검증 후 커밋한다.** `feat(filters): share range, namespace and category across pages`

---

### Task 6: 빠른 이동

**Files:**
- Create: `app/src/components/layout/QuickJump.tsx`, `app/src/components/layout/QuickJump.test.tsx`
- Modify: `app/src/components/layout/{AppShell,Topbar}.tsx`

**Interfaces:**
- Consumes: `NAV_ITEMS`, `MIN_QUERY_LENGTH`, `SearchResult`, `GET /api/search?q=`
- Produces: `QuickJump({ open, onOpen, onClose })`. 상태는 `AppShell`이 관리하고 `Topbar`에 `onOpenQuickJump?: () => void`를 전달한다. `/login`과 `/chat-popup`에는 렌더링하지 않는다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('opens with Ctrl+K and Cmd+K, also while an input has focus')
it('lists the 17 menus before typing and filters them by the current-language label')
it('searches after 300 ms from 2 characters; 1 character sends no request')
it('ArrowDown + Enter navigates and closes')
it('Enter during IME composition does nothing')                 // isComposing: true
it('Escape closes only the quick jump and restores focus')      // listeners on document and window must not be called
it('a failed search keeps the menu results and shows an error line')
it('a slow response for an older query never replaces the newer one')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/components/layout/QuickJump.test.tsx` → FAIL

- [ ] **Step 3: 구현한다.** `role="dialog"` 안에 `role="combobox"` 입력란과 `role="listbox"` 목록을 둔다. 대화 상자 안의 `keydown`은 모두 `stopPropagation()`한다. 채팅 창의 Tab 가두기와 `Escape` 처리로 전달되지 않게 하기 위해서다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(nav): add quick jump (Ctrl/Cmd+K)`

---

### Task 7: 순위 계산과 `/api/home`

**Files:**
- Create: `app/src/lib/analytics/entity-ranking.ts`, `app/src/lib/analytics/entity-ranking.test.ts`, `app/src/app/api/home/route.ts`, `app/src/app/api/home/route.test.ts`
- Modify: `app/src/lib/analytics/cost-explorer.ts`(`savingsHint(category: DestCategory): string` export)

**Interfaces:**
- Produces:

```ts
export type HomeView = 'infra' | 'network' | 'kubernetes';
export const HOME_VIEWS: readonly HomeView[];
export function parseHomeView(v: string | null | undefined): HomeView | null;

export type EntityRefKind = 'service' | 'pod' | 'instance' | 'ip' | 'unknown';
export interface EntityRef { key: string; name: string; kind: EntityRefKind; namespace: string | null }
/** service → pod → instance ID → IP. Never 'unknown/…'; name is '?' when nothing is known. */
export function entityRef(e: EndpointInfo): EntityRef;

export interface RankRow {
  key: string; name: string; sub: string | null; namespace: string | null;
  total: number; aux: { kind: 'share' | 'perGb'; value: number } | null;
  spark: number[]; focus: string | null;
}
export interface Ranking { rows: RankRow[]; excludedShare: number | null } // 0..1, null when the window has no bytes
export interface TrendAxis { length: number; indexOf(bucket: string): number | null }
export function trendAxis(flows: FlowEdge[], buckets: number, now: number): TrendAxis;

export function rankInstances(flows: FlowEdge[], axis: TrendAxis, limit?: number): Ranking;
export function rankNamespaces(flows: FlowEdge[], axis: TrendAxis, limit?: number): Ranking;
export function rankRetransPaths(flows: FlowEdge[], axis: TrendAxis, limit?: number): Ranking;
export function rankComponents(flows: FlowEdge[], axis: TrendAxis, limit?: number): Ranking;
export function rankCategories(flows: FlowEdge[], axis: TrendAxis, limit?: number): Ranking;
export interface AzMatrix { cells: { a: string; b: string; bytes: number }[]; sameAzShare: number | null; unknownShare: number | null }
export function azMatrix(flows: FlowEdge[]): AzMatrix;
export interface BilledPath { key: string; name: string; usd: number; bytes: number; hint: string; focus: string | null }
export function billedPaths(flows: FlowEdge[], limit?: number): BilledPath[];

interface HomeBase { buckets: number; errorRates: ErrorRatePoint[] }
export type HomePayload =
  | (HomeBase & { view: 'infra'; monthlyUsd: number; billedRatio: number; instances: Ranking; az: AzMatrix; billed: BilledPath[] })
  | (HomeBase & { view: 'network'; topShare: number; breachCount: number; retransPaths: Ranking; components: Ranking; categories: Ranking })
  | (HomeBase & { view: 'kubernetes'; namespaces: Ranking });
export function homeLens(flows: FlowEdge[], opts: { view: HomeView; buckets: number; windowSeconds: number; now: number }): HomePayload;
```

규칙은 다음과 같다. `limit` 기본값은 8이다.

- 양 끝에 같은 대상이 있는 흐름은 한 번만 더한다. 인스턴스 순위는 Pod 이름이 있어도 `instanceId`로 묶고 `sub`에 AZ를 둔다.
- `trendAxis`는 흐름에 실제로 있는 버킷만 축으로 삼는다. 수집되지 않은 버킷 때문에 끝이 0으로 떨어지지 않게 하기 위해서다. 어떤 대상만 값이 없는 버킷은 0이다. `buckets > GRAIN_SWITCH_BUCKETS`이면 1시간으로 묶고 `now`가 속한 시간은 `null`을 반환한다.
- 경로의 키와 이름은 정렬한 두 대상으로 만들고 이름은 `A ↔ B`다. 재전송이 0인 경로는 제외하며 `aux`는 `perGb`다. 나머지 순위의 `aux`는 흐름 합계에 대한 `share`다.
- `focus`는 경로에서 쿠버네티스 이름이 있는 쪽, 둘 다 없으면 앞쪽 이름이다.
- 구성요소는 `AWS::EC2::Instance`와 `AWS::EC2::NetworkInterface`를 제외한다. 한 흐름이 같은 구성요소를 여러 번 지나도 한 번만 더한다. 이름은 `serviceName`, `componentId`, ARN 마지막 부분 순서이고 `sub`는 `componentType`이다.

- [ ] **Step 1: 실패하는 테스트를 작성한다.** 흐름 생성 함수는 `movers.test.ts`의 `flow()`를 따른다.

```ts
expect(entityRef({ ip: '10.0.1.5' })).toMatchObject({ name: '10.0.1.5', kind: 'ip', namespace: null });
expect(entityRef({ ip: '10.0.1.5', instanceId: 'i-1' })).toMatchObject({ name: 'i-1', kind: 'instance' });
expect(entityRef({ podNamespace: 'shop', podName: 'cart-7d9', serviceName: 'cart' })).toMatchObject({ name: 'shop/cart', kind: 'service' });
expect(entityRef({})).toMatchObject({ name: '?', kind: 'unknown' });

it('counts a flow with the same instance on both ends once')
it('ranks at most 8 rows and breaks ties by name')
it('A→B and B→A flows become one retransmission path')          // name 'shop/cart ↔ shop/db'
it('namespace excludedShare is 0.74 when 74% of bytes have no Kubernetes name on either end')
it('empty flows give no rows and excludedShare null (no NaN)')
it('3 h windows keep 5-minute points; 24 h windows sum to hours and drop the open hour from spark but not from total')
it('a bucket missing from every flow is not a point; a bucket missing for one entity is 0')
it('components skip Instance and NetworkInterface and count a repeated NAT gateway once')
it('azMatrix merges az1/az2 with az2/az1 and reports same-AZ and unknown shares')
it('billedPaths names have no "unknown/" and carry a hint key')

// api/home/route.test.ts (ddb mocked)
it('?view=abc is served as network')
it('the payload echoes view and buckets')
it('filters by namespace and category before ranking')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/analytics/entity-ranking.test.ts src/app/api/home` → FAIL

- [ ] **Step 3: 구현한다.** 라우트는 `cachedLens(lensCacheKey('home', req.url), …)`, `getFlowsWindow(buckets)`, `windowPlan(buckets).windowSeconds`를 쓴다. `monthlyUsd`와 `billedRatio`는 `efficiencyLens`, `topShare`는 `concentration`, `breachCount`는 `reliabilityLens(flows).breaches.length`, `errorRates`는 `errorRateSeries`를 재사용한다. `errorRateSeries`에도 3시간을 넘으면 1시간 묶음을 적용하고 진행 중인 시간을 뺀다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(api): add /api/home with per-role rankings`

---

### Task 8: 확인할 것 계산과 `/api/attention`, `/api/alerts`의 조회 실패 표시

**Files:**
- Create: `app/src/lib/analytics/attention.ts`, `app/src/lib/analytics/attention.test.ts`, `app/src/app/api/attention/route.ts`, `app/src/app/api/alerts/route.test.ts`
- Modify: `app/src/lib/analytics/composite-conditions.ts`, `app/src/lib/analytics/movers.ts`, `app/src/app/api/analytics/movers/route.ts`, `app/src/app/api/alerts/route.ts`, `app/src/lib/cw-alarms.ts`, `app/src/lib/analytics/filters.ts`, `app/src/app/api/anomalies/route.ts`

**Interfaces:**
- Consumes: `entityRef`, `EntityRefKind` (Task 7), `detectAnomalies`, `AnomalyOpts`
- Produces:

```ts
export type AttentionSignalKind = 'retrans' | 'timeout' | 'spike' | 'missing' | 'composite' | 'alarm' | 'nhi';
export interface AttentionSignal {
  kind: AttentionSignalKind; metric: MetricName | null; severity: 'critical' | 'warn';
  value: number | null; baseline: number | null; changePct: number | null;
}
export interface AttentionItem {
  key: string; name: string; kind: EntityRefKind | 'alarm' | 'monitor'; namespace: string | null;
  severity: 'critical' | 'warn'; magnitude: number; signals: AttentionSignal[];
}
export const MISSING_MIN_BYTES = 50e6;
export function attentionItems(current: FlowEdge[], prior: FlowEdge[], opts: AnomalyOpts): AttentionItem[];
export interface AlertsPayload { alarms: AlarmState[]; events: AlertEvent[]; unavailable: string[] }
export type SourceState = 'loading' | 'ok' | 'failed';
export interface AttentionView {
  items: AttentionItem[]; hidden: number;
  /** 'empty' only when every source was checked and nothing was hidden. */
  notice: 'loading' | 'empty' | 'stale' | 'failed' | null;
  alertsFailed: boolean;
}
export function buildAttentionView(input: {
  flow: { state: SourceState; items: AttentionItem[] };
  alerts: { state: SourceState; data: AlertsPayload | null };
  status: { state: SourceState; stale: boolean };
  namespace: string;
}): AttentionView;
```

  - `CompositeRow`에 `retransRate: number; volumeDeltaPct: number` 추가(기존 필드 유지)
  - `moversLens(current, prior, { topN?, accept?: (key: string) => boolean })`. `GET /api/analytics/movers?named=1`이면 `unknown/`으로 시작하거나 `unknown`인 키를 순위를 매기기 전에 제외하고, `namespace`도 있으면 그 네임스페이스의 키만 남긴다.
  - `readAlarms(): Promise<{ alarms: AlarmState[]; ok: boolean }>`가 `getAlarms`를 대체한다. `/api/alerts`의 `unavailable`에는 `'alarms'`, `'metrics'`를 쓴다.
  - `positiveParam(url: URL, name: string, fallback: number): number`를 `filters.ts`로 옮겨 `/api/anomalies`와 함께 쓴다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
// attentionItems
it('merges retrans + composite of one service into one item with 2 signals')
it('orders by severity, then signal count, then magnitude, then name')
it('missing: a service with 60 MB before and 0 now is a warn item with value 0 and baseline 60e6')
it('missing: 49 MB before is not reported')
it('missing: a pod renamed by a rollout and a vanished IP are not reported')
it('missing: a service whose bytes continue while retransmissions stop is not reported')
it('an instance with two IPs is one item and keeps the larger of two retrans signals')
it('names never start with "unknown/"')
it('prior 0 gives no NaN or Infinity in any field')

// buildAttentionView
it('adds ALARM alarms and nhi events as critical items; OK and INSUFFICIENT_DATA are ignored')
it('namespace filter hides other namespaces and counts them; alarms and monitors stay visible')
it('stale collection drops flow items, keeps alarms, notice is stale')
it('flow failed → notice failed, never empty')
it('status failed with no items → notice failed')
it('alerts failed or a non-empty unavailable → alertsFailed true and notice is not empty')
it('all ok and nothing hidden → notice empty')
it('hidden > 0 and no visible items → notice is not empty')

// api/alerts/route.test.ts
it('unavailable is [] when CloudWatch answers and ["alarms","metrics"] when both calls fail')
// movers
it('named=1 fills the top 8 with named services even when unnamed IPs moved more')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/analytics src/app/api/alerts` → FAIL

- [ ] **Step 3: 구현한다.** `detectAnomalies`와 `compositeConditions`의 라벨은 `entityKey(e, 'service')`이므로 두 기간의 흐름에서 이 라벨을 `EntityRef`로 바꾸는 표를 만든다. 같은 라벨에 인스턴스 ID가 있는 흐름과 없는 흐름이 섞이면 있는 쪽을 쓴다. `magnitude`는 `value / baseline`이고 미관측은 `baseline / MISSING_MIN_BYTES`, 복합 조건은 `retransRate / RETRANS_RATE_DANGER`, 경보와 모니터는 `Number.MAX_SAFE_INTEGER`다. `/api/attention`은 항상 `getFlowsWindowPair(12)`를 쓰고 `{ items }`를 반환한다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(api): add /api/attention and report unavailable alert sources`

---

### Task 9: `/api/kpis`

**Files:**
- Create: `app/src/app/api/kpis/route.ts`, `app/src/app/api/kpis/route.test.ts`
- Modify: `app/src/lib/cw-metrics.ts`, `app/src/lib/cw-metrics.test.ts`, `app/src/lib/overview-metrics.ts`, `app/src/lib/overview-metrics.test.ts`

**Interfaces:**
- Produces:
  - `getNfmMetrics(minutes = 60, opts?: { periodSeconds?: 300 | 3600; now?: number })`. 3,600초에서는 시작 시각을 정시로 맞춘다(24시간이면 끝난 24개 시간과 진행 중인 시간).
  - `hourlyToFiveMinuteMean(series: Record<string, NfmSeries>): Record<string, NfmSeries>`: `DataTransferred`만 12로 나눈다.
  - `buildOverviewKpis(metrics, opts?: { hourly?: boolean; now?: number })`
  - `kpiStatus(value: number | null, warn: number, danger: number, buckets: number): 'ok' | 'warn' | 'danger' | undefined`: 임곗값에 `buckets / 12`를 곱한다.
  - `KpisPayload = OverviewKpis & { buckets: number; traffic: Series[]; status: CollectionStatus | null; coverage: Coverage | null; metricsAvailable: boolean }`

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('uses Period 300 for 36 buckets and 3600 for 288 with an hour-aligned StartTime')
it('hourly DataTransferred of 1200 becomes 100; Retransmissions stay unchanged')
it('hourly: the open hour is left out of spark, deltaPct and the DataTransferred mean, but kept in the Retransmissions and Timeouts sums')
expect(kpiStatus(1_000, 1_000, 10_000, 12)).toBe('warn');
expect(kpiStatus(1_000, 1_000, 10_000, 288)).toBe('ok');      // 24 h scales warn to 24,000
expect(kpiStatus(null, 1_000, 10_000, 12)).toBeUndefined();
// route
it('CloudWatch failure → 200, metricsAvailable false, every KPI value null, status and coverage present')
it('288 buckets: nhi comes from the 5-minute call, not from the hourly maximum')
it('does not read flows')                                     // getFlowsWindow mock is never called
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/lib/cw-metrics.test.ts src/lib/overview-metrics.test.ts src/app/api/kpis` → FAIL

- [ ] **Step 3: 구현한다.** 36개 버킷을 넘으면 `getNfmMetrics(buckets * 5, { periodSeconds: 3600 })`와 `getNfmMetrics(60)`을 함께 조회하고 뒤의 것에서 NHI만 쓴다. `traffic`도 12로 나눈 값에서 진행 중인 시간을 뺀 것이다. 다른 라우트의 `getNfmMetrics()` 호출은 결과가 바뀌지 않아야 한다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(api): add /api/kpis that follows the selected range`

---

### Task 10: 질문을 채운 채 채팅 창 열기

**Files:**
- Create: `app/src/lib/chat-launcher.ts`
- Modify: `app/src/components/chat/{FloatingChat,ChatPanel}.tsx`, `app/src/components/chat/{FloatingChat,ChatPanel}.test.tsx`

**Interfaces:**
- Produces: `askInChat(question: string): void`, `CHAT_ASK_EVENT = 'nfm:chat-ask'`, `ChatPanel({ compact, draft?: { id: number; text: string } })`

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('askInChat opens the drawer, fills chat-input and sends nothing')   // sendSse not called
it('keeps the text the user was writing and shows chat.draftKept')
it('does not touch the input while an answer is streaming')
it('asking the same question twice fills the input again after it was cleared')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/components/chat` → FAIL

- [ ] **Step 3: 구현한다.** `window`의 `CustomEvent`로 전달한다. 입력란을 채운 뒤 높이를 맞추고 초점을 입력란으로 옮긴다. 채우지 않았을 때는 입력란 위에 `chat.draftKept`(ko "작성 중인 내용이 있어 질문을 채우지 않았습니다", en "Your draft was kept, so the question was not filled in")를 표시한다.

- [ ] **Step 4: 검증 후 커밋한다.** `feat(chat): let pages open the chat with a prepared question`

---

### Task 11: 홈의 위쪽(관점, 확인할 것, 핵심 지표)

**Files:**
- Create: `app/src/app/home/{useHomeView.ts,ViewTabs.tsx,AttentionCard.tsx,AttentionPanel.tsx,KpiRow.tsx,links.ts}`와 각 테스트(`home-top.test.tsx`, `links.test.ts`)
- Modify: `app/src/app/page.tsx`, `app/src/lib/i18n/translations/{ko,en}.json`, `app/src/lib/i18n/i18n.test.tsx`

**Interfaces:**
- Consumes: Task 4의 `useCollectionStatus`, `isStale`; Task 5의 `useAnalyticsFilters`, `FilterBar`; Task 7의 `HomeView`, `parseHomeView`; Task 8의 `buildAttentionView`, `AlertsPayload`; Task 9의 `KpisPayload`, `kpiStatus`; Task 10의 `askInChat`
- Produces:
  - `useHomeView(): { view: HomeView | null; setView: (v: HomeView) => void }`. 우선순위는 `?view=`, `localStorage`의 `nfm-view`, `'network'`다. 마운트 전에 URL 값이 없으면 `null`이다.
  - `links.ts`: `networkHref(p: { namespace?: string; category?: string; range?: TimeRange }): string`, `topologyHref(focus: string, range?: TimeRange): string`, `searchHref(q: string): string`, `attentionHref(item: AttentionItem): string | null`(경보 `/alerts`, 모니터 `/monitors/<이름>`, 흐름 신호는 `null`이며 패널을 연다)

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('?view=infra wins over localStorage; ?view=abc falls back to localStorage, then network')
it('selecting a tab updates the URL and nfm-view and keeps the filter params')
it('ArrowRight/ArrowLeft/Home/End move between tabs (role=tab, aria-selected, roving tabIndex)')
it('shows 5 attention rows and expands in place to all with 모두 보기')
it('each row shows severity as icon and text, and every signal')
it('원인 보기 opens the panel for a flow signal; the network link has range=1h')
it('원인 보기 is a link to /alerts for an alarm and /monitors/<name> for a monitor')
it('AI에 질문 calls askInChat with the name, signal, value, baseline and compared period')
it('stale, failed and empty show three different messages; empty also shows the last collection time')
it('the hidden-items notice clears the namespace filter')
it('KPI values are "—" when metricsAvailable is false, not 0')
it('KPI cards show 전체 기준 only while a namespace or category is selected')
it('one failing API leaves the other cards rendered')
expect(attentionHref({ ...item, kind: 'monitor', name: 'a b' })).toBe('/monitors/a%20b');
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/app/home` → FAIL

- [ ] **Step 3: 구현한다.** `/api/attention`에는 설정의 임곗값과 σ를 전달한다. `AttentionPanel`은 `AnomalyDetailPanel`의 모양, `role="dialog"`, `Escape` 닫기, 초점 이동을 따르고 닫으면 누른 버튼으로 초점을 돌린다. 선택은 키로 기억하고 다시 조회한 목록에서 찾는다. 핵심 지표의 상태는 `kpiStatus(value, RETRANS_WARN, RETRANS_DANGER, buckets)`와 `TIMEOUT_*`로 정한다. NHI 배지는 핵심 지표 제목 옆에 두고, 수집 기록이 한 번도 없으면(`cycleTs`가 `null`) 기존 "수집 중" 안내 카드를 표시한다. 이 단계에서 기존 개요의 요약, 비용 상위 대상, 위반 카드는 아직 그대로 둔다.

- [ ] **Step 4: 문구를 바꾼다.** 고정 문구 표의 키, `pageintro.overview.what`과 `.features`(담당자별 운영 홈 설명), `overview.traffic`(기간이 고정이 아니므로 "최근 1시간"과 "last hour"를 뺀다)을 두 언어에 반영한다. `i18n.test.tsx`의 `nav.overview` 기대값도 바꾼다.

- [ ] **Step 5: 검증 후 커밋한다.** `feat(home): add role tabs, attention list and range-aware KPIs`

---

### Task 12: 홈의 아래쪽(관점별 요약과 순위), `/api/overview` 삭제

**Files:**
- Create: `app/src/app/home/{RankTable,InfraView,NetworkView,KubernetesView,ServiceChanges}.tsx`, `app/src/app/home/home-views.test.tsx`, `app/src/app/search/page.test.tsx`
- Modify: `app/src/app/page.tsx`, `app/src/app/home/links.ts`, `app/src/app/insights/tabs/MoversTab.tsx`, `app/src/app/search/page.tsx`, `app/src/lib/overview-metrics.ts`와 테스트, 번역 파일
- Delete: `app/src/app/api/overview/route.ts`

**Interfaces:**
- Consumes: `HomePayload`(Task 7), `AzHeatmap`, `ChangeDumbbell`, `ZtdSparkline`(Task 3), `/api/analytics/movers?buckets=12&named=1`(Task 8), `/api/analytics/scorecard?buckets=12`, `/api/analytics/dns`
- Produces: `RankTable({ rows, totalHeader, auxHeader, formatTotal, hrefOf, footnote?, testId })`, `ServiceChanges({ movers, onSelect? })`, `dnsFleetFailRate` export, `dnsFailureRows(dns: DnsAggregate, limit?: number): { key: string; label: string; isClientIp: boolean; failures: number; failRate: number }[]`(`overview-metrics.ts`, 실패 수 내림차순)

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it('switching from infra to kubernetes while the old payload is still held shows loading, not a crash')   // data.view !== view
it('switching 1h to 7d shows loading until buckets matches')                                              // data.buckets !== 12*24*7
it('requests only the selected view; view=null requests nothing')
it('infra: monthly cost, billed ratio, healthy monitors x/y, instances, AZ heatmap, billed paths with a translated hint')
it('network: score and availability, concentration, breach count, retrans paths, components, categories')
it('kubernetes: DNS failure rate and p95, namespaces, service changes, DNS failures')
it('DNS off shows overview.summary.dnsOff, not 0%')
it('DNS rows mark client IPs and namespaces differently, including an IPv6 client')
it('cards show their basis: 전체, 최근 1시간 / 최근 1시간과 직전 1시간 / 전체, 최신 집계')
it('row links: namespace → /network?namespace=…&range=…, instance → /search?q=…, path → /topology?focus=…, component and AZ → /network')
it('the k8s footnote shows 74%, and no footnote when excludedShare is null')
it('an all-excluded ranking shows the empty text together with the footnote')
it('/search?q=10.0.1.5 fills the box and searches')
it('MoversTab shows the dumbbell and keeps toplist-movers-traffic sortable')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npx -w app vitest run src/app/home src/app/search src/app/insights` → FAIL

- [ ] **Step 3: 구현한다.** 홈은 `data?.view === view && data.buckets === rangeToBuckets(filters.range)`일 때만 응답을 쓴다. 관점별 추가 API는 그 관점의 컴포넌트가 직접 조회해 선택하지 않은 관점은 요청하지 않는다. `RankTable`은 실제 `<table>`이며 이름 칸이 링크이고, 390px에서는 추세선 열을 숨기고 이름을 줄여 표시한다(`title`에 전체 이름). 1위의 추세선만 강조색을 쓴다. 증감은 이전 값이 0인 대상도 표시한다. `/search`는 `?q=`를 초깃값으로 읽고 `<Suspense>`로 감싼다.

- [ ] **Step 4: 하단을 정리한다.** 전송량 추이는 `/api/kpis`의 `traffic`, 오류율 추이는 `/api/home`의 `errorRates`를 쓰고 `HoverSyncProvider`로 연결한다. 수집 상태와 에이전트 적용 범위는 `/api/kpis`를 쓴다. 기존 개요의 요약, 비용 상위 대상, 위반, 이상 징후 배지를 제거하고 `/api/overview`와 `overviewSummary`를 테스트와 함께 삭제한다. `grep -rn "api/overview'\|overviewSummary" app/src` → 결과 없음

- [ ] **Step 5: 검증 후 커밋한다.** `npm -w app run build`도 통과해야 한다. `feat(home): replace the overview with per-role summaries and rankings`

---

### Task 13: 운영 데이터로 확인, e2e, 문서, 버전

**Files:**
- Modify: `e2e/smoke.spec.ts`, `app/package.json`, `package-lock.json`, `app/src/lib/version.ts`, `CHANGELOG.md`, `README.md`, `CLAUDE.md`, `app/CLAUDE.md`, `app/src/app/api/CLAUDE.md`, `app/src/lib/CLAUDE.md`, `app/src/components/CLAUDE.md`, `docs/architecture.md`, `docs/reference/{api,frontend,ui}.md`
- Create: `docs/decisions/ADR-010-operator-home-by-role.md`, `docs/decisions/ADR-011-ztd-charts-partial-adoption.md`

- [ ] **Step 1: 로컬 서버를 운영 데이터(읽기 전용)에 연결한다.** `npm -w app run build` 뒤에 실행한다. 홈은 조회만 하며 `/api/nfm/refresh`와 채팅 전송은 쓰지 않는다. `next start`가 `output: 'standalone'` 설정 때문에 동작하지 않으면 `app/Dockerfile`처럼 standalone 서버로 실행한다.

```bash
AUTH_DISABLED=1 AWS_REGION=ap-northeast-2 TABLE_FLOWS=nfm-dashboard-flows TABLE_META=nfm-dashboard-meta npm -w app run start
```

- [ ] **Step 2: 응답 시간을 잰다.** `/api/home?view=network&buckets=12`와 `/api/attention?retrans=10&timeout=5&sigma=3`을 각각 먼저 한 번 호출하고, 이어서 열 번 호출해 가장 느린 값이 300ms 이내인지 확인한다. `buckets=2016`의 첫 조회 시간도 기록한다.

- [ ] **Step 3: 화면을 직접 확인한다.** 한글과 영어, 화이트와 다크, 폭 1440, 1024, 390의 조합 12장을 스크래치 디렉터리에 저장하고 한 장씩 연다. 1440x900에서 핵심 지표까지 스크롤 없이 보이는지, 가로 스크롤이 없는지, 글자가 잘리거나 겹치지 않는지, 하단 탭의 `Operations home`이 한 줄인지 본다. 세 관점을 각각 열고 순위 링크를 하나씩 눌러 도착 화면을 확인한다.

- [ ] **Step 4: e2e를 갱신한다.** 기존 세 테스트를 유지하고 다음을 추가한다.

```ts
test('role tabs switch the rankings and survive a reload')
test('24h and a namespace chosen on the home are kept on /network, /cost, /insights and /anomalies')
test('the refresh button calls /api/kpis again')
test('with nfm-lang=en the server HTML is already English')   // request.get('/') → <html lang="en"
```

로컬 서버를 대상으로 실행한다: `APP_URL=http://localhost:3000 E2E_AUTH_DISABLED=1 npx playwright test --config e2e/playwright.config.ts --grep-invert "chat SSE"` → 모두 통과. 채팅 테스트는 Bedrock을 호출하므로 배포 후 `scripts/smoke.sh`에서 실행한다.

- [ ] **Step 5: 문서와 버전을 갱신한다.** 세 곳의 버전을 `0.12.0`으로 맞춘다. CHANGELOG의 `[Unreleased]`에 있는 Sonnet 5.6 항목은 `[0.12.0] - 2026-12-30`에 함께 넣는다. `docs/reference/api.md`의 라우트 수는 `find app/src/app/api -name route.ts | wc -l` 결과로 적는다. ADR-010에는 방식 세 가지와 선택 이유, ADR-011에는 범주별 색을 지정할 수 없어 Recharts를 함께 쓰는 이유를 적는다.

- [ ] **Step 6: 완료 기준 9개를 하나씩 대조한다.** 설계 문서 11절의 항목마다 근거(테스트 이름, 측정값, 캡처)를 적어 보고한다. 충족하지 못한 항목은 그대로 보고한다.

- [ ] **Step 7: 검증 후 커밋한다.** `docs: document the operator home and release v0.12.0`
