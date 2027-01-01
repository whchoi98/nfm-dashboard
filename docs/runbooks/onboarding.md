# Runbook: Onboard a Monitored Cluster / Account

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
The procedure for bringing a new EKS cluster (or a new account) into the NFM
Dashboard observability pipeline (AWS account `<ACCOUNT_ID>`, region
`ap-northeast-2`). Onboarding has two halves, each implemented as an idempotent
CloudFormation custom resource backed by a Python script under `onboarding/`:

- **CoreDNS query logging** — `onboarding/enable_coredns_log.py`, wired into the
  `NfmDash-Dns` stack (`lib/dns-stack.ts`, `CorednsLogFn`). It enables the CoreDNS
  `log` plugin on every EKS cluster in the account, **reversibly**: it stores the
  original Corefile in the ConfigMap annotation `nfm-dashboard/corefile-backup`
  before patching, so Delete can restore it verbatim.
- **NFM monitors + agent coverage** — `onboarding/onboard_nfm.py`, wired into the
  `NfmDash-Onboarding` stack (`lib/nfm-onboarding-stack.ts`, `OnboardFn`). It
  ensures a Network Flow Monitor scope, per-cluster monitors (`nfm-eks-<cluster>`)
  plus an all-VPC monitor (`nfm-vpc-all`), the `eks-pod-identity-agent` and
  `aws-network-flow-monitoring-agent` EKS add-ons, a per-cluster agent IAM role
  (`nfm-agent-<cluster>`) with the AWS-managed
  `CloudWatchNetworkFlowMonitorAgentPublishPolicy`, and the pod-identity
  association for the agent service account.

**The list of clusters is `nfmMonitors` in `infra/cdk.json`** (ADR-023), one entry
`monitor=cluster=containing monitor` each, for example
`nfm-eks-GPU01=GPU01=nfm-vpc-all`. The third part names a monitor that sees the same
traffic, so that totals count it once; leave it out if there is none. A monitor of
VPCs has no cluster (`nfm-vpc-all=`). Collector, judge, dashboard pods and the
onboarding stack all read this one list. An account also has clusters of other
teams, and every node with an agent costs about 5 USD a month, so the onboarding
touches only the clusters on the list.

> **The DNS script is different:** `enable_coredns_log.py` still goes through **all**
> clusters of the account. A new run of `NfmDash-Dns` changes CoreDNS on every one of
> them. Do not use it to add a single cluster; see step 5. A deployment of the stack runs
> it only when the `Version` of the custom resource `CorednsLog` changes.

## When to Use
- A new EKS cluster was created in account `<ACCOUNT_ID>` and its pod-to-pod
  flows + DNS should show up in the dashboard.
- First-time bring-up of the pipeline in a fresh account/region (deploy the
  stacks; the env is pinned in `infra/bin/nfm-dashboard.ts`).
- Re-asserting coverage after an add-on / CoreDNS config drifted.

Not for: shipping app or collector code — use `docs/runbooks/deploy.md`.

## Prerequisites
- AWS credentials for account `<ACCOUNT_ID>` with CDK / CloudFormation / Lambda
  / EKS / IAM / Network Flow Monitor access.
- Node.js + repo dependencies installed (`npm ci` at repo root); working
  directory `/home/ec2-user/my-project/dashboards/nfm-dashboard`.
- `kubectl` + a kubeconfig for the target cluster **for verification only**
  (step 3). The custom resources do **not** need an operator kubeconfig — they
  self-grant transient k8s admin via EKS Access Entries
  (`AmazonEKSClusterAdminPolicy`) and talk to the API server with a presigned
  STS token, revoking the access entry after each cluster.
- As with every cdk command in this repo, `-c imageTag` is mandatory; these
  non-App stacks take `-c imageTag=unused`.

## Procedure: add a cluster

Each step changes something outside the repository and needs the approval of the
owner of the cluster.

