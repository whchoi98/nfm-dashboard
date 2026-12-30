# EKS 이전 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 운영 중인 대시보드를 같은 CloudFront 배포판과 도메인으로 `icn-eks-01`의 Pod에서 제공한다.

**Architecture:** CDK의 새 스택 `NfmDash-Eks`가 내부 ALB, 대상 그룹, VPC Origin, Pod Identity 역할을 만들고 `k8s/`의 매니페스트가 `TargetGroupBinding`으로 Pod를 등록한다. 배포판의 원본은 CDK context `originTarget`(`ecs` 또는 `eks`)으로 정한다. 코드 작업(Task 1~6)을 끝낸 뒤 운영 작업(Task 7~12)을 한 단계씩 승인받아 실행한다.

**Tech Stack:** AWS CDK 2.261 (TypeScript, vitest 2), Kubernetes 1.37, AWS Load Balancer Controller 3.7.1, bash, kubectl

**Spec:** `docs/superpowers/specs/2026-12-30-eks-migration-design.md`

## Global Constraints

- 승인 범위: Task 1~6은 로컬 코드와 로컬 커밋이다. Task 7~12는 AWS와 클러스터를 변경하므로 **작업마다 사용자의 승인을 따로 받는다**. push는 하지 않는다.
- 작업 위치: `a40ef7e`(`fix/guardduty-agent-pull`)에서 만든 브랜치 `feat/eks-migration`의 별도 worktree. 화면 개편은 원래 체크아웃에서 계속한다.
- 앱 코드(`app/src`)는 변경하지 않는다. 운영 이미지는 전환이 끝날 때까지 `a40ef7e`로 고정한다.
- 모든 `cdk` 명령에 `-c imageTag=`를 붙이고 스택 이름을 적는다. `NfmDash-App` 배포에는 `--exclusively`를 쓴다.
- 모든 `kubectl` 명령에 `--context icn-eks-01`을 쓴다. 네임스페이스 `nfm-dashboard` 밖의 리소스는 변경하지 않는다.
- 계정 ID는 파일에 적지 않는다(`this.account` 또는 실행 시 조회). 비밀값과 로그인 쿠키는 출력, 명령 인자, 파일에 남기지 않는다.
- 고정 값

| 이름 | 값 |
|---|---|
| 공식 주소 | `nfm.whchoi.net` |
| 인증서 | `us-east-1`, id `7d53182a-2a2a-4225-a319-4f94030561b7`, 최소 `TLSv1.2_2021` |
| VPC | `vpc-02639535ebfce45b3` (`icn-vpc-01`) |
| Private 서브넷 a, b, c, d | `subnet-0cf192f7718374fc6`, `subnet-0559928fa7c135be4`, `subnet-0657e5cee50ef1644`, `subnet-096951b8d12a462ee` |
| 노드 보안 그룹 | `sg-0838bf952d03658e0` |
| CloudFront VPC Origin 보안 그룹 | `sg-0b15882a7cdbe4ca3` |
| 클러스터, 네임스페이스, ServiceAccount | `icn-eks-01`, `nfm-dashboard`, `nfm-dashboard` |

- 코드 주석과 커밋 메시지는 영어로 쓴다. 코드 작업의 마지막 단계는 `npm -w infra run test`와 `npm -w infra run build`가 통과한 뒤 커밋하는 것이며, 아래에서는 "검증 후 커밋"으로 적는다.

## Review Focus

1. Secrets Manager 값을 옮길 때 끝에 줄바꿈이 붙으면 모든 요청이 403을 받는다. 앱이 받는 값은 원본과 바이트까지 같아야 한다. (Task 4)
2. readiness가 ALB보다 엄격하면 무거운 조회 중에 Pod가 대상 그룹에서 빠진다. 75초까지는 빠지지 않아야 한다. (Task 3)
3. 원본만 바꾸는 배포가 `NfmDash-Ops`가 쓰는 내보내기를 지우면 실패한다. 어느 원본에서도 내보내기 세 개가 남아야 한다. (Task 5)
4. 현재 kubectl 설정이나 AWS 자격 증명이 다른 클러스터를 가리키면 배포 스크립트가 아무것도 바꾸지 않고 멈춰야 한다. (Task 4)
5. 채팅 응답을 받는 중에 Pod가 교체되어도 응답이 끝까지 와야 한다. (Task 9)

