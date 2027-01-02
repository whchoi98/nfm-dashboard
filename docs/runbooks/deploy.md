# Runbook: Production Deploy

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
The procedure for shipping a change to the live NFM Dashboard
(https://dv4r4bnlhlpcx.cloudfront.net, AWS account `<ACCOUNT_ID>`, region
`ap-northeast-2`). Covers building the artifacts, deploying the affected CDK
stack(s), verifying the rollout, running the smoke test, and rolling back.

Production runs on EKS pods since 2026-12-30 (CloudFront, VPC origin, internal ALB, pods).
Users see a new image only after `bash scripts/deploy-eks.sh <image-tag>`. The ECS service in
`NfmDash-App` still runs without user traffic until step 6 of the
[EKS cutover](eks-cutover.md); its image stays `a40ef7e` until then. The pods run `c972fcc`
(v0.25.0) since 2027-01-02, so moving the origin back to ECS also brings back v0.11.

> **Warning:** deploy `NfmDash-App` and `NfmDash-Ops` only from a branch whose
> `infra/cdk.json` has `originTarget` (`main` has it since 2027-01-01). An older branch
> has neither the alias nor the certificate: a deployment from there removes the
> `nfm.whchoi.net` alias and moves the origin back to ECS.

## When to Use
- Deploying an app (Next.js) change → rebuild + push the image, run `scripts/deploy-eks.sh`.
- Deploying a collector or data-tier change (collector Lambda, flows/meta tables,
  the flow-archive pipeline) → rebuild the collector bundle, deploy `NfmDash-Data`.
- Deploying infra-only changes to Ops / Dns / AgentCore / Onboarding stacks.

## Prerequisites
- AWS credentials for account `<ACCOUNT_ID>` with CDK/ECR/ECS/CloudFormation access.
- Docker (buildx, `linux/arm64` — the app image is arm64).
- Node.js + repo dependencies installed (`npm ci` at repo root).
- Working directory: repo root, `/home/ec2-user/my-project/dashboards/nfm-dashboard`.
- **ECR is tag-IMMUTABLE**: a re-push of an existing SHA tag is rejected by
  design. **A new commit = a new tag.** To rebuild the same commit you must pass
  a fresh tag. Pick the deploy tag now (default is the current git short SHA):
  ```bash
  SHA=$(git rev-parse --short HEAD)
  ```

## Procedure

### 1. Build
For an **app** change, build + push the arm64 image to ECR (pushes the immutable
per-commit SHA tag and a convenience `latest`):
```bash
bash scripts/build-push.sh "$SHA"      # -> "Pushed image tag: <SHA>"
```
For a **Data-stack** change (collector and/or the flow-archive transform), build
the collector bundle first — the CDK synth throws if `collector/dist/handler.mjs`
or `collector/dist/archive-transform.mjs` is missing:
```bash
npm -w collector run build             # emits dist/handler.mjs + dist/archive-transform.mjs
npm -w collector run test              # optional but recommended
```
Every `cdk` command builds all stacks and stops when one of these bundles is missing. In a new clone,
build both once.

For a change of the **incidents** (`judge/`, `app/src/lib/incidents/` or a rule of the operations home),
build the judge. Page and messages share these rules, so deploy the app and `NfmDash-Incidents` together:
```bash
npm -w judge run build                 # emits dist/handler.mjs
npm -w judge run replay -- --days 6.75 --out /tmp/replay.json   # only when a rule changed: counts the messages
```

