# Alerts and Incident History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Operators hear about a new network problem without opening the dashboard, know from the message where it is and what to check first, see who looks after it, and find past problems with start, end and notes.

**Architecture:** Pure rules in `app/src/lib/incidents/` turn the list of the operations home ("needs attention now") into incidents, timeline events and messages. A new Lambda (`judge/`, stack `NfmDash-Incidents`) runs them once per collection, writes the DynamoDB table `nfm-incidents` and publishes to the SNS topic `nfm-incidents`. The dashboard reads that table (`/incidents`, home, `/system`) and writes only owners, notes and known problems.

**Tech Stack:** TypeScript, AWS SDK v3 (DynamoDB, SNS, CloudWatch, Bedrock Converse), esbuild, CDK v2 (2.261), Next.js 16, React 19, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-31-alerts-and-incidents-design.md` (approved 2026-12-31). Section 11 (deployment) is not part of this plan: every step of it needs its own approval.

## Global Constraints

- Judged is what the home shows: `attentionItems` over the last 12 five-minute buckets against the 12 before, `DEFAULT_RETRANS_RATE`, `DEFAULT_TIMEOUT_RATE`, `DEFAULT_SIGMA`. Personal thresholds never apply.
- Values: 3 buckets with events, 30 minutes to "stopped", 24 hours to "ended", factor 3 and 1 hour for "worse", 20 messages a day (Korean day), summary at 09:00 Korean time, known problems up to 30 days, notes up to 1,000 characters, 400 days of retention.
- The collector, `NfmDash-Data` and `NfmDash-App` do not change. Table and topic are named `nfm-incidents`.
- The Lambda never writes `people`; the dashboard never writes `info` or `STATE`, and has no delete permission.
- Sending is off unless the stack is deployed with `-c incidentSending=on`. While it is off, messages are recorded as held with the reason `off`.
- APIs return keys and values. All texts through `t()` in ko and en, without middle dots, dashes, arrows or emoji; numbers and dates only from `lib/format.ts`. Messages are Korean plain text from the same translation files, subject under 100 characters without line breaks.
- No account id in messages, prompts, files or logs. An IP address only where a target has no name.
- No push, no deployment, no change in AWS. Reading live data for checks is allowed.

## Decisions

1. **Two readings of the spec against the first simulation.** A `warn` of a member brings a stopped incident back (the state table says "critical or warn"), and a target continues the incident of its main peer even when that peer is not critical now. The simulation did neither. The replay of Task 6 decides whether the numbers still hold (at most 5 a day on average, 10 on one day).
2. **`worse` is judged per kind** (events per GB), because the message names one value. A jump inside the hour after a message is told when the hour is over, if it still holds.
3. **Ids are computed**, not random: UTC start `yyyymmdd-hhmm` plus four base-36 characters of a hash of start and first target. A run that was cut off writes the same keys again.
4. **One counter guards the state.** `STATE` carries `rev`; every write of the Lambda has the condition that `rev` is unchanged. This also covers the two kinds of judging (collection, NHI) and the outbox. The time a problem has been absent is kept in `STATE`, so that a stopped incident costs no write every five minutes.
5. **"반복" stays the count within 7 days.** How often one incident stopped and came back is called "다시 시작" (restarts) in list and panel.
6. **The outbox is a list in `STATE`** (references to event rows), so nothing has to be searched for messages that wait.
7. **The two health metrics are written as log lines** (embedded metric format): no extra permission. They are written at the end of a run that worked, so that a judge that fails looks like a missing metric and raises the alarm.
8. **A Slack channel needs no code later:** `MessageStructure: json` carries the text (`default`, `email`) and the custom notification of Amazon Q Developer (`https`).
9. **The list shows incidents whose time overlaps the period**, not only those that started in it.
10. Held incidents without a message never cause an automatic AI analysis.

## Review Focus

1. The first run on an empty table and the first run after sending was switched on: no flood, old problems appear only in the summary. (Task 2)
2. The judge was down for hours, or collections are missing: nothing ends, no "missing" flood when collection returns. (Task 2)
3. SNS or Bedrock fail or hang: the incident is stored, the message goes out one minute later, once. (Task 5)
4. A person takes an incident or writes a note while the judge writes the same incident: neither is lost. (Task 4, separate rows)
5. A link in a message opened without a session, on a phone, with the automatic retry of the login: it ends at the incident, and a forged `next` never leaves the site. (Task 7)
6. An incident whose flows are gone after 7 days still shows its figures; one that no longer exists says so. (Task 8)

## Files

```
app/src/lib/incidents/types.ts      types and values (client-safe)
app/src/lib/incidents/observe.ts    flows to observations and figures (pure)
app/src/lib/incidents/rules.ts      observations to incidents and events (pure)
app/src/lib/incidents/delivery.ts   which events become a message, limits, summary time (pure)
app/src/lib/incidents/text.ts       texts of messages, list and timeline (pure)
app/src/lib/incidents/analysis.ts   prompt, answer and parsing of the first analysis (server)
app/src/lib/incidents/store.ts      the table (server)
app/src/lib/incidents/by-target.ts  incident of an item of the home (client-safe)
judge/                              workspace: src/run.ts (one run), src/handler.ts, src/replay.ts
infra/lib/incidents-stack.ts        table, topic, Lambda, schedule, alarms
app/src/app/api/incidents/          route.ts, [id]/route.ts
app/src/app/incidents/              page.tsx, IncidentPanel.tsx, IncidentActions.tsx, Timeline.tsx
app/src/lib/return-path.ts          safe path after the login
```

## Shared types (`types.ts`)

```ts
export type RateKind = 'retrans' | 'timeout';
export type IncidentKind = RateKind | 'spike' | 'missing' | 'nhi';
export type IncidentState = 'active' | 'stopped' | 'ended';
/** Why nothing was sent. */
export type HeldReason = 'short' | 'spike' | 'known' | 'before' | 'off' | 'limit';
export interface Rate { value: number; bar: number }                    // events per GB
export interface TargetRef { key: string; name: string; kind: EntityRefKind | 'monitor'; namespace: string | null }
export interface IncidentTarget extends TargetRef { since: string; fresh: boolean; told: boolean }
export interface HourSums { retrans: number; timeouts: number; bytes: number; buckets: number }
export interface FigureEnd { name: string; az: string | null; node: string | null; vpc: string | null }
export interface FigureConnection { a: FigureEnd; b: FigureEnd; port: number | null; category: DestCategory;
  cluster: string | null; retrans: number; timeouts: number; bytes: number }