---

## 1부. 코드

### Task 1: 도메인, 인증서, 로그인 주소

**Files:**
- Modify: `infra/lib/app-stack.ts`, `infra/test/app-stack.test.ts`

**Interfaces:**
- Produces: `AppStack`의 출력 `AppUrl`이 `https://nfm.whchoi.net`이 된다. 출력 `DistributionId`, `UserPoolId`, `ClientId`, `CognitoDomain`은 그대로다.

- [ ] **Step 1: worktree를 준비한다.** superpowers:using-git-worktrees를 따른다. 설계와 이 계획을 옮겨 `docs: add EKS migration design and plan`으로 커밋한다. 이어서 `npm ci`, `npm -w collector run build`(CDK가 모든 스택을 합성할 때 `collector/dist`를 읽는다), 원래 체크아웃의 `infra/cdk.context.json`(git에서 제외된 VPC 조회 결과) 복사를 한다.
  확인: `npm -w infra run test` 전체 통과

- [ ] **Step 2: 실패하는 테스트를 작성한다**

```ts
it('CloudFront serves nfm.whchoi.net with the existing us-east-1 certificate', () => {
  template().hasResourceProperties('AWS::CloudFront::Distribution', { DistributionConfig: Match.objectLike({
    Aliases: ['nfm.whchoi.net'],
    ViewerCertificate: {
      AcmCertificateArn: 'arn:aws:acm:us-east-1:123456789012:certificate/7d53182a-2a2a-4225-a319-4f94030561b7',
      MinimumProtocolVersion: 'TLSv1.2_2021', SslSupportMethod: 'sni-only' } }) });
});
it('login lands on nfm.whchoi.net and still accepts the cloudfront.net address', () => {
  // CallbackURLs[0] === 'https://nfm.whchoi.net/api/auth/callback', LogoutURLs[0] === 'https://nfm.whchoi.net/login'
  // both lists have length 2 and entry [1] references the distribution DomainName
  // task definition env APP_URL === 'https://nfm.whchoi.net'
});
```

- [ ] **Step 3: 실행해 실패를 확인한다.** `npm -w infra run test -- app-stack` → 새 테스트 두 개 FAIL

- [ ] **Step 4: 구현한다.** 상수 `DOMAIN_NAME`, `CERTIFICATE_ID`를 `app-stack.ts` 위쪽에 둔다. 인증서 ARN은 `this.account`로 만든다. 파일 앞의 순환 참조 설명에서 `APP_URL`이 고정 주소가 된 부분을 고친다.

- [ ] **Step 5: 검증 후 커밋한다.** `fix(infra): keep the nfm.whchoi.net alias and make it the login address`

---

### Task 2: `NfmDash-Eks` 스택

**Files:**
- Create: `infra/lib/app-permissions.ts`, `infra/lib/eks-app-stack.ts`, `infra/test/eks-app-stack.test.ts`
- Modify: `infra/lib/app-stack.ts`, `infra/bin/nfm-dashboard.ts`

**Interfaces:**
- Produces:
  - `appRuntimeStatements(stack: cdk.Stack, opts: { dynamoWrite: boolean }): iam.PolicyStatement[]`
  - `class EksAppStack extends cdk.Stack { readonly alb: elbv2.ApplicationLoadBalancer; readonly targetGroup: elbv2.ApplicationTargetGroup; readonly vpcOrigin: cloudfront.VpcOrigin }`
  - 출력 `TargetGroupArn`