### 1. Install the agent
Pod Identity needs the add-on `eks-pod-identity-agent` on the cluster. The role
trusts `pods.eks.amazonaws.com` and has the managed policy
`CloudWatchNetworkFlowMonitorAgentPublishPolicy`, nothing else.
```bash
C=<cluster>; R=ap-northeast-2
aws eks describe-addon --region $R --cluster-name $C --addon-name eks-pod-identity-agent --query addon.status
aws iam create-role --role-name nfm-agent-$C --tags Key=Project,Value=nfm-dashboard --assume-role-policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"pods.eks.amazonaws.com"},"Action":["sts:AssumeRole","sts:TagSession"]}]}'
aws iam attach-role-policy --role-name nfm-agent-$C \
  --policy-arn arn:aws:iam::aws:policy/CloudWatchNetworkFlowMonitorAgentPublishPolicy
aws eks create-addon --region $R --cluster-name $C --addon-name aws-network-flow-monitoring-agent \
  --pod-identity-associations "serviceAccount=aws-network-flow-monitor-agent-service-account,roleArn=arn:aws:iam::<ACCOUNT_ID>:role/nfm-agent-$C" \
  --configuration-values '{"tolerations":[{"operator":"Exists"}]}'
aws eks describe-addon --region $R --cluster-name $C --addon-name aws-network-flow-monitoring-agent --query 'addon.[status,health.issues]'
```
Without the toleration, nodes with a taint (GPU nodes, for example) have no agent and
their traffic is missing. `CREATE_FAILED` with `InsufficientNumberOfReplicas` means
that some nodes have no CPU or memory left for the agent. The agents that run deliver
data all the same; free some room on the full nodes to get the rest. In this state
`update-addon` is refused (`ResourceInUseException`), so another CPU request needs the
add-on to be deleted and created again.

### 2. Create the monitor
```bash
SCOPE=$(aws networkflowmonitor list-scopes --region $R --query 'scopes[0].scopeArn' --output text)
aws networkflowmonitor create-monitor --region $R --monitor-name nfm-eks-$C --scope-arn "$SCOPE" \
  --local-resources type=AWS::EKS::Cluster,identifier=arn:aws:eks:$R:<ACCOUNT_ID>:cluster/$C
aws networkflowmonitor get-monitor --region $R --monitor-name nfm-eks-$C --query monitorStatus
```
An account has room for 20 monitors in a region. The first data arrives about
20 minutes after the agent and the monitor exist.

### 3. Enter it in the configuration
Add `nfm-eks-<cluster>=<cluster>` to `nfmMonitors` in `infra/cdk.json`, with `=nfm-vpc-all`
behind it if the VPC of the cluster belongs to that monitor:
```bash
aws networkflowmonitor get-monitor --region $R --monitor-name nfm-vpc-all --query 'localResources[].identifier'
aws eks describe-cluster --region $R --name $C --query cluster.resourcesVpcConfig.vpcId
```

### 4. Deploy the readers together
The names of Pods and services carry their cluster as soon as there are two. Pages and
judge must agree on that, so deploy the pods and `NfmDash-Incidents` together. The
collector (`NfmDash-Data`) comes last, when the monitor is `ACTIVE`: a query for a
monitor that does not exist fails and counts as a failed collection.
```bash
npm -w collector run build && npm -w judge run build
bash scripts/deploy-eks.sh <tag>      # also carries MONITORS; the same image tag is enough
cd infra
npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused
npx cdk deploy NfmDash-Data --exclusively --require-approval never -c imageTag=unused
```
Each monitor adds 12 queries to most collections and 28 to every third. Watch the duration
of `nfm-dashboard-collector` (timeout 270 s) and the failed queries on the home.

`NfmDash-Onboarding` does not have to be deployed: everything it would create exists
already. Deploy it only after the monitors of **all** clusters on the list exist.

