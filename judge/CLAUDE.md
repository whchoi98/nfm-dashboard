# judge — Incidents Lambda

## Role
The Lambda `nfm-incidents-judge` (stack `NfmDash-Incidents`, ADR-021), started every minute by EventBridge Scheduler. It judges each new collection with the rules of the operations home, stores incidents in the table `nfm-incidents` and sends messages to the topic `nfm-incidents`. The rules, texts and the table live in `app/src/lib/incidents/`, so that the pages, the API and this Lambda can never disagree; here is only the order of one run.

## Key Files
- `src/run.ts` — `run(deps)`: what waits is sent first; then a new collection is judged, the health of the monitors every five minutes, the summary at 09:00 Korean time; every change is stored before anybody hears of it; the last line has the two metrics. A message waits at most 25 s for the first analysis of the model and SNS has 15 s to take it. One that SNS refuses for its content (`InvalidParameter…`) lets the next ones pass and is given up after 24 h; any other error holds all of them back. `whole`: how many collections in a row had no failed query (`ALL_CATEGORIES`, `EXTENDED_CATEGORY_EVERY` of the collector)
- `src/handler.ts` — the Lambda entry with the real clients (env: `TOPIC_ARN`, `SENDING` = `on`, `APP_URL`, `MONITORS` (must be the list of the pods, since names of incidents carry `@<cluster>` from two clusters on, ADR-023), `TABLE_FLOWS`, `TABLE_META`, `TABLE_INCIDENTS`)
- `src/replay.ts` — `npm -w judge run replay -- --days 6.75 --out <file>`: runs `run` over the past days without writing anything and counts the messages. Do this before a rule changes: more than 5 messages a day, or 10 on one day, is too many. Names go only to `--out`, which stays out of the repository
- `src/memory-store.ts` — the table in memory, for the tests and the replay

## Rules
- Build: `npm -w judge run build` (esbuild → `dist/handler.mjs`). ALWAYS build before deploying `NfmDash-Incidents`.
- Test: `npm -w judge run test`; types: `npx tsc --noEmit -p judge`.
- The function must never run twice at the same time (reserved concurrency 1): two runs would send the same message. The table refuses the second one only when it writes.
- The metrics come from the log (embedded metric format) and only from a run that worked. A failing run must stay without them, because the alarm goes off when they are missing.
- Imports from the app: only modules without React and without `@/` paths; `handler.test.ts` checks what the bundle contains.