- [ ] **Step 1: 지금 템플릿을 저장한다.** `cd infra && npx cdk synth NfmDash-App -c imageTag=a40ef7e > <scratch>/app-before.yaml`

- [ ] **Step 2: 실패하는 테스트를 작성한다**

```ts
it('ALB is internal, in the four private subnets, protected, idle 120 s')
  // Scheme 'internal'; Subnets equal the four ids; deletion_protection.enabled 'true'; idle_timeout.timeout_seconds '120'
it('only CloudFront VPC origins reach the ALB and only this ALB reaches the pods on 3000')
  // exactly 2 AWS::EC2::SecurityGroupIngress: 80 from sg-0b15882a7cdbe4ca3, and 3000 on GroupId sg-0838bf952d03658e0
  // from this ALB's group; no CidrIp anywhere
it('target group: ip, 3000, /api/health, 15 s x 5, healthy 2, deregistration 300 s')
it('VPC origin talks http on port 80')                     // OriginProtocolPolicy 'http-only', HTTPPort 80
it('pod identity binds nfm-dashboard/nfm-dashboard on icn-eks-01')
  // trust principal pods.eks.amazonaws.com with sts:AssumeRole and sts:TagSession
it('the pod role cannot write to DynamoDB')                // no Put, Update, Delete or BatchWrite action
it('the pod role has every other statement of the ECS task role')
```

- [ ] **Step 3: 실행해 실패를 확인한다.** `npm -w infra run test -- eks-app-stack` → FAIL(모듈 없음)

- [ ] **Step 4: 구현한다.** VPC는 조회하지 않고 `ec2.Vpc.fromVpcAttributes`에 위 표의 ID를 적는다. 노드 보안 그룹은 `fromSecurityGroupId`로 가져와 `addIngressRule(albSg, tcp(3000), 'nfm-dashboard: internal ALB to app pods')`를 쓴다. 대상은 등록하지 않는다. `app-stack.ts`의 Task Role 문장은 `appRuntimeStatements(this, { dynamoWrite: true })`로 바꾼다.

- [ ] **Step 5: 운영 템플릿이 그대로인지 확인한다.** Step 1의 명령을 다시 실행해 비교한다. 차이가 없어야 한다.

- [ ] **Step 6: 검증 후 커밋한다.** `feat(infra): add the EKS ALB, VPC origin and pod role stack`

---

### Task 3: Kubernetes 매니페스트

**Files:**
- Create: `k8s/nfm-dashboard.yaml`, `k8s/CLAUDE.md`, `infra/test/k8s-manifest.test.ts`

**Interfaces:**
- Produces: `envsubst`로 채우는 변수 7개: `APP_IMAGE`, `TARGET_GROUP_ARN`, `APP_URL`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_DOMAIN`, `MONITORS`. Secret 이름 `nfm-dashboard-origin-verify`, 키 `ORIGIN_VERIFY_SECRET`

- [ ] **Step 1: 이미지가 제한된 권한으로 동작하는지 먼저 확인한다**

```bash
docker run -d --name nfm-eks-check --user 1000:1000 --read-only --tmpfs /tmp \
  --tmpfs /srv/app/.next/cache:uid=1000 -e AUTH_DISABLED=1 -p 127.0.0.1:3100:3000 nfm-dashboard-app:a40ef7e
```

  `/api/health`와 `/`가 200이고 `docker logs`에 `EROFS`, `EACCES`가 없어야 한다. 다른 쓰기 경로가 나오면 `emptyDir`를 추가하고 `k8s/CLAUDE.md`에 적는다. 확인 후 이 컨테이너만 삭제한다.

- [ ] **Step 2: 실패하는 테스트를 작성한다**(YAML 파서를 추가하지 않고 텍스트로 검사한다)

```ts
it('the pod gets the ECS environment plus KEEP_ALIVE_TIMEOUT and ORIGIN_VERIFY_SECRET')
  // names from /^\s+- name: ([A-Z][A-Z0-9_]+)$/gm equal the task definition names plus these two