> **Do not let the first deployment of `NfmDash-Onboarding` with v0.21.0 fail.** The
> Lambda of v0.20.0 and before listed all clusters of the account, and a rollback of
> CloudFormation would call that old code, which installs the agent on every one of
> them. With all monitors in place there is nothing left to do and nothing to fail.

### 5. DNS figures
Enter the cluster with its VPC in `CLUSTER_VPCS` in `infra/lib/dns-stack.ts` (a test fails
while it is missing) and deploy the association of the Route 53 Resolver query log
(ADR-024). Nothing changes in the cluster. Read the diff first: one
`AWS::Route53Resolver::ResolverQueryLoggingConfigAssociation` is new, and the custom
resource `CorednsLog` must not change (new code of its function `CorednsLogFn` is fine, it
does not run). A VPC that already has an association needs no new one. The collector gets the
same list (`DNS_RESOLVER_CLUSTERS`), so make the entry before step 4, or deploy
`NfmDash-Data` again after this step.
```bash
cd infra
aws eks describe-cluster --region ap-northeast-2 --name <cluster> --query cluster.resourcesVpcConfig.vpcId --output text   # the VPC
npx cdk diff NfmDash-Dns --exclusively --method=template -c imageTag=unused
npx cdk deploy NfmDash-Dns --exclusively --require-approval never -c imageTag=unused
```
The collector tells the clusters of a VPC apart by the node that asked, so the nodes need
the tag `kubernetes.io/cluster/<cluster>`, which EKS sets. The figures follow within
15 minutes. They lack answers from the cache of CoreDNS, names inside the cluster and
response times.

**Only if those are needed**, turn on the CoreDNS log of that one cluster. It writes a line
for each query, at 0.76 USD per GB in Seoul. Look at the rate first
(`sum(rate(coredns_dns_requests_total[5m]))`, or the metrics port 9153 of the CoreDNS
pods): a query is about 0.8 KB, so 100 a second are about 210 GB or 160 USD a month, and a
Pod that asks for a missing name in a loop makes that many times more. Add `log` to the
Corefile of the cluster after its owner agreed, keep the old Corefile in the annotation
`nfm-dashboard/corefile-backup`, add the log group to `DNS_CORE_GROUPS` in
`infra/lib/data-stack.ts` and deploy `NfmDash-Data`. Set a retention on the log group.

### 6. Check
Open **Clusters** in the dashboard. The cluster is `OK` once data of the last 15 minutes
is there. `No data` means that it is configured but nothing arrived within an hour: look
at the agents (`kubectl -n amazon-network-flow-monitor get pods`) and at the state of the
monitor.

## Procedure: first set-up of an account
Enter the clusters in `nfmMonitors`, then deploy `NfmDash-Onboarding`. It creates the
scope, one monitor for each cluster and `nfm-vpc-all` (the first 25 VPCs), both add-ons,
the roles and the Pod Identity associations. It runs again when the list or its
`Version` changes. It also installs the agent daily on EC2 instances tagged
`NfmAgent=managed` (SSM association `nfm-dashboard-agent-install`). `NfmDash-Dns` connects
the VPCs of `CLUSTER_VPCS` to the Resolver query log. Its first deployment also turns on
CoreDNS logging for **all** clusters of the account; take the custom resource `CorednsLog`
out first if the costs of step 5 are not wanted.

## Verification
- [ ] `nfm-eks-<cluster>` is `ACTIVE` and has an entry in `nfmMonitors`.
- [ ] `eks-pod-identity-agent` + `aws-network-flow-monitoring-agent` add-ons present; `nfm-agent-<cluster>` role exists.
- [ ] The Clusters page shows the cluster as `OK`, and the home reports no failed queries.
- [ ] The table on the DNS tab of the insights shows a log for the cluster, and not `No log`.
- [ ] Only with the CoreDNS log: the `Corefile` contains `log` and the annotation `nfm-dashboard/corefile-backup` is set.

