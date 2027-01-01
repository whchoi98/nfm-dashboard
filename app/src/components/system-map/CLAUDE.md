# app/src/components/system-map — System map (`/system`)

## Role
Draws the system map and says the same in words. Structure and state are not decided here: `lib/system-map/map.ts` has the nodes, lines, flows and steps with their coordinates, and `lib/system-map/state.ts` turns answers and events into a `MapView`. A new service or step is a change to these two files and the translations; a service also needs its icon in `icons.ts`, its place in `ROLE_GROUPS` of `map.ts` and its text `system.role.<id>`. The icon is the name of its file in `public/aws-icons/` for an AWS service, a lucide icon for anything else (browser, NFM agent, Decider).

## Key Files
- `SystemMap.tsx` — the SVG (`role="img"` with a summary sentence). `step` brings out one step and dims the rest; `null` shows the whole flow alike.
- `StepStrip.tsx` — the steps as buttons (arrow keys stop at the ends) and the playback, one step every 2.6 s. Its key is the flow and the request, so that a new one ends the playback.
- `StepDetail.tsx` — text, values, source and time of the selected step.
- `RoleList.tsx` — what each part is for, by group, at the end of the page and the same for every flow. The texts name no value that the drawing shows; a changed interval, retention or number of pods has to be changed there too.
- `icons.ts` — the icon of each part, for the drawing and the list of roles.
- `SegmentTable.tsx` — every part with its state in words, the text version of the drawing.
- `TracePanel.tsx` — sends one page load to `/api/system/trace`, measures it from the click to the parsed body and gives up after 30 s.
- `AskPanel.tsx` — sends one of three prepared questions to `/api/ai`, without a hint so that the Decider is asked, and records its events. What follows `done` or `error` is ignored, Stop ends a running question without a failure, and 45 s without an event end it as cut off (the server sends a keepalive every 15 s). `AskLog` lists the events with their times and shows total time (from the click), model and tools. The text of the answer is not shown, and nothing is written to the chat history.
- `CycleBars.tsx` — the last collections with time and succeeded/started queries. More than `STALE_SECONDS` between two starts is shown as a gap with its length, and the date is above the first bar and wherever it changes.
- `segment.tsx` — words and labels shared by the files above. `breakable` lets a long tool name break after its underscores.

## Rules
- The AWS icons are the official files, unchanged: no recoloring, no inlining (their gradient ids would clash). `NOTICE.txt` beside them has the terms. A dimmed part gets a lower opacity.
- A state is never color alone: `delayed` and `failed` have a `STATUS` fill and a warning icon on the upper right corner, beside the icon of the part, which stays; `unknown` has a dashed border and its word, `active` a thick border. Text on a `STATUS` color is ink in both themes.
- Only the lines of the selected step or of what is under way move. The movement is `.system-line-moving` in `app/globals.css` and is off with `prefers-reduced-motion`; add no other animation.
- Lines point in request direction. The steps with `backwards` in `map.ts` (`respond` and `answer`) run the other way.
- A failed read and a cache are told apart: the record, the flows and CloudWatch are timed one by one, "cache used" is said only of what was cached, and DynamoDB shows the slowest of its reads. A tool call that the gateway did not deliver fails the gateway and leaves the tool "Not available".
- The Decider is `unused` with "Not configured" when no `DECIDER_URL` is set and `failed` when it gave no answer in time, answered with an error or is on hold; the map has no other way to know it, so before a question it is "Not measured yet". The `figures` step marks only the services named in `sources` of the event; without figures DynamoDB and CloudWatch are "Not available".
- A button that starts a request stays focusable while it runs (`busy` of `PrimaryButton`: `aria-disabled`, no action). When Stop goes away, the focus moves to the send button.
- `usePolling` keeps old data after a failure. With `maxAgeMs` (here two intervals, 120 s) an old answer is a failure as well, a hanging poll is given up when the next one is due, and becoming visible polls at once. The page passes `failed` to `collectState` and hides the read time and the bars, so that no old value looks current.
- The page holds the result of the page load and the events of the question, the panels hold the requests. The page hides a panel while another flow is shown and never unmounts it, because unmounting aborts its request.
- The drawing is at least 1090 px wide from `lg` up (values of 11 px) and has its full 1188 px below. Where its box is narrower, in windows below about 1400 px, only the box scrolls; the page itself must not overflow at 390 px. It scrolls to the first part of the selected or active step that has a value.
- `README.md` shows this map as images (`docs/images/system-map/`, both languages and themes, flow `collect`): take them again when a node or line in `map.ts` changes.
- Labels and values have to fit their node: `lib/system-map/map.test.ts` measures every `system.node.*`, `system.v.*` and `system.state.*` text in both languages.
