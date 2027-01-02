# Project Context

## Overview
**NFM Dashboard** (v0.23.0, pre-1.0) — Pod-to-Pod network observability dashboard for AWS CloudWatch Network Flow Monitor (NFM), plus a Bedrock AgentCore AI chatbot.
Live: https://dv4r4bnlhlpcx.cloudfront.net (Cognito login). AWS account `<ACCOUNT_ID>`, region `ap-northeast-2`.

> The global `~/.claude/CLAUDE.md` (Korean-first responses) and the spec-driven workflow in `docs/superpowers/` take precedence for language and process. This file only adds project-specific context — keep it complementary and concise.

## Tech Stack
- Node.js npm-workspaces monorepo, TypeScript throughout
- `app`: Next.js 16 (App Router) + React 19, Tailwind CSS v4 design tokens (SnowUI), recharts + reactflow + `ztd-charts` (pinned 0.14.0), `@aws-sdk/client-athena`, vitest
- `collector`: AWS Lambda (esbuild → `dist/handler.mjs` + `dist/archive-transform.mjs`), AWS SDK v3 (incl. `@aws-sdk/client-firehose`, `@aws-sdk/util-dynamodb`)
- `infra`: AWS CDK v2 (TypeScript)
- AI: Amazon Bedrock (Converse API) + AgentCore gateway (MCP over SigV4)
- Data (hot): DynamoDB (`nfm-dashboard-flows`, `nfm-dashboard-meta`, 7-day TTL; `nfm-incidents`, 400 days) + CloudWatch metrics
- Data (cold/analytics): DynamoDB Stream → archive-transform Lambda → Kinesis Firehose (Parquet via Glue schema) → S3 Parquet archive → Glue Data Catalog + Athena. Deliberate DDB-hot / Athena-cold tiering; the archive persists flows past the 7-day TTL for arbitrary-date-range history.

## Project Structure
```
app/          - Next.js 16 dashboard (src/app pages incl. / operations home (+ home/ parts) & /system map & /clusters & /history (+ history-sort.ts col sniffing) & /topology namespace map and matrix (+ focus-param.ts ?focus= deep-link) & /network (?ns= deep-link), src/app/api incl. history/, src/lib incl. athena.ts + use-sortable.ts (sortable tables) + topology-map/ (cards, links, places and states of the namespace map) + analytics/composite-conditions.ts (G5 multi-signal breaches) + analytics/port-mix.ts (G1 port labels for the network `port` scope), src/components incl. layout/ left Sidebar+Topbar nav, SortableHeader.tsx, PageIntro.tsx (one sentence under the title of every page), analytics/AnomalyDetailPanel.tsx (row-select slide-over) & topology/map/; insights/tabs/DnsTab.tsx ResolverCompare (G3 CoreDNS vs Route53 Resolver))
collector/    - NFM data-collector Lambda (5-min cycle → dist/handler.mjs) + archive-transform.ts (DDB Stream → Firehose, → dist/archive-transform.mjs)
judge/        - Lambda that judges each collection, keeps incidents and sends messages (every minute → dist/handler.mjs; rules and texts in app/src/lib/incidents)
infra/        - CDK stacks: NfmDash-Data (incl. flow-archive pipeline: DDB Stream → Firehose → S3 Parquet → Glue/Athena) / Onboarding / AgentCore / App / Ops / Dns / Eks (production pods: internal ALB, VPC origin, pod role) / Decider (model bucket, image repository, pod role and alarm of the chat's Decider) / Incidents (table, judge Lambda, topic and alarms)
k8s/          - manifests for icn-eks-01: the Strands Decider on its own GPU node (`decider.yaml`, ADR-018, docs/runbooks/decider.md) and the dashboard (production since 2026-12-30; ECS still runs without user traffic, remaining steps: docs/runbooks/eks-cutover.md)
scripts/      - build-push.sh (ECR image), smoke.sh (e2e), setup-gateway.sh
tools/        - AgentCore MCP tool Lambdas (Python: nfm_mcp, ddb_mcp, network_mcp) + create_gateway.py
onboarding/   - NFM / CoreDNS onboarding scripts (Python)
e2e/          - Playwright smoke tests
docs/         - decisions/ (ADRs), reference/ (layer docs), runbooks/, superpowers/ (spec workflow)
```