## Rollback
- **CoreDNS logging (reversible):** deleting the `CorednsLog` custom resource
  runs the script's Delete path, which restores the original Corefile from the
  `nfm-dashboard/corefile-backup` annotation verbatim and drops the annotation;
  if no backup exists (the CR never modified that cluster) it is skipped. Delete
  always reports SUCCESS so it never blocks stack deletion.
  ```bash
  cd infra && npx cdk destroy NfmDash-Dns --force -c imageTag=unused
  ```
- **NFM monitors / agents (intentionally NOT auto-reversed):** `onboard_nfm.py`'s
  Delete path is a deliberate no-op — it leaves the scope, monitors, add-ons,
  roles, and pod-identity associations in place so deleting/redeploying the stack
  does not tear down live monitoring. To remove a cluster, take its entry out of
  `nfmMonitors` and deploy as in step 4 (collector first, or its queries fail), then:
  ```bash
  aws networkflowmonitor delete-monitor --region ap-northeast-2 --monitor-name nfm-eks-<cluster>
  aws eks delete-addon --region ap-northeast-2 --cluster-name <cluster> --addon-name aws-network-flow-monitoring-agent
  # then delete the pod-identity association and the nfm-agent-<cluster> role if no longer needed
  ```

## Notes
- Region `ap-northeast-2`, account `<ACCOUNT_ID>` — hard-coded in both scripts
  and pinned in `infra/bin/nfm-dashboard.ts`.
- Both custom resources are idempotent. `CorednsLog` runs again only when its `Version`
  changes, `Onboarding` also when the list of clusters changes.
- A deleted cluster leaves its monitor and its role `nfm-agent-<cluster>` behind. Delete
  both, or the monitor keeps one of the 20 places.
- Related docs: `onboarding/CLAUDE.md`, `infra/CLAUDE.md`, `collector/CLAUDE.md`,
  `docs/reference/data.md` (what the collector does with the flows/DNS).
- Last verified: 2027-01-01 (steps 1 to 4 with v0.21.0, step 5 with v0.22.0, eight clusters)

---

<a id="korean"></a>

# 한국어

## 개요
새 EKS 클러스터(또는 새 계정)를 NFM Dashboard 관측성 파이프라인(AWS 계정
`<ACCOUNT_ID>`, 리전 `ap-northeast-2`)에 편입시키는 절차. 온보딩은 두 부분으로
나뉘며, 각각 `onboarding/` 아래의 Python 스크립트가 뒷받침하는 멱등(idempotent)
CloudFormation 커스텀 리소스로 구현되어 있다:

- **CoreDNS 쿼리 로깅** — `onboarding/enable_coredns_log.py`, `NfmDash-Dns`
  스택(`lib/dns-stack.ts`, `CorednsLogFn`)에 연결. 계정 내 모든 EKS 클러스터에서
  CoreDNS `log` 플러그인을 **되돌릴 수 있게** 활성화한다: 패치 전에 원본 Corefile을
  ConfigMap 어노테이션 `nfm-dashboard/corefile-backup`에 저장하므로 Delete 시
  원본을 그대로 복원할 수 있다.
- **NFM 모니터 + 에이전트 커버리지** — `onboarding/onboard_nfm.py`,
  `NfmDash-Onboarding` 스택(`lib/nfm-onboarding-stack.ts`, `OnboardFn`)에 연결.
  Network Flow Monitor scope, 클러스터별 모니터(`nfm-eks-<cluster>`)와 전체 VPC
  모니터(`nfm-vpc-all`), `eks-pod-identity-agent` 및
  `aws-network-flow-monitoring-agent` EKS 애드온, AWS 관리형
  `CloudWatchNetworkFlowMonitorAgentPublishPolicy`가 붙은 클러스터별 에이전트 IAM
  역할(`nfm-agent-<cluster>`), 에이전트 서비스 계정의 pod-identity 연결을 보장한다.