### 2. Deploy (per stack)
**ALL cdk commands require `-c imageTag`.** Only `NfmDash-App` consumes the real
tag; every other stack may pass `-c imageTag=unused`.
```bash
cd infra

# App change (image was built/pushed in step 1 as $SHA):
bash ../scripts/deploy-eks.sh --dry-run "$SHA"     # read the diff first
bash ../scripts/deploy-eks.sh "$SHA"               # waits for the rollout and two healthy targets

# CloudFront, Cognito or other code of the App stack (also replaces the idle ECS task
# when the tag differs from the running one):
npx cdk deploy NfmDash-App --exclusively --require-approval never -c imageTag="$SHA"

# Data-tier change (collector bundle rebuilt in step 1):
npx cdk deploy NfmDash-Data --require-approval never -c imageTag=unused

# Incidents (judge built in step 1); incidentSending defaults to off, see incidents.md:
npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused

# Ops / Dns / AgentCore / Onboarding (infra-only):
npx cdk deploy NfmDash-Ops --exclusively --require-approval never -c imageTag=unused
```
Deploy only the stack(s) you changed. If both app and data changed, deploy
`NfmDash-Data` first, then the app.

`infra/cdk.json` sets `originTarget` to `eks`, which keeps CloudFront on the
internal ALB of the pods. Do not change it outside the [EKS cutover](eks-cutover.md). Add
`--exclusively` to `NfmDash-App` and `NfmDash-Ops` deployments, so that a
dependency such as `NfmDash-Eks` is never deployed along with them.

> **Flow-archive note (first Data deploy / TRIM_HORIZON, no backfill):** the
> archive transform reads the flows DynamoDB Stream from `TRIM_HORIZON`, so
> archiving begins at the records present when the pipeline is created — rows
> written **before** the archive existed are **not backfilled**. Do not expect
> historical flows in the S3/Athena archive for dates before the pipeline's
> first deploy; the 7-day hot window in DynamoDB remains the only source for
> that pre-archive period until it TTL-expires.

### 3. Verify
```bash
cd infra
# a) Stack settled cleanly:
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query "Stacks[0].StackStatus" --output text          # UPDATE_COMPLETE (or CREATE_COMPLETE)

# b) Pods rolled out (app deploys only; deploy-eks.sh already waits for this):
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard
kubectl --context icn-eks-01 -n nfm-dashboard get pods          # 2 pods, READY 1/1

# c) ALB has a healthy target:
#    (HealthyHostCount >= 1 — same signal the NfmDash-Ops alarm watches)

# d) CloudFront edge serving:
curl -s -o /dev/null -w "%{http_code}\n" https://dv4r4bnlhlpcx.cloudfront.net/login   # 200
curl -s -o /dev/null -w "%{http_code}\n" https://dv4r4bnlhlpcx.cloudfront.net/        # 302 (-> Cognito login) — or 200 when the `authDisabled` toggle is on (ADR-005)
```

### 4. Smoke
```bash
bash scripts/smoke.sh          # live E2E; expect every test to pass
```
The script resolves `APP_URL` from the `NfmDash-App` stack output and pulls the
Cognito admin password from Secrets Manager at runtime (never on disk).

## Verification
- [ ] Target stack status is `UPDATE_COMPLETE` / `CREATE_COMPLETE`.
- [ ] (App) Two pods are `READY 1/1`.
- [ ] ALB `HealthyHostCount` is 2.
- [ ] CloudFront `/login` → `200` and `/` → `302` (auth on) / `200` (`authDisabled` toggle).
- [ ] `bash scripts/smoke.sh` → every test passes.
- [ ] No new `NfmDash-Ops` alarm (collector-errors / no-healthy-hosts / alb-5xx) in ALARM.

## Rollback
- **App**: redeploy the previous good image tag — the immutable SHA of the last
  known-good commit is still in ECR:
  ```bash
  bash scripts/deploy-eks.sh "<previous-SHA>"
  ```
  (The pods are replaced one after the other; verify again per step 3–4.)
- **Data / other stacks**: `git checkout <previous-commit>` the infra change,
  rebuild the collector if it changed (`npm -w collector run build`), and
  redeploy the stack. Such a rollback keeps the ingested data.
- **Never delete `NfmDash-Data` to start over.** The flows and meta tables have
  `RemovalPolicy.DESTROY` and go with the stack. Only the S3 archive bucket is `RETAIN`.
