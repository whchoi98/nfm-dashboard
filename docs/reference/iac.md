# Infrastructure as Code / IaC 구현 상세

[![English](https://img.shields.io/badge/Language-English-blue)](#english)
[![한국어](https://img.shields.io/badge/Language-한국어-red)](#korean)

<a id="english"></a>
## English

### 1. Overview
All AWS resources are defined in the `infra` workspace with AWS CDK v2 (TypeScript): nine stacks instantiated from `bin/nfm-dashboard.ts` (plus the temporary `NfmDash-EksTest`), env pinned to account `<ACCOUNT_ID>` / `ap-northeast-2`. Production runs on EKS (`NfmDash-Eks` and `k8s/`) behind the CloudFront distribution of `NfmDash-App`. The ECS service in `NfmDash-App` still runs without user traffic until it is deleted; see the [cutover runbook](../runbooks/eks-cutover.md).

### 2. Components
| Component | Path | Purpose |
|---|---|---|
| CDK app entry | `infra/bin/nfm-dashboard.ts` | Instantiates the stacks; App, Ops, Eks and EksTest are wired by `buildAppStacks` |
| Origin selection | `infra/lib/app-stacks.ts` | Context `originTarget` (`ecs` or `eks`, no default in code, `cdk.json` holds `eks`) picks the CloudFront origin and the ALB that Ops watches |
| Shared distribution settings | `infra/lib/dashboard-distribution.ts` | Behaviors, origin timeouts, origin-verify header and secret name |
| EKS stack | `infra/lib/eks-app-stack.ts` | `NfmDash-Eks` (production): internal ALB, target group, CloudFront VPC origin, Pod Identity role |
| Decider stack | `infra/lib/decider-stack.ts` | `NfmDash-Decider`: model bucket, ECR repository, pod role and alarm of the Strands Decider; the GPU node comes from `k8s/decider.yaml` ([ADR-018](../decisions/ADR-018-decider-on-its-own-gpu-node.md)) |
| Incidents stack | `infra/lib/incidents-stack.ts` | `NfmDash-Incidents`: table, judge Lambda with its own role, schedule, SNS topic and two alarms. The context `incidentSending` (`on` or `off`, default `off`, anything else stops the synth) switches the messages on. Build `judge` first ([ADR-021](../decisions/ADR-021-incident-judge.md)) |
| Test distribution stack | `infra/lib/eks-test-distribution-stack.ts` | `NfmDash-EksTest`: temporary, only with `-c testDistribution=true` |
| Data stack | `infra/lib/data-stack.ts` | `NfmDash-Data`: DynamoDB tables + collector Lambda + schedule + flow-archive pipeline (DDB Streams → transform Lambda → Firehose Parquet → S3 + Glue/Athena) |
| Onboarding stack | `infra/lib/nfm-onboarding-stack.ts` | `NfmDash-Onboarding`: NFM monitors, agent add-ons and roles of the clusters in `nfmMonitors` (`infra/cdk.json`), never of other clusters; read the warning about its first deployment in `docs/runbooks/onboarding.md` |
| AgentCore stack | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: MCP tool Lambdas (Python 3.13, arm64) + gateway IAM role |
| App stack | `infra/lib/app-stack.ts` | `NfmDash-App`: Fargate + ALB + CloudFront + Cognito runtime; `authDisabled` context toggles the login gate; currently OFF (login enforced), ADR-005 |
| Ops stack | `infra/lib/ops-alarms.ts` | `NfmDash-Ops`: CloudWatch alarms |
| DNS stack | `infra/lib/dns-stack.ts` | `NfmDash-Dns`: Route 53 Resolver query log for the VPC of every cluster (`CLUSTER_VPCS`, ADR-024) and the CoreDNS log script, which runs only when its `Version` changes |
| Config / tests | `infra/cdk.json`, `infra/cdk.context.json`, `infra/test/` | CDK config, cached context, stack tests (vitest) |

### 3. Key Decisions
<!-- TODO: list 3-5 decisions or link to docs/decisions/ADR-*.md -->
- Flow archive infra co-located in `NfmDash-Data` (not a separate stack): enabling the DynamoDB stream mutates the `Flows` Table construct and `grantStreamRead`/`DynamoEventSource` need the L2 object in-scope, so this avoids a cross-stack stream-ARN export. Fixed resource names let `NfmDash-App` reference them by ARN.
- Firehose Parquet conversion, Glue catalog, and Athena workgroup use **L1 `Cfn*`** constructs — the stable L2 `DeliveryStream` does not expose `DataFormatConversionConfiguration`, and Glue/Athena have no L2 in `aws-cdk-lib` (alpha not installed). Glue table columns MUST match the transform Lambda's `FlatFlowRow` exactly or Firehose routes records to the `errors/` prefix.
- The EKS ALB belongs to CDK and the pods register through a `TargetGroupBinding`: [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md).

### 4. Code Pointers
<!-- TODO: 3-7 entries; paths must be valid (checked by /sync-docs) -->
- `infra/bin/nfm-dashboard.ts` — single source of truth for stack names, ordering, and the pinned env
- Deploy: `cd infra && npx cdk deploy <Stack> --require-approval never -c imageTag=<sha>` — EVERY cdk command needs `-c imageTag` (non-App stacks: `-c imageTag=unused`); root `package.json` script `deploy:data` builds the collector first
- `infra/lib/app-stack.ts` — the only stack consuming `imageTag`; read its header comment before changing resource ordering
- `infra/lib/app-stacks.ts` — how `originTarget` wires App, Ops, Eks and EksTest

### 5. Cross-references
<!-- TODO -->
- Related modules: `infra/CLAUDE.md`
- Related ADRs: `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`
- Related runbooks: `docs/runbooks/deploy.md`, `docs/runbooks/eks-cutover.md`, `docs/runbooks/decider.md`, `docs/runbooks/incidents.md`

<a id="korean"></a>
## 한국어

### 1. 개요
모든 AWS 리소스는 `infra` 워크스페이스에서 AWS CDK v2(TypeScript)로 정의된다. `bin/nfm-dashboard.ts`에서 9개 스택(임시 `NfmDash-EksTest` 제외)을 생성하며, env는 계정 `<ACCOUNT_ID>` / `ap-northeast-2`로 고정. 운영은 `NfmDash-App`의 CloudFront 배포판 뒤에 있는 EKS(`NfmDash-Eks`와 `k8s/`)에서 동작한다. `NfmDash-App`의 ECS 서비스는 삭제하기 전까지 사용자 요청 없이 계속 동작한다. [전환 런북](../runbooks/eks-cutover.md) 참조.

### 2. 구성요소
| 구성요소 | 경로 | 목적 |
|---|---|---|
| CDK 앱 엔트리 | `infra/bin/nfm-dashboard.ts` | 스택 생성; App, Ops, Eks, EksTest는 `buildAppStacks`가 연결 |
| 원본 선택 | `infra/lib/app-stacks.ts` | context `originTarget`(`ecs` 또는 `eks`, 코드에 기본값 없음, `cdk.json`의 값은 `eks`)이 CloudFront 원본과 Ops가 보는 ALB를 정한다 |
| 공용 배포판 설정 | `infra/lib/dashboard-distribution.ts` | 캐시 동작, 원본 타임아웃, origin-verify 헤더와 비밀값 이름 |
| EKS 스택 | `infra/lib/eks-app-stack.ts` | `NfmDash-Eks`(운영): 내부 ALB, 대상 그룹, CloudFront VPC Origin, Pod Identity 역할 |
| Decider 스택 | `infra/lib/decider-stack.ts` | `NfmDash-Decider`: Strands Decider의 모델 버킷, ECR 저장소, Pod 역할, 알람. GPU 노드는 `k8s/decider.yaml`로 만든다([ADR-018](../decisions/ADR-018-decider-on-its-own-gpu-node.md)) |
| 이상 스택 | `infra/lib/incidents-stack.ts` | `NfmDash-Incidents`: 테이블, 전용 역할을 쓰는 판정 Lambda, 일정, SNS 토픽, 알람 2종. 컨텍스트 `incidentSending`(`on` 또는 `off`, 기본값 `off`, 다른 값이면 synth가 중단됨)으로 메시지를 켠다. 먼저 `judge`를 빌드한다([ADR-021](../decisions/ADR-021-incident-judge.md)) |
| 임시 배포판 스택 | `infra/lib/eks-test-distribution-stack.ts` | `NfmDash-EksTest`: `-c testDistribution=true`일 때만 생성하는 임시 스택 |
| Data 스택 | `infra/lib/data-stack.ts` | `NfmDash-Data`: DynamoDB 테이블 + collector Lambda + 스케줄 + flow 아카이브 파이프라인(DDB Streams → transform Lambda → Firehose Parquet → S3 + Glue/Athena) |
| Onboarding 스택 | `infra/lib/nfm-onboarding-stack.ts` | `NfmDash-Onboarding`: `nfmMonitors`(`infra/cdk.json`)에 있는 클러스터의 NFM 모니터, 에이전트 애드온, 역할. 다른 클러스터는 건드리지 않음. 첫 배포의 주의 사항은 `docs/runbooks/onboarding.md` 참조 |
| AgentCore 스택 | `infra/lib/agentcore-stack.ts` | `NfmDash-AgentCore`: MCP 툴 Lambda(Python 3.13, arm64) + 게이트웨이 IAM 롤 |
| App 스택 | `infra/lib/app-stack.ts` | `NfmDash-App`: Fargate + ALB + CloudFront + Cognito 런타임; `authDisabled` 컨텍스트가 로그인 게이트를 토글; 현재는 OFF(로그인 강제), ADR-005 |
| Ops 스택 | `infra/lib/ops-alarms.ts` | `NfmDash-Ops`: CloudWatch 알람 |
| DNS 스택 | `infra/lib/dns-stack.ts` | `NfmDash-Dns`: 클러스터별 VPC의 Route 53 Resolver 쿼리 로그(`CLUSTER_VPCS`, ADR-024)와 `Version`이 바뀔 때만 실행되는 CoreDNS 로그 스크립트 |
| 설정/테스트 | `infra/cdk.json`, `infra/cdk.context.json`, `infra/test/` | CDK 설정, 컨텍스트 캐시, 스택 테스트(vitest) |

### 3. 주요 결정
<!-- TODO: 3-5개 결정 나열 또는 docs/decisions/ADR-*.md 링크 -->
- flow 아카이브 인프라는 `NfmDash-Data`에 함께 배치(별도 스택 아님): DynamoDB 스트림 활성화는 `Flows` 테이블 construct를 변경하고 `grantStreamRead`/`DynamoEventSource`가 L2 객체를 필요로 하므로, 크로스 스택 stream-ARN export를 피한다. 고정 리소스 이름으로 `NfmDash-App`이 ARN으로 참조한다.
- Firehose Parquet 변환·Glue 카탈로그·Athena 워크그룹은 **L1 `Cfn*`** construct 사용 — 안정 L2 `DeliveryStream`은 `DataFormatConversionConfiguration`을 노출하지 않고, Glue/Athena는 `aws-cdk-lib`에 L2가 없다(alpha 미설치). Glue 테이블 컬럼은 transform Lambda의 `FlatFlowRow`와 정확히 일치해야 하며, 어긋나면 Firehose가 레코드를 `errors/` 프리픽스로 보낸다.
- EKS용 ALB는 CDK가 관리하고 Pod는 `TargetGroupBinding`으로 등록한다: [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md).

### 4. 코드 포인터
<!-- TODO: 3-7개 항목; 경로는 실재해야 함 (/sync-docs가 점검) -->
- `infra/bin/nfm-dashboard.ts` — 스택 이름·순서·고정 env의 단일 소스
- 배포: `cd infra && npx cdk deploy <Stack> --require-approval never -c imageTag=<sha>` — 모든 cdk 명령에 `-c imageTag` 필수(비-App 스택은 `-c imageTag=unused`); 루트 `package.json`의 `deploy:data`는 collector 빌드를 선행
- `infra/lib/app-stack.ts` — `imageTag`를 소비하는 유일한 스택; 리소스 순서 변경 전 헤더 주석 필독
- `infra/lib/app-stacks.ts` — `originTarget`이 App, Ops, Eks, EksTest를 연결하는 방식

### 5. 상호 참조
<!-- TODO -->
- 관련 모듈: `infra/CLAUDE.md`
- 관련 ADR: `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`
- 관련 런북: `docs/runbooks/deploy.md`, `docs/runbooks/eks-cutover.md`, `docs/runbooks/decider.md`, `docs/runbooks/incidents.md`
