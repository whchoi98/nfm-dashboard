# Runbook: Strands Decider (Question Routing of the Chat)

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
The Strands Decider 12B tells the chat which of ten analyses a typed question means
(ADR-016). It runs as one pod on a `g6e.xlarge` of its own in `icn-eks-01` (ADR-018):

```text
dashboard pods (nfm-dashboard) → Service decider.nfm-decider:8080 → pod decider
NodePool nfm-decider → one g6e.xlarge    S3 bucket → model files    ECR nfm-decider → image
```

The chat works without it. A typed question then gets the answer with all tools, which is
slower and costs more. The node costs about 2.3 USD an hour, everything together about
1,695 USD a month.

## When to Use
- The alarm `nfm-dashboard-decider-fallback` is in `ALARM`.
- The Decider has to be created, updated, paused or removed.
- The wording of the ten analyses changed and the hit rate has to be measured again.

## Prerequisites
- AWS credentials for account `<ACCOUNT_ID>` in `ap-northeast-2`, a kubectl context `icn-eks-01`.
- Read access to the bucket and the ECR repository of the `ow-on-gpu` project, only for step 2.
- Run the commands from the repository root.

## Procedure

### 1. AWS part
Bucket, repository, pod role and alarm. This costs almost nothing.
```bash
cd infra && npx cdk diff NfmDash-Decider -c imageTag=unused
npx cdk deploy NfmDash-Decider --exclusively --require-approval never -c imageTag=unused && cd ..
```

### 2. Copy the model and the image (once)
```bash
R=ap-northeast-2; M=models/strands-decider-12B-gemma4-v2-2611
REG=$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$R.amazonaws.com
DST=$(aws cloudformation describe-stacks --stack-name NfmDash-Decider --region $R \
  --query "Stacks[0].Outputs[?OutputKey=='ModelBucketName'].OutputValue" --output text)
aws s3 sync "s3://<ow-on-gpu bucket>/$M/" "s3://$DST/$M/" --region $R --only-show-errors
aws ecr get-login-password --region $R | docker login --username AWS --password-stdin $REG
docker buildx imagetools create --tag $REG/nfm-decider:0.4.0 $REG/ow-on-gpu/decider:0.4.0
```
There are 13 model files. The image has the same digest in both repositories.

### 3. Node and pod
From here on the node costs money.
```bash
bash scripts/deploy-decider.sh --dry-run   # shows the difference, changes nothing
bash scripts/deploy-decider.sh             # waits up to 20 minutes for the pod
```
The first start took about 10 minutes (node, image, model, warm-up).

### 4. Connect the chat
`DECIDER_URL` in `k8s/nfm-dashboard.yaml` holds the address of the service. It reaches the
pods with the next `bash scripts/deploy-eks.sh <tag>`. Remove the entry and deploy again to
disconnect.

### 5. Check
```bash
kubectl --context icn-eks-01 -n nfm-decider get pods -o wide                # 1/1 Running
kubectl --context icn-eks-01 -n nfm-dashboard logs -l app.kubernetes.io/name=nfm-dashboard \
  --prefix --since=1h | grep '"event":"decider"'                            # state, kind, confidence, ms
```
Ask a question in the chat, for example "재전송이 많은 서비스는?". The figures stand above the
answer after about a second. `/system` shows how the kind was found.

### 6. The alarm fires
At least half of the typed questions got no answer from the Decider in two of eight 15-minute
periods. The chat still answers all of them.
1. `state` in the log line above: `timeout` (longer than 1 second), `error` (not reachable) or
   `paused` (30 seconds without a call after three failures).
2. Look at the pod: `kubectl --context icn-eks-01 -n nfm-decider describe pods`. `Pending` for more
   than 15 minutes means that there is no `g6e.xlarge` to be had; `kubectl --context icn-eks-01 get
   nodeclaims` names the reason.
3. Many `timeout` with a healthy pod: more than four questions at the same moment. The Decider
   works on one at a time, about 200 ms each.
4. The node is replaced at least every 30 days. That takes about 10 minutes and does not raise
   the alarm by itself.

### 7. Pause and resume
```bash
kubectl --context icn-eks-01 -n nfm-decider scale deployment/decider --replicas=0
kubectl --context icn-eks-01 get nodes -l karpenter.sh/nodepool=nfm-decider   # empty after about 10 minutes
kubectl --context icn-eks-01 -n nfm-decider scale deployment/decider --replicas=1
```
`scripts/deploy-decider.sh` also sets one replica. While it is paused every typed question counts
as one without an answer, so the alarm fires. Disconnect the chat (step 4) for a longer pause.

