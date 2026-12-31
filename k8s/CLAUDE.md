# k8s — Dashboard Manifests (icn-eks-01)

## Role
Plain Kubernetes YAML that runs the Next.js app as pods on the existing cluster `icn-eks-01`. The internal ALB, its target group, the node security group rule and the pod role come from the `NfmDash-Eks` CDK stack.

## Key Files
- `nfm-dashboard.yaml` — Namespace, ServiceAccount, Service, TargetGroupBinding, PodDisruptionBudget, Deployment, in this order: the readiness gate is added when a pod is created, so the binding has to exist before the Deployment
- `decider.yaml` — Strands Decider of the chat (ADR-018, `docs/runbooks/decider.md`): namespace `nfm-decider`, a NodePool for one `g6e.xlarge`, Service, NetworkPolicy, Deployment. Applied by `scripts/deploy-decider.sh`, which fills `DECIDER_IMAGE` and `MODEL_BUCKET`. The node costs about 2.3 USD an hour while the pod exists
- `../infra/test/k8s-manifest.test.ts` — text checks (environment matches the ECS task definition, placeholders, probes, shutdown timing)

## Placeholders
Filled by `envsubst`: `APP_IMAGE`, `TARGET_GROUP_ARN`, `APP_URL`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_DOMAIN`, `MONITORS`. Name exactly these to `envsubst`; add no other `$` to the file.

## Secret
`nfm-dashboard-origin-verify`, key `ORIGIN_VERIFY_SECRET`. `scripts/deploy-eks.sh` creates it from Secrets Manager; it is not in the manifest. The reference is not optional: without the value the middleware skips the origin check, so such a pod must not start.

## Why these values
- Readiness every 15 s, 5 failures: the same tolerance as the target group. A cold lens compute blocks the event loop for tens of seconds (2026-07-15 incident). Liveness is TCP only, for the same reason.
- `KEEP_ALIVE_TIMEOUT=125000`: above the ALB idle timeout of 120 s.
- PDB `unhealthyPodEvictionPolicy: AlwaysAllow`: pods that are not ready can always be evicted, so two unready pods do not block a node drain of the shared cluster.
- `preStop` 20 s, grace period 330 s: the pod keeps serving while it is deregistered, then finishes a chat response of up to 300 s.
- Memory limit 4Gi with a 3072 MB heap: as on ECS (2026-07-14 incident).
- TargetGroupBinding without `spec.networking`: with it the AWS Load Balancer Controller writes rules to the node security group that the whole cluster shares.
- `DECIDER_URL`: the Service of `decider.yaml`. Without it a typed question is answered with all tools; removing it is the way back.
- `automountServiceAccountToken: false`: the app does not call the Kubernetes API. Pod Identity injects its own token volume through its webhook, which does not depend on this field.
- The image is plain Alpine with the `node` program, without npm, and its user is `node` (1000); the pod sets uid and gid 1000 as well.
- `karpenter.sh/do-not-disrupt: "1h"` and a high `disruption-cost`: each pod keeps the computed answers in memory, and Karpenter had moved one two minutes after a rollout. Never `"true"`: the shared node pool has no `terminationGracePeriod`, so an expired node would then wait for this pod forever.

## Writable Paths
The root filesystem is read-only. Two `emptyDir` volumes:
- `/tmp` (64Mi): scratch space for Node and libraries; nothing was written there in the local container check.
- `/srv/app/.next/cache` (256Mi): Next.js cache; the image optimizer (`/_next/image`) creates `images/` there.

A pod that exceeds a `sizeLimit` is evicted.

## Rules
- Apply through `scripts/deploy-eks.sh`, never with `kubectl apply -f` on this file: the placeholders would reach the cluster unfilled and the Secret would be missing.
- A new environment variable in `infra/lib/app-stack.ts` goes here too (the test compares the names).
