# ADR-012: EKS Pods behind a CloudFront VPC Origin, with the ALB Owned by CDK

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Status

Accepted — 2026-12-30. Production runs on the pods since 2026-12-30; ECS still runs without user traffic until it is deleted. Cutover: [docs/runbooks/eks-cutover.md](../runbooks/eks-cutover.md).

## Context

The dashboard runs as one ECS Fargate task behind a public ALB, fronted by CloudFront. The requested target is CloudFront, a VPC origin, an internal ALB and EKS pods on the existing cluster `icn-eks-01` in `icn-vpc-01`, keeping the same CloudFront distribution and domain. Design and facts: [the design document](../superpowers/specs/2026-12-30-eks-migration-design.md).

CloudFront and the alarms refer to the load balancer, and both are CDK resources. The pods are Kubernetes resources. One of the two tools has to own the ALB.

## Decision

CDK owns the ALB, its target group, the VPC origin and the pod role (stack `NfmDash-Eks`). Kubernetes registers the pod IPs in that target group with a `TargetGroupBinding` (`k8s/nfm-dashboard.yaml`). The context `originTarget` (`ecs` or `eks`) selects what CloudFront and the ALB alarms point at.

Two replicas run, spread over two availability zones, with a PodDisruptionBudget of at least one.

Rejected: an Ingress that lets the AWS Load Balancer Controller create the ALB. The configuration would be readable from Kubernetes alone, as for other services on this cluster, but CDK would need the ALB address typed in again for the VPC origin and the alarms, and deleting the Ingress would delete the production ALB.

## Effect on the In-Process Cache (ADR-007)

[ADR-007](ADR-007-in-process-version-cache-over-elasticache.md) assumed a single task and asked for a re-evaluation beyond one. With two replicas each pod computes and holds its own cache; nothing is shared between them.

- The first request for a key in each collector version is computed once per pod, so DynamoDB reads for it can be up to twice as many as today.
- For about 15 seconds after a collection the two pods can answer with different versions, so two requests in a row may show different numbers.
- A rolling update or a node consolidation starts the replaced pod with an empty cache.
- Login state is in cookies, so no session stickiness is needed.

This is accepted for two replicas, and no external cache is added. Revisit it if the replica count grows or the duplicated cold computation shows up in response times or DynamoDB cost.

## Consequences

- Deployment has two steps in a fixed order: CDK first, then `scripts/deploy-eks.sh`. An image change after the cutover goes through the script.
- A pod can be deleted or a node drained without deleting the ALB.
- `NfmDash-Eks` exports five values from its first deployment. While another stack imports them, CloudFormation refuses a change that would replace the ALB, target group, listener or VPC origin.
- A rule for port 3000 is added to the node security group that the whole cluster shares. The `TargetGroupBinding` has no `spec.networking`, so the controller adds no rules of its own.
- The pod role has no DynamoDB write actions; the ECS task role has them.
- The `authDisabled` context (ADR-005) has no effect on the pods.
- The port or protocol of a VPC origin that CloudFront uses cannot be changed in place; a new VPC origin is needed.

---

<a id="korean"></a>

# 한국어

## Status

승인됨 — 2026-12-30. 2026-12-30부터 운영은 Pod에서 동작합니다. ECS는 삭제하기 전까지 사용자 요청 없이 계속 동작합니다. 전환 절차는 [docs/runbooks/eks-cutover.md](../runbooks/eks-cutover.md)에 있습니다.

## Context

대시보드는 공개 ALB 뒤의 ECS Fargate 태스크 1개로 동작하고 CloudFront가 앞에 있습니다. 요청받은 목표 구성은 CloudFront, VPC Origin, 내부 ALB, 그리고 `icn-vpc-01`의 기존 클러스터 `icn-eks-01`의 EKS Pod입니다. CloudFront 배포판과 도메인은 그대로 둡니다. 설계와 확인한 사실은 [설계 문서](../superpowers/specs/2026-12-30-eks-migration-design.md)에 있습니다.

CloudFront와 경보는 로드 밸런서를 참조하고 둘 다 CDK 리소스입니다. Pod는 Kubernetes 리소스입니다. ALB는 두 도구 중 하나가 관리해야 합니다.

## Decision

ALB, 대상 그룹, VPC Origin, Pod 역할은 CDK가 관리합니다(스택 `NfmDash-Eks`). Kubernetes는 `TargetGroupBinding`으로 Pod IP를 그 대상 그룹에 등록합니다(`k8s/nfm-dashboard.yaml`). CloudFront와 ALB 경보가 무엇을 가리킬지는 context `originTarget`(`ecs` 또는 `eks`)으로 정합니다.

복제본은 2개이고 가용 영역 두 곳에 분산하며 `PodDisruptionBudget`은 최소 1개입니다.

버린 방식은 AWS Load Balancer Controller가 ALB를 만드는 Ingress입니다. 같은 클러스터의 다른 서비스처럼 Kubernetes만 보면 구성을 알 수 있습니다. 대신 VPC Origin과 경보를 위해 ALB 주소를 CDK에 다시 입력해야 하고 Ingress를 지우면 운영 ALB도 지워집니다.

## 프로세스 내 캐시(ADR-007)에 주는 영향

[ADR-007](ADR-007-in-process-version-cache-over-elasticache.md)은 태스크 1개를 전제로 했고 2개 이상이면 다시 검토하도록 했습니다. 복제본이 두 개면 Pod마다 캐시를 따로 계산해 보관하며 Pod 사이에 공유하지 않습니다.

- 수집 버전마다 키별 첫 요청을 Pod마다 한 번씩 계산합니다. 그 요청의 DynamoDB 읽기는 지금의 최대 두 배가 됩니다.
- 수집 직후 약 15초 동안 두 Pod가 서로 다른 버전으로 응답할 수 있어 연속한 두 요청의 값이 다를 수 있습니다.
- 롤링 업데이트나 노드 통합으로 교체된 Pod는 빈 캐시로 시작합니다.
- 로그인 정보는 쿠키에 있어 세션 고정은 필요 없습니다.

복제본 두 개에서는 이 영향을 수용하고 외부 캐시를 추가하지 않습니다. 복제본을 늘리거나 중복된 첫 계산이 응답 시간이나 DynamoDB 비용에 나타나면 다시 검토합니다.

## Consequences

- 배포는 CDK를 먼저, `scripts/deploy-eks.sh`를 다음에 실행하는 두 단계가 됩니다. 전환 이후의 이미지 변경은 이 스크립트로 배포합니다.
- Pod를 지우거나 노드를 비워도 ALB는 남습니다.
- `NfmDash-Eks`는 첫 배포부터 값 다섯 개를 내보냅니다. 다른 스택이 가져다 쓰는 동안에는 CloudFormation이 ALB, 대상 그룹, 리스너, VPC Origin을 교체하는 변경을 거부합니다.
- 클러스터 전체가 공유하는 노드 보안 그룹에 3000번 규칙이 추가됩니다. `TargetGroupBinding`에 `spec.networking`이 없어 컨트롤러는 따로 규칙을 만들지 않습니다.
- Pod 역할에는 DynamoDB 쓰기 권한이 없습니다. ECS 태스크 역할에는 있습니다.
- `authDisabled` context(ADR-005)는 Pod에 적용되지 않습니다.
- CloudFront가 쓰고 있는 VPC Origin의 포트나 프로토콜은 바로 바꿀 수 없어 새 VPC Origin이 필요합니다.