/** Other connections than those of the targets, on the same node or between the same two AZs. */
export interface FigureOthers { place: string; connections: number; withEvents: number; events: number; bytes: number }
export interface IncidentFigures { at: string; targets: { key: string; name: string; rates: Partial<Record<RateKind, Rate>>;
    now: HourSums; before: HourSums | null }[];
  connections: FigureConnection[]; nodes: FigureOthers[]; azs: FigureOthers[] }
export interface Incident { id: string; scope: 'flows' | 'health'; state: IncidentState; outcome: 'quiet' | 'notReturned' | null;
  start: string; last: string; endedAt: string | null; targets: IncidentTarget[]; kinds: IncidentKind[]; toldKinds: IncidentKind[];
  peaks: Partial<Record<RateKind, number>>; restarts: number; nth: number; noTraffic: boolean; clusters: string[]; vpcs: string[];
  told: boolean; messageAt: string | null; sentAt: string | null; held: HeldReason | null;
  figures: IncidentFigures | null; analysis: { ko: string; en: string; at: string } | null }
export type EventKind = 'start' | 'raised' | 'target' | 'kind' | 'worse' | 'stop' | 'restart' | 'end'
  | 'take' | 'release' | 'note' | 'known' | 'unknown';
export interface IncidentEvent { incident: string; at: string; kind: EventKind; targets?: string[]; kinds?: IncidentKind[];
  worse?: { kind: RateKind; value: number; before: number }; by?: string; text?: string; until?: string;
  delivery?: 'pending' | 'sent' | 'held'; held?: HeldReason; sentAt?: string }
export interface Known { target: string; kind: IncidentKind; until: string; by: string }
export interface JudgeState { rev: number; cycleTs: string | null; healthAt: string | null;
  open: { id: string; absent: number; gone: Record<string, string> }[];
  targets: Record<string, { seen: string; incidents: string[] }>;       // of the last 7 days
  sendingSince: string | null; day: { date: string; messages: number; more: boolean }; summaryDay: string | null;
  outbox: Outbox[]; lastMessageAt: string | null }