**클러스터 목록은 `infra/cdk.json`의 `nfmMonitors`다**(ADR-023). 항목은
`모니터=클러스터=포함하는 모니터` 형식이고 예를 들면 `nfm-eks-GPU01=GPU01=nfm-vpc-all`이다.
세 번째 값은 같은 통신을 함께 보는 모니터의 이름이며 합계에서 한 번만 세는 데 쓴다.
그런 모니터가 없으면 생략한다. VPC 모니터는 클러스터가 없다(`nfm-vpc-all=`). 컬렉터,
judge, 대시보드 Pod, 온보딩 스택이 모두 이 목록 하나를 읽는다. 계정에는 다른 팀의
클러스터도 있고 에이전트가 있는 노드마다 한 달에 약 5 USD가 들기 때문에 온보딩은
목록에 있는 클러스터만 처리한다.

> **DNS 스크립트는 다르다:** `enable_coredns_log.py`는 지금도 계정의 **모든**
> 클러스터를 처리한다. `NfmDash-Dns`를 다시 실행하면 모든 클러스터의 CoreDNS가
> 바뀐다. 클러스터 하나를 추가할 때는 쓰지 말고 5단계를 따른다. 스택을 배포해도 커스텀
> 리소스 `CorednsLog`의 `Version`이 바뀔 때만 실행된다.

## 사용 시점
- 계정 `<ACCOUNT_ID>`에 새 EKS 클러스터가 생성되어 그 pod-to-pod 플로우 + DNS를
  대시보드에 표시하려는 경우.
- 새 계정/리전에서 파이프라인을 최초로 기동하는 경우(스택을 배포; env는
  `infra/bin/nfm-dashboard.ts`에 고정).
- 애드온 / CoreDNS 설정이 드리프트된 뒤 커버리지를 재확정하는 경우.

해당 없음: 앱/컬렉터 코드 배포는 `docs/runbooks/deploy.md` 참조.

## 사전 요구 사항
- CDK / CloudFormation / Lambda / EKS / IAM / Network Flow Monitor 접근 권한이
  있는 계정 `<ACCOUNT_ID>`의 AWS 자격 증명.
- Node.js + 저장소 의존성 설치(저장소 루트에서 `npm ci`); 작업 디렉터리
  `/home/ec2-user/my-project/dashboards/nfm-dashboard`.
- **검증 용도로만** 대상 클러스터의 `kubectl` + kubeconfig(3단계). 커스텀
  리소스는 운영자 kubeconfig가 **필요 없다** — EKS Access Entries
  (`AmazonEKSClusterAdminPolicy`)로 일시적 k8s admin을 스스로 부여하고 presigned
  STS 토큰으로 API 서버와 통신하며, 각 클러스터 처리 후 access entry를 회수한다.
- 저장소의 모든 cdk 명령과 마찬가지로 `-c imageTag`가 필수이며, App이 아닌 이
  스택들은 `-c imageTag=unused`를 넘긴다.

## 절차: 클러스터 추가

각 단계는 저장소 밖의 구성을 바꾸므로 클러스터 담당자의 승인이 필요하다.