it('readiness tolerates as much as the ALB: periodSeconds 15, failureThreshold 5')
it('no secret value and no 12-digit account id appears in the file')
```

- [ ] **Step 3: 매니페스트를 작성한다.** 순서는 Namespace, ServiceAccount, Service, TargetGroupBinding, PodDisruptionBudget, Deployment다. readiness gate는 Pod가 생성될 때 추가되므로 `TargetGroupBinding`이 Deployment보다 먼저 있어야 한다.

| 항목 | 값 |
|---|---|
| Namespace 레이블 | `elbv2.k8s.aws/pod-readiness-gate-inject: enabled`, `pod-security.kubernetes.io/enforce: restricted` |
| 배포 | 복제본 2, `maxUnavailable: 0`, `maxSurge: 1`, PDB `minAvailable: 1` |
| 배치 | nodeSelector `karpenter.sh/nodepool: general`, `kubernetes.io/arch: arm64`. zone 분산 `maxSkew: 1`, `minDomains: 2`, `DoNotSchedule`, `matchLabelKeys: [pod-template-hash]` |
| 자원 | 요청 `500m`과 `1Gi`, 메모리 한도 `4Gi`, CPU 한도 없음 |
| 상태 확인 | startup `/api/health` 2초 x 60. readiness `/api/health` 15초 x 5, timeout 5초. liveness TCP 3000, 30초 x 10 |
| 종료 | `preStop.sleep.seconds: 20`, `terminationGracePeriodSeconds: 330` |
| 보안 | uid와 gid 1000, `runAsNonRoot`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false`, capabilities `ALL` 제거, seccomp `RuntimeDefault`, `automountServiceAccountToken: false` |
| 쓰기 경로 | `emptyDir`: `/tmp`, `/srv/app/.next/cache` |
| annotation | `instrumentation.opentelemetry.io/inject-{nodejs,java,python,dotnet}: "false"`, `sidecar.istio.io/inject: "false"` |
| 추가 환경 변수 | `KEEP_ALIVE_TIMEOUT: "125000"` |

- [ ] **Step 4: 검증 후 커밋한다.** `feat(k8s): add the dashboard manifests for icn-eks-01`

---

### Task 4: 배포 스크립트와 확인 스크립트

**Files:**
- Create: `scripts/deploy-eks.sh`, `scripts/verify-origin.sh`, `infra/test/deploy-eks.test.ts`
- Modify: `scripts/CLAUDE.md`

**Interfaces:**
- Consumes: Task 3의 변수와 Secret 이름, 스택 출력 `AppUrl`, `UserPoolId`, `ClientId`, `CognitoDomain`(`NfmDash-App`), `TargetGroupArn`(`NfmDash-Eks`), `infra/cdk.json`의 `nfmMonitors`
- Produces:
  - `scripts/deploy-eks.sh [--dry-run] <image-tag>`
  - `scripts/verify-origin.sh <base-url>`: 로그인 쿠키는 `e2e/.auth.json`의 `nfm_id_token`에서 읽는다. 실패가 하나라도 있으면 종료 코드 1

- [ ] **Step 1: 실패하는 테스트를 작성한다.** 임시 디렉터리에 호출을 기록하는 가짜 `aws`와 `kubectl`을 만들고 `PATH` 앞에 두어 스크립트를 실행한다.

```ts
it('stops before any change when the kubectl server is not the endpoint of icn-eks-01 in this account')
it('stops when the image tag is not in ECR')
it('--dry-run calls no apply, create, delete or patch')
it('stores the origin-verify value byte for byte, without a trailing newline')   // stdin of the secret command
it('never prints the origin-verify value')                                       // stdout and stderr
it('the placeholders in k8s/nfm-dashboard.yaml are exactly the ones the script fills')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npm -w infra run test -- deploy-eks` → FAIL

