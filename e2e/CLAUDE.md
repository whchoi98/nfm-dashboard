# e2e — Playwright Live Smoke Suite

## Role
Post-deploy production gate: a live Playwright smoke suite that drives the deployed CloudFront app (not a local build) through login (or direct entry when the `authDisabled` toggle is on — ADR-005), the operations home (KPIs, role tabs, kept filters, refresh, server language), the system map, the topology map, the chat stream, and a mobile-viewport layout check. Runs headless with a single worker in serial order — spec 1 authenticates (or enters directly) first and hands its session to the rest.

## Key Files
- `playwright.config.ts` — `testDir: '.'`, `baseURL` from `APP_URL`, serial (`fullyParallel: false`, `workers: 1`, `retries: 0`), 120s timeout; `trace: 'retain-on-failure'` + `screenshot: 'only-on-failure'` into `./test-results`.
- `smoke.spec.ts` — serial specs: (1) auth on: login → Cognito Hosted UI → PKCE callback → `getByTestId('kpi-dataTransferred')` renders on the operations home; auth off (`E2E_AUTH_DISABLED=1`): `/` must NOT redirect to `/login` and the KPI renders directly; (2) chat SSE streams tokens via the `floating-chat-fab` → `chat-input`/`chat-send` → `chat-assistant-msg` (asserts non-error text, up to 90s for a cold Bedrock path); (3) iPhone viewport (390×844, `isMobile`) has no horizontal scroll (`scrollWidth <= clientWidth`); plus four operator-home specs that run before the chat spec: role tabs switch the rankings and survive a reload, 24h and a namespace are kept on /network, /cost, /insights and /anomalies, the refresh button calls `/api/kpis` again, and `nfm-lang=en` yields English server HTML. Two specs for the system map also run before the chat spec: `/system` shows the last collection without a click, and "Send request" shows the network, DynamoDB and CloudWatch times; both compare the page with the API answer that it received. One spec for `/topology`: the map has every card of the answer, a card opens its detail, and the matrix renders. None of them names live data. The AI analysis button of `/network` gets one real answer (about 0.02 USD), and the system map has to load all its AWS icons.
- `pwa.spec.ts` — needs no session: `/manifest.webmanifest` with its icons, `/sw.js` and `/offline.html` open without a login, while `/` and `/api/flows` stay closed (that one is skipped when auth is off).
- `.auth.json` — captured `storageState` written by spec 1 and reused by the later specs. Gitignored (`.gitignore`: `e2e/.auth.json`).

## Rules
- The smoke suite is the post-deploy prod gate — run it against the live URL after every `NfmDash-App` deploy.
- Always run via `scripts/smoke.sh`; it exports the required env (`APP_URL` always; `E2E_EMAIL`/`E2E_PASSWORD` only when auth is on) plus `E2E_AUTH_DISABLED` mirrored from the `authDisabled` CDK context. `smoke.spec.ts` throws if a required one is missing.
- `APP_URL` comes from the `NfmDash-App` stack `AppUrl` output; `E2E_PASSWORD` is pulled from Secrets Manager `nfm-dashboard/cognito-admin` at runtime only (auth-on mode) — never write credentials to disk or commit them.
- Chat asserts on the assistant text NOT matching `error|오류|⚠️`: a rendered error bubble also carries text, so a visible bubble alone is not a pass.