### 8. Remove
1. Disconnect the chat (step 4).
2. `kubectl --context icn-eks-01 delete namespace nfm-decider`, then
   `kubectl --context icn-eks-01 delete nodepool nfm-decider`.
3. `cd infra && npx cdk destroy NfmDash-Decider --exclusively -c imageTag=unused`. It deletes the
   repository with the image. The bucket stays: empty and delete it by hand.

## Verification
- [ ] The pod is `1/1 Running` and `/health` answers a dashboard pod.
- [ ] A pod of another application gets no connection to port 8080.
- [ ] The log shows `"state":"answered"` for a typed question.
- [ ] No node of the NodePool `nfm-decider` is left after a pause or a removal.

## Rollback
Remove `DECIDER_URL` from `k8s/nfm-dashboard.yaml` and run `bash scripts/deploy-eks.sh <tag>` with the
tag in use. The chat then works as before the Decider.

## Notes
- The Decider has no login. Only the network policy protects it: do not give the service a load
  balancer and do not add other sources without a reason.
- A question goes to the Decider in the cluster and nowhere else, and the log does not hold it.
- Measured on 2026-12-31: right kind for 87 of 90 questions, 206 ms in the median, four questions at
  the same moment within 0.84 seconds.
- Last verified: 2026-12-31

---

<a id="korean"></a>

# 한국어

## 개요
Strands Decider 12B는 사용자가 직접 입력한 질문이 분석 10종 중 무엇인지 챗봇에 알려
준다(ADR-016). `icn-eks-01`의 전용 `g6e.xlarge`에서 Pod 하나로 동작한다(ADR-018).

```text
대시보드 Pod(nfm-dashboard) → Service decider.nfm-decider:8080 → decider Pod
NodePool nfm-decider → g6e.xlarge 1대    S3 버킷 → 모델 파일    ECR nfm-decider → 이미지
```

Decider가 없어도 챗봇은 동작한다. 이때 직접 입력한 질문은 모든 도구를 쓰는 답변을 받으며 더
느리고 비용이 더 든다. 노드 비용은 시간당 약 2.3 USD이고 전체 비용은 한 달에 약 1,695 USD이다.

## 사용 시점
- `nfm-dashboard-decider-fallback` 알람이 `ALARM`일 때
- Decider를 만들거나 바꾸거나 멈추거나 삭제할 때
- 분석 10종의 설명 문구를 바꿔서 적중률을 다시 측정할 때

## 사전 요구사항
- 계정 `<ACCOUNT_ID>`, 리전 `ap-northeast-2`의 AWS 자격 증명과 kubectl context `icn-eks-01`
- 2단계에만 필요: `ow-on-gpu` 프로젝트의 버킷과 ECR 저장소 읽기 권한
- 명령은 저장소 루트에서 실행한다.

## 절차

### 1. AWS 리소스
버킷, 저장소, Pod 역할, 알람을 만든다. 비용은 거의 없다.
```bash
cd infra && npx cdk diff NfmDash-Decider -c imageTag=unused
npx cdk deploy NfmDash-Decider --exclusively --require-approval never -c imageTag=unused && cd ..
```

### 2. 모델과 이미지 복사(한 번)
```bash
R=ap-northeast-2; M=models/strands-decider-12B-gemma4-v2-2611
REG=$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$R.amazonaws.com
DST=$(aws cloudformation describe-stacks --stack-name NfmDash-Decider --region $R \
  --query "Stacks[0].Outputs[?OutputKey=='ModelBucketName'].OutputValue" --output text)
aws s3 sync "s3://<ow-on-gpu 버킷>/$M/" "s3://$DST/$M/" --region $R --only-show-errors
aws ecr get-login-password --region $R | docker login --username AWS --password-stdin $REG
docker buildx imagetools create --tag $REG/nfm-decider:0.4.0 $REG/ow-on-gpu/decider:0.4.0
```
모델 파일은 13개이다. 이미지의 digest는 두 저장소에서 같아야 한다.

### 3. 노드와 Pod
여기부터 노드 비용이 발생한다.
```bash
bash scripts/deploy-decider.sh --dry-run   # 차이만 보여 주고 아무것도 바꾸지 않음
bash scripts/deploy-decider.sh             # Pod가 준비될 때까지 최대 20분 대기
```
처음 시작할 때 약 10분이 걸렸다(노드, 이미지, 모델, 준비 추론).

