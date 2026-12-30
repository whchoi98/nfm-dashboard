# app/src/components/system-map — System map (`/system`)

## Role
Draws the system map and says the same in words. Structure and state are not decided here: `lib/system-map/map.ts` has the nodes, lines, flows and steps with their coordinates, and `lib/system-map/state.ts` turns answers and events into a `MapView`. A new service or step is a change to these two files and the translations; a service also needs its icon in `SystemMap.tsx`.

## Key Files
- `SystemMap.tsx` — the SVG (`role="img"` with a summary sentence). `step` brings out one step and dims the rest; `null` shows the whole flow alike.
- `StepStrip.tsx` — the steps as buttons (arrow keys stop at the ends) and the playback, one step every 2.6 s. Its key is the flow and the request, so that a new one ends the playback.
- `StepDetail.tsx` — text, values, source and time of the selected step.
- `SegmentTable.tsx` — every part with its state in words, the text version of the drawing.
- `TracePanel.tsx` — sends one page load to `/api/system/trace`, measures it from the click to the parsed body and gives up after 30 s.
- `AskPanel.tsx` — sends one of three prepared questions to `/api/ai` and records its events. What follows `done` or `error` is ignored, and Stop ends a running question without a failure. `AskLog` lists the events with their times and shows total time (from the click), model and tools. The text of the answer is not shown, and nothing is written to the chat history.
- `CycleBars.tsx` — the last collections with time and succeeded/started queries.
- `segment.tsx` — words and labels shared by the files above. `breakable` lets a long tool name break after its underscores.

## Rules
- A state is never color alone: `delayed` and `failed` have a `STATUS` fill and an icon, `unknown` has a dashed border and its word, `active` a thick border. Text on a `STATUS` color is ink in both themes.
- Only the lines of the selected step or of what is under way move. The movement is `.system-line-moving` in `app/globals.css` and is off with `prefers-reduced-motion`; add no other animation.
- Lines point in request direction. The steps with `backwards` in `map.ts` (`respond` and `answer`) run the other way.
- `usePolling` keeps old data after a failure. The page passes `failed` to `collectState` and hides the read time and the bars, so that no old value looks current.
- The page holds the result of the page load and the events of the question, the panels hold the requests. The page hides a panel while another flow is shown and never unmounts it, because unmounting aborts its request.
- The drawing is at least 1090 px wide from `lg` up (values of 11 px) and has its full 1188 px below. Where its box is narrower, in windows below about 1400 px, only the box scrolls; the page itself must not overflow at 390 px. It scrolls to the first part of the selected or active step that has a value.
- Labels and values have to fit their node: `lib/system-map/map.test.ts` measures every `system.node.*`, `system.v.*` and `system.state.*` text in both languages.