- If a deploy fails mid-rollout, CloudFormation auto-rolls-back to the previous
  template; confirm the stack returns to `UPDATE_COMPLETE`/`UPDATE_ROLLBACK_COMPLETE`
  and re-run the smoke test.

## Notes
- Live URL is unchanged across deploys: https://dv4r4bnlhlpcx.cloudfront.net.
- `-c imageTag` is mandatory on every cdk invocation (synth reads it); non-App
  stacks use `-c imageTag=unused`.
- ECR repo `nfm-dashboard-app` is tag-immutable — never reuse a SHA tag.
- On 2027-01-02, both pods ran `c972fcc` and all 20 live tests passed. The previous app image was `8427790` (v0.24.0).

---

<a id="korean"></a>

# 한국어

## 개요
라이브 NFM Dashboard(https://dv4r4bnlhlpcx.cloudfront.net, AWS 계정
`<ACCOUNT_ID>`, 리전 `ap-northeast-2`)에 변경을 배포하는 절차. 아티팩트 빌드,
영향받는 CDK 스택 배포, 롤아웃 검증, 스모크 테스트 실행, 롤백을 다룬다.

2026-12-30부터 운영은 EKS Pod에서 동작한다(CloudFront, VPC Origin, 내부 ALB, Pod).
새 이미지는 `bash scripts/deploy-eks.sh <image-tag>`를 실행해야 사용자에게 보인다.
`NfmDash-App`의 ECS 서비스는 [EKS 전환](eks-cutover.md) 6단계까지 사용자 요청 없이 계속
동작하며, 그때까지 ECS의 이미지는 `a40ef7e`로 둔다. Pod는 2027-01-02부터 `c972fcc`(v0.25.0)으로
동작하므로, 원본을 ECS로 되돌리면 화면도 v0.11로 돌아간다.

> **주의:** `NfmDash-App`과 `NfmDash-Ops`는 `infra/cdk.json`에 `originTarget`이 있는
> 브랜치에서만 배포한다(`main`에는 2027-01-01부터 있다). 그보다 오래된 브랜치에는 별칭과
> 인증서가 없어 거기서 배포하면 `nfm.whchoi.net` 별칭이 지워지고 원본이 ECS로 돌아간다.

## 사용 시점
- 앱(Next.js) 변경 배포 → 이미지 재빌드 + 푸시, `scripts/deploy-eks.sh` 실행.
- 컬렉터 또는 데이터 계층 변경(컬렉터 Lambda, flows/meta 테이블, flow-archive
  파이프라인) → 컬렉터 번들 재빌드, `NfmDash-Data` 배포.
- Ops / Dns / AgentCore / Onboarding 스택의 인프라 전용 변경 배포.

## 사전 요구 사항
- 계정 `<ACCOUNT_ID>`에 대한 CDK/ECR/ECS/CloudFormation 접근 권한이 있는 AWS
  자격 증명.
- Docker(buildx, `linux/arm64` — 앱 이미지는 arm64).
- Node.js + 저장소 의존성 설치(저장소 루트에서 `npm ci`).
- 작업 디렉터리: 저장소 루트, `/home/ec2-user/my-project/dashboards/nfm-dashboard`.
- **ECR은 태그 IMMUTABLE**: 기존 SHA 태그의 재푸시는 설계상 거부된다.
  **새 커밋 = 새 태그.** 동일 커밋을 재빌드하려면 새 태그를 넘겨야 한다. 지금
  배포 태그를 정한다(기본값은 현재 git short SHA):
  ```bash
  SHA=$(git rev-parse --short HEAD)
  ```

## 절차

