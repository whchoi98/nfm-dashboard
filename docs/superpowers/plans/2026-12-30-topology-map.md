# Topology map (namespace map) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the force graph of `/topology` by a map with fixed places (workload cards in namespace boxes) on which an operator finds the connections to check without zooming.

**Architecture:** A new API reduces the flows of a window to cards and links on the server. Three pure modules do the rest: `build` (flows to cards and links), `layout` (cards to coordinates), `view` (thresholds, view button and selection to what is drawn). reactflow only draws, pans and zooms; it places nothing.

**Tech Stack:** Next.js 16, React 19, reactflow (installed), Tailwind v4, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-topology-map-design.md` (Korean, approved 2026-12-30) with three mock pictures next to it. The section numbers below refer to it.

## Global Constraints

- Card width 132 px, name 13 px (at most two lines, split at hyphens, then shortened in the middle), second line 12 px. First view never below 92% scale. No text under 11 px on the first view.
- Thresholds: `RETRANS_RATE_WARN` 5 and `RETRANS_RATE_DANGER` 10 per GB (`lib/analytics/aggregate.ts`), for retransmissions and timeouts alike. Minimum 10 MB per hour of the window, never below 10 MB.
- Line width 1 to 6 px by square root of the chosen metric; warning and critical at least 2 px. Default view: top 20 links plus every warning and critical link.
- Color only for warning and critical, always with an icon (`!`, `!!`) and a word. New line colors for light and dark in `lib/chart-tokens.ts`, contrast at least 4.5:1 on the map background.
- No arrows on lines (the stored ends are in name order, not source and destination). No RTT in the map.
- All UI texts through `t()` in `ko.json` and `en.json`; no middle dots, dashes or arrows in texts (`lib/i18n/text-style.test.ts`). Terms: 알림, 기준, 재전송, 타임아웃, 주의(warning), 위험(critical), 흐름, 연결, Pod.
- `getFlowsWindow` already returns a flow once even when two monitors report it, with the cluster's monitor first (`lib/count-once.ts`). Do not count again.
- Names stored as an empty text mean "missing": use `||`, not `??`.
- Real names, IPs and account IDs of live data never go into code, tests, commits or reports.
- Run tests with `nice -n 10` and `--maxWorkers=6`; the machine is shared. No push, no deployment.

## Review Focus

1. A window whose flows have no Kubernetes name at all: outside and node columns only, no empty namespace box, no crash. (Task 1, Task 2)
2. A link with retransmissions but 0 bytes: "traffic not confirmed" and a count, never `Infinity` or `NaN` per GB. (Task 3)
3. A poll that brings fewer or more cards while the page is open: no card moves; gone cards stay and say so; new cards wait for the button. (Task 6)
4. `?focus=` with a name that is not on the map, or with a pod or instance ID: the page says it was not found, or selects the card that holds the member. (Task 6)
5. Two clusters with the same namespace and service name: two boxes, two cards, values not merged. (Task 1, Task 2)

## Rulings after Tasks 1 to 4 (2026-12-30)

Measured on live data: 35 cards and 57 links for 1 hour, map 812 x 750 px, 0.6 s; 38 cards for 7 days once the pods of a CronJob share a card. The totals equal `/api/network`.

1. The page translates the codes in `MapCard.name` of the outside cards (`AMAZON_S3`, `AMAZON_DYNAMODB`, `INTER_REGION`, `ip`, `unclassified`; `out:vpc:*` holds the VPC ID and reads "다른 VPC" with the ID in the second line of the detail) and of the node cards (AZ, '' is unknown).
2. A card is `CARD_W` x `CARD_H` (132 x 52). Its name is drawn from `nameLines`, never by CSS wrapping: padding and border take 8 px on each side, line heights 15, 15 and 14 px, the status icon sits in the last line.
3. `useMapLayout`: names are learned from the window, so the ID of a card can change between two polls (the cluster of a workload becomes known, a service name appears). A new card replaces a gone card of the same box name when both have the same name or share a member. It takes over the place at once and is in neither `gone` nor `fresh`. Test this.
4. `lib/topology-graph.ts` also holds `DEFAULT_HEALTH_THRESHOLD` and `DEFAULT_HEALTH_WARN_THRESHOLD`, which the matrix view needs: use `RETRANS_RATE_DANGER` and `RETRANS_RATE_WARN` instead.
5. `members` ends at 50, so `findCard` falls back to the namespace and `workloadName` of a searched pod name.
6. Task 7 also describes `topology-map/` in `app/src/lib/CLAUDE.md`.

---

### Task 1: Cards and links from flows

**Files:**
- Create: `app/src/lib/topology-map/build.ts`, `app/src/lib/topology-map/names.ts`
- Test: `app/src/lib/topology-map/build.test.ts`, `app/src/lib/topology-map/names.test.ts`

**Interfaces:**
- Consumes: `FlowEdge`, `EndpointInfo`, `DestCategory` (`lib/types.ts`)
- Produces: the types `MapCard`, `MapLink`, `MapMetrics`, `TopologyMap` exactly as in section 6, and
  - `buildTopologyMap(flows: FlowEdge[], opts: { windowSeconds: number; clusterOf: (monitor: string) => string | null; namespace?: string | null }): TopologyMap`
  - `workloadName(podName: string): string` in `names.ts`

- [ ] **Step 1: Failing tests for `workloadName`** (table test): `api-7d9f8b6c5d-x2k4p` gives `api`; `node-agent-x2k4p` gives `node-agent`; `db-0` gives `db`; `web` gives `web`; `my-app-prod` stays `my-app-prod`; `cache-10` gives `cache`.
- [ ] **Step 2: Run** `nice -n 10 npx -w app vitest run src/lib/topology-map` and see them fail because the module is missing.
- [ ] **Step 3: Implement `workloadName`.** Strip, in this order, `-<8 to 10 chars of bcdfghjklmnpqrstvwxz2456789>-<5 of the same>`, then `-<5 of the same>` when it holds a digit or no vowel, then `-<digits>`. The pods of a CronJob end in `-<8 digits>-<5 of the same>`; each run would otherwise be a card of its own.
- [ ] **Step 4: Failing tests for the six rules of 5.1**, one test each, with ends built by a small helper: (1) service name or pod name gives `ns:<cluster>/<namespace>/<workload>`; (2) an unnamed end without instance ID whose IP and VPC belong to a named pod in another flow joins that workload, and with an instance ID it does not; (3) instance ID in a cluster VPC gives `node:<az>`; (4) category `AMAZON_S3` and `AMAZON_DYNAMODB` give `out:<category>`; (5) a VPC that is not a cluster VPC gives `out:vpc:<vpcId>`, the cluster VPC gives `out:ip`; (6) `INTER_REGION` gives `out:INTER_REGION`, everything else `out:unclassified`.
- [ ] **Step 5: More failing tests:** a pod whose service name appears in another flow uses that service name; two clusters keep apart (Review Focus 5); no Kubernetes names at all (Review Focus 1); traffic between two pods of one card goes to `inside` and makes no link; the sum of all link bytes plus all `inside` bytes equals the sum of the flows; `members` are sorted by bytes and cut at 50 while `memberCount` counts all; `ports` holds at most 5 by bytes; `topEdge` is the edge with the most bytes, ties by the smaller hash; with `namespace` only its cards and their direct peers remain; the result does not depend on the order of the flows.
- [ ] **Step 6: Implement `buildTopologyMap`.** Two passes: the first collects cluster VPCs, pod to service names and pod names by VPC and IP; the second sums. Sort cards and links by `id`.
- [ ] **Step 7: Run the tests, see them pass, commit** `feat(topology): build cards and links of the namespace map`.

### Task 2: Fixed places

**Files:**
- Create: `app/src/lib/topology-map/layout.ts`
- Test: `app/src/lib/topology-map/layout.test.ts`

**Interfaces:**
- Consumes: `MapCard`
- Produces: `layoutMap(cards: Pick<MapCard, 'id' | 'box' | 'name'>[]): { cards: Map<string, Rect>; boxes: PlacedBox[]; width: number; height: number }`, `interface Rect { x: number; y: number; w: number; h: number }`, `interface PlacedBox extends Rect { kind: MapCard['box']['kind']; name: string | null; cluster: string | null }`, `nameLines(name: string): string[]` (one or two lines), `CARD_W = 132`

- [ ] **Step 1: Failing tests:** the same coordinates for every order of the input; no two cards overlap and each card lies in its box, for 1, 5, 35 and 80 generated cards; outside box left, node box right, namespaces between them; namespaces by name with `kube-*` and the unknown one last; a box with more than four cards has two columns; a cluster name in the box title data only when there are two clusters; `nameLines` splits at a hyphen, keeps a short name on one line and shortens a 60-character name in the middle with `…`; 35 cards like the live sizes (one box of 11, ten of 1 to 3, 6 outside, 2 nodes) are at most 820 px wide and 780 px high.
- [ ] **Step 2: Run and see them fail. Step 3: Implement** (boxes go one after another into the shortest of two or three center columns; three when there are more than 12 cards in namespaces). Text widths are estimated from the characters, so that server and browser agree: 7.4 px for an ASCII character, 12 px for a Korean one at 13 px. **Step 4: Run and see them pass. Step 5: Commit** `feat(topology): fixed places for cards and boxes`.

### Task 3: What is drawn

**Files:**
- Create: `app/src/lib/topology-map/view.ts`
- Modify: `app/src/lib/chart-tokens.ts` (add `LINK_COLORS`)
- Test: `app/src/lib/topology-map/view.test.ts`, `app/src/lib/chart-tokens.test.ts`

**Interfaces:**
- Consumes: `TopologyMap`, `RETRANS_RATE_WARN`, `RETRANS_RATE_DANGER`
- Produces:
  - `type MapStatus = 'ok' | 'warn' | 'danger'`; `type MapMetric = 'bytes' | 'retransmissions' | 'timeouts'`; `type MapFilter = 'problems' | 'main' | 'all'`
  - `judge(m: MapMetrics, t: { warn: number; danger: number; minBytes: number }): { status: MapStatus; worst: 'retransmissions' | 'timeouts' | null; perGb: number | null; excluded: boolean }` (`perGb` null when no bytes were recorded)
  - `minBytesFor(windowSeconds: number): number`
  - `problemLinks(map, thresholds): { links: JudgedLink[]; excluded: number }` sorted critical, warning, then rate
  - `linksToDraw(map, { filter, metric, thresholds, selected }: …): JudgedLink[]`
  - `linkWidth(value: number, max: number, status: MapStatus): number`
  - `cardStatus(card: MapCard, links: JudgedLink[], thresholds): MapStatus`
  - `LINK_COLORS: Record<'light' | 'dark', Record<MapStatus, string>>`

- [ ] **Step 1: Failing tests:** 5.0/GB is a warning and 10.0/GB critical, timeouts judged like retransmissions; 9 MB with 100/GB is excluded, 10 MB is not; `minBytesFor(900)` and `minBytesFor(3600)` give 10e6, `minBytesFor(86400)` gives 240e6; 0 bytes and 5 events is a warning with `perGb` null, 4 events is excluded (Review Focus 2); `main` gives 20 links plus the problems beyond them, without repeating one; a selected card gives all its links whatever the filter; width 1 to 6 px and at least 2 px for problems, also when `max` is 0; the card status includes the card's own total; `LINK_COLORS` warn and danger reach 4.5:1 on `CARD_BG` of their theme.
- [ ] **Step 2 to 4:** run and see them fail, implement, run and see them pass. **Step 5: Commit** `feat(topology): decide status, links and widths of the map`.

### Task 4: API

**Files:**
- Create: `app/src/app/api/topology/map/route.ts`
- Test: `app/src/app/api/topology/map/route.test.ts`
- Modify: `docs/reference/api.md` (both languages), `app/src/app/api/CLAUDE.md`

**Interfaces:**
- Consumes: `buildTopologyMap`, `parseLensParams`, `applyFlowFilters` (category only; the namespace goes to `buildTopologyMap`), `cachedLens`, `lensCacheKey`, `getFlowsWindow(buckets, { paths: false })`, `windowPlan`, `parseMonitorsEnv` (`lib/monitors.ts`)
- Produces: `GET /api/topology/map?buckets=&namespace=&category=` returning `TopologyMap`

- [ ] **Step 1: Failing tests** in the style of `app/api/network` tests: the window seconds of `windowPlan`; the cluster of a card comes from `MONITORS`; a failing read answers 500 with `{ error: 'internal error' }`; `namespace=all` keeps everything. **Steps 2 to 4** as before. **Step 5: Commit** `feat(topology): API of the namespace map`.

### Task 5: Map, cards and lines

**Files:**
- Create: `app/src/components/topology/map/TopologyMapView.tsx`, `MapCardNode.tsx`, `MapBoxNode.tsx`, `MapLinkEdge.tsx`, `link-path.ts` in the same folder
- Test: `app/src/components/topology/map/map-view.test.tsx`, `link-path.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3
- Produces:
  - `TopologyMapView(props: { map: TopologyMap; layout: ReturnType<typeof layoutMap>; links: JudgedLink[]; statusOf: (cardId: string) => MapStatus; metric: MapMetric; selected: { kind: 'card' | 'link'; id: string } | null; gone: Set<string>; onSelect(selection: { kind: 'card' | 'link'; id: string } | null): void })`
  - `linkPath(a: Rect, b: Rect): { d: string; start: Point; end: Point; mid: Point }`, `freeSpot(path, obstacles: Rect[], size: { w: number; h: number }): Point | null`