### 1. 에이전트 설치
클러스터에 `eks-pod-identity-agent` 애드온이 있어야 한다. 역할은
`pods.eks.amazonaws.com`을 신뢰하고 관리형 정책
`CloudWatchNetworkFlowMonitorAgentPublishPolicy`만 가진다.
```bash
C=<cluster>; R=ap-northeast-2
aws eks describe-addon --region $R --cluster-name $C --addon-name eks-pod-identity-agent --query addon.status
aws iam create-role --role-name nfm-agent-$C --tags Key=Project,Value=nfm-dashboard --assume-role-policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"pods.eks.amazonaws.com"},"Action":["sts:AssumeRole","sts:TagSession"]}]}'
aws iam attach-role-policy --role-name nfm-agent-$C \
  --policy-arn arn:aws:iam::aws:policy/CloudWatchNetworkFlowMonitorAgentPublishPolicy
aws eks create-addon --region $R --cluster-name $C --addon-name aws-network-flow-monitoring-agent \
  --pod-identity-associations "serviceAccount=aws-network-flow-monitor-agent-service-account,roleArn=arn:aws:iam::<ACCOUNT_ID>:role/nfm-agent-$C" \
  --configuration-values '{"tolerations":[{"operator":"Exists"}]}'
aws eks describe-addon --region $R --cluster-name $C --addon-name aws-network-flow-monitoring-agent --query 'addon.[status,health.issues]'
```
toleration이 없으면 taint가 있는 노드(예를 들면 GPU 노드)에 에이전트가 없고 그 노드의
통신이 빠진다. `CREATE_FAILED`와 `InsufficientNumberOfReplicas`는 일부 노드에 에이전트를
실행할 CPU나 메모리가 없다는 뜻이다. 실행 중인 에이전트는 그대로 자료를 보낸다. 나머지는
가득 찬 노드에 자리를 만들어야 실행된다. 이 상태에서는 `update-addon`이
`ResourceInUseException`으로 거절되므로 CPU 요청을 바꾸려면 애드온을 삭제하고 다시 만들어야 한다.

### 2. 모니터 생성
```bash
SCOPE=$(aws networkflowmonitor list-scopes --region $R --query 'scopes[0].scopeArn' --output text)
aws networkflowmonitor create-monitor --region $R --monitor-name nfm-eks-$C --scope-arn "$SCOPE" \
  --local-resources type=AWS::EKS::Cluster,identifier=arn:aws:eks:$R:<ACCOUNT_ID>:cluster/$C
aws networkflowmonitor get-monitor --region $R --monitor-name nfm-eks-$C --query monitorStatus
```
한 계정은 리전마다 모니터를 20개까지 만들 수 있다. 첫 자료는 에이전트와 모니터가 생긴 뒤
약 20분 후에 들어온다.

### 3. 설정에 추가
`infra/cdk.json`의 `nfmMonitors`에 `nfm-eks-<cluster>=<cluster>`를 추가한다. 클러스터의
VPC가 `nfm-vpc-all`에 들어 있으면 뒤에 `=nfm-vpc-all`을 붙인다.
```bash
aws networkflowmonitor get-monitor --region $R --monitor-name nfm-vpc-all --query 'localResources[].identifier'
aws eks describe-cluster --region $R --name $C --query cluster.resourcesVpcConfig.vpcId
```

### 4. 읽는 쪽을 함께 배포
클러스터가 둘 이상이면 Pod와 서비스 이름에 클러스터가 붙는다. 화면과 judge의 이름이
같아야 하므로 Pod와 `NfmDash-Incidents`를 함께 배포한다. 컬렉터(`NfmDash-Data`)는 모니터가
`ACTIVE`가 된 뒤 마지막에 배포한다. 없는 모니터를 조회하면 실패하고 수집 실패로 집계되기
때문이다.
```bash
npm -w collector run build && npm -w judge run build
bash scripts/deploy-eks.sh <tag>      # MONITORS도 함께 반영된다. 이미지 태그는 그대로 써도 된다
cd infra
npx cdk deploy NfmDash-Incidents --exclusively --require-approval never -c imageTag=unused
npx cdk deploy NfmDash-Data --exclusively --require-approval never -c imageTag=unused
```
모니터 하나가 대부분의 수집에 조회 12건을, 세 번에 한 번은 28건을 더한다.
`nfm-dashboard-collector`의 실행 시간(제한 270초)과 운영 홈의 실패한 조회 수를 확인한다.

`NfmDash-Onboarding`은 배포하지 않아도 된다. 만들 리소스가 이미 모두 있다. 배포하려면
목록에 있는 **모든** 클러스터의 모니터가 생긴 뒤에 한다.