export type Outbox = { kind: 'events'; at: string; refs: { id: string; at: string; event: EventKind }[] } | { kind: 'more' | 'summary'; at: string };
```

---

### Task 1: What one judgement sees (`observe.ts`)

**Produces:** `observe(pair: { current: FlowEdge[]; prior: FlowEdge[] }, at: string, clusterOf: (monitor: string) => string | null): Seen` with
`Seen = { observations: Observation[]; bytes(key: string): number; figures(keys: string[]): IncidentFigures; observed: boolean; compared: boolean }` and
`Observation = TargetRef & { severity: 'critical' | 'warn'; kinds: IncidentKind[]; rates: Partial<Record<RateKind, Rate>>; buckets: number; first: string; last: string; peer: string | null; clusters: string[]; vpcs: string[] }`.
`refsByLabel` of `attention.ts` is exported, so that a flow and an item of the list name an entity the same way.

- `kinds` holds only what is critical (`composite` counts as `retrans`) plus `missing`; `[]` for a plain `warn`.
- `first`/`last`: first and last bucket with a retransmission or timeout of the target; without events the first and last bucket in which it moved bytes, for a missing service those of the hour before.
- `peer`: the other end with the most events; none for a tie with nobody, never the target itself.
- Not compared: `attentionItems(current, [], …)`, as in `/api/attention`.
- `figures`: at most 5 connections by events, then by bytes; `nodes` and `azs` count only connections that do not touch a target, for the nodes and AZ pairs of the 5 connections, at most 3 each.

Tests (`observe.test.ts`, flows from a small builder): events in 2 of 12 buckets give `buckets: 2` and those two as `first`/`last`; a warn item has `kinds: []`; composite and retrans give one kind; both ends of one connection name each other as `peer`; a missing service has the last bucket of its traffic; `figures` lists 5 of 7 connections and counts the healthy connections of the same node; a target with the label of a service and a pod has one key.

- [ ] failing tests, implementation, `npx -w app vitest run src/lib/incidents`, commit

### Task 2: The rules (`rules.ts`)

**Consumes:** `Observation`, `Seen`. **Produces:**

```ts
export const FIRST_STATE: JudgeState;
export interface Step { state: JudgeState; incidents: Incident[]; events: IncidentEvent[] } // incidents: only the changed ones
export function judgeFlows(state: JudgeState, open: Incident[], input: { at: string; cycleTs: string; complete: boolean } & Seen): Step;
export function judgeHealth(state: JudgeState, open: Incident[], input: { at: string; monitors: { name: string; degraded: boolean; cluster: string | null }[] }): Step;
export const incidentId: (start: string, firstTarget: string) => string;
```

Events carry `delivery: 'pending'` when the rules want a message; Task 3 decides whether it is sent. One pass per judgement:

1. Not observed or not compared: only `cycleTs` moves on.
2. Raised observations: `kinds` not empty; without `spike` and `missing` when `!complete`. Groups: connected over `peer`.
3. For each target of a group: its own open incident, else that of its peer, else the oldest of the group, else one new incident for all such targets of the group.
4. An observation qualifies for a message with a rate kind and at least 3 buckets, or with `missing` or `nhi`. First qualification of the incident: `start` (or `raised` when it was only recorded) is pending and `figures` are taken again. Later: `kind` for a kind that was not told, `target` for a target that was in no incident for 24 hours when it joined, `worse` per kind at 3 times the peak and 1 hour after `messageAt`. Not in the same step as `start` or `raised`.
5. Members on the list (critical or warn) and missing services without traffic hold the incident: `absent = 0`, `active`, `restart` event and `restarts + 1` if it was stopped. Otherwise, only when `complete`, `absent += min(5, minutes since the last judgement)`; 30 gives `stopped`, 1,440 gives `ended`/`quiet`. A missing service that is gone for 24 hours stops holding; an incident without another holder then ends as `notReturned`.
6. `noTraffic`: no target moved bytes in the last hour. `nth`: 1 plus the incidents of the last 7 days with one of the targets.

Tests (`rules.test.ts`), one `describe` per rule of section 5 of the spec: both ends are one incident; A-B open, B-C raised: C joins with `target`; two separate incidents stay two when they get connected; 2 buckets only recorded with `held: 'short'`, then 3 buckets gives `raised`; spike only gives `held: 'spike'`; warn records nothing but holds and brings back; stop after 30 minutes, restart in the same incident, end after 24 hours, then a new one with `nth: 2`; `noTraffic` while bytes are 0 and never `ended` as solved; missing service holds after it left the list, ends as `notReturned` after 24 hours, stops 30 minutes after traffic is back; a failed query adds no absent time and judges no spike or missing service, but starts a rate incident; a gap of 3 hours adds at most 5 minutes; not compared changes nothing; `worse` at 3 times and only after an hour, told late if it holds; NHI judged without flows, no change for monitors that were not read; judging the same input twice gives the same ids; the input objects are not changed.

- [ ] failing tests, implementation, run, commit

### Task 3: From events to messages (`delivery.ts`, `text.ts`)

**Produces:**

```ts
export interface Policy { sending: boolean; now: string; known: Known[] }
export function deliver(step: Step, policy: Policy): Step;        // pending or held, day limit, outbox, sendingSince
export function summaryDue(state: JudgeState, now: string): string | null; // the Korean day, between 09:00 and 09:59, once
export function incidentName(inc: Pick<Incident, 'targets'>): string;
export function kindsText(t: T, kinds: IncidentKind[]): string;
export function eventText(t: T, e: IncidentEvent, inc: Pick<Incident, 'targets'>): string;
export function eventsMessage(t: T, parts: { incident: Incident; events: IncidentEvent[] }[], appUrl: string): Message;
export function moreMessage(t: T, appUrl: string): Message;
export function summaryMessage(t: T, input: { basis: string; incidents: (Incident & { owner: string | null })[]; known: Known[]; now: string; appUrl: string }): Message | null;
export interface Message { subject: string; body: string }
export function snsPayload(m: Message): string;                   // default, email, https (Amazon Q Developer)
```

- Order of the reasons: `off`, `before` (incident started before `sendingSince`; only for `start` and `raised`), `known` (every target and kind that caused the event is known and not over), `limit`.
- The day counts messages, not events. Message 21 is `more`, once; everything after it is held as `limit`.
- The body follows the example of the spec: sentence with value and bar, start, last hour, place, repetition, analysis, link. Several incidents in one message: the most severe first, separated by a blank line, subject with "외 n건".
- The summary lists told incidents that are not known: active, stopped or ended within 24 hours, with "담당자 없음" and "트래픽 없음"; then the number of known problems and of incidents that were only recorded in the last 24 hours.

Tests: every reason and its order; a known kind holds, a second kind of the same target is sent; 20 messages, then one `more`, then nothing until the next Korean day; switching sending on sets `sendingSince` and off clears it; the summary once a day and not at 10:00, `null` when there is nothing; the exact body of the example of the spec; subject under 100 characters with a name of 253 characters, no line break; no account id and no IP for a named target; `snsPayload` parses and its `https` part has `version: '1.0'`, `source: 'custom'`.

- [ ] check the custom notification schema and the SNS key for HTTPS endpoints in the AWS documentation
- [ ] failing tests, texts in both languages, implementation, run with `i18n`, commit

### Task 4: The table (`store.ts`)

**Produces:** `readJudge(): Promise<{ state: JudgeState; open: Incident[]; known: Known[] }>`, `commit(prev: JudgeState, step: Step): Promise<void>` (throws `ConflictError`), `setAnalysis(id, analysis)`, `readEvents(refs)`, `delivered(prev, index, sentAt): Promise<JudgeState>`, `listIncidents({ from, to, open }): Promise<IncidentRow[]>`, `getIncident(id): Promise<IncidentDetail | null>`, `act(id, action: IncidentAction, by: string, now: string): Promise<void>`, `judgeStatus(): Promise<JudgeStatus>`.
`IncidentRow = Omit<Incident, 'figures' | 'analysis'> & { owner: string | null }`; `IncidentDetail = { incident: Incident; owner: string | null; events: IncidentEvent[]; known: Known[] }`; `IncidentAction = { action: 'take' | 'release' } | { action: 'note'; text: string } | { action: 'known'; until: string } | { action: 'unknown' }`; `JudgeStatus = { cycleTs: string | null; sending: boolean; waitingSince: string | null; lastMessageAt: string | null }`.

- Table name from `TABLE_INCIDENTS`, default `nfm-incidents`. Keys as in section 7 of the spec, index `byMonth` (`month`, `start`), `ttl` in seconds.
- `commit`: one transaction with `STATE` (condition on `rev`) and all rows; above 100 rows the others go first in groups and `STATE` with the rest last.
- `delivered`: marks the event rows, `sentAt` of the incidents and removes the entry of the outbox in one transaction.
- `setAnalysis` and `delivered` update single attributes, so that they never write an old copy of an incident.
- `take`: condition that nobody else owns it is not set: the last one wins, and the timeline shows both. `act` on an unknown id throws `NotFoundError`.

Tests with `aws-sdk-client-mock`: keys, condition and `ttl` of a commit; 130 rows in groups with `STATE` last; a failed condition becomes `ConflictError`; pages of `Query` and unprocessed keys of `BatchGet` are followed; the period includes an incident that began before it and is still open; `known` writes one row per target and kind and at most 30 days; `unknown` sets the end to now; nothing in the module sends a delete command.

- [ ] failing tests, implementation, run, commit

### Task 5: First analysis and the run (`analysis.ts`, `judge/`)

**Produces:** `analyze(incident: Incident, signal: AbortSignal): Promise<{ ko: string; en: string } | null>`, `figuresPrompt(figures): string`, `foreignNumbers(text: string, prompt: string): string[]` (numbers of an answer that the figures do not contain, for the check); `run(deps: Deps): Promise<RunResult>` in `judge/src/run.ts`, `handler` in `judge/src/handler.ts`; `getHealthIndicators(): Promise<Record<string, number>>` in `cw-metrics.ts` (only `HealthIndicator`, latest value of the last 15 minutes).

- Prompt: figures as text with the formatters of the dashboard, `answerStyle` rules, two to three sentences per language, what the figures show and what to check first, no value that is not there. Answer as `<ko>…</ko><en>…</en>`; anything else is no analysis. No tools, effort `low`, no sampling parameters, usage as `ai_usage` with source `incident`.
- One run: read state; send what waits; new `cycleTs`: judge, deliver, commit; NHI when `healthAt` is 5 minutes old; summary; analysis for at most 5 pending `start`/`raised` at the same time within 25 seconds in all; send; metrics `MinutesSinceCompleteCollection`, `MinutesOldestWaitingMessage` (namespace `NfmDashboard`) as the last line.
- A message that waits for more than 2 minutes goes out without an analysis.
- The buckets are those of the collection (`recentBuckets(24, cycleTs)`), read with `queryFlowsByBucket`, not those of the clock.
- Workspace `judge`: `type: module`, scripts `test`, `build` (`dist/handler.mjs`, `--external:@aws-sdk/*`), own `tsconfig.json` and `CLAUDE.md`; `judge/package.json` in `app/Dockerfile`; `.gitignore` covers `judge/dist`.

Tests: same cycle twice does nothing the second time; SNS fails: the outbox stays and the next run sends once; Bedrock hangs: message without analysis within 25 seconds (fake timers); commit conflict: no message; CloudWatch fails: flows are judged, NHI untouched, metrics written; a run that throws writes no metric; order of the steps; the built file has no import but `node:` and `@aws-sdk/`.

- [ ] failing tests, implementation, build, commit

### Task 6: Replay on live data (`judge/src/replay.ts`)

`npm -w judge run replay -- --days 6.75 --out <file>`: six child processes read and observe the past, one pass applies the real rules with sending on, then prints messages a day by kind, the most on one day, incidents a day, restarts a day, open at the end. Names go only to `--out`.

- [ ] run it, compare with section 3 of the spec (2.6 a day, at most 4 on one day), write the result and the date into section 3 of the spec
- [ ] more than 5 a day or 10 on one day: stop and correct the rules first
- [ ] commit

### Task 7: API and return after the login

**Produces:** `GET /api/incidents?state=&from=&to=&namespace=` gives `{ items: IncidentRow[]; judge: JudgeStatus }` (`state`: `active`, `stopped`, `ended` or `open`; default period 7 days, at most 400); `GET /api/incidents/<id>` gives `IncidentDetail` or 404; `PATCH` gives the new `IncidentDetail`; `returnPath(value: string | null): string` in `lib/return-path.ts`.

- `PATCH`: 415 without `application/json`, 403 when `Origin` is not that of `APP_URL` (without `APP_URL`: of the request), 401 without a valid token, 400 for an unknown action, an empty or too long note, a date in the past or more than 30 days ahead. `by` is the part of the email before `@`; with `AUTH_DISABLED=1` it is `local`.
- Middleware sends to `/login?next=<path and query>`, not for `/`. `/login` hands `next` to `/api/auth/login`, which stores it in the cookie `nfm_next` (transient); the callback uses and clears it; the automatic retry keeps it.
- `returnPath`: starts with one `/`, no `//`, no backslash, no control character, not `/api/`, not `/login`, at most 512 characters, and `new URL(value, base).origin` equals the base; else `/`.

Tests: each status above; a forged `next` (`//evil`, `/\evil`, `https://evil`, `/%5Cevil` stays on the site, `/login?next=/login`); login, callback, retry with `next`; the existing tests of both routes unchanged.

- [ ] failing tests, implementation, run, commit

### Task 8: The page `/incidents`

Header with title, sentence and "AI analysis" (`PAGE_TOPICS.incidents: 'attention'`); filters state with counts, period (24 hours, 7, 30, 90 days), namespace, "only sent"; sortable table state, targets, problem, start, last, restarts, owner; panel on `?id=` as in section 6 of the spec. Menu entry after alerts (`nav.incidents`, icon `ClipboardList`).

- `active` first, then by `last`. The mark of the state is `StatusMark` with a word; "트래픽 없음" as text next to it.
- The panel reads `/api/incidents/<id>`; unknown id: a sentence and a way back to the list. Escape and the back button close it and the focus returns to the row.
- Timeline: `stop` and `restart` of one Korean day are one line with the number of each. Notes are plain text, never HTML.
- Actions: take, release, note (counter, 1,000), known (date, default 7 days ahead, at most 30), withdraw; the button waits for the answer, an error stays visible, the answer replaces the data of the panel and the list is read again.
- Without the table or permission: "이상 이력을 읽지 못했습니다", never an empty list.

Tests: rows, filters, order, counts; held reasons; panel by URL; actions send the right body and show an error; collapsed timeline; a note with `<b>` is text; both languages.

- [ ] failing tests, implementation, `ui-rules`, `text-style`, `page-analysis` tests, commit

### Task 9: Home, settings, system map

- Home: `AttentionRow` shows since when and the owner with a link to the incident (`incidentByTarget(rows): Map<string, IncidentRow>`). A failed request shows nothing and changes nothing else.
- Settings: under the thresholds, that messages use the default ones.
- `/system`: nodes `judge` (Lambda icon) and `sns` (SNS icon) in a seventh row, edges `scheduler-judge`, `dynamodb-judge`, `judge-sns`; steps `judge` and `notify` of the flow `collect`; `SystemPayload.judge: JudgeStatus | null`. Judging is late when `cycleTs` of the judge is more than 15 minutes behind the collection; a message that waits for more than 10 minutes is late; sending off is `unused` with the text "꺼짐"; unreadable is unknown.

Tests: `map.test.ts` with 24 nodes and 25 edges and no crossing; `state.test.ts` for each state; home row with and without incident.

- [ ] failing tests, implementation, run, commit

### Task 10: Stack and pod role

`NfmDash-Incidents`: table (on demand, PITR, `RETAIN`, TTL `ttl`, index `byMonth`), topic, Lambda `nfm-incidents-judge` (Node 22, ARM, 512 MB, 60 s, reserved concurrency 1, no retries, log group kept 30 days), Scheduler `rate(1 minute)` without retries, alarms `nfm-incidents-collection` (over 20 or missing, `BREACHING`) and `nfm-incidents-messages` (over 10) to `nfm-dashboard-alarms`. Role: `GetItem`, `Query` on the two tables; `GetItem`, `BatchGetItem`, `Query`, `PutItem`, `UpdateItem` on the new one; `Publish` on one topic; `InvokeModel` on the two models; `GetMetricData`, `ListMetrics`. Pod role: `GetItem`, `BatchGetItem`, `Query`, `PutItem`, `UpdateItem` on `nfm-incidents` and its index.

Tests: names, permissions exactly, no delete anywhere, sending off by default and on by context, alarms; the ECS role has no statement for the table; all other stacks' templates unchanged (`cdk synth` before and after).

- [ ] failing tests, implementation, `infra` suite, `cdk synth`, commit

### Task 11: Documents

`ADR-021-incident-judge.md`, `docs/runbooks/incidents.md` (switch on and off, add an address, stop, read the log, known problems), `docs/architecture.md`, `docs/reference/{api,data,iac,infrastructure,security,agent-llm,frontend}.md`, `CLAUDE.md` of root, `app/src/lib`, `app/src/app/api`, `infra`, new `judge/CLAUDE.md`, `CHANGELOG.md` `[Unreleased]` in both languages, status and measurements in the spec.

- [ ] commit

### Task 12: Check on live data

- [ ] full suites: app (five shards), collector, judge, infra; `tsc` of app and judge
- [ ] a local table (DynamoDB Local in a container bound to 127.0.0.1) filled by real runs of the judge on live flows with sending off; the image of the app on that table; screenshots ko and en, light and dark, 390 px
- [ ] the open incidents equal the critical items of `/api/attention` at the same time
- [ ] ten past incidents analysed; `foreignNumbers` is empty or every hit explained
- [ ] one fresh reviewer of the whole change; findings fixed
- [ ] image built and scanned