- [ ] **Step 1: Failing tests:** each card is a button with the full name, member count, value and status word in its accessible name; Enter selects and Esc clears; a warning card shows `!` and a critical one `!!`; the selected card, its links and peers have `data-active="true"`, the others `false`; a gone card says "이번 기간에 통신 없음"; a normal link has no value label, a problem link has one unless `freeSpot` returns null; `linkPath` starts and ends on the sides of the two cards that face each other; `freeSpot` never returns a place that covers an obstacle.
- [ ] **Step 2 to 4:** fail, implement, pass. Lines lie behind cards and end in a dot at the card. `nodesDraggable={false}`, `nodesConnectable={false}`, zoom buttons, "전체 보기", first view by `fitView` with `minZoom` 0.92 and the top left corner in view when the map is larger. No moving lines. **Step 5: Commit** `feat(topology): draw the namespace map`.

### Task 6: Page, side panel and removal of the force graph

**Files:**
- Create: `app/src/components/topology/map/MapPanel.tsx`, `MapToolbar.tsx`, `use-map-layout.ts`
- Modify: `app/src/app/topology/page.tsx` (map or matrix), `app/src/app/topology/focus-param.ts`
- Delete: `components/topology/{NetworkGraph,GraphLegend,TagFilterPanel}.tsx` with their tests, `lib/{topology-graph,graph-layout,graph-focus}.ts` with their tests, the `d3-force` packages of `app/package.json`, translation keys that nothing uses any more
- Test: `components/topology/map/map-panel.test.tsx`, `use-map-layout.test.tsx`, `app/src/app/topology/page.test.tsx`