- [ ] **Step 3: `deploy-eks.sh`를 작성한다.** 순서는 다음과 같다. 계정과 클러스터 확인, ECR 태그 확인, 스택 출력 조회, `envsubst`(변수 이름을 명시), `kubectl diff`, Namespace 적용, Secret 적용(`create secret --from-file=ORIGIN_VERIFY_SECRET=/dev/stdin --dry-run=client -o yaml`을 `apply --server-side`로 연결), 나머지 적용, `rollout status --timeout=10m`, 대상 그룹의 정상 대상 2개 확인. `--dry-run`은 `kubectl diff`까지만 한다. 네임스페이스가 아직 없으면 렌더링한 결과의 리소스 목록을 출력한다.

- [ ] **Step 4: `verify-origin.sh`를 작성한다.** 쿠키는 `curl -K`의 표준 입력으로 전달한다. 항목마다 상태 코드와 걸린 시간을 출력한다.

| 요청 | 기대 |
|---|---|
| `GET /api/health`, `GET /login` | 200 |
| 쿠키 없는 `GET /api/overview` | 401 |
| 쿠키 있는 `GET /api/overview` | 200 |
| 쿠키 있는 `GET /api/analytics/cost?range=7d` | 60초 안에 200 |
| 쿠키 있는 `POST /api/ai` | `event: chunk` 두 번 이상, `event: done` 한 번, `event: error` 없음 |

- [ ] **Step 5: 운영에서 `verify-origin.sh`를 확인한다.** `bash scripts/smoke.sh`로 쿠키를 만든 뒤 `bash scripts/verify-origin.sh https://dv4r4bnlhlpcx.cloudfront.net` → 모두 통과. 조회와 채팅 한 번만 하므로 운영을 변경하지 않는다.

- [ ] **Step 6: 검증 후 커밋한다.** `feat(scripts): add EKS deploy and origin verification scripts`

---

### Task 5: 원본 전환과 임시 배포판

**Files:**
- Create: `infra/lib/dashboard-distribution.ts`, `infra/lib/app-stacks.ts`, `infra/lib/eks-test-distribution-stack.ts`, `infra/test/app-stacks.test.ts`
- Modify: `infra/lib/app-stack.ts`, `infra/bin/nfm-dashboard.ts`, `infra/cdk.json`(`"originTarget": "ecs"`)

**Interfaces:**
- Consumes: `EksAppStack`의 `alb`, `targetGroup`, `vpcOrigin`
- Produces:
  - `dashboardBehaviors(origin: cloudfront.IOrigin): Pick<cloudfront.DistributionProps, 'defaultBehavior' | 'additionalBehaviors' | 'httpVersion'>`
  - `interface AppStackProps extends cdk.StackProps { readonly eksOrigin?: { alb: elbv2.IApplicationLoadBalancer; vpcOrigin: cloudfront.IVpcOrigin } }`
  - `buildAppStacks(app: cdk.App, env: cdk.Environment): { eks: EksAppStack; app: AppStack; ops: OpsAlarmsStack; test?: EksTestDistributionStack }`: context `originTarget`이 `ecs`와 `eks`가 아니면 오류. `testDistribution=true`일 때만 `NfmDash-EksTest`를 만든다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

```ts
it("originTarget 'ecs' keeps the public ALB as the only origin")      // CustomOriginConfig, no VpcOriginConfig
it("originTarget 'eks' uses the VPC origin with 60 s read and keepalive and the X-Origin-Verify header")
it('the alias, certificate and behaviors are the same for both targets')
it('App keeps the three exports Ops imports, whichever target is selected', () => {
  expect(exportNames('ecs')).toHaveLength(3);
  expect(exportNames('eks')).toEqual(exportNames('ecs'));
});
it("Ops watches the EKS ALB and target group when originTarget is 'eks'")
it('rejects any other originTarget')
it('the test distribution exists only with testDistribution=true, has no alias and the same behaviors')
```

- [ ] **Step 2: 실행해 실패를 확인한다.** `npm -w infra run test -- app-stacks` → FAIL