## Conventions
- TypeScript everywhere; vitest tests co-located (`*.test.ts` / `*.test.tsx` next to source).
- Tailwind v4 + SnowUI design tokens; chart colors ONLY from `app/src/lib/chart-tokens.ts` (keep in sync with `app/tailwind.config.ts`).
- i18n ko/en: ALL UI strings go through `t()` (`app/src/lib/i18n`, `translations/{ko,en}.json`) — no hardcoded UI strings. Texts contain no middle dots, dashes, arrows or emoji (`app/src/lib/i18n/text-style.test.ts`), and APIs return keys and values, never finished sentences.
- Left-sidebar nav is data-driven from `app/src/components/layout/nav.ts` (`NAV_GROUPS` = source of truth, `NAV_ITEMS` = flatMap); add menus there.
- Operations home `/` (ADR-010): role tabs change summaries and rankings only; "needs attention now" (last 1h vs the hour before) and the CloudWatch KPIs are the same for every role. Range/cluster/namespace/category come from `useAnalyticsFilters` (home, insights, network, cost, anomalies).
- System map `/system` (ADR-013): structure is data in `app/src/lib/system-map/map.ts`, states come only from what was recorded or measured (`state.ts`), and an unknown value never looks normal. A change of the deployed structure must be entered in `map.ts`. AWS services have the official icons (`app/public/aws-icons/`, unchanged).
- Release notes `/releases`: the version in the top bar leads there and the text is `CHANGELOG.md`, read during the build (`app/src/lib/releases.ts`). A release needs its entry in both languages, in words that operators understand; `releases.test.ts` compares it with `APP_VERSION` and checks the wording.
- `ztd-charts` is imported only under `app/src/components/charts/ztd/`; category-colored and multi-series charts stay on Recharts/custom SVG (ADR-011).
- Data access via `app/src/lib/ddb.ts` (DynamoDB hot), `app/src/lib/cw-metrics.ts` (CloudWatch), and `app/src/lib/athena.ts` (Parquet archive / long-range history; SQL is injection-guarded). The 5-minute bucket formula in `ddb.ts` MUST match the collector exactly. Flow windows + pure-lens responses are cached in-process, version-aligned to the collector cycle (`cachedLens`; ADR-007), and put together from buckets and hours that every pod keeps in memory and reads ahead (`flow-parts.ts`; ADR-022: never change a row in place, restart the pods after correcting stored flows); interactive lens ranges go up to 7 days, over 3h from hourly rollups (ADR-009); longer or arbitrary date ranges go through Athena `/history` (ADR-008).
- AI chat (ADR-016): figures come before the answer and only from the GET handlers of the pages (`app/src/app/api/ai/figures.ts`; RTT per monitor from `cw-metrics.ts`), so chat and page show the same value; the model explains and never computes. The kind of a question comes from its button or from the Decider (`DECIDER_URL`, optional); any doubt leads to the answer with all tools. The pages of the menu have an "AI analysis" button (ADR-019, `app/src/lib/chat/page-analysis.ts`); a new page needs its topic there. With tools the prompt is cached (ADR-020): no time or id before the marks, and every answer logs its tokens (`docs/runbooks/ai-usage.md`).
- Incidents `/incidents` (ADR-021): the judge uses the functions of the operations home, so a changed rule or default threshold changes pages and messages at once: run `npm -w judge run replay` first (more than 5 messages a day is too many) and deploy app and `NfmDash-Incidents` together. State is stored before a message goes out, the judge and people write different rows, and nothing is deleted. Sending is switched on in `infra/cdk.json` (`incidentSending`, default off), never with `-c`: the next deployment would switch it off again.
- One judgement per target (ADR-025): what a target is comes only from `entitiesOf` (`app/src/lib/analytics/aggregate.ts`), an instance with all its addresses among them. The alerts page shows the targets of the home; a page or message must not judge on its own.
- EKS clusters (ADR-023): `nfmMonitors` in `infra/cdk.json` (`name=cluster=containing monitor`) is the one list for collector, judge, pods and onboarding. The cluster of a flow is the cluster of its monitor; from two clusters on, names of Pods and services end with `@<cluster>`, and the cluster filter limits nearly every page. A page that shows all clusters although one is chosen says so, and a cluster without data is never called clear. New cluster: `docs/runbooks/onboarding.md` (agent, monitor, list, pods and judge together, collector last). `/monitors` always opens with all clusters and keeps its own choice.
- DNS per cluster (ADR-024): from the Route 53 Resolver log of the cluster's VPC (`CLUSTER_VPCS` in `infra/lib/dns-stack.ts`, compared with `nfmMonitors` by a test), or from its CoreDNS log where one exists; never from both. Logs Insights counts, nothing is stored when a query fails, and an NXDOMAIN on the way through the search list of a Pod is no failure. `CorednsLog` in that stack keeps its `Version`: a new one turns on the CoreDNS log of **every** cluster of the account, which costs by the query.
- Reports `/reports` (ADR-017): closed Korean weeks, months or up to 31 chosen days, added up by Athena (`app/src/lib/report/`). The queries only add up, rules and words are code, and page, PDF, Markdown and CSV come from the same sentences and tables. A part that could not be read says so and is never a zero.
- Sortable data: raw `<table>`s use shared `useSortableRows`/`compareBy` (`app/src/lib/use-sortable.ts`, sorts RAW values not formatted text, null-last) + `SortableHeader` (`app/src/components/SortableHeader.tsx`, `aria-sort`); the ranked `Toplist` (`app/src/components/analytics/Toplist.tsx`) opts in via a `sortable` prop while compact teasers keep a fixed top-N.
- Topology `/topology` (ADR-014): the map is built on the server (`/api/topology/map`, `app/src/lib/topology-map/build.ts`) and drawn at places computed from the names alone (`layout.ts`), so equal cards always have equal places; nothing is dragged or saved. Color is only for a warning or a critical state and always comes with `!` or `!!` and a word. Whatever the view hides is counted next to it. The matrix (`app/src/app/topology/MatrixView.tsx`) keeps its own filters.

