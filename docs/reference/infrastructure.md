# Infrastructure / 인프라 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
Runtime infrastructure for the dashboard: a Next.js container image (linux/arm64) runs as two pods on EKS behind an internal ALB, reached by CloudFront through a VPC origin, with Cognito Hosted UI auth and CloudWatch operational alarms. Live at https://nfm.whchoi.net and https://dv4r4bnlhlpcx.cloudfront.net (account `<ACCOUNT_ID>`, `ap-northeast-2`).

Production runs on EKS since 2026-12-30: CloudFront, VPC origin, internal ALB, two pods on `icn-eks-01`. The ECS service and its public ALB described below still run without user traffic until they are deleted; see [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md) and the [cutover runbook](../runbooks/eks-cutover.md).

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| App container image | `app/Dockerfile` | Next.js standalone build, linux/arm64. The last stage is plain Alpine with the `node` program: npm is not in it, since 65 of the 69 findings of the ECR scan came from there |
| App stack | `infra/lib/app-stack.ts` | `NfmDash-App`: ECR image → ECS Fargate (arm64) behind ALB, fronted by CloudFront, Cognito Hosted UI (PKCE); login can be temporarily disabled via the `authDisabled` context but is currently OFF — login enforced (ADR-005) |
| Ops alarms stack | `infra/lib/ops-alarms.ts` | `NfmDash-Ops`: CloudWatch alarms on the collector and on the ALB / target group of the selected origin (`NfmDash-Eks`) |
| Image build script | `scripts/build-push.sh` | Builds and pushes the app image to ECR (tag = git sha) |
| Smoke test | `scripts/smoke.sh`, `e2e/smoke.spec.ts` | Playwright e2e smoke against the live CloudFront URL |
| EKS stack (production) | `infra/lib/eks-app-stack.ts` | `NfmDash-Eks`: internal ALB in `icn-vpc-01`, CloudFront VPC origin, pod role |
| Decider (GPU node) | `k8s/decider.yaml`, `scripts/deploy-decider.sh`, `infra/lib/decider-stack.ts` | One `g6e.xlarge` with the Strands Decider for the chat, reachable only by the dashboard pods; [runbook](../runbooks/decider.md) |
| Incidents | `infra/lib/incidents-stack.ts`, `judge/` | A Lambda that judges each collection and sends messages; [runbook](../runbooks/incidents.md) |
| Kubernetes manifest (production) | `k8s/nfm-dashboard.yaml` | Deployment, Service, TargetGroupBinding and PodDisruptionBudget. Karpenter leaves a new pod alone for an hour; see `k8s/CLAUDE.md` |
| EKS scripts | `scripts/deploy-eks.sh`, `scripts/verify-origin.sh` | Apply the manifest; check a dashboard address |

### 3. Key Decisions
<!-- TODO: list 3-5 decisions or link to docs/decisions/ADR-*.md -->

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `infra/lib/app-stack.ts` — header comment documents the ALB → CloudFront → Cognito circular-dependency resolution and the origin-verify secret wiring; ALB ingress is restricted to the CloudFront origin-facing managed prefix list
- `app/Dockerfile` — image built by `scripts/build-push.sh <sha>` and deployed to the pods with `scripts/deploy-eks.sh <sha>`
- `infra/lib/ops-alarms.ts` — takes `alb` / `targetGroup` props from AppStack (see `infra/bin/nfm-dashboard.ts`)
- `app/src/app/api/health/route.ts` — unauthenticated ALB target-group healthcheck endpoint

### 5. Cross-references
<!-- TODO -->
- Related modules: `infra/CLAUDE.md`, `app/CLAUDE.md`
- Related ADRs: `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`
- Related runbooks: `docs/runbooks/deploy.md`, `docs/runbooks/eks-cutover.md`

<a id="korean"></a>
## 한국어

### 1. 개요
대시보드 런타임 인프라: Next.js 컨테이너 이미지(linux/arm64)가 내부 ALB 뒤 EKS Pod 2개에서 실행된다. CloudFront는 VPC Origin으로 그 ALB에 연결하고, 인증은 Cognito Hosted UI가 맡으며, CloudWatch 운영 알람이 붙는다. 라이브: https://nfm.whchoi.net, https://dv4r4bnlhlpcx.cloudfront.net (계정 `<ACCOUNT_ID>`, `ap-northeast-2`).