- [ ] **Step 3: 구현한다.** `AppStack`에서 `this.exportValue()`로 `alb.loadBalancerFullName`, `targetGroup.targetGroupFullName`, `listener.listenerArn`을 고정한다. VPC Origin에는 `origins.VpcOrigin.withVpcOrigin(vpcOrigin, { domainName: alb.loadBalancerDnsName, ... })`를 쓴다. 임시 배포판은 비밀값을 이름 `nfm-dashboard/origin-verify`의 동적 참조로 읽는다.

- [ ] **Step 4: 기본값에서 운영 템플릿이 그대로인지 확인한다.** Task 2의 결과와 `cdk synth NfmDash-App`을 비교한다. 차이가 없어야 한다. `npx cdk list -c imageTag=a40ef7e`에 `NfmDash-EksTest`가 없어야 한다.

- [ ] **Step 5: 검증 후 커밋한다.** `feat(infra): select the CloudFront origin with the originTarget context`

---

### Task 6: 문서

**Files:**
- Create: `docs/decisions/ADR-012-eks-pods-behind-vpc-origin.md`(010과 011은 화면 개편에서 쓴다), `docs/runbooks/eks-cutover.md`
- Modify: `infra/CLAUDE.md`, `docs/runbooks/deploy.md`, `docs/reference/iac.md`, `docs/reference/infrastructure.md`, `docs/reference/security.md`

- [ ] **Step 1: ADR을 작성한다.** 선택한 방식(CDK가 ALB를 만들고 `TargetGroupBinding`으로 등록), 버린 방식(Ingress), 복제본 두 개가 메모리 캐시(ADR-007)에 주는 영향을 적는다.
- [ ] **Step 2: 런북을 작성한다.** Task 7~12의 명령, 기대 결과, 되돌리기를 옮긴다. `origin-verify` 값을 바꿀 때 CloudFront와 Pod를 갱신하는 순서도 적는다.
- [ ] **Step 3: 나머지 문서를 갱신한다.** 전환 전이므로 현재 운영은 ECS이고 EKS는 준비 상태라고 적는다. 기존 문서처럼 영어와 한국어를 함께 갱신한다.
- [ ] **Step 4: 커밋한다.** `docs: describe the EKS target and the cutover runbook`

Task 6이 끝나면 브랜치 전체를 검토한 뒤 2부로 넘어간다.

---

## 2부. 운영 (작업마다 승인)

작업마다 같은 순서를 따른다. 바꿀 대상과 되돌리는 방법을 사용자에게 알리고 승인을 받는다. 변경 세트를 만들어 내용을 확인한 뒤 실행하고, 확인 항목을 통과하면 결과를 보고한다. 예상에 없는 변경이나 실패가 있으면 멈춘다.

```bash
# prepare, inspect, execute (run from infra/)
npx cdk deploy <Stack> --exclusively -c imageTag=a40ef7e --method=prepare-change-set --change-set-name <name>
aws cloudformation describe-change-set --stack-name <Stack> --change-set-name <name> \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
aws cloudformation execute-change-set --stack-name <Stack> --change-set-name <name>
```

### Task 7: 1단계, 별칭과 인증서와 로그인 주소

**바뀌는 것:** `NfmDash-App`의 배포판, Cognito 클라이언트, ECS 작업 정의와 서비스. ECS 작업이 한 번 교체된다.

> 전체 검토 뒤 이 작업은 두 번의 배포(1a, 1b)로 나눴다. 한 번에 배포하다 롤백되면 별칭과 인증서가 지워진다. 순서는 `docs/runbooks/eks-cutover.md` 1단계를 따른다.

