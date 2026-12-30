# scripts — Operational Shell Scripts

## Role
Operational shell scripts for building/deploying the app image, running the live smoke gate, provisioning the AgentCore gateway, and one-time developer/credential setup. Account `<ACCOUNT_ID>`, region `ap-northeast-2`.

## Key Files
- `build-push.sh` — builds the arm64 app image (`app/Dockerfile`, Next.js standalone) and pushes to ECR repo `nfm-dashboard-app`. Tag defaults to the current git short SHA. Repo is tag-IMMUTABLE: a new commit = a new tag; re-pushing an existing SHA is rejected. Also pushes a convenience `latest` (warn-only on failure; the SHA tag is authoritative).
- `smoke.sh` — live E2E gate: resolves `APP_URL` from the `NfmDash-App` `AppUrl` output, mirrors the `authDisabled` CDK context into `E2E_AUTH_DISABLED` (skipping the Secrets Manager password fetch when auth is off), otherwise pulls `E2E_PASSWORD` from `nfm-dashboard/cognito-admin`, then runs `npx playwright test --config e2e/playwright.config.ts` (extra args pass through). See `e2e/CLAUDE.md`.
- `deploy-eks.sh [--dry-run] <image-tag>` — applies `k8s/nfm-dashboard.yaml` to `icn-eks-01`: stops unless the server of the kubectl context `icn-eks-01` is the endpoint of that cluster in this account; checks the tag in ECR and that the secret can be described; fills the placeholders from the `NfmDash-App` and `NfmDash-Eks` outputs and `infra/cdk.json`; `kubectl diff`; then applies the Namespace, the Secret `nfm-dashboard-origin-verify` (from Secrets Manager `nfm-dashboard/origin-verify`, through pipes only, server-side apply) and the manifest, waits for the rollout and for exactly two healthy targets. `--dry-run` ends after the diff. Test: `infra/test/deploy-eks.test.ts` (fake `aws` and `kubectl`).
- `verify-origin.sh <base-url>` — checks a dashboard address: health and login page, one API with and without the cookie, a 7-day lens, one history query (Athena, Glue, S3) and one chat question, which passes only when a tool was called and the gateway fallback did not happen. Reads the `nfm_id_token` cookie from `e2e/.auth.json` (run `smoke.sh` first; `VERIFY_AUTH_FILE` overrides the path) and sends it only to https, or to http on this machine. Exit 1 if any check fails. Test: `infra/test/verify-origin.test.ts` (local HTTP server).
- `setup-gateway.sh` — AgentCore gateway provisioning: reads `GatewayRoleArn` from the `NfmDash-AgentCore` stack output and runs `python3 tools/create_gateway.py <role-arn>`.
- `save-cognito-secret.sh` — prompts for the Cognito admin password and stores it in Secrets Manager `nfm-dashboard/cognito-admin` (create-or-put). The AppStack custom resource reads it at deploy time; never echo or commit secrets.
- `make-icons.mjs` — draws the icons of the installed app (`app/public/icons/`, `app/src/app/{icon,apple-icon}.png`) with the `sharp` of Next.js. Run it only after a change of the letter or the color, and commit the files.
- `setup.sh` — new-dev setup: `npm install` (all workspaces), builds the collector bundle, seeds `.env` from `.env.example`, then runs `install-hooks.sh`.
- `install-hooks.sh` — installs a `.git/hooks/commit-msg` hook that strips `Co-Authored-By:` lines from commit messages.

## Rules
- Deploys go in order: `bash scripts/build-push.sh <sha>` then `cd infra && npx cdk deploy <Stack> -c imageTag=<sha>` (all cdk commands need `-c imageTag`; non-App stacks may use `-c imageTag=unused`).
- EKS deployment order: `build-push.sh <sha>` (skip for a tag already in ECR), `cdk deploy NfmDash-App --exclusively` (its `AppUrl` output is the login address the pods get), `cdk deploy NfmDash-Eks`, `deploy-eks.sh --dry-run <sha>`, `deploy-eks.sh <sha>`, then `verify-origin.sh <address>` once CloudFront serves the pods.
- The pods read the origin-verify value only at start, and CloudFront resolves it only at deploy time. A changed value needs `kubectl --context icn-eks-01 -n nfm-dashboard rollout restart deployment/nfm-dashboard` after `deploy-eks.sh`, and a CloudFront update; `deploy-eks.sh` does not restart pods for it.
- Secrets live only in Secrets Manager / process env — never on disk, never in git or CFN templates.