### 4. 챗봇 연결
`k8s/nfm-dashboard.yaml`의 `DECIDER_URL`이 서비스 주소이다. 다음 `bash scripts/deploy-eks.sh <tag>`
배포부터 Pod에 적용된다. 연결을 끊으려면 이 항목을 지우고 다시 배포한다.

### 5. 확인
```bash
kubectl --context icn-eks-01 -n nfm-decider get pods -o wide                # 1/1 Running
kubectl --context icn-eks-01 -n nfm-dashboard logs -l app.kubernetes.io/name=nfm-dashboard \
  --prefix --since=1h | grep '"event":"decider"'                            # state, kind, confidence, ms
```
챗봇에 "재전송이 많은 서비스는?"처럼 물으면 약 1초 뒤에 답변 위에 수치가 표시된다. `/system`에는
분석 종류를 어떻게 정했는지 나온다.

### 6. 알람이 발생하면
15분 구간 8개 중 2개에서 직접 입력한 질문의 절반 이상이 Decider의 답을 받지 못했다는 뜻이다. 이때도
챗봇은 모든 질문에 답한다.
1. 위 로그의 `state`를 본다. `timeout`은 1초 초과, `error`는 연결 실패, `paused`는 세 번 연속 실패한 뒤
   30초 동안 호출하지 않은 것이다.
2. `kubectl --context icn-eks-01 -n nfm-decider describe pods`로 Pod를 본다. 15분 넘게 `Pending`이면 쓸 수
   있는 `g6e.xlarge`가 없는 것이며 이유는 `kubectl --context icn-eks-01 get nodeclaims`에 나온다.
3. Pod가 정상인데 `timeout`이 많으면 같은 순간의 질문이 네 개를 넘은 것이다. Decider는 한 번에
   하나씩 처리하고 하나에 약 200 ms가 걸린다.
4. 노드는 적어도 30일마다 교체된다. 약 10분이 걸리며 이것만으로는 알람이 발생하지 않는다.

### 7. 멈춤과 다시 시작
```bash
kubectl --context icn-eks-01 -n nfm-decider scale deployment/decider --replicas=0
kubectl --context icn-eks-01 get nodes -l karpenter.sh/nodepool=nfm-decider   # 약 10분 뒤에 비어 있음
kubectl --context icn-eks-01 -n nfm-decider scale deployment/decider --replicas=1
```
`scripts/deploy-decider.sh`를 실행해도 replica가 1이 된다. 멈춘 동안 직접 입력한 질문은 모두 답을 받지
못한 것으로 세므로 알람이 발생한다. 오래 멈추려면 챗봇의 연결도 끊는다(4단계).

### 8. 삭제
1. 챗봇의 연결을 끊는다(4단계).
2. `kubectl --context icn-eks-01 delete namespace nfm-decider`를 실행하고
   `kubectl --context icn-eks-01 delete nodepool nfm-decider`를 실행한다.
3. `cd infra && npx cdk destroy NfmDash-Decider --exclusively -c imageTag=unused`를 실행한다. 저장소는
   이미지와 함께 삭제되고 버킷은 남으므로 직접 비우고 삭제한다.

## 검증
- [ ] Pod가 `1/1 Running`이고 대시보드 Pod에서 `/health`가 응답한다.
- [ ] 다른 애플리케이션의 Pod는 8080 포트에 연결되지 않는다.
- [ ] 직접 입력한 질문의 로그가 `"state":"answered"`이다.
- [ ] 멈추거나 삭제한 뒤 NodePool `nfm-decider`의 노드가 남아 있지 않다.

## 롤백
`k8s/nfm-dashboard.yaml`에서 `DECIDER_URL`을 지우고 사용 중인 태그로 `bash scripts/deploy-eks.sh <tag>`를
실행한다. 챗봇은 Decider를 연결하기 전과 같이 동작한다.

## 참고
- Decider에는 로그인이 없고 NetworkPolicy만 접근을 막는다. 서비스에 로드 밸런서를 붙이지 않고 이유 없이
  다른 출발지를 추가하지 않는다.
- 질문은 클러스터 안의 Decider에만 전달하고 로그에는 남기지 않는다.
- 2026-12-31 측정값: 질문 90개 중 87개의 종류를 맞혔고 중앙값은 206 ms, 같은 순간의 질문 네 개는
  0.84초 안에 처리했다.
- 최종 검증일: 2026-12-31
