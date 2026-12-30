# app/src/components/system-map — System map (`/system`)

## Role
Draws the system map and says the same in words. Structure and state are not decided here: `lib/system-map/map.ts` has the nodes, lines, flows and steps with their coordinates, and `lib/system-map/state.ts` turns answers and events into a `MapView`. A new service or step is a change to `map.ts` and the translations.

## Key Files
- `SystemMap.tsx` — the SVG (`role="img"` with a summary sentence). `step` brings out one step and dims the rest; `null` shows the whole flow alike.
- `StepStrip.tsx` — the steps as buttons (arrow keys stop at the ends) and the playback, one step every 2.6 s. Use it with `key={flow}`.
- `StepDetail.tsx` — text, values, source and time of the selected step.
- `SegmentTable.tsx` — every part with its state in words, the text version of the drawing.
- `CycleBars.tsx` — the last collections with time and succeeded/started queries.
- `segment.tsx` — words and labels shared by the files above.

## Rules
- A state is never color alone: `delayed` and `failed` have a `STATUS` fill and an icon, `unknown` has a dashed border and its word, `active` a thick border. Text on a `STATUS` color is ink in both themes.
- Only the lines of the selected step or of what is under way move. The movement is `.system-line-moving` in `app/globals.css` and is off with `prefers-reduced-motion`; add no other animation.
- Lines point in request direction. `respond` and `answer` run backwards (`BACKWARDS` in `SystemMap.tsx`).
- `usePolling` keeps old data after a failure. The page passes `failed` to `collectState` and hides the read time and the bars, so that no old value looks current.
- Below `lg` the drawing keeps its size and only its box scrolls; the page itself must not overflow at 390 px.
- Labels and values have to fit their node: `lib/system-map/map.test.ts` measures every `system.node.*`, `system.v.*` and `system.state.*` text in both languages.