**Interfaces:**
- Consumes: Tasks 1 to 5, `useAnalyticsFilters`, `usePolling`, `askInChat`
- Produces: `useMapLayout(map: TopologyMap | null, resetKey: string): { layout; shown: TopologyMap | null; gone: Set<string>; fresh: string[]; accept(): void }`; `findCard(map: TopologyMap, query: string): MapCard | null`

- [ ] **Step 1: Failing tests for `useMapLayout`** (Review Focus 3): the same cards keep their coordinates after a poll; a card that is gone stays and is listed in `gone`; a new card is in `fresh` and not placed until `accept()`; a changed `resetKey` places everything anew.
- [ ] **Step 2: Failing tests for the panel and the page:** the list "확인할 연결" is sorted and says how many links were left out for low traffic, or "기준을 넘은 연결이 없습니다"; a click on a list item selects the link and both cards, and accepts the layout when a card is new; the card detail shows metrics, inside traffic, up to 20 peers and pods and the number of the others; the link detail shows both ends, category names, ports and a link to `/paths?edge=<topEdge>`; the note about the 15-minute collection appears for S3, DynamoDB, unclassified and other regions only; "AI에게 질문" fills the chat and does not send; the three view buttons show their counts; range, namespace and category come from and go to `useAnalyticsFilters`; `?focus=` accepts `namespace/service`, a pod name or an instance ID and says when nothing matches (Review Focus 4); a failed poll keeps the map and shows the time of the last good read; an empty window offers to reset the filters; the matrix view still works.
- [ ] **Step 3 to 4:** implement, run all app tests and `npx -w app tsc --noEmit`. Under 1024 px the list comes first, then the map, and details open as a sheet from below. **Step 5: Commit** `feat(topology)!: replace the force graph by the namespace map`.

### Task 7: Documents, e2e and check on live data

**Files:**
- Create: `docs/decisions/ADR-014-fixed-topology-map.md`
- Modify: `docs/reference/frontend.md`, `docs/reference/ui.md`, `app/src/components/CLAUDE.md`, root `CLAUDE.md`, `CHANGELOG.md` (en and ko), `e2e/smoke.spec.ts`

- [ ] **Step 1:** e2e: open `/topology`, the map has at least one card, select a card, the panel shows its name; switch to the matrix.
- [ ] **Step 2:** Build a local image and open it on live data (read only) at 1440x900 and 390x844, Korean and English, light and dark. Measure in the page: no text under 11 px on the first view, no overlapping cards, no value label over a name, no horizontal overflow of the page. Look at all eight pictures.
- [ ] **Step 3:** Compare: the sum of link and inside bytes equals the total of `/api/network` for the same window; the API answers within 2 s for 1 hour and 5 s for 24 hours without cache, while `/api/health` answers within 1 s.
- [ ] **Step 4:** ADR-014 (why fixed places instead of forces, what was given up: dragging, saved places, grouping levels), documents, commit `docs(topology): record the fixed map`.