## Key Commands
```bash
npm -w app run dev                 # dashboard dev server
npm -w app run build               # production build
npx -w app vitest run              # app tests
npx -w app tsc --noEmit            # typecheck
npm -w collector run build         # collector bundle (esbuild)
npm -w collector run test          # collector tests
npm -w judge run build             # judge bundle; run test and run replay as well
bash scripts/build-push.sh <sha>   # build + push container image to ECR
cd infra && npx cdk deploy <Stack> --require-approval never -c imageTag=<sha>
#   ALL cdk commands need -c imageTag; non-App stacks may use -c imageTag=unused
bash scripts/deploy-eks.sh <sha>   # roll the image out to the production pods (--dry-run first)
bash scripts/deploy-decider.sh     # GPU node and Decider of the chat (--dry-run first; costs 2.3 USD an hour)
bash scripts/smoke.sh              # e2e smoke test
```

<!-- AUTO-MANAGED:references -->
## Implementation References
- [Infrastructure](docs/reference/infrastructure.md) — CloudFront + VPC origin + internal ALB + EKS pods, image build/deploy
- [Data](docs/reference/data.md) — DynamoDB single-table (flows/meta) + CloudWatch metrics
- [API](docs/reference/api.md) — Next.js route handlers under `app/src/app/api/`
- [IaC](docs/reference/iac.md) — CDK stacks in `infra/`
- [Frontend](docs/reference/frontend.md) — Next.js App Router pages, i18n
- [UI](docs/reference/ui.md) — components, charts, design tokens
- [Security](docs/reference/security.md) — Cognito auth, origin-verify, SigV4
- [Agent · LLM](docs/reference/agent-llm.md) — Bedrock Converse + AgentCore gateway chatbot
<!-- /AUTO-MANAGED:references -->

---

## Auto-Sync Rules

Rules below are applied automatically after Plan mode exit and on major code changes.

### Post-Plan Mode Actions
After exiting Plan mode (`/plan`), before starting implementation:

1. **Architecture decision made** -> Update `docs/architecture.md`
2. **Technical choice/trade-off made** -> Create `docs/decisions/ADR-NNN-title.md`
3. **New module added** -> Create `CLAUDE.md` in that module directory
4. **Operational procedure defined** -> Create runbook in `docs/runbooks/`
5. **Changes needed in this file** -> Update relevant sections above

### Code Change Sync Rules
- New top-level directory in `app/src/`, `collector/src/`, or a new workspace -> Must create `CLAUDE.md` alongside
- API endpoint added/changed -> Update `app/src/app/api/CLAUDE.md` and `docs/reference/api.md`
- DynamoDB schema/access pattern changed -> Update `app/src/lib/CLAUDE.md`, `collector/CLAUDE.md`, and `docs/reference/data.md`
- CDK stack added/changed -> Update `infra/CLAUDE.md` and `docs/reference/iac.md` / `docs/reference/infrastructure.md`
- Auth/perimeter changed -> Update `docs/reference/security.md`
- Bedrock model / gateway tooling changed -> Update `docs/reference/agent-llm.md`

### ADR Numbering
Find the highest number in `docs/decisions/ADR-*.md` and increment by 1.
Format: `ADR-NNN-concise-title.md`
