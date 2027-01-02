# app/src/components — UI Components

## Role
Presentational React components for the dashboard: chart primitives, topology map and matrix, chat UI, page widgets, and the app shell. Components receive data via props/hooks — no direct AWS SDK access.

## Key Files
- `charts/` — recharts + custom SVG charts (TimeSeries, Sankey, Heatmap, Treemap, Icicle, Pareto, Gauge, StreamGraph, RegionArcMap, …) and `ChartTooltip.tsx`; `RateScatter` (traffic against errors per GB) with `HoverTip`, the tooltip of charts that are not Recharts; `StatDelta` (stat tile) shows its status as a `StatusMark`, `compare` says what a change compares with, its grid takes `.ui-stat-row` so that the numbers of a row stand on one line, `detail` puts further figures next to the label
- `charts/ztd/` — the only place that imports `ztd-charts` (ADR-011): `ZtdProvider` (app theme and locale), `ZtdSparkline`, `AzHeatmap`, `ChangeBars` (the change per row, names that start the same show their end), `theme.ts`
- `topology/` — `map/` draws the namespace map (ADR-014): `TopologyMapView` (reactflow, only for zoom and pan), `MapCardNode`, `MapBoxNode`, `MapLinkEdge` with `link-path.ts` (a value label goes where it covers nothing), `MapToolbar` with `MapLegend`, `MapPanel` (`ProblemList`, `MapDetail`: beside the map from 1024px, a sheet below), `use-map-layout.ts` (cards keep their place while the page is open; a new one waits for a click), `labels.ts` (every name, number and state in words; where the map names clusters, a box that only a VPC monitor reports says that its cluster is not known). `AdjacencyMatrix` and `TopEdgesPanel` belong to the matrix; `ResourceIcon` is used by `HopPath`
- `system-map/` — the drawing of `/system` with its steps, segment list, page load and AI question panels (ADR-013; own `CLAUDE.md`)
- `chat/` — `ChatButton.tsx` (in the top bar), `FloatingChat.tsx` (the drawer), `ChatPanel.tsx`, `ChatMessages.tsx` (AI chatbot UI); `AnalyzeButton.tsx` (`topic`, filters of the page; `unavailable` turns it off with a reason) stands in the actions of every `PageHeader` and sends at once; `askInChat` (`lib/chat-launcher.ts`) opens the drawer with a question typed in, not sent. The drawer and the iframe window are resized by `ResizeHandle.tsx` and the enlarge button (`use-chat-size.ts`, remembered in `nfm-chat-size`); below `lg` the drawer stays a full-screen sheet. `save-chat.tsx` saves an answer or the whole chat as MD or HTML (`lib/chat-export.ts`)
- `layout/` — `AppShell.tsx` (no shell on `/login` and `/chat-popup`), `Sidebar.tsx` (folds to its icons, `lib/menu-state.ts`), `Topbar.tsx` (running version, which opens `/releases`, collection time and delay warning, chat button, refresh, language, theme), `MobileTabs.tsx`, `QuickJump.tsx` (Ctrl/Cmd+K dialog over `NAV_ITEMS` and `/api/search`), `nav.ts`, `DisplayButtons.tsx` (language and theme, for the top bar and the login page), `LogoutLink.tsx` (a plain `<a>`, because Next fetches a `<Link>` in advance; clears `sessionStorage`)
- `cards/`, `analytics/`, `monitors/` — page-level widgets; `cards/StatusMark.tsx` is the only way to show a status: a pill with icon for `warn` and `danger`, a plain word for `ok` and `unknown` (`StatusBadge` maps a health indicator to it)
- `analytics/TargetGroups.tsx` — one row per target with its signals, by cluster (`/anomalies`, `/alerts`); `ShowMore.tsx` — `ShowAll` for rankings, `useFirstRows` with `ShowMore` for long tables
- `analytics/AnomalyDetailPanel.tsx` — /anomalies row-select right slide-over (`role=dialog`/`aria-modal`, Escape/backdrop close, focus-on-open) with topology (`?focus=`) / network (`?ns=`) deep-link buttons
- `ClusterContext.tsx` (`ClusterProvider` in the root layout, `useClusters`: the collected clusters) and `analytics/ClusterSelect.tsx`, the one cluster control: it shows nothing with fewer than two clusters and keeps a chosen cluster that is not configured in the list with that remark (ADR-023)
- `PageHeader.tsx` — the top of a page: `{ page, title, actions? }`, one `h1` of 18px without an icon, the sentence of `PageIntro` below it, the actions on the right. `PageIntro.tsx` holds `PageKey` and writes `t(\`pageintro.${page}\`)` (`data-testid="page-intro"` + `data-page`)
- `ui/Controls.tsx` — shared controls (`Card` with the `.ui-card` look and `wrap`, `PrimaryButton`, `SecondaryButton`, …); `ui/TabList.tsx` — accessible tabs, arrow keys wrap around
- `InstallCard.tsx` (settings: install button, or the steps on iPhone and iPad; state from `lib/install-prompt.ts`) and `ServiceWorker.tsx` (registers `/sw.js` in production builds, not on `/login` and `/chat-popup`), ADR-015
- Root: `FlowTable.tsx`, `HopPath.tsx`, `Markdown.tsx`, `CodeBlock.tsx`, `SortableHeader.tsx`, `PageHeader.tsx`, `PageIntro.tsx`

## Rules
- Text roles, sizes, cards and status marks follow `docs/reference/ui.md`; `app/src/lib/ui-rules.test.ts` fails on old classes (`text-ink/60`, `text-[11px]`, `uppercase`, `shadow`) and on Tailwind palette colors (`text-red-600`), without exceptions.
- Dates and numbers only via `app/src/lib/format.ts`, with `lang` or `t` from `useLanguage()`.
- Colors only via `app/src/lib/chart-tokens.ts` (`TOKENS`, series palettes) — never hardcode hex.
- Per the `chart-tokens.ts` header: pastel palette is not fully CVD-safe/contrast-safe, so ALWAYS dual-encode (legend + tooltip/value labels/side table).
- All visible strings through `t()` (`app/src/lib/i18n`), added to both `ko.json` and `en.json`.
- Tests co-located (`*.test.tsx`); chart tests split into `charts-recharts.test.tsx` / `charts-custom.test.tsx`.

## Sortable tables
- Click-to-sort data tables use a shared primitive: `app/src/lib/use-sortable.ts` (`useSortableRows<T>` hook +
  `compareBy` comparator, type-aware string/number/boolean, null/undefined always sort LAST regardless of
  direction) + `SortableHeader.tsx` (renders the `<th>` with `aria-sort` + a lucide ArrowUp/ArrowDown shown only
  on the active column; testid `sort-header-<columnKey>`).
- Columns declare `{ key, type, accessor }` where `accessor` reads the RAW field (e.g. `f.value`), never a
  formatted display string (`formatMetricValue`, translated labels, etc) — sorting must reflect the true value.
- `FlowTable.tsx` is the reference consumer (`FLOW_COLUMNS`); it preserves default value-desc first render, CSV
  export of the `sorted` view, and the mobile card list rendering `sorted`.

## Sortable ranked lists
- `analytics/Toplist.tsx` has an opt-in `sortable` prop (off by default; the
  output is then the plain list). When on it reuses `useSortableRows` and renders a compact `<ul>`-friendly header toggle
  (`ToplistSortButton`, `aria-pressed`/`aria-label` in place of the table-only `aria-sort`), sorting the RAW
  `label`/`value` fields and keeping the caller's incoming value-desc order until first click.
- Enabled on the full ranked lists;
  compact teasers stay fixed top-N (leave `sortable` off).
