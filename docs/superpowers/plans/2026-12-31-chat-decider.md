# Chat Decider (numbers first) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A question to the AI assistant shows the matching numbers of the dashboard first, then a short explanation. A Strands Decider picks the analysis when one is configured; without it, or when it is slow or unsure, the answer is made as it is today.

**Architecture:** `/api/ai` gets three steps in front of its agent loop: choose (fixed hint, else Decider), read the figures (the GET handlers of the pages, called in the process, so cache and values are those of the pages), pick the form of the answer. The figures are data (keys, units, raw values). One pure formatter turns them into the table on the screen, the table of the saved file and the text the model reads, so all three show the same characters.

**Tech Stack:** Next.js 16 route handlers, `@aws-sdk/client-bedrock-runtime` Converse (unchanged), React 19, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-chatbot-decider-design.md` sections 3, 4, 7, 8, 9 (steps 1 and 2), 10. Step 3 (GPU node, model, network policy) and any deployment are not part of this plan.

## Global Constraints

- No `DECIDER_URL`: a free question sends the same model request as before (same system prompt, `medium`, all tools). Suggested questions and "Ask AI" get numbers first all the same.
- Decider call: 1 s limit, confidence at least 0.6, three failures in a row pause it for 30 s. Logged: state, kind, confidence, time. Never the question.
- The Decider only picks names from a fixed list. No text of the question becomes a query condition: ranges are the five of the filter bar, namespaces and workloads are looked up in the known names.
- Existing request fields, SSE events and their field types stay. New: body `view`, `hint`, `detail`; events `decision`, `figures`; `status` stages `deciding`, `figures`; `done.form`.
- The conversation of one request only grows. `AFTER_TOOLS` stays after every tool result.
- APIs return keys and values. All texts through `t()` in ko and en, without middle dots, dashes, arrows, emoji. Numbers and dates only from `lib/format.ts`.
- A part of the system map that is not configured or did not answer never looks normal.
- `lib/analytics/attention.ts`, `lib/analytics/anomalies.ts`, `lib/topology-map/view.ts`, `app/alerts`, `app/reports` are changed on another branch: import only.

## Decisions

1. **Figures come from the route handlers**, not from new queries. A handler that does not answer 200, a period the pages do not have ("yesterday"), or an empty lens means no figures and today's way.
2. **Kinds with a fixed period** (attention: the last hour against the hour before; DNS and collection: the last collection) give no figures when the question names another range.
3. **Unsure about depth or resources means the careful side**: `medium`, tools offered. Unsure about the kind means today's way.
4. **"Analyze in detail"** sends the same question again as a new turn with `detail: true` and the kind of the first answer. The short answer stays in the conversation.
5. RTT per path is mostly not recorded by NFM. The latency kind then shows the RTT per monitor from CloudWatch and says that there is no value per path.
6. Links to the page open in a new tab, as links in answers do: closing the drawer would end the running answer.

## Review Focus

1. The follow-up request after an answer with figures: roles alternate, no figure text of an earlier turn is needed, reasoning blocks are never sent without their conversation. (Task 5)
2. Three failures, then 30 s without a call, then one call again; a user's Stop during the call is no failure. (Task 2)
3. A question that names a namespace which is also an ordinary word ("default threshold"): no filter. A date or "yesterday": no figures. (Task 1)
4. A drafted "Ask AI" question that the user edits before sending: the hint must not apply. (Task 6)
5. A stopped or failed answer that had figures but no text: the figures stay visible, and the next request carries no empty message. (Task 6)
6. The figures in the table equal the page for the same range and namespace. (Task 3, checked on live data in Task 9)

### Task 1: Scope of a question (`app/src/lib/chat/scope.ts`)

`readScope(question, view: ChatView, namespaces: string[]): Scope | null`, `mentionsNamespace(question)`; `Scope = { range, rangeNamed, namespace, category }`; null when the period or the namespaces cannot be served. Types in `lib/chat/types.ts`: `ANALYSIS_KINDS`, `AnalysisKind`, `ChatView`, `ChatHint`, `AnswerForm`, `Decision`, `Figures`, `parseView`, `parseHint`.
Tests: ranges in ko and en, rounding up (30 minutes to 1h, 2 hours to 3h), dates and "어제" to null, two different ranges to null, namespaces by neighbour word, by hyphen, two names to null.

### Task 2: Decider client (`app/src/lib/chat/decider.ts`)

`askDecider(question, signal): Promise<Decision>`; `Decision.state`: `answered | unsure | not_configured | timeout | error | paused`. `POST {DECIDER_URL}/v1/systemone` with `{ state, questions: { kind: choice, deep: noul, resources: noul } }`.
Tests against a real local HTTP server: normal, slow, wrong kind, low confidence, broken JSON, 500, down, pause and recovery, abort, log content.

### Task 3: Figures (`app/src/app/api/ai/figures.ts`)

`readFigures(kind, scope, { question, hint, view }): Promise<Figures | null>` calls the GET handlers. One builder per kind.
Tests with mocked `ddb`/`cw-metrics`: each kind gives the values that the handler gives for the page's query string; empty and failing sources give null; the cache key is the page's.

### Task 4: One text for the figures (`app/src/lib/chat/figure-text.ts`, `app/src/lib/i18n/translate.ts`)

`figureText(unit, value, t, lang)`, `figureTables(figures, t, lang)`, `figuresMarkdown(figures, t, lang)`. `translate.ts` takes the pure `t` out of `LanguageContext`. `signalText` moves from `app/home/signals.tsx` to `lib/analytics/signal-text.ts`.
Tests: every unit, ko and en; the Markdown survives `|` in names.

### Task 5: `/api/ai`

Order: `connecting` as before only when tools are prepared; `deciding` and `decision`; `figures` stage and event; then the loop with `effort` and tools of the form. `app/src/app/api/ai/prompt.ts` holds the system prompts.
Tests: no `DECIDER_URL` gives the old request byte for byte; hint; Decider answers; all fallbacks; `detail`; the conversation only grows; Stop during the Decider and the figures.

### Task 6: Chat window

`lib/use-sse.ts` (`onDecision`, `onFigures`, `done.form`), `lib/chat-launcher.ts` (`askInChat(question, hint?)`, new event name), `components/chat/ChatFigures.tsx`, `ChatMessages.tsx`, `ChatPanel.tsx`, `lib/chat-export.ts`, `save-chat.tsx`, callers in home and topology.

### Task 7: System map

Node `decider`, edge `app-decider`, steps `decide` and `figures`, `askState` for the new events, `AskPanel`.

### Task 8: Documents

ADR-016, `agent-llm.md`, `api.md`, `app/src/app/api/CLAUDE.md`, `app/src/lib/CLAUDE.md`, `components/system-map/CLAUDE.md`, root `CLAUDE.md` one line.

### Task 9: Checks

Suite, `tsc`, `next build`, the chat window on live data (ko, en, light, dark, 1440, 390), a fake Decider next to the built app.

### Task 10: Comparison of `low` and `medium`

20 questions over the ten kinds, both forms, raw answers in the scratch folder only. Numbers checked against the figures and tool results by script and by reading.
