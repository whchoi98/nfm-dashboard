# Screen clean-up and PWA (v0.14.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Operators find the value that needs attention faster: readable text, status marks only where something is wrong, one form for cards, numbers and dates, and an app that can be installed.

**Architecture:** The rules live in shared parts (text roles in `globals.css`, `StatusMark`, `Card`, `StatDelta`, `PageHeader`, `lib/format.ts`) and a test keeps old classes out. Pages are then changed to use them, one group at a time. The PWA is a manifest, icons, a service worker that only knows an offline page, and one card in Settings.

**Tech Stack:** Next.js 16, React 19, Tailwind v4, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-ui-cleanup-font-pwa-design.md` (Korean, approved 2026-12-30, in the main checkout and on `feat/operator-home`). Section numbers below refer to it.

## State before this plan

Done and committed below this plan: the font (section 4), all wording, terms, page titles equal to menu names, one sentence per page, no category codes on screen (section 6 except dates and numbers).

## Global Constraints

- Nothing about data changes: every number on a page is the same as before for the same data, sections keep their order, all features and test IDs stay.
- Text roles, light and dark: primary `text-ink` / `text-white`; secondary 80% / 80%; muted 65% / 60%. Nothing paler for text. Placeholders and disabled controls are exempt.
- Sizes: body 14 px, tables 13 px, small 12 px, big numbers 24 px, page title 18 px without an icon. Minimum 12 px, chart axes 11 px.
- No uppercase transform and no wide letter spacing. No negative letter spacing under 18 px.
- Pills only for warning and critical. Normal is a word without color. A category is a small dot and its name.
- Icons: lucide only, 16 px, stroke 1.5 (12 to 14 px beside 12 px text). No text symbols as icons.
- Spacing on a 4 px grid: card padding 20, gap between cards 16, one row height per table.
- Cards: 1 px hairline (`--ui-border`), no shadow, no card inside a card (a divider instead).
- All texts through `t()`; `lib/i18n/text-style.test.ts` must stay green. Same terms as today.
- Out of scope: `app/topology/`, `components/topology/` (rebuilt on `feat/topology-map`), the drawing of `components/system-map/` (its text roles and sizes follow the rules), chat answers.
- Real names, IPs and account IDs of live data never go into code, tests, commits or reports. Local commits only, no push, no deployment.

## Review Focus

1. A page with no data, a failed read and a first load: each keeps its own message after the clean-up, and the empty card does not collapse or jump. (Task 1, Task 3)
2. A very long name (60 characters without a break) in every table and list: cut with the full name in `title`, no horizontal scroll at 390 px. (Task 3)
3. Values at the edges: 0, negative, `null`, below 0.01 USD, above one million per GB. (Task 2)
4. The saved language differs from the browser language: dates and times follow the app, on the server render too, without a hydration warning. (Task 2)
5. An installed app whose login has expired, or that is offline: the login page or the offline page, never an old page with data. (Task 4)

---

### Task 1: Shared parts and the rule test

**Files:**
- Create: `app/src/components/PageHeader.tsx`, `app/src/components/cards/StatusMark.tsx`, `app/src/lib/ui-rules.test.ts`
- Modify: `app/src/app/globals.css`, `components/ui/Controls.tsx`, `components/cards/{StatusBadge,StatusPill}.tsx`, `components/charts/StatDelta.tsx`, `components/FlowTable.tsx` (`CategoryChip`), `components/SortableHeader.tsx`, `components/analytics/{Toplist,Widget}.tsx`, `components/layout/*`, `components/PageIntro.tsx`, `docs/reference/ui.md` (both languages)
- Delete: `components/cards/KpiCard.tsx` if nothing uses it
- Test: next to each part

**Interfaces, produced:**
- CSS classes `.text-secondary` and `.text-muted` (from `--ui-text-secondary`, `--ui-text-muted`, set on `:root` and `.dark`), so that a role needs one class instead of a light and a dark one
- `PageHeader({ page, title, actions }: { page: PageKey; title: string; actions?: ReactNode })`: `h1` 18 px, the sentence of `PageIntro` below, actions on the right, wrapping under the title on small screens
- `StatusMark({ status, label }: { status: 'ok' | 'warn' | 'danger' | 'unknown'; label: string })`: a pill with icon for `warn` and `danger` (today's `StatusPill`), a muted word for `ok` and `unknown`. `StatusBadge` and `StatusPill` become thin users of it or are replaced
- `StatDelta` gets `compare?: string` (what the change compares with, for example "직전 1시간 대비") and shows no sparkline unless `spark` is given on purpose (home KPIs keep it: the trend is content there)

- [ ] **Step 1: The rule test first.** `ui-rules.test.ts` reads all `.tsx` files outside `components/topology`, `app/topology` and tests and fails, naming file and line, for: `text-ink/` or `text-white/` with a value below 65 or 60 in a class that colors text (not `placeholder:`, `disabled:`); `text-[9px]`, `text-[10px]`, `text-[11px]`; `uppercase`; `tracking-wide*`; `shadow`, `shadow-*` except on things that float over the page (dialogs, menus, chat window, tooltips: a named list in the test). See it fail with today's code, and keep it as `it.fails` or with a shrinking list of files until Task 3 is done; at the end the list is empty.
- [ ] **Step 2:** tests for the parts above: `ok` renders no colored background; `warn` and `danger` keep icon and word; `StatDelta` shows `compare` beside the change; `PageHeader` has one `h1` and the sentence.
- [ ] **Step 3:** implement, run, see them pass. **Step 4: Commit** `feat(ui): text roles, one status mark and one page header`.

### Task 2: Dates and numbers in one module

**Files:**
- Modify: `app/src/lib/format.ts`, every user listed by `grep -rnE "toLocale|Intl\\." app/src` outside tests and `components/topology`
- Test: `app/src/lib/format.test.ts`, `ui-rules.test.ts` (no `toLocale` or `Intl.` outside `lib/format.ts`)

**Interfaces, produced:** `formatDateTime(iso, lang)`, `formatDate(iso, lang)`, `clockTime(iso)` (exists), `formatInteger(n, lang)` with thousands separators, `formatRate(perGb)` ("5,025.3/GB", one decimal), `formatUsd(n, t)` (moved from `app/insights/tabs/shared.tsx`; above 0 and below 0.01 gives `t('format.usdBelowCent')`, "0.01달러 미만" / "less than $0.01"; 0 gives "$0")

- [ ] **Step 1:** failing tests for each function with ko and en, and for 0, `null`, negative, 0.004, 1234567.8. **Step 2:** implement. **Step 3:** use them everywhere, also in reports and saved chats (CSV and Markdown keep raw numbers in CSV, formatted ones in Markdown). **Step 4:** the report shows its creation time in the chosen language instead of an ISO text. **Step 5: Commit** `feat(ui): dates and numbers follow the language of the app`.

### Task 3: The pages

One commit per group. For each page: use `PageHeader`; text roles and sizes; pills only for problems; category as dot and name; no card in a card; the same value once; one skeleton (`.ui-skeleton`), empty and error message as before; Korean table headers do not break inside a word (`word-break: keep-all`).

- [ ] **Home and network** (`app/home/`, `app/network/`): KPI and summary cards align their numbers on one line whether or not a status is shown; every change says what it compares with; on `/network` "0.0/GB" is a plain number, only values over the thresholds get a pill.
- [ ] **Insights and cost** (`app/insights/`, `app/cost/`): one card style; the reliability summary does not repeat the network health status; the breach table keeps units on one line.
- [ ] **Flows, paths, workload, history:** the category column is a dot and a name (200 pills on `/flows` today); one row height.
- [ ] **Alerts, anomalies, agents, monitors, diagnose, reports, search, settings, system:** severity once per row (today color dot, uppercase word and pill on `/anomalies`), value and threshold once ("재전송 390.4/GB, 기준 10"); agents: the three nearly empty cards become one row; `ReportDocument` without the serif heading.
- [ ] **Chat button:** pages end with enough space that the button never covers the last row; on small screens it sits above the tab bar.
- [ ] **Step: login.** Before the login only name, one sentence and the login button: no menu, no top bar, no tab bar, no chat (`AppShell` decides by path). Test: `/login` renders no `nav`.
- [ ] **Step:** empty the exception list of `ui-rules.test.ts`.

### Task 4: PWA

**Files:**
- Create: `app/src/app/manifest.ts`, `app/public/icons/{192,512,maskable-512,apple-180}.png`, `app/src/app/icon.png` (and remove the old favicon), `app/public/sw.js`, `app/public/offline.html`, `app/src/components/InstallCard.tsx`, `app/src/components/ServiceWorker.tsx`, `scripts/make-icons.py`
- Modify: `app/src/middleware.ts` (only `/manifest.webmanifest` joins `PUBLIC_PATHS`), `app/src/app/layout.tsx` (theme color, apple meta), `lib/theme/ThemeContext.tsx` (keeps `meta[name=theme-color]` in step), `app/src/app/settings/page.tsx`
- Test: `middleware.test.ts`, `manifest.test.ts`, `sw.test.ts`, `InstallCard.test.tsx`

**Rules:**
- Manifest: name "NFM Dashboard", short name "NFM", `start_url` "/", `display` "standalone", background and theme `#FFFFFF`. Icons: letter N in white on `#1C1C1C`, no gradient, no rounded corners in the maskable one, the letter inside its safe zone.
- Service worker: `fetch` handles only `request.mode === 'navigate'`: network first, and only when the network call throws the cached `/offline.html`. It never puts a response into a cache except `/offline.html` at install, and never touches API calls, redirects or error answers (a 401 or 502 is shown as it is). A new version takes over at once and deletes old caches. `sw.js` is sent with `Cache-Control: no-cache`.
- `offline.html` stands alone (no external file), in Korean and English by `navigator.language`, light and dark, with a button that reloads.
- Registered only in production builds and only outside `/login` and `/chat-popup`.
- `InstallCard`: a button when `beforeinstallprompt` came, the text "공유 버튼을 누르고 홈 화면에 추가를 선택하세요" on iOS, "이미 설치했습니다" in standalone, and otherwise a sentence that this browser does not offer it. No banner anywhere else.

- [ ] **Step 1:** failing tests: `/manifest.webmanifest` opens without a session and `/sw.js`, `/offline.html` too (check what the static file rule already allows; add only what is missing), every other path as before; the worker, run in a fake scope, answers a failed navigation with the offline page, passes a 502 through, ignores `/api/` and stores nothing else; the card's four states. **Step 2 to 4:** implement, pass. **Step 5: Commit** `feat(pwa): install the dashboard as an app, with an offline notice`.

### Task 5: Check and documents

- [ ] **Step 1:** Measure on live data with `scratchpad/slop/measure.cjs` (port and pages adapted): 17 pages (all but `/topology`), ko and en, light and dark, 1440 and 390 px. Goal: 0 texts under 4.5:1, 0 texts under 12 px except chart axes, 0 uppercase labels, no horizontal page scroll, no cut text without `title`. Look at the screenshots.
- [ ] **Step 2:** Compare the numbers of each page between the image before this plan and after it on the same data.
- [ ] **Step 3:** PWA in Chromium: installable without errors, the cache holds only `/offline.html`, offline navigation shows the notice, back online works.
- [ ] **Step 4:** `docs/reference/{ui,frontend,security}.md`, `CHANGELOG.md` (en, ko), version 0.14.0 in all places of the last release, an ADR for the PWA scope (number 015; 014 belongs to the topology map), e2e: manifest without login. Commit `docs: v0.14.0`.