> **v0.21.0의 `NfmDash-Onboarding` 첫 배포가 실패하지 않게 한다.** v0.20.0까지의
> Lambda는 계정의 모든 클러스터를 나열했다. 배포가 실패하면 CloudFormation이 되돌리면서 그
> 이전 코드를 호출하고, 그 코드는 모든 클러스터에 에이전트를 설치한다. 모니터가 모두 있으면
> 할 일이 없으므로 실패할 일도 없다.

### 5. DNS 지표
`infra/lib/dns-stack.ts`의 `CLUSTER_VPCS`에 클러스터와 VPC를 적고(없으면 시험이 실패한다)
Route 53 Resolver 쿼리 로그의 연결을 배포한다(ADR-024). 클러스터는 바뀌지 않는다. 먼저 diff를
읽는다. `AWS::Route53Resolver::ResolverQueryLoggingConfigAssociation` 하나가 새로 생기고 커스텀
리소스 `CorednsLog`는 바뀌지 않아야 한다(함수 `CorednsLogFn`의 코드만 바뀌는 것은 실행되지 않으므로
괜찮다). 이미 연결된 VPC에는 새 연결이 필요 없다. 컬렉터도 같은 목록(`DNS_RESOLVER_CLUSTERS`)을
받으므로 4단계 전에 목록에 적거나 이 단계 뒤에 `NfmDash-Data`를 다시 배포한다.
```bash
cd infra
aws eks describe-cluster --region ap-northeast-2 --name <cluster> --query cluster.resourcesVpcConfig.vpcId --output text   # the VPC
npx cdk diff NfmDash-Dns --exclusively --method=template -c imageTag=unused
npx cdk deploy NfmDash-Dns --exclusively --require-approval never -c imageTag=unused
```
컬렉터는 쿼리를 보낸 노드로 같은 VPC의 클러스터를 구분하므로 노드에 EKS가 붙이는
`kubernetes.io/cluster/<cluster>` 태그가 있어야 한다. 값은 15분 안에 나온다. CoreDNS가 캐시로
답한 쿼리, 클러스터 내부 이름, 응답 시간은 없다.

**이 값이 꼭 필요할 때만** 그 클러스터의 CoreDNS 로그를 켠다. 쿼리마다 로그가 한 줄 쌓이고
서울 리전에서 1 GB에 0.76 USD다. 먼저 쿼리 수를 확인한다
(`sum(rate(coredns_dns_requests_total[5m]))` 또는 CoreDNS Pod의 지표 포트 9153). 쿼리 한 건이
약 0.8 KB이므로 초당 100건이면 한 달에 약 210 GB, 160 USD이고, 없는 이름을 반복해서 묻는 Pod가
있으면 그 몇 배가 된다. 담당자가 동의하면 그 클러스터의 Corefile에 `log`를 추가하고 이전
Corefile을 `nfm-dashboard/corefile-backup` 어노테이션에 남긴다. `infra/lib/data-stack.ts`의
`DNS_CORE_GROUPS`에 로그 그룹을 추가해 `NfmDash-Data`를 배포하고 로그 그룹의 보존 기간을 정한다.

### 6. 확인
대시보드의 **클러스터** 메뉴를 연다. 최근 15분의 자료가 있으면 `정상`이다. `자료 없음`은
설정에 있지만 1시간 안에 들어온 자료가 없다는 뜻이다. 에이전트
(`kubectl -n amazon-network-flow-monitor get pods`)와 모니터의 상태를 확인한다.

