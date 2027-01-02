# NFM Dashboard

[![License](https://img.shields.io/badge/License-Proprietary-lightgrey.svg)]()
[![Version](https://img.shields.io/badge/Version-0.25.0-green.svg)]()
<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

An AWS-native network observability dashboard with an AI chatbot and LLM diagnosis, built on CloudWatch Network Flow Monitor | AWS CloudWatch Network Flow Monitor(NFM) 기반 네트워크 관측 대시보드 + AI 챗봇/진단

---

<a id="english"></a>

# English

## Overview

NFM Dashboard is an AWS-native network observability dashboard built on CloudWatch Network Flow Monitor. It onboards NFM for the EKS clusters listed in `nfmMonitors` (`infra/cdk.json`) and for standalone EC2, collects flow data every 5 minutes, and identifies EKS Pod-to-Pod communication in detail, including the traversed network path. It also ships an AI chatbot and LLM diagnosis powered by Bedrock and 27 MCP tools behind an AgentCore Gateway. The UI is organized as a grouped left-sidebar layout with an operations home that has a view for each operator role, analytics ranges up to 7 days, and a History page that queries an S3/Parquet flow archive through Athena for arbitrary date ranges beyond the 7-day DynamoDB retention.

- Account & Region: `<ACCOUNT_ID>` / `ap-northeast-2`
- Live URL: https://nfm.whchoi.net or https://dv4r4bnlhlpcx.cloudfront.net (Cognito login required — initial admin `admin@whchoi.net`)
- LLM: `global.anthropic.claude-sonnet-5-6` (Bedrock cross-region global inference profile, fallback: `global.anthropic.claude-sonnet-5-5`)

### Architecture

The dashboard draws its own structure on the page `/system`, here with the collection flow selected. Parts that this flow does not use are pale, and "Not available" marks a part without a recorded value.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/system-map/system-map-en_dark.png">
  <img src="docs/images/system-map/system-map-en_light.png" alt="Browser, CloudFront, ALB, app in EKS pods; Cognito, Decider, Bedrock, AgentCore Gateway with its network, NFM and flow query tools, CloudWatch, Athena; NFM agent, Network Flow Monitor, DNS logs and Scheduler to the collector Lambda, DynamoDB; transform Lambda, Firehose, S3 archive; judge Lambda, SNS">
</picture>

The same structure as text, with the names of the resources:

```text
User (desktop / iPhone)
   │ HTTPS
   ▼
CloudFront (E2H1U7CDVRIL9Q, nfm.whchoi.net and *.cloudfront.net)
   │  X-Origin-Verify custom header (validated in Next.js middleware)
   ▼
CloudFront VPC origin
   │  ALB SG ingress allows port 80 only from the CloudFront VPC origin SG
   ▼
ALB (internal, icn-vpc-01)
   ▼ :3000 (node SG accepts it only from the ALB SG)
EKS pods ×2 (arm64, cluster icn-eks-01, k8s/nfm-dashboard.yaml)
 └─ Next.js 16 full stack (UI pages + FloatingChat + i18n ko/en, Cognito JWT verification)
     ├─ /api/kpis /home /attention /status /flows /topology /paths /insights /agents /system /incidents   ← DynamoDB · CloudWatch reads
     ├─ /api/ai        ← agent loop: Bedrock ConverseStream + nfm-gateway (MCP, SigV4) [SSE]
     ├─ /api/diagnose  ← DDB context injection + ConverseStream diagnosis / regenerate [SSE]
     └─ /api/nfm/refresh ← manual Collector Lambda invoke

EventBridge Scheduler (5 min) ─▶ Collector Lambda (Node 22, arm64)
   ─▶ async NFM queries (StartQuery → poll → GetQueryResults, concurrency 5 + backoff)
   ─▶ normalization (edgeHash) · topology snapshot ─▶ DynamoDB
        ├─ nfm-dashboard-flows  (TTL 7 days, GSI: pod / edge time series)
        └─ nfm-dashboard-meta   (topology snapshots, collection status, coverage)
   └─ auto-onboarding of new standalone EC2 (tagging + policy attach)

EventBridge Scheduler (1 min) ─▶ Lambda nfm-incidents-judge (Node 22, arm64)
   ─▶ judges each new collection with the rules of the operations home ─▶ DynamoDB nfm-incidents
   ├─ first analysis of a new incident: Bedrock, stored figures, no tools
   └─ SNS nfm-incidents ─▶ email

AgentCore Gateway `nfm-gateway` (MCP, AWS_IAM/SigV4 — 27 tools)
 ├─ network-mcp-target → Lambda nfm-dashboard-mcp-network (16 VPC/TGW/firewall/reachability tools)
 ├─ nfm-mcp-target     → Lambda nfm-dashboard-mcp-nfm (5 NFM API query tools)
 └─ ddb-mcp-target     → Lambda nfm-dashboard-mcp-ddb (6 stored-data query tools)

NFM onboarding (NfmDash-Onboarding):
  Scope ×1 (Workload Insights) · one monitor nfm-eks-<cluster> per cluster + nfm-vpc-all
  EKS add-on aws-network-flow-monitoring-agent per cluster (Pod Identity)
  SSM Distributor + State Manager Association → agent install on standalone EC2
```

## Features

- **NFM onboarding from one list** — The clusters in `nfmMonitors` (`infra/cdk.json`) get a monitor and the EKS add-on `aws-network-flow-monitoring-agent` (Pod Identity); other clusters of the account stay untouched. The stack also provisions the Scope (Workload Insights), a monitor for the VPCs, and SSM Distributor/State Manager agent install on standalone EC2, with auto-onboarding of newly launched EC2 instances.
- **5-minute collection pipeline** — EventBridge Scheduler invokes the Collector Lambda (Node 22, arm64), which runs async NFM queries (concurrency 5 + exponential backoff), normalizes flows (edgeHash), snapshots topology, and stores results in DynamoDB with a 7-day TTL.
- **Pod-to-Pod observability UI** — core pages: the operations home, the topology map of namespaces with the connections to check, flow tables/cards, pod-pair paths (pod → node → subnet → AZ → VPC with traversedConstructs and SNAT/DNAT), Workload Insights, diagnosis, and agent coverage.
- **AI chatbot with 27 MCP tools** — Agent loop over Bedrock ConverseStream calling the `nfm-gateway` AgentCore Gateway (MCP, SigV4) with token-level SSE streaming, available from the top bar or a standalone popup window.
- **LLM diagnosis** — Streams a diagnosis built from the latest topology plus anomalous flows (top retransmissions/timeouts) as injected context, with a Regenerate button.
- **Left-sidebar navigation** — A grouped left sidebar (`Sidebar.tsx`, 6 groups: Overview / Network / Analysis / Operations / Business / Tools) exposes the pages of the menu, paired with a slim top bar (`Topbar.tsx` — collection time, quick jump with `Ctrl+K`/`Cmd+K`, AI assistant, refresh, language, theme) and full-width content (no max-width cap). The menu folds to its icons; mobile keeps the tab bar (`MobileTabs.tsx`). `nav.ts` exports `NAV_GROUPS` (source) plus `NAV_ITEMS` (flatMap).
- **Operations home** — `/` answers what to check now: a "needs attention now" list (the last hour against the hour before, CloudWatch alarms, degraded monitors) and four CloudWatch KPIs that follow the range, then summaries and rankings for the chosen role (infrastructure, network or Kubernetes). Fed by `/api/kpis`, `/api/home`, `/api/attention`, `/api/alerts`, `/api/analytics/scorecard`, `/api/analytics/dns` and `/api/analytics/movers`.
- **Incidents and messages** — A Lambda judges every collection with the rules of the operations home and keeps each problem for 400 days with its start, its end and how often it came back. `/incidents` lists them, with a first analysis of the AI, an owner, notes and a mark for known problems. Critical problems that last can be sent by email; everything else is only recorded, with the reason (ADR-021, [runbook](docs/runbooks/incidents.md)).
- **System map** — `/system` draws the AWS services behind the dashboard with the state of each: the last collection and its archive without a click, the measured times of one page load, and the steps of one AI question while it is answered. A value that could not be read is shown as "Not available", never as normal. The end of the page introduces what each part does. The structure is data (`app/src/lib/system-map/map.ts`, ADR-013). Fed by `/api/system`, `/api/system/trace` and `/api/ai`.
- **View per EKS cluster** — `/clusters` compares all clusters by state, problems, traffic and errors, and a cluster filter limits the other pages, the reports and the AI analysis to one of them. From two clusters on, names end with their cluster (`shop/cart@blue`), so that equal names stay apart (ADR-023).
- **DNS per EKS cluster** — The DNS tab of `/insights` compares all clusters by failure rate, queries and response time. The figures come from the Route 53 Resolver query log of each cluster's VPC, or from the CoreDNS log where one exists (ADR-024).
- **Filters kept across pages** — Range, cluster, namespace and category stay selected across the home, Insights, Network, Cost and Anomalies.
- **15m–7d interactive analytics on hourly rollups, cached to the collector cycle** — Interactive lens ranges cover 15m–7d (server-side clamp, `MAX_BUCKETS` 2016): requests over 3h read closed-hour rollup rows the collector writes each hour (`HFLOW#<hour>#<monitor>`) plus a live 5-minute tail instead of a raw fan-out (ADR-009), and responses serve from a version-aligned in-process cache that stays valid until the collector writes a new cycle (ADR-007); beyond 7 days, the Athena-backed History page queries the S3 Parquet archive.
- **Topology map** — `/topology` groups an hour of traffic (15 minutes to 7 days) into cards: workloads in a box per namespace, EC2 nodes by AZ, AWS services and outside addresses. Every card has a fixed place, the width of a line is the traffic, and only warnings (`!`) and critical states (`!!`) have a color. A list beside the map names the connections to check with their rates; a card opens its counterparts, Pods and links to the network analysis, the path and the AI chat. A matrix view shows who talks to whom at the latest collection. See [ADR-014](docs/decisions/ADR-014-fixed-topology-map.md).
- **Installable app** — The dashboard can be installed on a computer or phone from the settings page or the browser. Without a connection it shows a notice and no stored numbers (ADR-015).
- **Sortable data tables + ranked lists** — All raw data tables (flows, latency tail, reliability breaches, network pairs, workload contributors, agent coverage, and the dynamic Athena history table) are sortable via a shared `useSortableRows` + `compareBy` hook and a `SortableHeader` component: type-aware ascending/descending on strings, numbers, and booleans, sorting the raw values (not the formatted text) with nulls last, and `aria-sort` on the active column. Ranked lists share the same sorting through an opt-in `sortable` prop on the `Toplist` component (enabled on ~18 lists — cost, DNS, hotspots, pareto, scorecard, movers, slowest, efficiency, etc.), while compact teasers keep a fixed top-N.
- **Flow archive + Athena-backed history** — A DynamoDB Stream (NEW_IMAGE) on `nfm-dashboard-flows` feeds a transform Lambda → Kinesis Firehose (Parquet conversion via a Glue schema, dynamic `dt` partitioning) → an S3 archive bucket, catalogued in Glue (partition projection, no crawler) and queried through a dedicated Athena workgroup. This archives flows before the 7-day DynamoDB TTL deletes them, so the History page (`/history`) runs on-demand queries over arbitrary date ranges beyond 7 days. DynamoDB stays the hot operational store (bursty writes, key-based recent-window reads, 7-day TTL); S3 + Parquet + Athena is the cold long-term analytics tier.
- **Anomaly detail panel** — Selecting a row on `/anomalies` opens a right-hand slide-over with entity detail (metric, current-vs-baseline, overshoot, severity) and deep-links to `/topology?focus=<ns/name>` (focuses the node) and `/network?ns=<namespace>` (presets the namespace facet); the panel live-updates via polling and auto-closes when the anomaly resolves.
- **Network-observability parity** — A `port` destination scope on the Network Analytics matrix (G1); a DNS resolver-comparison panel on the Insights DNS tab (CoreDNS vs Route53 Resolver p50/p95 latency + fail-rate from per-source collector aggregation `bySource`, with resolver latency shown as "no data" rather than a fabricated 0 ms since Route53 Resolver logs carry no per-query latency) (G3); and a composite-condition highlight on `/alerts` flagging service entities that breach two or more signals at once — a high retransmission rate and a large window-over-window volume drop (G5, an app-side signal, not a CloudWatch alarm).
- **Release notes** — The version in the top bar opens `/releases`: what was added, changed, fixed or removed in each version, from `CHANGELOG.md` in Korean and English.
- **One sentence per page** — Every page says under its title what it is for, in Korean and English (`PageIntro`, `pageintro.<page>`).
- **Operations report** — `/reports` makes the document for a weekly meeting or a monthly summary from the flow archive: a closed week, month or up to 31 chosen days (Korean time), for everything, one cluster or one namespace, compared with the period before it. It has a summary in sentences, action items found by rules (with first and last time and a link to the page to check), traffic, reliability, cost, and an appendix on how far the data can be trusted. The link opens the same document again; it can be saved as PDF, Markdown and CSV (ADR-017).
- **Bilingual, themed, responsive** — ko/en i18n rendered by the server from the `nfm-lang` cookie (including SSE status messages), light/dark themes that follow the OS until you choose one, with SnowUI design tokens, and iPhone (Safari) responsive layout.

## Prerequisites

- AWS account (`<ACCOUNT_ID>`) administrator credentials, region `ap-northeast-2`
- CDK bootstrap completed (`cdk bootstrap aws://<ACCOUNT_ID>/ap-northeast-2`, qualifier `hnb659fds`)
- Node.js 22 (`.nvmrc`), npm workspaces
- Python 3.13 (Lambda runtime — local pytest works on 3.9+), `boto3`, `pytest`
- Docker — **arm64 image builds** (arm64 build host or buildx emulation)
- AWS CLI v2 (Secrets Manager / SNS / CloudFormation lookups)
- Existing infrastructure assumptions: `cc-on-bedrock-vpc` (`vpc-0dfa5610180dfa628`, reuses NAT GW/VPC endpoints), the EKS clusters listed in `nfmMonitors`, Bedrock `global.anthropic.claude-sonnet-5-6` access, AgentCore available in ap-northeast-2

## Installation

```bash
# Clone the repository
git clone https://github.com/whchoi98/nfm-dashboard.git
cd nfm-dashboard

# Install every workspace from the repo root
npm ci

# Install Python dev dependencies (for tests / gateway scripts)
cd tools && pip install -r requirements-dev.txt
```

### Deployment Guide

> **Note**: `NfmDash-App` pins the ECR image tag at synth time, so **every `cdk` command requires `-c imageTag=<tag>`** (stacks other than App do not consume the value, so any placeholder works before an image exists). The steps below use `TAG=$(git rev-parse --short HEAD)`.

```bash
TAG=$(git rev-parse --short HEAD)
```

**1. Store the initial Cognito admin password** (Secrets Manager `nfm-dashboard/cognito-admin` — the plaintext never lands in code/templates/git)

```bash
bash scripts/save-cognito-secret.sh
```

**2. Data stack** (2 DynamoDB tables, Collector Lambda, 5-minute Scheduler)

```bash
npm -w collector run build
npx -w infra cdk deploy NfmDash-Data -c imageTag=$TAG --require-approval never
```

**3. NFM onboarding stack** (Scope, one monitor per cluster and `nfm-vpc-all`, the EKS add-on per cluster, the SSM Association, EC2 tagging and IAM)

```bash
npx -w infra cdk deploy NfmDash-Onboarding -c imageTag=$TAG --require-approval never
```

> After agent installation, the **first data takes about 20 minutes** to arrive. The dashboard shows a "collection warming up" state in the meantime.

**4. AgentCore stack + Gateway creation** (deploys the 3 tool Lambdas, then creates `nfm-gateway` plus 3 targets via boto3 — the Gateway is not supported by CloudFormation, so a script creates it and records the MCP URL in SSM `/nfm-dashboard/gateway-url` as a SecureString)

```bash
npx -w infra cdk deploy NfmDash-AgentCore -c imageTag=$TAG --require-approval never
bash scripts/setup-gateway.sh
```

**5. Build/push the app image (arm64) → App stack** (ECS/ALB/CloudFront/Cognito). Pass the `$TAG` captured at the start **explicitly** to `build-push.sh` so the build/push and the App deployment always use the same tag (safe even if new commits land mid-guide).

```bash
bash scripts/build-push.sh "$TAG"   # → prints "Pushed image tag: <sha>"
npx -w infra cdk deploy NfmDash-App -c imageTag=$TAG --require-approval never
```

CloudFront serves the EKS pods. They need the `NfmDash-Eks` stack and the manifest in `k8s/`; a new account follows the [EKS cutover runbook](docs/runbooks/eks-cutover.md).

**6. Operations alarm stack** (3 CloudWatch alarms + SNS)

```bash
npx -w infra cdk deploy NfmDash-Ops -c imageTag=$TAG --require-approval never
```

**7. Smoke tests** (against the live URL — APP_URL/password are injected automatically from CFN outputs and Secrets Manager)

```bash
bash scripts/smoke.sh
```

## Usage

1. **Sign in**: https://dv4r4bnlhlpcx.cloudfront.net redirects to `/login` → "Sign in" → log in on the Cognito Hosted UI with `admin@whchoi.net` and the stored password.
2. **Pages**: `/` (operations home: needs attention now, 4 KPIs + NHI, role views) · `/system` (services behind the dashboard and the state of collection, page load and AI question) · `/clusters` (every EKS cluster side by side) · `/incidents` (problems of the last 400 days with owner and notes) · `/topology` (namespace map, connections to check, matrix) · `/flows` (flow table/cards) · `/paths` (pod-pair paths: pod → node → subnet → AZ → VPC + traversedConstructs + SNAT/DNAT) · `/insights` (Workload Insights) · `/diagnose` · `/agents` (agent coverage) · `/network`, `/workload`, `/monitors`, `/history` (traffic analysis and the archive) · `/alerts`, `/anomalies` (signals) · `/cost`, `/reports` (cost and reports) · `/search`, `/settings`, `/releases`.
3. **AI chat**: Click the chat button in the top bar and type a question. The agent calls the gateway's 27 MCP tools (NFM queries, stored data, VPC/TGW/reachability) with token-level SSE streaming. The popup icon detaches the chat into a separate window/sheet.
4. **LLM diagnosis**: `/diagnose` — streams a diagnosis using the latest topology plus anomalous flows (top retransmissions/timeouts) as context; the **Regenerate** button reruns it.
5. **Language/theme**: Toggle Korean/English in the top bar (stored in the `nfm-lang` cookie, bilingual including SSE status messages) and light/dark theme. Responsive on iPhone web (Safari).
6. **Refresh and manual collection**: the refresh button in the top bar reloads the pages that poll; Search reads again as you type, and History only when you submit its form. It does not start a collection; `POST /api/nfm/refresh` runs the Collector immediately.

## Configuration

Container environment variables — **filled in by `scripts/deploy-eks.sh` from the stack outputs** (`k8s/nfm-dashboard.yaml`; no manual setup required). The ECS task, which still runs without user traffic, gets the same values from the NfmDash-App stack:

| Variable | Description | Default |
|----------|-------------|---------|
| `NODE_ENV` | Production build mode | `production` |
| `AUTH_DISABLED` | Present only when the `authDisabled` CDK context is on — disables the Cognito session gate (origin-verify stays; ADR-005). ECS task only: the pods do not have it | absent (auth enforced) |
| `AWS_REGION` | AWS SDK region | `ap-northeast-2` |
| `APP_URL` | OAuth redirect_uri and absolute URL assembly | CloudFront distribution URL |
| `COGNITO_USER_POOL_ID` | JWT verification (`aws-jwt-verify`) | `ap-northeast-2_xJEbOZ95O` |
| `COGNITO_CLIENT_ID` | OAuth Authorization Code + PKCE | User Pool app client ID |
| `COGNITO_DOMAIN` | Hosted UI / token endpoint | `https://nfm-dashboard-<ACCOUNT_ID>.auth.ap-northeast-2.amazoncognito.com` |
| `TABLE_FLOWS` | Flow data reads | `nfm-dashboard-flows` |
| `TABLE_META` | Topology/status reads | `nfm-dashboard-meta` |
| `COLLECTOR_FUNCTION` | Manual collection via `/api/nfm/refresh` | `nfm-dashboard-collector` |
| `MONITORS` | Monitors with their cluster and the monitor that contains them | cdk context `nfmMonitors` (`monitor=cluster=containing monitor,...`, the last two optional) |
| `ORIGIN_VERIFY_SECRET` | Verifies traffic came through CloudFront — blocks direct ALB access | Secrets Manager, copied into a Kubernetes Secret by `deploy-eks.sh` |

Other runtime settings (not env vars):

| Item | Where | Value |
|------|-------|-------|
| Gateway MCP URL | SSM SecureString `/nfm-dashboard/gateway-url` (written by `setup-gateway.sh`, read with caching by the app) | `nfm-gateway` MCP endpoint |
| LLM model ID | Constant in `app/src/lib/bedrock.ts` | `global.anthropic.claude-sonnet-5-6` (+ fallback) |
| Collector Lambda env | Injected by the NfmDash-Data stack | `TABLE_FLOWS` `TABLE_META` `MONITORS` `CONCURRENCY=5` |
| Local dev auth skip | `AUTH_DISABLED=1` (in production only via the `authDisabled` CDK context — ADR-005) | `AUTH_DISABLED=1 npm -w app run dev` |
| E2E | `APP_URL` `E2E_EMAIL` `E2E_PASSWORD` | injected automatically by `scripts/smoke.sh` |

## Project Structure

npm workspaces monorepo (`infra`, `app`, `collector`, `judge`) plus Python directories (`tools`, `onboarding`) and Kubernetes manifests (`k8s`).

```text
nfm-dashboard/
  infra/       # AWS CDK (TypeScript) — 9 stacks: NfmDash-Data, NfmDash-Onboarding,
               #   NfmDash-AgentCore, NfmDash-Dns, NfmDash-Eks, NfmDash-App, NfmDash-Ops,
               #   NfmDash-Decider, NfmDash-Incidents
               #   (NfmDash-Data also hosts the flow-archive pipeline:
               #    DynamoDB Stream -> transform Lambda -> Firehose -> S3/Parquet -> Glue + Athena)
  app/         # Next.js 16 full stack (App Router, Tailwind v4, React Flow topology,
               #   SnowUI design tokens, i18n ko/en, mobile responsive)
               #   src/app/history (Athena-backed history page + history-sort.ts column sniffing),
               #   src/lib/athena.ts (buildHistorySql + runHistoryQuery),
               #   src/lib/topology-map (cards, links and fixed places of the topology map),
               #   src/lib/use-sortable.ts + src/components/SortableHeader.tsx (sortable tables/lists)
  collector/   # Collector Lambda (TypeScript, esbuild -> dist/handler.mjs) —
               #   NFM query/normalize/store/auto-onboarding;
               #   src/archive-transform.ts -> dist/archive-transform.mjs (DDB Stream -> Firehose transform)
  judge/       # Incidents Lambda (TypeScript, esbuild -> dist/handler.mjs): judges each collection,
               #   stores incidents, sends messages; rules and texts are in app/src/lib/incidents
  tools/       # 3 Gateway MCP tool Lambdas (Python 3.13) + create_gateway.py
               #   (creates the Gateway/targets)
  onboarding/  # NFM onboarding CFN Custom Resource Lambda (Python 3.13)
  k8s/         # Manifests of the dashboard pods and the Decider (cluster icn-eks-01)
  e2e/         # Playwright smoke tests (against the live URL)
  scripts/     # save-cognito-secret.sh, build-push.sh, setup-gateway.sh, smoke.sh,
               #   deploy-eks.sh, deploy-decider.sh
  docs/        # Design specs (docs/superpowers/specs/), execution plans, SnowUI design reference
```

## Testing

```bash
# App unit tests (Vitest)
npx -w app vitest run

# App typecheck
npx -w app tsc --noEmit

# Collector unit tests (Vitest)
npm -w collector run test

# Judge unit tests (Vitest)
npm -w judge run test

# Python Lambda tests (pytest — tools/ and onboarding/)
cd tools && pytest
cd onboarding && pytest

# E2E smoke tests against the live URL (Playwright)
bash scripts/smoke.sh
bash scripts/smoke.sh -g login   # run a filtered subset
```

The E2E suite verifies the login-to-KPI flow, the role tabs, filters kept across pages, the refresh button, English server HTML, the collection state and the page load measurement of the system map, a real chat SSE response, and no horizontal scrolling on an iPhone viewport, all against the live URL.

## API Documentation

Next.js API routes (Cognito JWT required; served by the app pods):

| Endpoint | Description |
|----------|-------------|
| `/api/flows`, `/api/topology`, `/api/paths`, `/api/insights`, `/api/agents` | Dashboard data reads from DynamoDB and CloudWatch |
| `/api/kpis`, `/api/home`, `/api/attention`, `/api/status` | Operations home: KPIs for a range, role summaries and rankings, "needs attention now" items, last collection time |
| `/api/system`, `/api/system/trace` | System map: last collection, last 24 collections and archive metrics; one page load with the time of each read |
| `/api/incidents`, `/api/incidents/<id>` | Incidents of a period and one incident with its timeline; `PATCH` takes it, adds a note or marks it as known |
| `/api/ai` | Agent loop: Bedrock ConverseStream + `nfm-gateway` (MCP, SigV4), SSE streaming |
| `/api/diagnose` | DDB context injection + ConverseStream diagnosis / regenerate, SSE streaming |
| `/api/clusters`, `/api/monitors`, `/api/network`, `/api/analytics/*`, `/api/alerts`, `/api/anomalies` | Cluster comparison, monitors, network analytics, analysis lenses (DNS among them), alerts and anomalies |
| `/api/history` | On-demand Athena query over the S3/Parquet flow archive (arbitrary date range, injection-guarded SQL via `app/src/lib/athena.ts`) |
| `/api/reports/period` | The operations report of a closed week, month or chosen dates, added up by Athena |
| `POST /api/nfm/refresh` | Manual Collector Lambda invoke |

The AgentCore Gateway `nfm-gateway` (MCP, AWS_IAM/SigV4) exposes 27 tools across 3 Lambda targets: `nfm-dashboard-mcp-network` (16 VPC/TGW/firewall/reachability tools), `nfm-dashboard-mcp-nfm` (5 NFM API query tools), and `nfm-dashboard-mcp-ddb` (6 stored-data query tools). External API references are listed in the References section below.

## Contributing

1. Fork the repository
2. Create your branch (`git checkout -b feat/amazing-feature`)
3. Commit changes (`git commit -m 'feat: add amazing feature'`)
4. Push to the branch (`git push origin feat/amazing-feature`)
5. Open a Pull Request

Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages (`feat:`, `fix:`, `docs:`, `chore:`, etc.).

## License

Proprietary — no open-source license file is included in this repository; all rights reserved. The UI design references SnowUI by ByeWind under CC BY 4.0 (see the Attribution section below).

## Contact

- Maintainer: [whchoi98](https://github.com/whchoi98)
- Email: whchoi98@gmail.com
- Issues: https://github.com/whchoi98/nfm-dashboard/issues

## Operations

- **Alarms** (NfmDash-Ops → SNS topic `nfm-dashboard-alarms`, notifies on both ALARM and OK): `nfm-dashboard-collector-errors` (Lambda Errors >= 1, 3 consecutive 5-minute periods), `nfm-dashboard-alb-no-healthy-hosts` (HealthyHostCount < 1 for 3 minutes), `nfm-dashboard-alb-5xx` (ELB 5xx > 10 per 5 minutes). Subscribe with:

  ```bash
  aws sns subscribe --topic-arn arn:aws:sns:ap-northeast-2:<ACCOUNT_ID>:nfm-dashboard-alarms \
    --protocol email --notification-endpoint you@example.com
  ```

- **E2E smoke**: `bash scripts/smoke.sh` (all specs) / `bash scripts/smoke.sh -g login` (filtered). Verifies login-to-KPI, a real chat SSE response, and no horizontal scrolling on an iPhone viewport against the live URL.
- **Collection cycle**: EventBridge Scheduler every 5 minutes. Each monitor in `nfmMonitors` costs 12 NFM queries per cycle and 28 in every third cycle, plus Workload Insights, concurrency 5 with exponential backoff, partial failures tolerated. Data TTL is 7 days. Collection status is visible in `nfm-dashboard-meta` and on the `/agents` page.
- **Redeploy**: after app changes, capture `TAG=$(git rev-parse --short HEAD)`, then `bash scripts/build-push.sh "$TAG"` → `bash scripts/deploy-eks.sh --dry-run "$TAG"` → `bash scripts/deploy-eks.sh "$TAG"`. Tags are immutable, so pod restarts never swap the image. See the [deploy runbook](docs/runbooks/deploy.md).
- **Cost notes** (rough): always-on cost is the node capacity of two pods (two c6g.large as of 2026-12-30) + internal ALB + NAT GW traffic, and until the cutover ends also 1 ECS Fargate task (1 vCPU/4GB, arm64) + public ALB. Usage-based cost is DynamoDB on-demand, Collector/tool Lambdas (5-minute cycle), CloudFront, NFM queries, and Bedrock tokens when chat/diagnosis is used. Bedrock cost is 0 when unused.

## Attribution

- **UI design**: [SnowUI — Dashboard UI Kit](https://www.figma.com/community/file/1210542873091115123/dashboard-ui-kit-dashboard-free-admin-dashboard) by **ByeWind**, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This project references SnowUI's layout, color tokens, and typography.
- **Pattern reference**: [whchoi98/awsops](https://github.com/whchoi98/awsops) — the original patterns for AgentCore Gateway/target creation, the Lambda MCP handler contract, SSE event conventions, and the i18n structure.

## Known Limitations

- **Single account/single region**: NFM allows 1 Scope per account/region (fixed quota). Multi-account/multi-region, and AgentCore Runtime/Memory are out of scope.
- **Gateway lives outside CFN**: `nfm-gateway` is created by `scripts/setup-gateway.sh` (boto3) — deleting the stacks does not delete it, so clean it up via the script/console as well.
- **Every cdk command needs `-c imageTag`**: the App stack validates the tag at synth time (see the Deployment Guide above). Even cdk commands touching only non-App stacks need a placeholder — e.g. the `deploy:data` npm script passes `-c imageTag=unused`. A pre-existing ECR repo in the account may be MUTABLE (new ones are created IMMUTABLE) — deployments pin SHA tags, so there is no practical impact.
- **Cognito tokens are valid for 8 hours**: re-login is required after expiry. The initial user is only `admin@whchoi.net` (create additional users via the console/CLI).
- **EKS metadata constraints** (inherent to NFM): remote pods in other clusters are not resolved, control-plane-owned pods do not expose names, and NodePort/LB instance mode with `ExternalTrafficPolicy: Cluster` is reported as node IPs.
- **Old SSM Agents**: some older EC2 instances may need `AWS-UpdateSSMAgent` before the Distributor install (the State Manager Association retries daily).
- **Collector alarm blind spot**: if the Scheduler is disabled and invocations drop to zero, the error alarm cannot catch it.

## References

- Design spec: `docs/superpowers/specs/2026-07-08-nfm-dashboard-design.md`
- [NFM API Reference](https://docs.aws.amazon.com/networkflowmonitor/2.0/APIReference/API_Operations.html) · [KubernetesMetadata](https://docs.aws.amazon.com/networkflowmonitor/2.0/APIReference/API_KubernetesMetadata.html) · [EKS add-on installation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor-agents-kubernetes-eks.html) · [CW metrics](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor-cw-metrics.html)

---

<a id="korean"></a>

# 한국어

## 개요

NFM Dashboard는 CloudWatch Network Flow Monitor 기반의 AWS 네이티브 네트워크 관측 대시보드입니다. `nfmMonitors`(`infra/cdk.json`)에 적은 EKS 클러스터와 독립형 EC2에 NFM을 온보딩하고, 5분마다 플로우 데이터를 수집하며, 통과하는 네트워크 경로를 포함해 EKS Pod-to-Pod 통신을 상세히 식별합니다. 또한 Bedrock과 AgentCore Gateway 뒤의 27개 MCP 도구로 구동되는 AI 챗봇과 LLM 진단을 제공합니다. UI는 그룹화된 좌측 사이드바 레이아웃으로 구성되며, 담당자 관점별 운영 홈, 최대 7일 분석 범위, 그리고 7일 DynamoDB 보존 기간을 넘어 임의 기간을 Athena로 조회하는 S3/Parquet 플로우 아카이브 기반 History 페이지를 제공합니다.

- 계정 & 리전: `<ACCOUNT_ID>` / `ap-northeast-2`
- 라이브 URL: https://nfm.whchoi.net 또는 https://dv4r4bnlhlpcx.cloudfront.net (Cognito 로그인 필요 — 초기 관리자 `admin@whchoi.net`)
- LLM: `global.anthropic.claude-sonnet-5-6` (Bedrock 교차 리전 글로벌 추론 프로파일, 폴백: `global.anthropic.claude-sonnet-5-5`)

### 아키텍처

대시보드의 `/system` 화면이 보여 주는 시스템 구조이며 수집 흐름을 선택한 상태입니다. 이 흐름에 쓰지 않는 구성 요소는 옅게 표시하고 기록된 값이 없는 구성 요소는 "확인할 수 없음"으로 표시합니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/system-map/system-map-ko_dark.png">
  <img src="docs/images/system-map/system-map-ko_light.png" alt="브라우저, CloudFront, ALB, EKS Pod의 앱; Cognito, Decider, Bedrock, 네트워크 도구와 NFM 도구와 흐름 조회 도구를 연결하는 AgentCore Gateway, CloudWatch, Athena; NFM 에이전트, Network Flow Monitor, DNS 로그, 스케줄러에서 수집 Lambda와 DynamoDB로; 변환 Lambda, Firehose, S3 보관소; 판정 Lambda, SNS">
</picture>

같은 구조를 리소스 이름과 함께 글자로 적으면 다음과 같습니다.

```text
User (desktop / iPhone)
   │ HTTPS
   ▼
CloudFront (E2H1U7CDVRIL9Q, nfm.whchoi.net and *.cloudfront.net)
   │  X-Origin-Verify custom header (validated in Next.js middleware)
   ▼
CloudFront VPC origin
   │  ALB SG ingress allows port 80 only from the CloudFront VPC origin SG
   ▼
ALB (internal, icn-vpc-01)
   ▼ :3000 (node SG accepts it only from the ALB SG)
EKS pods ×2 (arm64, cluster icn-eks-01, k8s/nfm-dashboard.yaml)
 └─ Next.js 16 full stack (UI pages + FloatingChat + i18n ko/en, Cognito JWT verification)
     ├─ /api/kpis /home /attention /status /flows /topology /paths /insights /agents /system /incidents   ← DynamoDB · CloudWatch reads
     ├─ /api/ai        ← agent loop: Bedrock ConverseStream + nfm-gateway (MCP, SigV4) [SSE]
     ├─ /api/diagnose  ← DDB context injection + ConverseStream diagnosis / regenerate [SSE]
     └─ /api/nfm/refresh ← manual Collector Lambda invoke

EventBridge Scheduler (5 min) ─▶ Collector Lambda (Node 22, arm64)
   ─▶ async NFM queries (StartQuery → poll → GetQueryResults, concurrency 5 + backoff)
   ─▶ normalization (edgeHash) · topology snapshot ─▶ DynamoDB
        ├─ nfm-dashboard-flows  (TTL 7 days, GSI: pod / edge time series)
        └─ nfm-dashboard-meta   (topology snapshots, collection status, coverage)
   └─ auto-onboarding of new standalone EC2 (tagging + policy attach)

EventBridge Scheduler (1 min) ─▶ Lambda nfm-incidents-judge (Node 22, arm64)
   ─▶ judges each new collection with the rules of the operations home ─▶ DynamoDB nfm-incidents
   ├─ first analysis of a new incident: Bedrock, stored figures, no tools
   └─ SNS nfm-incidents ─▶ email

AgentCore Gateway `nfm-gateway` (MCP, AWS_IAM/SigV4 — 27 tools)
 ├─ network-mcp-target → Lambda nfm-dashboard-mcp-network (16 VPC/TGW/firewall/reachability tools)
 ├─ nfm-mcp-target     → Lambda nfm-dashboard-mcp-nfm (5 NFM API query tools)
 └─ ddb-mcp-target     → Lambda nfm-dashboard-mcp-ddb (6 stored-data query tools)

NFM onboarding (NfmDash-Onboarding):
  Scope ×1 (Workload Insights) · one monitor nfm-eks-<cluster> per cluster + nfm-vpc-all
  EKS add-on aws-network-flow-monitoring-agent per cluster (Pod Identity)
  SSM Distributor + State Manager Association → agent install on standalone EC2
```

## 기능

- **목록 하나로 정하는 NFM 온보딩** — `nfmMonitors`(`infra/cdk.json`)에 있는 클러스터에 모니터와 EKS 애드온 `aws-network-flow-monitoring-agent`(Pod Identity)를 구성하고 계정의 다른 클러스터는 건드리지 않습니다. 스택은 Scope(Workload Insights), VPC 모니터, 독립형 EC2에 대한 SSM Distributor/State Manager 에이전트 설치를 프로비저닝하며, 신규 기동 EC2 인스턴스를 자동 온보딩합니다.
- **5분 수집 파이프라인** — EventBridge Scheduler가 Collector Lambda(Node 22, arm64)를 호출하여 비동기 NFM 쿼리(동시성 5 + 지수 백오프)를 실행하고, 플로우를 정규화(edgeHash)하고, 토폴로지를 스냅샷으로 저장하며, 7일 TTL로 DynamoDB에 결과를 보관합니다.
- **Pod-to-Pod 관측 UI** — 핵심 페이지: 운영 홈, 확인할 연결을 함께 표시하는 네임스페이스 토폴로지 지도, 플로우 테이블/카드, pod-쌍 경로(pod → node → subnet → AZ → VPC, traversedConstructs 및 SNAT/DNAT 포함), Workload Insights, 진단, 에이전트 커버리지.
- **27개 MCP 도구 AI 챗봇** — Bedrock ConverseStream 기반 에이전트 루프가 `nfm-gateway` AgentCore Gateway(MCP, SigV4)를 호출하며 토큰 단위 SSE 스트리밍을 제공하고, 플로팅 챗 또는 독립 팝업 창으로 사용할 수 있습니다.
- **LLM 진단** — 최신 토폴로지와 이상 플로우(상위 재전송/타임아웃)를 주입 컨텍스트로 삼아 진단을 스트리밍하며, 재생성(Regenerate) 버튼을 제공합니다.
- **좌측 사이드바 내비게이션** — 그룹화된 좌측 사이드바(`Sidebar.tsx`, 6개 그룹: Overview / Network / Analysis / Operations / Business / Tools)가 메뉴의 페이지를 모두 노출하며, 슬림한 상단 바(`Topbar.tsx` — 수집 시각, `Ctrl+K`/`Cmd+K` 빠른 이동, AI 어시스턴트, 새로고침, 언어, 테마)와 전체 폭 콘텐츠(max-width 제한 없음)를 함께 제공합니다. 메뉴는 아이콘만 남기고 접을 수 있습니다. 모바일은 탭 바(`MobileTabs.tsx`)를 유지합니다. `nav.ts`는 `NAV_GROUPS`(소스)와 `NAV_ITEMS`(flatMap)를 내보냅니다.
- **운영 홈** — `/`에서 지금 확인할 것(최근 1시간과 직전 1시간 비교, CloudWatch 경보, 상태가 나빠진 모니터)과 기간을 따르는 CloudWatch 핵심 지표 네 개를 보여 주고 그 아래에 고른 관점(인프라, 네트워크, 쿠버네티스)의 요약과 순위를 표시합니다. `/api/kpis`, `/api/home`, `/api/attention`, `/api/alerts`, `/api/analytics/scorecard`, `/api/analytics/dns`, `/api/analytics/movers`를 사용합니다.
- **이상 이력과 메시지** — Lambda가 수집마다 운영 홈의 규칙으로 판정하고 문제마다 시작, 종료, 다시 나타난 횟수를 400일 동안 보관합니다. `/incidents`에서 목록과 AI 1차 분석을 보고 담당자, 메모, 알고 있는 문제 표시를 남깁니다. 이어지는 "위험"은 메일로 보낼 수 있고 나머지는 이유와 함께 기록만 합니다(ADR-021, [런북](docs/runbooks/incidents.md)).
- **시스템 구조** — `/system`은 대시보드를 이루는 AWS 서비스를 그리고 서비스마다 상태를 표시합니다. 마지막 수집과 보관 상태는 버튼을 누르지 않아도 표시하고 버튼을 누르면 화면 조회 한 번의 시간을 재거나 AI 질문 하나의 진행 과정을 보여 줍니다. 읽지 못한 값은 정상으로 표시하지 않고 "확인할 수 없음"으로 표시합니다. 화면 하단에는 구성 요소마다 하는 일을 소개합니다. 구조는 데이터로 정의합니다(`app/src/lib/system-map/map.ts`, ADR-013). `/api/system`, `/api/system/trace`, `/api/ai`를 사용합니다.
- **EKS 클러스터별 확인** — `/clusters`에서 모든 클러스터의 상태, 문제, 전송량, 오류를 비교하고, 클러스터 필터로 다른 화면과 리포트, AI 분석을 한 클러스터로 좁힙니다. 클러스터가 둘 이상이면 이름 뒤에 클러스터를 붙여(`shop/cart@blue`) 같은 이름을 구분합니다(ADR-023).
- **클러스터별 DNS** — `/insights`의 DNS 탭에서 모든 클러스터를 실패율, 쿼리 수, 응답 시간으로 비교합니다. 클러스터 VPC의 Route 53 Resolver 쿼리 로그로 집계하고, CoreDNS 로그가 있으면 그 로그로 집계합니다(ADR-024).
- **화면 사이에 유지되는 필터** — 기간, 클러스터, 네임스페이스, 범주 선택이 운영 홈, Insights, 네트워크, 비용, 이상 징후에서 유지됩니다.
- **시간별 rollup 기반 15m–7d 인터랙티브 분석, 수집 주기에 정렬된 캐시** — 인터랙티브 lens 범위는 15m–7d(서버측 클램프, `MAX_BUCKETS` 2016)이며, 3시간 초과 조회는 원시 fan-out 대신 수집기가 매 시간 기록하는 마감된 시간 rollup row(`HFLOW#<hour>#<monitor>`) + 실시간 5분 tail을 읽습니다(ADR-009), 응답은 수집기가 새 사이클을 기록할 때까지 유효한 버전 정렬 인프로세스 캐시에서 제공합니다(ADR-007); 7일을 넘는 분석은 S3 Parquet 아카이브 위의 Athena 기반 History 페이지가 담당합니다.
- **토폴로지 지도** — `/topology`는 1시간(15분부터 7일까지)의 통신을 카드로 묶어 표시합니다. 워크로드는 네임스페이스마다 상자 하나에, EC2 노드는 AZ별로, AWS 서비스와 외부 주소는 왼쪽에 놓습니다. 카드의 자리는 정해져 있고 선의 굵기는 전송량이며, 주의(`!`)와 위험(`!!`)에만 색을 씁니다. 지도 옆 목록에 확인할 연결과 비율을 적고, 카드를 누르면 상대와 Pod, 네트워크 분석, 경로, AI 질문으로 가는 링크가 나옵니다. 매트릭스 보기는 최근 수집에서 누가 누구와 통신했는지 표시합니다. [ADR-014](docs/decisions/ADR-014-fixed-topology-map.md)를 참고하세요.
- **앱 설치** — 설정 화면이나 브라우저에서 대시보드를 컴퓨터와 휴대폰에 앱으로 설치할 수 있습니다. 연결이 없으면 안내만 표시하고 저장해 둔 값을 보여 주지 않습니다(ADR-015).
- **정렬 가능한 데이터 테이블 + 순위 리스트** — 모든 원시 데이터 테이블(플로우, 지연 tail, 신뢰성 위반, 네트워크 pair, 워크로드 기여자, 에이전트 커버리지, 동적 Athena history 테이블)이 공유 `useSortableRows` + `compareBy` 훅과 `SortableHeader` 컴포넌트로 정렬 가능합니다: 문자열·숫자·불리언에 대한 타입 인식 오름차순/내림차순, 포맷된 텍스트가 아닌 원시 값 기준 정렬(null은 마지막), 활성 열에 `aria-sort`. 순위 리스트는 `Toplist` 컴포넌트의 opt-in `sortable` prop을 통해 동일한 정렬을 공유하며(약 18개 리스트에 적용 — cost, DNS, hotspots, pareto, scorecard, movers, slowest, efficiency 등), 컴팩트 티저는 고정 top-N을 유지합니다.
- **플로우 아카이브 + Athena 기반 History** — `nfm-dashboard-flows`의 DynamoDB Stream(NEW_IMAGE)이 transform Lambda → Kinesis Firehose(Glue 스키마 기반 Parquet 변환, 동적 `dt` 파티셔닝) → S3 아카이브 버킷으로 이어지며, Glue에 카탈로그(파티션 프로젝션, 크롤러 없음)되고 전용 Athena 워크그룹으로 조회됩니다. 이는 7일 DynamoDB TTL이 플로우를 삭제하기 전에 아카이브하여, History 페이지(`/history`)가 7일을 넘는 임의 기간을 온디맨드로 조회할 수 있게 합니다. DynamoDB는 핫 운영 저장소(버스트 쓰기, 키 기반 최근 구간 읽기, 7일 TTL)로 유지되고, S3 + Parquet + Athena는 콜드 장기 분석 계층입니다.
- **이상 징후 상세 패널** — `/anomalies`에서 행을 선택하면 엔티티 상세(지표, 현재값 대비 베이스라인, 초과분, 심각도)를 보여주는 우측 슬라이드오버가 열리고, `/topology?focus=<ns/name>`(해당 노드에 포커스) 및 `/network?ns=<namespace>`(네임스페이스 facet 프리셋)로 딥링크됩니다. 패널은 폴링으로 실시간 갱신되며, 이상 징후가 해소되면 자동으로 닫힙니다.
- **네트워크 관측 패리티** — 네트워크 분석 매트릭스의 `port` 목적지 스코프(G1); Insights DNS 탭의 DNS resolver 비교 패널(수집기 소스별 집계 `bySource` 기반 CoreDNS vs Route53 Resolver p50/p95 지연 + 실패율, Route53 Resolver 로그에는 쿼리별 지연이 없어 resolver 지연은 조작된 0 ms 대신 "데이터 없음"으로 표시)(G3); `/alerts`의 복합 조건 하이라이트로 동시에 2개 이상 신호(높은 재전송률 및 윈도우 대비 큰 트래픽 급감)를 위반한 서비스 엔티티 표시(G5, CloudWatch 알람이 아닌 앱 측 신호).
- **릴리스 정보** — 상단 바의 버전을 누르면 `/releases`에서 버전마다 추가, 변경, 수정, 제거된 내용을 봅니다. 내용은 `CHANGELOG.md`의 한국어와 영어 기록입니다.
- **페이지별 한 문장 소개** — 페이지마다 제목 아래에서 무엇을 하는 화면인지 한 문장으로 설명합니다(`PageIntro`, `pageintro.<page>`, 한국어와 영어).
- **운영 리포트** — `/reports`가 플로우 아카이브로 주간 회의와 월간 보고에 쓰는 문서를 만듭니다. 끝난 한 주, 한 달 또는 최대 31일의 기간(한국 시간)을 전체, 클러스터 하나 또는 네임스페이스 하나의 범위로 집계하고 바로 앞 기간과 비교합니다. 문장으로 쓴 요약, 규칙으로 찾은 조치 항목(시작과 마지막 시각, 확인할 화면 링크), 전송량, 신뢰성, 비용, 데이터를 어디까지 믿을 수 있는지 적은 부록이 있습니다. 링크를 열면 같은 문서가 다시 나오며 PDF, Markdown, CSV로 저장합니다(ADR-017).
- **이중 언어·테마·반응형** — 서버가 `nfm-lang` 쿠키로 첫 화면부터 그리는 ko/en i18n(SSE 상태 메시지 포함), 고르기 전에는 OS를 따르는 SnowUI 디자인 토큰의 라이트/다크 테마, iPhone(Safari) 반응형 레이아웃.

## 사전 요구사항

- AWS 계정(`<ACCOUNT_ID>`) 관리자 자격 증명, 리전 `ap-northeast-2`
- CDK 부트스트랩 완료(`cdk bootstrap aws://<ACCOUNT_ID>/ap-northeast-2`, qualifier `hnb659fds`)
- Node.js 22(`.nvmrc`), npm workspaces
- Python 3.13(Lambda 런타임 — 로컬 pytest는 3.9+에서 동작), `boto3`, `pytest`
- Docker — **arm64 이미지 빌드**(arm64 빌드 호스트 또는 buildx 에뮬레이션)
- AWS CLI v2(Secrets Manager / SNS / CloudFormation 조회)
- 기존 인프라 전제: `cc-on-bedrock-vpc`(`vpc-0dfa5610180dfa628`, NAT GW/VPC 엔드포인트 재사용), `nfmMonitors`에 적은 EKS 클러스터, Bedrock `global.anthropic.claude-sonnet-5-6` 접근 권한, ap-northeast-2의 AgentCore 사용 가능

## 설치

```bash
# 저장소 클론
git clone https://github.com/whchoi98/nfm-dashboard.git
cd nfm-dashboard

# 저장소 루트에서 전체 워크스페이스 설치
npm ci

# Python 개발 의존성 설치 (테스트 / 게이트웨이 스크립트용)
cd tools && pip install -r requirements-dev.txt
```

### 배포 가이드

> **참고**: `NfmDash-App`은 synth 시점에 ECR 이미지 태그를 고정하므로 **모든 `cdk` 명령은 `-c imageTag=<tag>`가 필요**합니다(App 이외 스택은 이 값을 사용하지 않으므로 이미지 생성 전에는 아무 placeholder나 가능). 아래 단계는 `TAG=$(git rev-parse --short HEAD)`를 사용합니다.

```bash
TAG=$(git rev-parse --short HEAD)
```

**1. 초기 Cognito 관리자 비밀번호 저장** (Secrets Manager `nfm-dashboard/cognito-admin` — 평문은 코드/템플릿/git에 남지 않음)

```bash
bash scripts/save-cognito-secret.sh
```

**2. 데이터 스택** (DynamoDB 테이블 2개, Collector Lambda, 5분 Scheduler)

```bash
npm -w collector run build
npx -w infra cdk deploy NfmDash-Data -c imageTag=$TAG --require-approval never
```

**3. NFM 온보딩 스택** (Scope, 클러스터별 모니터와 `nfm-vpc-all`, 클러스터별 EKS 애드온, SSM Association, EC2 태깅과 IAM)

```bash
npx -w infra cdk deploy NfmDash-Onboarding -c imageTag=$TAG --require-approval never
```

> 에이전트 설치 후 **첫 데이터는 약 20분** 후에 도착합니다. 그동안 대시보드는 "수집 준비 중" 상태를 표시합니다.

**4. AgentCore 스택 + Gateway 생성** (도구 Lambda 3개 배포 후 boto3로 `nfm-gateway`와 3개 타깃 생성 — Gateway는 CloudFormation 미지원이라 스크립트가 생성하고 MCP URL을 SSM `/nfm-dashboard/gateway-url` SecureString에 기록)

```bash
npx -w infra cdk deploy NfmDash-AgentCore -c imageTag=$TAG --require-approval never
bash scripts/setup-gateway.sh
```

**5. 앱 이미지(arm64) 빌드/푸시 → App 스택** (ECS/ALB/CloudFront/Cognito). 빌드/푸시와 App 배포가 항상 동일 태그를 쓰도록 시작 시 캡처한 `$TAG`를 `build-push.sh`에 **명시적으로** 전달합니다(가이드 중간에 새 커밋이 생겨도 안전).

```bash
bash scripts/build-push.sh "$TAG"   # → "Pushed image tag: <sha>" 출력
npx -w infra cdk deploy NfmDash-App -c imageTag=$TAG --require-approval never
```

CloudFront는 EKS Pod에 연결됩니다. Pod에는 `NfmDash-Eks` 스택과 `k8s/`의 매니페스트가 필요하며, 새 계정에서는 [EKS 전환 런북](docs/runbooks/eks-cutover.md)을 따릅니다.

**6. 운영 알람 스택** (CloudWatch 알람 3종 + SNS)

```bash
npx -w infra cdk deploy NfmDash-Ops -c imageTag=$TAG --require-approval never
```

**7. 스모크 테스트** (라이브 URL 대상 — APP_URL/비밀번호는 CFN 출력과 Secrets Manager에서 자동 주입)

```bash
bash scripts/smoke.sh
```

## 사용법

1. **로그인**: https://dv4r4bnlhlpcx.cloudfront.net 은 `/login`으로 리다이렉트 → "Sign in" → Cognito Hosted UI에서 `admin@whchoi.net`과 저장된 비밀번호로 로그인.
2. **페이지**: `/`(운영 홈: 지금 확인할 것, KPI 4개 + NHI, 관점별 화면) · `/system`(대시보드를 이루는 서비스와 수집, 화면 조회, AI 질문의 상태) · `/clusters`(모든 EKS 클러스터 비교) · `/incidents`(최근 400일의 문제와 담당자, 메모) · `/topology`(네임스페이스 지도, 확인할 연결, 매트릭스) · `/flows`(플로우 테이블/카드) · `/paths`(pod-쌍 경로: pod → node → subnet → AZ → VPC + traversedConstructs + SNAT/DNAT) · `/insights`(Workload Insights) · `/diagnose` · `/agents`(에이전트 커버리지) · `/network`, `/workload`, `/monitors`, `/history`(트래픽 분석과 아카이브) · `/alerts`, `/anomalies`(신호) · `/cost`, `/reports`(비용과 리포트) · `/search`, `/settings`, `/releases`.
3. **AI 챗**: 상단 바의 채팅 버튼을 클릭하고 질문을 입력합니다. 에이전트가 게이트웨이의 27개 MCP 도구(NFM 쿼리, 저장 데이터, VPC/TGW/도달성)를 토큰 단위 SSE 스트리밍으로 호출합니다. 팝업 아이콘은 챗을 별도 창/시트로 분리합니다.
4. **LLM 진단**: `/diagnose` — 최신 토폴로지와 이상 플로우(상위 재전송/타임아웃)를 컨텍스트로 진단을 스트리밍하며, **Regenerate** 버튼으로 다시 실행합니다.
5. **언어/테마**: 상단 바에서 한국어/영어(쿠키 `nfm-lang`에 저장, SSE 상태 메시지 포함 이중 언어)와 라이트/다크 테마를 전환합니다. iPhone 웹(Safari) 반응형.
6. **새로고침과 수동 수집**: 상단 바의 새로고침 버튼은 주기적으로 조회하는 화면을 다시 조회합니다. History와 Search는 각 화면의 입력으로만 다시 조회합니다. 버튼은 수집을 시작하지 않습니다. Collector를 즉시 실행하려면 `POST /api/nfm/refresh`를 호출합니다.

## 구성

컨테이너 환경 변수 — **`scripts/deploy-eks.sh`가 스택 출력에서 읽어 채움**(`k8s/nfm-dashboard.yaml`, 수동 설정 불필요). 사용자 요청 없이 계속 동작하는 ECS 태스크에는 NfmDash-App 스택이 같은 값을 주입합니다:

| 변수 | 설명 | 기본값 |
|----------|-------------|---------|
| `NODE_ENV` | 프로덕션 빌드 모드 | `production` |
| `AUTH_DISABLED` | `authDisabled` CDK 컨텍스트가 켜진 경우에만 존재 — Cognito 세션 게이트 비활성(origin-verify는 유지; ADR-005). ECS 태스크에만 적용되고 Pod에는 없음 | 없음(인증 강제) |
| `AWS_REGION` | AWS SDK 리전 | `ap-northeast-2` |
| `APP_URL` | OAuth redirect_uri 및 절대 URL 구성 | CloudFront 배포 URL |
| `COGNITO_USER_POOL_ID` | JWT 검증(`aws-jwt-verify`) | `ap-northeast-2_xJEbOZ95O` |
| `COGNITO_CLIENT_ID` | OAuth Authorization Code + PKCE | User Pool 앱 클라이언트 ID |
| `COGNITO_DOMAIN` | Hosted UI / 토큰 엔드포인트 | `https://nfm-dashboard-<ACCOUNT_ID>.auth.ap-northeast-2.amazoncognito.com` |
| `TABLE_FLOWS` | 플로우 데이터 읽기 | `nfm-dashboard-flows` |
| `TABLE_META` | 토폴로지/상태 읽기 | `nfm-dashboard-meta` |
| `COLLECTOR_FUNCTION` | `/api/nfm/refresh` 통한 수동 수집 | `nfm-dashboard-collector` |
| `MONITORS` | 모니터의 클러스터와 그 모니터를 포함하는 모니터 | cdk 컨텍스트 `nfmMonitors`(`monitor=cluster=containing monitor,...`, 뒤의 둘은 선택) |
| `ORIGIN_VERIFY_SECRET` | CloudFront 경유 트래픽 검증 — 직접 ALB 접근 차단 | Secrets Manager. `deploy-eks.sh`가 Kubernetes Secret으로 복사 |

기타 런타임 설정(환경 변수 아님):

| 항목 | 위치 | 값 |
|------|-------|-------|
| Gateway MCP URL | SSM SecureString `/nfm-dashboard/gateway-url`(`setup-gateway.sh`가 기록, 앱이 캐싱하여 읽음) | `nfm-gateway` MCP 엔드포인트 |
| LLM 모델 ID | `app/src/lib/bedrock.ts`의 상수 | `global.anthropic.claude-sonnet-5-6`(+ 폴백) |
| Collector Lambda 환경 | NfmDash-Data 스택이 주입 | `TABLE_FLOWS` `TABLE_META` `MONITORS` `CONCURRENCY=5` |
| 로컬 개발 인증 스킵 | `AUTH_DISABLED=1`(프로덕션에서는 `authDisabled` CDK 컨텍스트로만 — ADR-005) | `AUTH_DISABLED=1 npm -w app run dev` |
| E2E | `APP_URL` `E2E_EMAIL` `E2E_PASSWORD` | `scripts/smoke.sh`가 자동 주입 |

## 프로젝트 구조

npm workspaces 모노레포(`infra`, `app`, `collector`, `judge`) + Python 디렉터리(`tools`, `onboarding`)와 Kubernetes 매니페스트(`k8s`).

```text
nfm-dashboard/
  infra/       # AWS CDK (TypeScript) — 9개 스택: NfmDash-Data, NfmDash-Onboarding,
               #   NfmDash-AgentCore, NfmDash-Dns, NfmDash-Eks, NfmDash-App, NfmDash-Ops,
               #   NfmDash-Decider, NfmDash-Incidents
               #   (NfmDash-Data는 플로우 아카이브 파이프라인도 호스팅:
               #    DynamoDB Stream -> transform Lambda -> Firehose -> S3/Parquet -> Glue + Athena)
  app/         # Next.js 16 풀스택 (App Router, Tailwind v4, React Flow 토폴로지,
               #   SnowUI 디자인 토큰, i18n ko/en, 모바일 반응형)
               #   src/app/history (Athena 기반 history 페이지 + history-sort.ts 열 감지),
               #   src/lib/athena.ts (buildHistorySql + runHistoryQuery),
               #   src/lib/topology-map (토폴로지 지도의 카드, 연결, 고정된 자리),
               #   src/lib/use-sortable.ts + src/components/SortableHeader.tsx (정렬 가능한 테이블/리스트)
  collector/   # Collector Lambda (TypeScript, esbuild -> dist/handler.mjs) —
               #   NFM 쿼리/정규화/저장/자동 온보딩;
               #   src/archive-transform.ts -> dist/archive-transform.mjs (DDB Stream -> Firehose 변환)
  judge/       # 이상 판정 Lambda (TypeScript, esbuild -> dist/handler.mjs): 수집마다 판정하고
               #   저장하고 메시지를 보냄. 규칙과 문구는 app/src/lib/incidents에 있음
  tools/       # Gateway MCP 도구 Lambda 3개 (Python 3.13) + create_gateway.py
               #   (Gateway/타깃 생성)
  onboarding/  # NFM 온보딩 CFN Custom Resource Lambda (Python 3.13)
  k8s/         # 대시보드 Pod와 Decider의 매니페스트 (클러스터 icn-eks-01)
  e2e/         # Playwright 스모크 테스트 (라이브 URL 대상)
  scripts/     # save-cognito-secret.sh, build-push.sh, setup-gateway.sh, smoke.sh,
               #   deploy-eks.sh, deploy-decider.sh
  docs/        # 설계 스펙 (docs/superpowers/specs/), 실행 계획, SnowUI 디자인 참조
```

## 테스트

```bash
# 앱 단위 테스트 (Vitest)
npx -w app vitest run

# 앱 타입체크
npx -w app tsc --noEmit

# Collector 단위 테스트 (Vitest)
npm -w collector run test

# Judge unit tests (Vitest)
npm -w judge run test

# Python Lambda 테스트 (pytest — tools/ 및 onboarding/)
cd tools && pytest
cd onboarding && pytest

# 라이브 URL 대상 E2E 스모크 테스트 (Playwright)
bash scripts/smoke.sh
bash scripts/smoke.sh -g login   # 필터링된 서브셋 실행
```

E2E 스위트는 로그인→KPI 흐름, 관점 탭, 화면 사이의 필터 유지, 새로고침 버튼, 영어 서버 HTML, 시스템 구조의 수집 상태와 화면 조회 측정, 실제 챗 SSE 응답, iPhone 뷰포트에서 가로 스크롤 없음을 모두 라이브 URL 대상으로 검증합니다.

## API 문서

Next.js API 라우트(Cognito JWT 필요, 앱 Pod가 서빙):

| 엔드포인트 | 설명 |
|----------|-------------|
| `/api/flows`, `/api/topology`, `/api/paths`, `/api/insights`, `/api/agents` | DynamoDB 및 CloudWatch에서 대시보드 데이터 읽기 |
| `/api/kpis`, `/api/home`, `/api/attention`, `/api/status` | 운영 홈: 선택한 기간의 핵심 지표, 관점별 요약과 순위, 지금 확인할 것, 마지막 수집 시각 |
| `/api/system`, `/api/system/trace` | 시스템 구조: 마지막 수집, 최근 수집 24건, 보관 지표. 화면 조회 한 번과 조회별 시간 |
| `/api/incidents`, `/api/incidents/<id>` | 기간별 이상 목록과 이상 하나의 경과. `PATCH`로 맡기, 메모, 알고 있는 문제 표시 |
| `/api/ai` | 에이전트 루프: Bedrock ConverseStream + `nfm-gateway`(MCP, SigV4), SSE 스트리밍 |
| `/api/diagnose` | DDB 컨텍스트 주입 + ConverseStream 진단 / 재생성, SSE 스트리밍 |
| `/api/clusters`, `/api/monitors`, `/api/network`, `/api/analytics/*`, `/api/alerts`, `/api/anomalies` | 클러스터 비교, 모니터, 네트워크 분석, 분석 렌즈(DNS 포함), 알림과 이상 징후 |
| `/api/history` | S3/Parquet 플로우 아카이브에 대한 온디맨드 Athena 쿼리(임의 기간, `app/src/lib/athena.ts`의 인젝션 방어 SQL) |
| `/api/reports/period` | 끝난 주, 달 또는 직접 고른 기간의 운영 리포트. Athena가 집계 |
| `POST /api/nfm/refresh` | Collector Lambda 수동 호출 |

AgentCore Gateway `nfm-gateway`(MCP, AWS_IAM/SigV4)는 3개 Lambda 타깃에 걸쳐 27개 도구를 노출합니다: `nfm-dashboard-mcp-network`(VPC/TGW/방화벽/도달성 도구 16개), `nfm-dashboard-mcp-nfm`(NFM API 쿼리 도구 5개), `nfm-dashboard-mcp-ddb`(저장 데이터 쿼리 도구 6개). 외부 API 참조는 아래 참고 섹션에 있습니다.

## 기여

1. 저장소를 포크합니다
2. 브랜치를 생성합니다 (`git checkout -b feat/amazing-feature`)
3. 변경 사항을 커밋합니다 (`git commit -m 'feat: add amazing feature'`)
4. 브랜치에 푸시합니다 (`git push origin feat/amazing-feature`)
5. Pull Request를 엽니다

커밋 메시지는 [Conventional Commits](https://www.conventionalcommits.org/)를 사용합니다 (`feat:`, `fix:`, `docs:`, `chore:` 등).

## 라이선스

Proprietary — 이 저장소에는 오픈소스 라이선스 파일이 포함되어 있지 않으며 모든 권리를 보유합니다. UI 디자인은 CC BY 4.0 하의 ByeWind SnowUI를 참조합니다(아래 저작자 표시 섹션 참조).

## 연락처

- 메인테이너: [whchoi98](https://github.com/whchoi98)
- 이메일: whchoi98@gmail.com
- 이슈: https://github.com/whchoi98/nfm-dashboard/issues

## 운영

- **알람**(NfmDash-Ops → SNS 토픽 `nfm-dashboard-alarms`, ALARM 및 OK 모두 알림): `nfm-dashboard-collector-errors`(Lambda Errors >= 1, 연속 3개 5분 주기), `nfm-dashboard-alb-no-healthy-hosts`(HealthyHostCount < 1, 3분간), `nfm-dashboard-alb-5xx`(ELB 5xx > 10 per 5분). 구독:

  ```bash
  aws sns subscribe --topic-arn arn:aws:sns:ap-northeast-2:<ACCOUNT_ID>:nfm-dashboard-alarms \
    --protocol email --notification-endpoint you@example.com
  ```

- **E2E 스모크**: `bash scripts/smoke.sh`(전체) / `bash scripts/smoke.sh -g login`(필터링). 라이브 URL 대상으로 로그인→KPI, 실제 챗 SSE 응답, iPhone 뷰포트 가로 스크롤 없음을 검증합니다.
- **수집 주기**: EventBridge Scheduler가 5분마다 실행합니다. `nfmMonitors`의 모니터마다 주기당 NFM 쿼리 12개, 세 번째 주기에는 28개를 실행하고 Workload Insights를 함께 조회합니다. 동시성은 5이고 지수 백오프를 쓰며 부분 실패를 허용합니다. 데이터 TTL은 7일입니다. 수집 상태는 `nfm-dashboard-meta`와 `/agents` 페이지에서 확인합니다.
- **재배포**: 앱 변경 후 `TAG=$(git rev-parse --short HEAD)`를 캡처한 뒤 `bash scripts/build-push.sh "$TAG"` → `bash scripts/deploy-eks.sh --dry-run "$TAG"` → `bash scripts/deploy-eks.sh "$TAG"`. 태그는 불변이므로 Pod 재시작이 이미지를 바꾸지 않습니다. [배포 런북](docs/runbooks/deploy.md) 참고.
- **비용 참고**(대략): 상시 비용은 Pod 2개가 쓰는 노드(2026-12-30 기준 c6g.large 2대) + 내부 ALB + NAT GW 트래픽이며, 전환이 끝날 때까지 ECS Fargate 태스크 1개(1 vCPU/4GB, arm64)와 공개 ALB도 더해집니다. 사용량 기반 비용은 DynamoDB 온디맨드, Collector/도구 Lambda(5분 주기), CloudFront, NFM 쿼리, 그리고 챗/진단 사용 시 Bedrock 토큰. 미사용 시 Bedrock 비용은 0입니다.

## 저작자 표시

- **UI 디자인**: **ByeWind**의 [SnowUI — Dashboard UI Kit](https://www.figma.com/community/file/1210542873091115123/dashboard-ui-kit-dashboard-free-admin-dashboard), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 라이선스. 이 프로젝트는 SnowUI의 레이아웃, 색상 토큰, 타이포그래피를 참조합니다.
- **패턴 참조**: [whchoi98/awsops](https://github.com/whchoi98/awsops) — AgentCore Gateway/타깃 생성, Lambda MCP 핸들러 계약, SSE 이벤트 규칙, i18n 구조의 원본 패턴.

## 알려진 제한

- **단일 계정/단일 리전**: NFM은 계정/리전당 Scope 1개를 허용합니다(고정 쿼터). 다중 계정/다중 리전, AgentCore Runtime/Memory는 범위 밖입니다.
- **Gateway는 CFN 외부**: `nfm-gateway`는 `scripts/setup-gateway.sh`(boto3)가 생성합니다 — 스택 삭제로는 삭제되지 않으므로 스크립트/콘솔로 정리해야 합니다.
- **모든 cdk 명령에 `-c imageTag` 필요**: App 스택이 synth 시점에 태그를 검증합니다(위 배포 가이드 참조). App 이외 스택만 다루는 cdk 명령에도 placeholder가 필요합니다 — 예: `deploy:data` npm 스크립트는 `-c imageTag=unused`를 전달. 계정의 기존 ECR 리포지토리는 MUTABLE일 수 있으나(신규는 IMMUTABLE로 생성) 배포가 SHA 태그를 고정하므로 실질적 영향은 없습니다.
- **Cognito 토큰 8시간 유효**: 만료 후 재로그인이 필요합니다. 초기 사용자는 `admin@whchoi.net` 뿐입니다(추가 사용자는 콘솔/CLI로 생성).
- **EKS 메타데이터 제약**(NFM 고유): 다른 클러스터의 원격 pod는 해석되지 않고, 컨트롤 플레인 소유 pod는 이름을 노출하지 않으며, `ExternalTrafficPolicy: Cluster`의 NodePort/LB instance 모드는 노드 IP로 보고됩니다.
- **오래된 SSM Agent**: 일부 구형 EC2 인스턴스는 Distributor 설치 전에 `AWS-UpdateSSMAgent`가 필요할 수 있습니다(State Manager Association이 매일 재시도).
- **Collector 알람 사각지대**: Scheduler가 비활성화되어 호출이 0으로 떨어지면 오류 알람이 이를 잡지 못합니다.

## 참고

- 설계 스펙: `docs/superpowers/specs/2026-07-08-nfm-dashboard-design.md`
- [NFM API Reference](https://docs.aws.amazon.com/networkflowmonitor/2.0/APIReference/API_Operations.html) · [KubernetesMetadata](https://docs.aws.amazon.com/networkflowmonitor/2.0/APIReference/API_KubernetesMetadata.html) · [EKS add-on installation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor-agents-kubernetes-eks.html) · [CW metrics](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-NetworkFlowMonitor-cw-metrics.html)

<!-- harness-eval-badge:start -->
![Harness Score](https://img.shields.io/badge/harness-8.1%2F10-green)
![Harness Grade](https://img.shields.io/badge/grade-A-green)
![Last Eval](https://img.shields.io/badge/eval-2026--07--11-blue)
<!-- harness-eval-badge:end -->