- [ ] **Step 1: 배포판을 다시 비교한다.** 템플릿과 다른 항목이 별칭과 인증서뿐이어야 한다. 다른 항목이 있으면 CDK에 먼저 추가한다.
- [ ] **Step 2: 변경 세트 `eks-stage1`을 확인한다.** 배포판과 Cognito 클라이언트는 `Modify`에 교체 없음, 작업 정의는 교체, 서비스는 `Modify`여야 한다. 다른 리소스가 있으면 멈춘다.
- [ ] **Step 3: 실행하고 확인한다.** 두 주소의 `/api/health`가 200이다. `bash scripts/smoke.sh`가 `nfm.whchoi.net`에서 통과한다. `APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login`이 통과하고 마지막 주소가 `nfm.whchoi.net`이다. 나머지 테스트는 쿠키가 새 주소에만 있어 `cloudfront.net`으로 실행하지 않는다.
- **되돌리기:** `APP_URL`만 `cloudfront.net` 주소로 되돌려 배포한다. 별칭과 인증서는 남긴다.

### Task 8: 2단계, EKS 리소스

**바뀌는 것:** 새 스택 `NfmDash-Eks`(ALB, 대상 그룹, VPC Origin, 역할), 공용 노드 보안 그룹 `sg-0838bf952d03658e0`에 규칙 하나 추가, 네임스페이스 `nfm-dashboard`. 사용자 트래픽은 그대로 ECS로 간다.

- [ ] **Step 1: `NfmDash-Eks`를 배포한다.** 변경 세트에 `Add`만 있어야 한다. VPC Origin이 `Deployed`가 될 때까지 기다린다.
- [ ] **Step 2: `bash scripts/deploy-eks.sh --dry-run a40ef7e`의 출력을 사용자에게 보인 뒤 `--dry-run` 없이 실행한다.**
- [ ] **Step 3: 확인한다.** Pod 두 개가 서로 다른 AZ에서 `Ready`이고 대상 두 개가 `healthy`다. `port-forward`에서 `/api/health`는 200, 헤더 없는 `/`는 403이다. Pod 로그에 자격 증명 오류와 쓰기 오류가 없다. 노드 보안 그룹의 기존 규칙이 그대로다.
- **되돌리기:** 네임스페이스 `nfm-dashboard`를 삭제한 뒤 스택을 삭제한다. ALB 삭제 방지를 먼저 해제한다.

### Task 9: 3단계, 임시 배포판 시험

**바뀌는 것:** 임시 스택 `NfmDash-EksTest`를 만들고 시험 후 삭제한다.

- [ ] **Step 1: 배포한다.** `-c testDistribution=true`를 붙인다.
- [ ] **Step 2: `bash scripts/verify-origin.sh https://<임시 주소>`가 모두 통과한다.** 7일 조회 시간을 운영과 비교해 기록한다.
- [ ] **Step 3: 가용성을 확인한다.** `/api/health`를 초마다 60번 요청하는 동안 Pod를 하나 종료한다. 실패가 없어야 한다. 새 Pod가 준비된 뒤 나머지 Pod로 한 번 더 한다.
- [ ] **Step 4: 채팅 중 교체를 확인한다.** 채팅 응답을 받는 중에 `rollout restart`를 실행한다. `event: done`까지 와야 한다. 끊기면 `preStop`을 305초로 늘려 다시 시험한다.
- [ ] **Step 5: 임시 스택을 삭제한다.** `npx cdk destroy NfmDash-EksTest -c testDistribution=true -c imageTag=unused`
- **되돌리기:** Step 5와 같다. 운영에는 영향이 없다.

### Task 10: 4단계, 운영 원본 전환

**바뀌는 것:** `NfmDash-App` 배포판의 원본. ECS와 기존 ALB는 계속 동작한다.

