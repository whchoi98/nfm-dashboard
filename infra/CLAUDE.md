# infra — AWS CDK Module

## Role
CDK v2 (TypeScript) app defining all AWS infrastructure. Nine stacks, env pinned to account `<ACCOUNT_ID>` / `ap-northeast-2` in `bin/nfm-dashboard.ts`:
`NfmDash-Data`, `NfmDash-Onboarding`, `NfmDash-AgentCore`, `NfmDash-App`, `NfmDash-Ops`, `NfmDash-Dns`, `NfmDash-Eks`, `NfmDash-Decider`, `NfmDash-Incidents` (plus the temporary `NfmDash-EksTest`, only with `-c testDistribution=true`).

Production runs on EKS (`NfmDash-Eks`, `k8s/`) behind the distribution of `NfmDash-App`. The ECS service of `NfmDash-App` still runs without user traffic; the remaining cutover steps are in `docs/runbooks/eks-cutover.md` (ADR-012).

## Key Files
- `bin/nfm-dashboard.ts` — app entry; App, Ops, Eks and EksTest are wired by `buildAppStacks`
- `lib/app-stacks.ts` — the `originTarget` context (`ecs` | `eks`, no default; `cdk.json` sets it) selects the CloudFront origin and which ALB/target group Ops watches. AppStack always exports the three values Ops imports
- `lib/dashboard-distribution.ts` — behaviors and VPC origin shared by the production and the test distribution; origin timeouts and header (`originOptions`) and `ORIGIN_VERIFY_SECRET_NAME`
- `lib/eks-test-distribution-stack.ts` — temporary distribution on the VPC origin: default certificate, no alias
- `lib/data-stack.ts` — DynamoDB tables + collector Lambda + schedule + flow-archive pipeline: `flows` stream (`NEW_IMAGE`) → transform Lambda (`archive-transform.handler`) → Firehose L1 `CfnDeliveryStream` (Parquet, dynamic-partition by `dt`) → S3 archive bucket, catalogued by Glue L1 `CfnDatabase`/`CfnTable` (`nfm_dashboard.flows_archive`, partition projection) + Athena L1 `CfnWorkGroup` (`nfm-dashboard`). Glue columns MUST match the transform Lambda's `FlatFlowRow` (minus `dt`) or Firehose routes records to `errors/`. Fixed resource names (account `<ACCOUNT_ID>`) — no cross-stack export
- `lib/nfm-onboarding-stack.ts` — NFM monitors, agent add-ons and roles of the clusters in `nfmMonitors`, never of other clusters. Its first deployment after v0.20.0 must come when all monitors exist: a rollback would run the old Lambda code, which installs the agent on every cluster of the account (`docs/runbooks/onboarding.md`)
- `lib/agentcore-stack.ts` — AgentCore MCP tool Lambdas (Python 3.13, arm64) + gateway IAM role
- `lib/app-stack.ts` — ECR image → ECS Fargate (arm64) behind ALB, fronted by CloudFront, Cognito Hosted UI (PKCE). The distribution carries the alias `nfm.whchoi.net` (the login address) with an existing us-east-1 ACM certificate imported by ARN; keep both, or a deploy removes them from the live distribution. Header comment documents the ALB → CloudFront → Cognito circular-dependency resolution — read it before touching ordering. The `authDisabled` context injects `AUTH_DISABLED=1` into the task env, disabling only the middleware session gate (Cognito resources + origin-verify stay; ADR-005). Currently OFF — login enforced. Task tuning from the 2026-07-14/15 incidents: 4096 MiB memory + `NODE_OPTIONS=--max-old-space-size=3072` (heap failures exit 134, not cgroup 137) and target-group `unhealthyThresholdCount: 5` (75s tolerance so a slow cold 24h lens compute can't crash-loop the task).
- `lib/eks-app-stack.ts` + `lib/app-permissions.ts` — EKS migration: internal ALB, CloudFront VPC origin and Pod Identity role on existing `icn-vpc-01`/`icn-eks-01`, imported by id (the node security group is cluster-shared: only add the port 3000 rule). `appRuntimeStatements` is shared with the ECS task role; the pod role writes to `nfm-incidents` only (`incidentTableStatement`: read, put, update, no delete). It always exports the five values App, Ops and EksTest import, so its template is the same for every `originTarget`
- `lib/decider-stack.ts` — `NfmDash-Decider` (ADR-018): bucket and ECR repository for copies of the model and image, pod role, alarm on questions without an answer of the Decider. It imports and exports nothing; the GPU node comes from Karpenter (`k8s/decider.yaml`)
- `lib/incidents-stack.ts` — `NfmDash-Incidents` (ADR-021): table `nfm-incidents` (kept when the stack is deleted), judge Lambda from `judge/dist` with a role of its own, schedule every minute, topic, two alarms on `nfm-dashboard-alarms`. Reserved concurrency 1 and no retries are part of the logic: two runs at a time would send a message twice. Context `incidentSending` (`on` | `off`, default `off`). It imports and exports nothing
- `lib/ops-alarms.ts` — CloudWatch alarms on the collector and on the ALB/target group of the selected origin
- `lib/dns-stack.ts` — DNS resources
- `cdk.json`, `cdk.context.json` — CDK config/context; `nfmMonitors` is the one list of monitors (`name=cluster=containing monitor`) for the collector, the judge, the pods (`scripts/deploy-eks.sh` reads it) and onboarding; `test/` — stack tests (vitest)

## Rules
- ALL cdk commands require `-c imageTag`: `cd infra && npx cdk deploy <Stack> --require-approval never -c imageTag=<sha>`. Non-App stacks may use `-c imageTag=unused`.
- The App image is built/pushed by `bash scripts/build-push.sh <sha>` BEFORE deploying `NfmDash-App` with that tag.
- Deploying `NfmDash-Data` requires a fresh collector build (`npm -w collector run build`), deploying `NfmDash-Incidents` a fresh build of the judge (`npm -w judge run build`). Every cdk command builds all stacks, so all of them stop when `collector/dist` or `judge/dist/handler.mjs` is missing.
- Auth toggle: set `authDisabled: true` in `cdk.json` context (or `-c authDisabled=true`) to disable login on App deploys; remove it (default) to enforce login. The env-only flag needs no image rebuild — redeploy `NfmDash-App` with any pushed `imageTag` (ADR-005).
- After deploy, verify with `bash scripts/smoke.sh`.
