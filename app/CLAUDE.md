# app — Next.js Dashboard Module

## Role
Next.js 16 (App Router) + React 19 dashboard workspace. Serves the UI pages, the entire API surface (`src/app/api/*` route handlers), and all server-side data access for the NFM dashboard. Shipped as a standalone container (see `Dockerfile`) to EKS pods (`../k8s/`).

## Key Files
- `src/app/` — App Router pages: operations home (`/`), system (the system map), clusters (every EKS cluster with its state, problems and KPIs; a name opens the home of that cluster), topology, network, flows, paths, workload, monitors, insights, history, alerts, incidents (problems the judge recorded, with owner and notes), anomalies, diagnose, agents, cost, reports, search, settings, releases (what changed in each version; opened from the version in the top bar), chat-popup, login
- `src/app/home/` — parts of the operations home at `/` (role tabs, "needs attention now" list and panel, KPI row, per-role summaries and rankings, trend and collection cards, deep links); not a route
- `src/app/api/` — route handlers (see `src/app/api/CLAUDE.md`)
- `src/lib/` — data access, Bedrock/MCP clients, i18n, tokens (see `src/lib/CLAUDE.md`)
- `src/components/` — presentational components (see `src/components/CLAUDE.md`)
- Root layout renders the language from the `nfm-lang` cookie (`src/lib/i18n/lang.ts`) and applies the saved or OS theme before hydration.
- `src/instrumentation.ts` — runs once when the server starts and begins to read the flows ahead (ADR-022)
- `src/middleware.ts` — Cognito session gate + CloudFront origin-verify
- Installed app (ADR-015): `src/app/manifest.ts`, `public/sw.js` (stores only `public/offline.html`; its cache name carries the hash of that file, `src/sw.test.ts`), `src/components/ServiceWorker.tsx`, `src/lib/install-prompt.ts` with `src/components/InstallCard.tsx` in the settings
- `tailwind.config.ts` — Tailwind v4 / SnowUI tokens (mirrored by `src/lib/chart-tokens.ts`)
- `Dockerfile` — production image (linux/arm64) built by `scripts/build-push.sh`
- `vitest.config.ts` — test runner config

## Rules
- Commands: `npm -w app run dev` / `npm -w app run build` / `npx -w app vitest run` / `npx -w app tsc --noEmit` (run from repo root).
- All UI strings through `t()` (`src/lib/i18n`), translated in both `ko.json` and `en.json`.
- Chart/UI colors only from `src/lib/chart-tokens.ts` — never hardcode hex values in components.
- AWS SDK usage is server-only (`src/lib`, route handlers); never import it into client components.
- Tests co-located next to source (`*.test.ts` / `*.test.tsx`).