## 절차: 계정의 최초 구성
`nfmMonitors`에 클러스터를 넣고 `NfmDash-Onboarding`을 배포한다. scope, 클러스터별 모니터와
`nfm-vpc-all`(VPC 25개까지), 애드온 두 개, 역할, Pod Identity 연결을 만든다. 목록이나
`Version`이 바뀌면 다시 실행된다. `NfmAgent=managed` 태그가 있는 EC2 인스턴스에 에이전트를
매일 설치하는 SSM 연결(`nfm-dashboard-agent-install`)도 만든다. `NfmDash-Dns`는 `CLUSTER_VPCS`의
VPC를 Resolver 쿼리 로그에 연결한다. 이 스택은 처음 배포할 때 계정의 **모든** 클러스터에서
CoreDNS 로그도 켠다. 5단계에 적은 비용을 원하지 않으면 `CorednsLog` 커스텀 리소스를 먼저 뺀다.

## 검증
- [ ] `nfm-eks-<cluster>`가 `ACTIVE`이고 `nfmMonitors`에 항목이 있음.
- [ ] `eks-pod-identity-agent` + `aws-network-flow-monitoring-agent` 애드온 존재; `nfm-agent-<cluster>` 역할 존재.
- [ ] 클러스터 메뉴에서 `정상`이고 운영 홈에 실패한 조회가 없음.
- [ ] 인사이트의 DNS 탭에 있는 표에서 그 클러스터의 로그가 `로그 없음`이 아님.
- [ ] CoreDNS 로그를 켠 경우만: `Corefile`에 `log`가 있고 `nfm-dashboard/corefile-backup` 어노테이션이 설정됨.

## 롤백
- **CoreDNS 로깅(되돌리기 가능):** `CorednsLog` 커스텀 리소스를 삭제하면
  스크립트의 Delete 경로가 실행되어 `nfm-dashboard/corefile-backup` 어노테이션의
  원본 Corefile을 그대로 복원하고 어노테이션을 제거한다. 백업이 없으면(해당
  클러스터를 이 CR이 수정한 적 없음) 건너뛴다. Delete는 항상 SUCCESS를 보고하므로
  스택 삭제를 막지 않는다.
  ```bash
  cd infra && npx cdk destroy NfmDash-Dns --force -c imageTag=unused
  ```
- **NFM 모니터 / 에이전트(의도적으로 자동 복원 안 함):** `onboard_nfm.py`의
  Delete 경로는 의도적 no-op이다 — scope, 모니터, 애드온, 역할, pod-identity
  연결을 그대로 남겨 두어 스택 삭제/재배포로 라이브 모니터링이 해체되지 않게
  한다. 클러스터를 빼려면 `nfmMonitors`에서 항목을 지우고 4단계처럼 배포한 뒤(조회가
  실패하지 않도록 컬렉터를 먼저) 다음을 실행한다.
  ```bash
  aws networkflowmonitor delete-monitor --region ap-northeast-2 --monitor-name nfm-eks-<cluster>
  aws eks delete-addon --region ap-northeast-2 --cluster-name <cluster> --addon-name aws-network-flow-monitoring-agent
  # 이후 필요 없으면 pod-identity 연결과 nfm-agent-<cluster> 역할을 삭제
  ```

## 참고
- 리전 `ap-northeast-2`, 계정 `<ACCOUNT_ID>` — 두 스크립트에 하드코딩되고
  `infra/bin/nfm-dashboard.ts`에 고정.
- 두 커스텀 리소스는 멱등이다. `CorednsLog`는 `Version`이 바뀔 때만, `Onboarding`은
  클러스터 목록이 바뀔 때도 다시 실행된다.
- 클러스터를 삭제해도 모니터와 `nfm-agent-<cluster>` 역할은 남는다. 둘 다 삭제하지 않으면
  모니터가 20개 한도의 한 자리를 계속 차지한다.
- 관련 문서: `onboarding/CLAUDE.md`, `infra/CLAUDE.md`, `collector/CLAUDE.md`,
  `docs/reference/data.md`(컬렉터가 플로우/DNS로 하는 일).
- 최종 검증일: 2027-01-01(클러스터 여덟 개, 1단계부터 4단계는 v0.21.0, 5단계는 v0.22.0)