- [ ] **Step 1: `infra/cdk.json`의 `originTarget`을 `eks`로 바꾸고 커밋한다.** 이후 배포가 원본을 ECS로 되돌리지 않게 한다. `feat(infra): serve production from EKS`
- [ ] **Step 2: 변경 세트 `eks-stage4`를 확인한다.** 배포판 하나만 `Modify`이고 교체가 없어야 한다.
- [ ] **Step 3: 실행하고 `aws cloudfront wait distribution-deployed`로 기다린다.** 그동안 두 주소의 `/api/health`를 초마다 요청해 실패를 기록한다.
- [ ] **Step 4: 확인한다.** `nfm.whchoi.net`의 e2e 전체, `cloudfront.net`의 `-g login`, `verify-origin.sh`가 통과한다. 쿠키를 붙인 `POST /api/nfm/refresh`를 한 번 호출해 `{"triggered":true}`와 새 수집 시각을 확인한다(화면에는 이 버튼이 없다). 새 ALB의 `RequestCount`가 늘고 기존 ALB는 0에 가까워진다. 30분 동안 새 ALB의 5xx가 0이고 응답 시간을 이전과 비교해 보고한다. 배포판 ID와 DNS 레코드는 바뀌지 않았다.
- **되돌리기:** `npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e -c originTarget=ecs`. 이어서 Step 1의 커밋을 되돌린다.

### Task 11: 5단계, 경보 이동

**바뀌는 것:** `NfmDash-Ops`의 경보 두 개(ALB 5xx, 정상 대상 수)가 보는 대상.

- [ ] **Step 1: `NfmDash-Ops`를 배포한다.** 경보 두 개의 `Modify`만 있어야 한다.
- [ ] **Step 2: 확인한다.** 경보 세 개가 `OK`이고 차원이 새 ALB를 가리킨다. `cdk diff`가 `NfmDash-App`, `NfmDash-Eks`, `NfmDash-Ops`에서 차이가 없다.
- [ ] **Step 3: 문서의 현재 상태를 EKS로 바꾸고 커밋한다.** `docs/architecture.md`, `docs/reference/`, `docs/runbooks/deploy.md`, `docs/runbooks/incident-response.md`, 루트 `CLAUDE.md`. `docs: production runs on EKS`
- **되돌리기:** `NfmDash-Ops`를 `-c originTarget=ecs`로 배포한다.

### Task 12: 6단계, ECS와 기존 ALB 삭제

시작 조건: 사용자가 시점을 정한다. 권고는 Task 11 이후 7일 동안 경보가 없는 것이다.

- [ ] **Step 1: 코드를 정리한다.** `AppStack`에서 ECS 클러스터, 작업 정의, 서비스, ALB, 보안 그룹, `exportValue`와 `eksOrigin` 분기를 삭제하고 context `originTarget`도 삭제한다. Cognito, 배포판, `origin-verify` 비밀값, 관리자 사용자 리소스는 남는지 테스트로 확인한다. `imageTag` 필수 검사도 삭제하고 관련 문서와 스크립트를 고친다.
- [ ] **Step 2: 삭제 목록을 보고하고 승인을 받는다.** `cdk diff NfmDash-App`의 삭제 항목을 그대로 옮긴다. 이 목록을 승인받기 전에는 삭제 방지도 해제하지 않는다.
- [ ] **Step 3: 기존 ALB의 삭제 방지를 해제하고 배포한다.**
- [ ] **Step 4: Task 10 Step 4의 확인을 반복한다.**
- **되돌리기:** Step 1의 커밋을 되돌려 배포하면 ECS와 ALB가 다시 만들어진다. ALB 주소는 달라진다.

## 설계 대응

| 설계의 완료 기준 | 확인하는 작업 |
|---|---|
| 1. 두 주소가 새 Pod의 응답을 반환 | Task 10 Step 4 |
| 2. 배포판 ID와 DNS가 그대로 | Task 10 Step 2, 4 |
| 3. 내부 ALB, 헤더 없는 요청은 403 | Task 2 테스트, Task 8 Step 3 |
| 4. 로그인, 7일 조회, 채팅, 수동 수집 | Task 10 Step 4 |
| 5. Pod를 하나씩 종료해도 200 | Task 9 Step 3 |
| 6. 경보 세 개가 새 ALB에서 `OK` | Task 11 Step 2 |
| 7. `cdk diff`에 별칭과 인증서 차이가 없음 | Task 11 Step 2 |