### 1. 빌드
**앱** 변경의 경우, arm64 이미지를 빌드하여 ECR에 푸시한다(불변 커밋별 SHA 태그와
편의용 `latest`를 푸시):
```bash
bash scripts/build-push.sh "$SHA"      # -> "Pushed image tag: <SHA>"
```
**Data 스택** 변경의 경우(컬렉터 및/또는 flow-archive 변환), 먼저 컬렉터 번들을
빌드한다 — `collector/dist/handler.mjs`나 `collector/dist/archive-transform.mjs`가
없으면 CDK synth가 예외를 던진다:
```bash
npm -w collector run build             # dist/handler.mjs + dist/archive-transform.mjs 생성
npm -w collector run test              # 선택이지만 권장
```
모든 `cdk` 명령은 스택 전체를 만들므로 이 번들 가운데 하나라도 없으면 멈춘다. 새로 clone한 곳에서는 둘 다 한 번
빌드한다.

**이상 이력**의 변경(`judge/`, `app/src/lib/incidents/`, 운영 홈의 규칙)은 판정 Lambda를 빌드한다. 화면과
메시지가 같은 규칙을 쓰므로 앱과 `NfmDash-Incidents`를 함께 배포한다:
```bash
npm -w judge run build                 # dist/handler.mjs 생성
npm -w judge run replay -- --days 6.75 --out /tmp/replay.json   # 규칙을 바꾼 경우에만: 메시지 수를 센다
```

### 2. 배포(스택별)
**모든 cdk 명령에 `-c imageTag`가 필요하다.** 실제 태그를 소비하는 것은
`NfmDash-App`뿐이며, 다른 모든 스택은 `-c imageTag=unused`를 넘겨도 된다.
```bash
cd infra

# 앱 변경(1단계에서 $SHA로 이미지 빌드/푸시됨):
bash ../scripts/deploy-eks.sh --dry-run "$SHA"     # 먼저 차이를 읽는다
bash ../scripts/deploy-eks.sh "$SHA"               # 롤아웃과 정상 대상 2개를 기다린다

# CloudFront, Cognito 등 App 스택의 코드 변경(태그가 실행 중인 것과 다르면
# 요청을 받지 않는 ECS 태스크도 교체된다):
npx cdk deploy NfmDash-App --exclusively --require-approval never -c imageTag="$SHA"

# 데이터 계층 변경(1단계에서 컬렉터 번들 재빌드):
npx cdk deploy NfmDash-Data --require-approval never -c imageTag=unused

# 이상 이력(1단계에서 judge 빌드). incidentSending의 기본값은 off, incidents.md 참고:
npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused

# Ops / Dns / AgentCore / Onboarding(인프라 전용):
npx cdk deploy NfmDash-Ops --exclusively --require-approval never -c imageTag=unused
```
변경한 스택만 배포한다. 앱과 데이터를 모두 변경했다면 `NfmDash-Data`를 먼저,
그다음 앱을 배포한다.

`infra/cdk.json`의 `originTarget`은 `eks`이며 CloudFront가 Pod의 내부 ALB를 쓰게 한다.
[EKS 전환](eks-cutover.md) 밖에서는 바꾸지 않는다. `NfmDash-App`과 `NfmDash-Ops`를
배포할 때는 `--exclusively`를 붙여 `NfmDash-Eks` 같은 의존 스택이 함께 배포되지
않게 하는 것을 권고한다.

> **Flow-archive 주의(첫 Data 배포 / TRIM_HORIZON, 백필 없음):** 아카이브 변환은
> flows DynamoDB Stream을 `TRIM_HORIZON`부터 읽으므로, 아카이빙은 파이프라인이
> 생성될 때 존재하는 레코드에서 시작된다 — 아카이브 존재 **이전**에 쓰인 행은
> **백필되지 않는다.** 파이프라인 최초 배포 이전 날짜의 과거 플로우가 S3/Athena
> 아카이브에 있으리라 기대하지 말 것. 그 아카이브 이전 기간에 대해서는 DynamoDB의
> 7일 hot 윈도가 TTL로 만료되기 전까지 유일한 소스로 남는다.