2026-12-30부터 운영은 EKS에서 동작한다(CloudFront, VPC Origin, 내부 ALB, `icn-eks-01`의 Pod 2개). 아래에 적은 ECS 서비스와 공개 ALB는 삭제하기 전까지 사용자 요청 없이 계속 동작한다. [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md)와 [전환 런북](../runbooks/eks-cutover.md) 참조.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| 앱 컨테이너 이미지 | `app/Dockerfile` | Next.js standalone 빌드, linux/arm64. 마지막 단계는 `node` 실행 파일만 있는 Alpine이다. ECR 검사에서 나온 69건 중 65건이 npm에서 나왔기 때문에 npm을 포함하지 않는다 |
| App 스택 | `infra/lib/app-stack.ts` | `NfmDash-App`: ECR 이미지 → ALB 뒤 ECS Fargate(arm64), CloudFront 프론팅, Cognito Hosted UI(PKCE); 로그인은 `authDisabled` 컨텍스트로 임시 비활성화할 수 있으나 현재는 OFF — 로그인 강제 상태(ADR-005) |
| Ops 알람 스택 | `infra/lib/ops-alarms.ts` | `NfmDash-Ops`: 컬렉터와 선택한 원본(`NfmDash-Eks`)의 ALB/타깃그룹을 보는 CloudWatch 알람 |
| 이미지 빌드 스크립트 | `scripts/build-push.sh` | 앱 이미지를 ECR에 빌드/푸시 (태그 = git sha) |
| 스모크 테스트 | `scripts/smoke.sh`, `e2e/smoke.spec.ts` | 라이브 CloudFront URL 대상 Playwright e2e 스모크 |
| EKS 스택(운영) | `infra/lib/eks-app-stack.ts` | `NfmDash-Eks`: `icn-vpc-01`의 내부 ALB, CloudFront VPC Origin, Pod 역할 |
| Decider(GPU 노드) | `k8s/decider.yaml`, `scripts/deploy-decider.sh`, `infra/lib/decider-stack.ts` | 챗봇용 Strands Decider를 실행하는 `g6e.xlarge` 1대. 대시보드 Pod만 연결할 수 있다. [런북](../runbooks/decider.md) |
| 이상 이력 | `infra/lib/incidents-stack.ts`, `judge/` | 수집마다 판정하고 메시지를 보내는 Lambda. [런북](../runbooks/incidents.md) |
| Kubernetes 매니페스트(운영) | `k8s/nfm-dashboard.yaml` | Deployment, Service, TargetGroupBinding, PodDisruptionBudget. Karpenter는 새 Pod를 1시간 동안 옮기지 않는다. `k8s/CLAUDE.md` 참조 |
| EKS 스크립트 | `scripts/deploy-eks.sh`, `scripts/verify-origin.sh` | 매니페스트 적용, 대시보드 주소 확인 |

### 3. 주요 결정
<!-- TODO: 3-5개 결정 나열 또는 docs/decisions/ADR-*.md 링크 -->

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `infra/lib/app-stack.ts` — 헤더 주석에 ALB → CloudFront → Cognito 순환 의존성 해소와 origin-verify 시크릿 배선이 문서화됨; ALB 인그레스는 CloudFront origin-facing 관리형 prefix list로 제한
- `app/Dockerfile` — `scripts/build-push.sh <sha>`로 빌드하고 `scripts/deploy-eks.sh <sha>`로 Pod에 배포
- `infra/lib/ops-alarms.ts` — AppStack의 `alb` / `targetGroup` props 사용 (`infra/bin/nfm-dashboard.ts` 참조)
- `app/src/app/api/health/route.ts` — 비인증 ALB 타깃그룹 헬스체크 엔드포인트

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `infra/CLAUDE.md`, `app/CLAUDE.md`
- 관련 ADR: `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`
- 관련 런북: `docs/runbooks/deploy.md`, `docs/runbooks/eks-cutover.md`