### 3. 검증
```bash
cd infra
# a) 스택이 정상적으로 안정됨:
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query "Stacks[0].StackStatus" --output text          # UPDATE_COMPLETE (또는 CREATE_COMPLETE)

# b) Pod 롤아웃 완료(앱 배포만 해당. deploy-eks.sh가 이미 기다린다):
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard
kubectl --context icn-eks-01 -n nfm-dashboard get pods          # Pod 2개, READY 1/1

# c) ALB에 정상 타깃 존재:
#    (HealthyHostCount >= 1 — NfmDash-Ops 알람이 감시하는 것과 동일한 신호)

# d) CloudFront 엣지 서빙:
curl -s -o /dev/null -w "%{http_code}\n" https://dv4r4bnlhlpcx.cloudfront.net/login   # 200
curl -s -o /dev/null -w "%{http_code}\n" https://dv4r4bnlhlpcx.cloudfront.net/        # 302 (-> Cognito 로그인) — `authDisabled` 토글 ON이면 200 (ADR-005)
```

### 4. 스모크
```bash
bash scripts/smoke.sh          # 라이브 E2E; 모든 테스트 통과 기대
```
스크립트는 `NfmDash-App` 스택 출력에서 `APP_URL`을 해석하고, 런타임에 Secrets
Manager에서 Cognito 관리자 비밀번호를 가져온다(디스크에 저장하지 않음).

## 검증
- [ ] 대상 스택 상태가 `UPDATE_COMPLETE` / `CREATE_COMPLETE`.
- [ ] (앱) Pod 2개가 `READY 1/1`.
- [ ] ALB `HealthyHostCount`가 2.
- [ ] CloudFront `/login` → `200`, `/` → `302`(인증 ON) / `200`(`authDisabled` 토글).
- [ ] `bash scripts/smoke.sh` → 모든 테스트 통과.
- [ ] `NfmDash-Ops` 알람(collector-errors / no-healthy-hosts / alb-5xx) 신규 ALARM 없음.

## 롤백
- **앱**: 직전 정상 이미지 태그를 재배포한다 — 마지막 known-good 커밋의 불변
  SHA가 여전히 ECR에 있다:
  ```bash
  bash scripts/deploy-eks.sh "<이전-SHA>"
  ```
  (Pod를 하나씩 교체한다. 3~4단계로 재검증.)
- **Data / 기타 스택**: 인프라 변경을 `git checkout <이전-커밋>` 하고, 컬렉터가
  변경되었다면 재빌드(`npm -w collector run build`) 후 스택을 재배포한다.
  이 롤백으로는 수집된 데이터가 삭제되지 않는다.
- **다시 시작하려고 `NfmDash-Data`를 삭제하지 않는다.** flows와 meta 테이블은
  `RemovalPolicy.DESTROY`라서 스택과 함께 삭제된다. `RETAIN`은 S3 아카이브 버킷뿐이다.
- 배포가 롤아웃 도중 실패하면 CloudFormation이 이전 템플릿으로 자동 롤백한다.
  스택이 `UPDATE_COMPLETE`/`UPDATE_ROLLBACK_COMPLETE`로 돌아왔는지 확인하고
  스모크 테스트를 다시 실행한다.

## 참고
- 라이브 URL은 배포 전반에 걸쳐 불변: https://dv4r4bnlhlpcx.cloudfront.net.
- 모든 cdk 호출에 `-c imageTag`가 필수(synth가 읽음). 비-App 스택은
  `-c imageTag=unused`를 사용한다.
- ECR 저장소 `nfm-dashboard-app`은 태그 불변 — SHA 태그를 재사용하지 말 것.
- 2027-01-02에 Pod 두 개 모두 `c972fcc`로 동작하고 운영 테스트 20개가 모두 통과했다. 직전 앱 이미지는 `8427790`(v0.24.0)이다.
