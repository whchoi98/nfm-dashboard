# Runbook: EKS Cutover

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

---

<a id="english"></a>

# English

## Overview
Moves production from ECS Fargate to pods on `icn-eks-01`, keeping the same CloudFront distribution and domain.

**Production runs on the pods since 2026-12-30 09:40 UTC (steps 1 to 5 are done; the ALB alarms watch the ALB of the pods). ECS and the public ALB still run without user traffic, as the way back, until step 6. Every step changes AWS or the cluster and needs its own approval.**

For each step: tell the approver what changes and how to undo it, get approval, create the change set, inspect it, execute it, verify, report the result. Background: [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md), [design](../superpowers/specs/2026-12-30-eks-migration-design.md), [implementation plan](../superpowers/plans/2026-12-30-eks-migration.md). Scripts: [scripts/CLAUDE.md](../../scripts/CLAUDE.md), manifests: [k8s/CLAUDE.md](../../k8s/CLAUDE.md).

| Step | Plan task | Changes | Users affected |
|---|---|---|---|
| 1a | 7 | alias, certificate, Cognito addresses | none expected |
| 1b | 7 | login address | ECS task replaced, sign in again |
| 2 | 8 | EKS resources next to ECS | no |
| 3 | 9 | temporary test distribution | no |
| 4 | 10 | production origin | yes |
| 5 | 11 | ALB alarms | no |
| 6 | 12 | ECS and the public ALB deleted | should be none |

## Facts that apply to every step
- **From step 1a on, `NfmDash-App` and `NfmDash-Ops` are deployed only from this branch (`feat/eks-migration`) until it is merged.** Other branches, such as `feat/operator-home`, have neither the alias, the certificate nor `originTarget`: a deployment of `NfmDash-App` from there removes the alias and moves the origin back to ECS.
- **Rollbacks run from the last executed step backwards.** Before the rollback of a step, roll back every later step that was executed. One exception: to undo steps 4 and 5, move the origin back first (step 4, users are affected) and the alarms afterwards (step 5). `NfmDash-App` and `NfmDash-Ops` do not depend on each other.
- Every `smoke.sh` run has `--trace off`: a trace of a failed login would hold the password. Remove `e2e/.auth.json` (it holds the session cookie) and `e2e/test-results/*/error-context.md` when a step is done, also when you stop halfway. Playwright writes `error-context.md` for a failed test even without a trace, and it can hold the password. A failed `fill` also prints the value in the terminal: do not copy the output of a failed login anywhere before you have checked it.
- Every `cdk diff` here has `--method=template`, which compares templates only. By default the CLI builds a change set and also lists resources that change only through a reference, so a normal result would look like a reason to stop. Those resources are judged in the change set.
- `originTarget` decides both the CloudFront origin and the ALB that Ops watches. It has no default in code; `infra/cdk.json` holds `eks` since step 4 (`ecs` before). `-c originTarget=...` affects that one command only: a later deployment without it follows `cdk.json` again.
- `NfmDash-Eks` exports five values from its first deployment: ALB DNS name, VPC origin id, ALB full name, target group full name and listener ARN. While a consumer (`NfmDash-App`, `NfmDash-Ops`, `NfmDash-EksTest`) is deployed with them, CloudFormation refuses to replace the ALB, target group, listener or VPC origin.
- The ECS image stays `a40ef7e` until the cutover is over. The pods run `44128e9` (v0.12.1) since 2026-12-30, after step 5, so a rollback to ECS also brings back v0.11.
- The `authDisabled` context (ADR-005) has no effect on the pods: the manifest has no `AUTH_DISABLED`. `scripts/smoke.sh` still reads it from `infra/cdk.json`, so it must stay off.
- Stop when a change set holds anything that the step does not list (`AWS::CDK::Metadata` may appear), when a command fails, or when a check does not give the expected result.

## Prerequisites
Credentials for account `<ACCOUNT_ID>`, `kubectl`, `jq`, `envsubst`, `infra/cdk.context.json` from a checkout that has synthesized the stacks before (or permission for CDK to look up the VPC), and Playwright for `smoke.sh`. Run everything from the repository root in one shell:

```bash
export AWS_REGION=ap-northeast-2
stack_output() { # <stack> <output key>
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}
kube() { kubectl --context icn-eks-01 "$@"; }
npm ci
npm -w collector run build        # CDK synthesizes every stack and reads collector/dist
aws eks update-kubeconfig --name icn-eks-01 --alias icn-eks-01   # also makes it the current kubectl context
DIST_ID="$(stack_output NfmDash-App DistributionId)"
```

The change-set pattern used by the steps:

```bash
(cd infra && npx cdk deploy <Stack> --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name <name>)
aws cloudformation describe-change-set --stack-name <Stack> --change-set-name <name> \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

Inspect the result, and only then:

```bash
aws cloudformation execute-change-set --stack-name <Stack> --change-set-name <name>
aws cloudformation wait stack-update-complete --stack-name <Stack>   # new stack: stack-create-complete
# to drop it instead of executing:
aws cloudformation delete-change-set --stack-name <Stack> --change-set-name <name>
# a new stack then stays in REVIEW_IN_PROGRESS: aws cloudformation delete-stack --stack-name <Stack>
```

## Procedure

### Step 1: alias, certificate and login address (Task 7)
Two deployments, each with its own change set: **1a** records the alias, certificate and Cognito addresses, **1b** changes the login address. One deployment for both is not safe: the ECS service has a circuit breaker, and if the new task does not stabilize, CloudFormation rolls the whole stack back to the previous template. That template has no alias and no certificate, so the rollback would remove them from the live distribution. `--disable-rollback` does not help, because the task definition is replaced.

**Agree first** with the owner of the other branch when `feat/eks-migration` is merged: until then `NfmDash-App` and `NfmDash-Ops` are deployed only from it.

**Check first (read only).** The alias and the certificate exist on the live distribution but not in the deployed template. They must be the only difference; add anything else to CDK first.

```bash
# Live distribution. The del() keeps the origin-verify header value off the screen.
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  | jq '.DistributionConfig | del(.Origins.Items[].CustomHeaders, .ViewerCertificate.Certificate)
        | .ViewerCertificate.ACMCertificateArn |= (. // "" | split("/") | last)'
# Deployed template, to compare with
aws cloudformation get-template --stack-name NfmDash-App --query TemplateBody
# Image the ECS service runs now
TD="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
aws ecs describe-task-definition --task-definition "$TD" \
  --query 'taskDefinition.containerDefinitions[].image' --output text | awk -F: '{print $NF}'
```

Compare these live values with what 1a will apply. Stop if one differs:

| Item | Expected |
|---|---|
| Alias | `nfm.whchoi.net` |
| Certificate id (`us-east-1`) | `7d53182a-2a2a-4225-a319-4f94030561b7` |
| Minimum TLS version | `TLSv1.2_2021` |
| `SSLSupportMethod` | `sni-only` |
| Running image tag | `a40ef7e` |

#### 1a: alias, certificate and Cognito addresses
**Changes:** the distribution (the template now holds the alias and certificate it already has) and the Cognito client (the `nfm.whchoi.net` addresses are added). The login address stays on `cloudfront.net`.
**User impact:** none expected. No ECS task is expected to be replaced.

Set the login address back to `cloudfront.net` for this deployment only (do not commit), then look at what changes:

```bash
sed -i -e 's/APP_URL: appUrl,/APP_URL: cloudFrontUrl,/' \
  -e "s/'AppUrl', { value: appUrl });/'AppUrl', { value: cloudFrontUrl });/" infra/lib/app-stack.ts
git diff infra/lib/app-stack.ts     # exactly these two lines
git status --short                  # no other file
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)
```

**Expected `cdk diff`:** `Aliases` and `ViewerCertificate` of the distribution, `CallbackURLs` and `LogoutURLs` of the user pool client. No task definition, no service, no other property. Stop otherwise.

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage1a)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1a \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** the distribution and the user pool client `Modify` without replacement. The task definition may also be listed, as `Modify` with replacement `Conditional`, because its `APP_URL` references the domain name of the distribution (`Fn::GetAtt`), and then the service as `Modify`, because it references the task definition. On 2026-12-30 the change set listed both this way; the execution updated only the distribution and the client, and no new task definition was registered. Look at the details of every resource except the distribution:

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1a --output json \
  --query "Changes[?ResourceChange.ResourceType!='AWS::CloudFront::Distribution'].ResourceChange.{id:LogicalResourceId,replacement:Replacement,details:Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]}"
```

Accept these resources only under these conditions, and stop otherwise:

- Task definition and service: every detail line says `Dynamic` and names the distribution (its `DomainName`) or the task definition as the cause.
- User pool client: the same, except for the lines of its own `CallbackURLs` and `LogoutURLs`, which this deployment changes in the template.
- A `Replacement` of `True`, a `Static` line on the task definition or the service, or any other resource means stop.

Execute only after this check:

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage1a
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
```

```bash
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # dv4r4bnlhlpcx.cloudfront.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
git checkout -- infra/lib/app-stack.ts
git status --short                  # clean
```

Then confirm that no task was replaced:

```bash
# $TD was read under "Check first", before 1a
NOW="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
if [[ -n $TD && $NOW == "$TD" ]]; then echo "same task definition"; else echo "before: $TD  now: $NOW"; fi
```

**Expected:** `same task definition`. A different one means that a task was replaced after all (running chat answers were cut and the cache starts empty). No rollback is needed for that: go on with the checks.

**Expected:** 200 on `/api/health` of both addresses and a working login on `cloudfront.net`. To drop 1a before the execution, delete the change set and run the `git checkout` line.

**If 1a fails and CloudFormation rolls back**, the alias and the certificate may be gone and `nfm.whchoi.net` no longer works. `cloudfront.net` keeps working, including the login. Check:

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws cloudformation describe-stack-events --stack-name NfmDash-App --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  --query 'DistributionConfig.[Aliases.Items, ViewerCertificate.SSLSupportMethod, ViewerCertificate.MinimumProtocolVersion]'
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
```

Find the cause in the events. The rollback can register a new revision of the task definition, so run the block under "Check first" again (it sets `$TD`), then run 1a again from the `cdk diff` (the two-line edit stays until 1a has succeeded).

#### 1b: the login address
**Changes:** the ECS task definition and service of `NfmDash-App`. `APP_URL` becomes `https://nfm.whchoi.net`.
**User impact:** the ECS task is replaced once: running chat answers are cut and the new task starts with an empty cache. Users signed in on `cloudfront.net` sign in once more.

```bash
git status --short                  # clean: the two lines say appUrl again
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)
```

**Expected `cdk diff`:** the `APP_URL` environment variable in the task definition (which is replaced) and the output `AppUrl`. The service does not appear in a template diff; it is in the change set. Stop otherwise.

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage1b)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1b \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** the task definition `Modify` with replacement and the service `Modify`. Nothing else. Execute only after this check:

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage1b
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
```

```bash
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
bash scripts/smoke.sh --trace off                                               # AppUrl is now nfm.whchoi.net
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
# where that login ended: the domain of the session cookie, not its value
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # nfm.whchoi.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
```

**Expected:** both health checks 200, all three smoke tests pass, the login started on `cloudfront.net` passes and ends on `nfm.whchoi.net`. Do not run the other two tests against `cloudfront.net`: the session cookie exists only for the new address.

**If 1b fails and CloudFormation rolls back**, the stack returns to the state of 1a: the alias, certificate and Cognito addresses stay, and the login address is `cloudfront.net` again. Check, find the cause and run 1b again:

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws cloudformation describe-stack-events --stack-name NfmDash-App --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  --query 'DistributionConfig.[Aliases.Items, ViewerCertificate.SSLSupportMethod, ViewerCertificate.MinimumProtocolVersion]'
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
```

**Rollback after a successful 1b:** return only `APP_URL` to the `cloudfront.net` address and keep the alias and certificate. This replaces the ECS task again (running chat answers are cut, the cache starts empty) and changes the login address back, so users signed in on `nfm.whchoi.net` sign in once more. Commit the edit: the next deployment would otherwise undo it.

```bash
sed -i -e 's/APP_URL: appUrl,/APP_URL: cloudFrontUrl,/' \
  -e "s/'AppUrl', { value: appUrl });/'AppUrl', { value: cloudFrontUrl });/" infra/lib/app-stack.ts
git diff infra/lib/app-stack.ts     # exactly these two lines
git status --short                  # no other file
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e --require-approval never)
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
bash scripts/smoke.sh -g login --trace off       # AppUrl is the cloudfront.net address again
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # dv4r4bnlhlpcx.cloudfront.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
# set the expected login address in infra/test/app-stack.test.ts, then commit both files
npm -w infra run test
git commit -m "fix(infra): return the login address to cloudfront.net" \
  infra/lib/app-stack.ts infra/test/app-stack.test.ts
```

### Step 2: EKS resources (Task 8)
**Changes:** new stack `NfmDash-Eks` (internal ALB, target group, VPC origin, pod role), one added rule on the shared node security group `sg-0838bf952d03658e0`, namespace `nfm-dashboard`. User traffic still goes to ECS.

**Check first (read only).** Stop if any answer is not the expected one.

```bash
VPC=vpc-02639535ebfce45b3
SUBNETS='subnet-0cf192f7718374fc6 subnet-0559928fa7c135be4 subnet-0657e5cee50ef1644 subnet-096951b8d12a462ee'
NODE_SG=sg-0838bf952d03658e0
# 1. internet gateway (a CloudFront VPC origin needs one in the VPC)
aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC" \
  --query 'InternetGateways[].InternetGatewayId'
# 2. free IP addresses in the four private subnets
aws ec2 describe-subnets --subnet-ids $SUBNETS \
  --query 'Subnets[].[SubnetId,AvailabilityZone,AvailableIpAddressCount]' --output table
# 3. network ACLs of those subnets (ephemeral ports 1024-65535 in both directions)
aws ec2 describe-network-acls --filters "Name=association.subnet-id,Values=$(echo $SUBNETS | tr ' ' ,)" \
  --query 'NetworkAcls[].[NetworkAclId,Entries]'
# 4. who manages the shared node security group, and its rules before the change
aws ec2 describe-security-groups --group-ids "$NODE_SG" --query 'SecurityGroups[0].[GroupName,Description,Tags]'
aws ec2 describe-security-group-rules --filters "Name=group-id,Values=$NODE_SG" \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort > ~/node-sg-rules.before.txt
# 5. Karpenter version of the cluster
kube get deployments -A -l app.kubernetes.io/name=karpenter \
  -o jsonpath='{range .items[*]}{.metadata.namespace}{" "}{.spec.template.spec.containers[0].image}{"\n"}{end}'
```

| Check | Expected |
|---|---|
| Internet gateway of `icn-vpc-01` | one is attached |
| Free IP addresses | at least 8 in each of the four subnets (3,900 or more on 2026-12-30) |
| Network ACLs | outbound TCP 1024-65535 allowed to `0.0.0.0/0` or to the CloudFront origin-facing ranges (the return path to CloudFront; inbound rules are not evaluated for traffic from a VPC origin). Between the four subnets, TCP 3000 and 1024-65535 allowed (ALB to pods and back) |
| Node security group | you know which tool manages its rules and that it does not remove a rule added by another stack |
| Karpenter | the release notes of the running version say it honours `matchLabelKeys` in topology spread constraints. No output means Karpenter does not run as a deployment with that label; find out who manages it |

```bash
(cd infra && npx cdk deploy NfmDash-Eks --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage2)
aws cloudformation describe-change-set --stack-name NfmDash-Eks --change-set-name eks-stage2 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** `Add` only. Execute only after this check. The VPC origin reaches `Deployed`.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-Eks --change-set-name eks-stage2
aws cloudformation wait stack-create-complete --stack-name NfmDash-Eks
VPC_ORIGIN_ID="$(aws cloudformation list-exports --output text \
  --query "Exports[?starts_with(Name, 'NfmDash-Eks:') && contains(Name, 'VpcOrigin')].Value")"
aws cloudfront get-vpc-origin --id "$VPC_ORIGIN_ID" --query VpcOrigin.Status --output text   # Deployed
```

**If the creation fails** (the wait ends with an error): CloudFormation removes what it created. The ALB has deletion protection, so that removal can end in `ROLLBACK_FAILED`. No other stack imports from a stack that was never created, so it can be deleted directly; do not use the rollback below, which expects five exports. Find the cause in the events first:

```bash
aws cloudformation describe-stacks --stack-name NfmDash-Eks --query 'Stacks[0].StackStatus' --output text
aws cloudformation describe-stack-events --stack-name NfmDash-Eks --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
# ROLLBACK_FAILED: the deletion protection keeps the ALB from being removed
ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-Eks --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
if [[ -n $ALB_ARN ]]; then
  aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$ALB_ARN" \
    --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
fi
# ROLLBACK_COMPLETE or ROLLBACK_FAILED: delete the failed stack before the next attempt
aws cloudformation delete-stack --stack-name NfmDash-Eks
aws cloudformation wait stack-delete-complete --stack-name NfmDash-Eks
aws ec2 describe-security-group-rules --filters Name=group-id,Values=sg-0838bf952d03658e0 \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort | diff ~/node-sg-rules.before.txt -                   # no difference
```

```bash
stack_output NfmDash-App AppUrl                 # https://nfm.whchoi.net
bash scripts/deploy-eks.sh --dry-run a40ef7e    # show this output to the approver
bash scripts/deploy-eks.sh a40ef7e
```

`deploy-eks.sh` runs only after step 1b, because the `AppUrl` output of `NfmDash-App` becomes the login address of the pods. The first real `--dry-run` is also the first check of the `kubectl` syntax in the script: the tests use a fake `kubectl`. On the first run the namespace does not exist, so it prints a resource list instead of a diff.

```bash
kube -n nfm-dashboard get pods -o wide                  # 2 Ready, on two nodes
kube get nodes -L topology.kubernetes.io/zone           # the two nodes are in different zones
TG="$(stack_output NfmDash-Eks TargetGroupArn)"
aws elbv2 describe-target-health --target-group-arn "$TG" \
  --query 'TargetHealthDescriptions[].TargetHealth.State'   # healthy, healthy
kube -n nfm-dashboard port-forward service/nfm-dashboard 3200:80   # leave running; run the two curl lines in a second terminal, then Ctrl-C
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3200/api/health   # 200
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3200/             # 403 (no header)
kube -n nfm-dashboard logs -l app.kubernetes.io/name=nfm-dashboard --prefix --tail=500 \
  | grep -Ei 'AccessDenied|CredentialsProviderError|EROFS|EACCES'            # no line
aws ec2 describe-security-group-rules --filters Name=group-id,Values=sg-0838bf952d03658e0 \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort | diff ~/node-sg-rules.before.txt -                   # one added line, port 3000
```

**Expected:** as in the comments; the existing node security group rules are unchanged.

**Rollback.** This deletes the pods and turns off the protection of their ALB. If steps 6 to 3 were executed, roll them back first, in the order given under the facts above. Then prove that nothing uses the stack:

```bash
# 1. CloudFront is on the public ALB (only ids and domain names are printed)
aws cloudfront wait distribution-deployed --id "$DIST_ID"
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  | jq '.DistributionConfig.Origins.Items[] | {Id, DomainName, VpcOriginId: .VpcOriginConfig.VpcOriginId}'
stack_output NfmDash-App AlbDns     # must equal DomainName; VpcOriginId must be null
# 2. no stack imports any of the five exports
EXPORTS="$(aws cloudformation list-exports --output text \
  --query "Exports[?starts_with(Name, 'NfmDash-Eks:')].Name")"
echo "$EXPORTS" | wc -w              # 5
for e in $EXPORTS; do
  echo "== $e"
  aws cloudformation list-imports --export-name "$e" --output text 2>&1
done
```

**Stop** if the origin has a `VpcOriginId`, if its domain name is not the public ALB, if there are not five exports, if `list-imports` names a stack, or if it fails with any message other than `is not imported by any stack` (that message is the expected result: the command reports an export without imports as an error).

Only then remove the namespace, turn off deletion protection and delete the stack:

```bash
kube delete namespace nfm-dashboard
ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-Eks --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$ALB_ARN" \
  --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
(cd infra && npx cdk destroy NfmDash-Eks --exclusively -c imageTag=unused)
```

### Step 3: test through a temporary distribution (Task 9)
**Changes:** temporary stack `NfmDash-EksTest`, deleted at the end. Login does not work through it (no alias, no matching Cognito callback). Production is not changed.

```bash
(cd infra && npx cdk deploy NfmDash-EksTest --exclusively -c testDistribution=true -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage3)
aws cloudformation describe-change-set --stack-name NfmDash-EksTest --change-set-name eks-stage3 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** `Add` only. Execute only after this check:

```bash
aws cloudformation execute-change-set --stack-name NfmDash-EksTest --change-set-name eks-stage3
aws cloudformation wait stack-create-complete --stack-name NfmDash-EksTest
TEST_URL="$(stack_output NfmDash-EksTest TestUrl)"
```

**API checks**

```bash
bash scripts/smoke.sh --trace off                        # against production; writes the cookie file
bash scripts/verify-origin.sh https://nfm.whchoi.net     # today's numbers on ECS
bash scripts/verify-origin.sh "$TEST_URL"                # the pods
```

**Expected:** all checks pass. Record the 7-day time of the pods next to production. Measured on 2026-12-30 with `scripts/verify-origin.sh`, one run each, so small differences mean nothing (chat times depend on the model):

| Request | ECS, before step 1 | ECS, step 3 | Pods, step 3 |
|---|---|---|---|
| scorecard | 0.20 s | 0.05 s | 1.54 s (first request) |
| 7-day cost | 22.54 s | 28.28 s | 22.78 s |
| history | 1.73 s | 1.72 s | 1.73 s |
| chat, first chunk | 7.54 s | 3.72 s | 6.92 s |
| chat, total | 9.40 s | 5.45 s | 8.47 s |

The read APIs (23 addresses) answered with the same status and size as production, and all pages loaded without an error. The pod role has every permission of the ECS task role except the DynamoDB writes, which the app does not use.

`verify-origin.sh` fails when the chat answers without a tool. A tool that fails after it was called is not detected.

**Availability while a pod is deleted**

```bash
# terminal 1
for i in $(seq 60); do curl -s -o /dev/null -m 5 -w "%{http_code}\n" "$TEST_URL/api/health"; sleep 1; done | sort | uniq -c
# terminal 2, while terminal 1 runs
# (a second terminal has neither the kube function nor the variables)
kubectl --context icn-eks-01 -n nfm-dashboard get pods
kubectl --context icn-eks-01 -n nfm-dashboard delete pod <one-pod-name>
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard   # then repeat with the other original pod
```

**Expected:** `60 200` both times. Observed on 2026-12-30: `60 200` both times, also for 60 reads with a login each time; the replacement was ready after 20 s and 41 s.

**Chat while the pods are replaced**

```bash
# terminal 1: a question that needs a long answer
jq -r 'first(.cookies[] | select(.name == "nfm_id_token")) | "cookie = \"nfm_id_token=\(.value)\""' e2e/.auth.json \
  | curl -q -sS -N --max-time 310 -K - -H 'Content-Type: application/json' \
      --data '{"messages":[{"role":"user","content":"Write a detailed report on the top talkers, retransmissions, cross-AZ traffic and DNS, with a section for each."}],"lang":"en"}' \
      "$TEST_URL/api/ai"
# terminal 2, right after the first "event: chunk"
kubectl --context icn-eks-01 -n nfm-dashboard rollout restart deployment/nfm-dashboard
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard
```

**Expected:** the stream ends with `event: done` and has no `event: error`. An answer that ends within the 20 s of `preStop` does not test the shutdown; ask for a longer one. If the stream is cut, raise `preStop` to 305 s in `k8s/nfm-dashboard.yaml` and the expected value in `infra/test/k8s-manifest.test.ts`, run `deploy-eks.sh` and test again. Observed on 2026-12-30 with two answers at once: both ended with `event: done`, and one went on for about 40 s after its pod began to terminate, 20 s longer than `preStop`. `preStop` stays at 20 s.

**Delete the temporary stack (this is also the rollback):**

```bash
(cd infra && npx cdk destroy NfmDash-EksTest --exclusively --force -c testDistribution=true -c imageTag=unused)
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
```

### Step 4: switch the production origin (Task 10)
**Changes:** the origin of the `NfmDash-App` distribution. ECS and the public ALB keep running. Until step 5 the ALB alarms still watch the public ALB, so watch the new one by hand.

```bash
# infra/cdk.json: "originTarget": "ecs" -> "originTarget": "eks"
npm -w infra run test
git commit -m "feat(infra): serve production from EKS" infra/cdk.json
```

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage4)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage4 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** the distribution `Modify` without replacement. The user pool client may also appear as `Modify` without replacement, because its addresses reference the distribution (`Fn::GetAtt`). Accept it only when every line of its details says `ResourceAttribute` and `Dynamic`, as the references to the distribution did in step 1a on 2026-12-30. Nothing else.

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage4 --output table \
  --query "Changes[?ResourceChange.ResourceType=='AWS::Cognito::UserPoolClient'].ResourceChange.Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]"
```

**If you stop before the execution**, because of this change set or of a check below, delete the change set and revert the commit that set `originTarget` to `eks`. Otherwise the next deployment of `NfmDash-App` moves the origin.

```bash
aws cloudformation delete-change-set --stack-name NfmDash-App --change-set-name eks-stage4
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): serve production from EKS$')"
git log -1 --oneline "$COMMIT"            # feat(infra): serve production from EKS
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "ecs"
```

If the revert stops, run `git revert --abort`, set the value to `ecs` by hand and commit.

**Right before the switch.** If one of these checks fails, do not execute the change set and stop as described above:

```bash
kube -n nfm-dashboard get pods                  # 2 pods, READY 1/1
TG="$(stack_output NfmDash-Eks TargetGroupArn)"
aws elbv2 describe-target-health --target-group-arn "$TG" \
  --query 'TargetHealthDescriptions[].TargetHealth.State'   # healthy, healthy
# the pods run the image that production runs: both lines a40ef7e
kube -n nfm-dashboard get deployment nfm-dashboard \
  -o jsonpath='{.spec.template.spec.containers[0].image}' | awk -F: '{print $NF}'
TD="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
aws ecs describe-task-definition --task-definition "$TD" \
  --query 'taskDefinition.containerDefinitions[].image' --output text | awk -F: '{print $NF}'
# each pod accepts the header CloudFront will send. The value goes from Secrets Manager
# through pipes into curl's config: not printed, not an argument.
port=3200
for p in $(kube -n nfm-dashboard get pods -l app.kubernetes.io/name=nfm-dashboard -o name); do
  port=$((port + 1))     # its own port per pod
  # one address only, so that a port in use ends the port-forward instead of being half bound
  kubectl --context icn-eks-01 -n nfm-dashboard port-forward --address 127.0.0.1 "$p" "$port:3000" >/dev/null &
  pf=$!
  sleep 3
  kill -0 "$pf" 2>/dev/null || { echo "$p: port-forward failed on $port, STOP"; break; }
  aws secretsmanager get-secret-value --secret-id nfm-dashboard/origin-verify \
      --query SecretString --output text \
    | awk '{ printf "header = \"X-Origin-Verify: %s\"\n", $0 }' \
    | curl -q -sS -o /dev/null -w "$p %{http_code}\n" -K - "http://127.0.0.1:$port/"   # 302 (to /login)
  kill "$pf"; wait "$pf" 2>/dev/null
done
```

Expected: `302` for both pods. A 403 means that the pod holds another value than the one CloudFront will send. A failed port-forward means that nothing was checked.

**Rollback criterion: any result other than 200 in the health log (403, 5xx, or `000` when nothing answers within the 10 s of `curl`), or a failing `smoke.sh` or `verify-origin.sh` after the switch, means running the rollback command below at once and looking for the cause afterwards.**

```bash
# terminal 2, started before the execution. /api/health skips the header check, /login does not.
# The terminal shows only the lines that are not 200; the log holds all of them.
while true; do
  for u in https://{nfm.whchoi.net,dv4r4bnlhlpcx.cloudfront.net}/{api/health,login}; do
    echo "$(date -u +%T) $u $(curl -s -o /dev/null -m 10 -w '%{http_code}' "$u")"
  done
  sleep 1
done | tee ~/eks-stage4-health.log | grep --line-buffered -v ' 200$'
# terminal 1
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage4
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws cloudfront wait distribution-deployed --id "$DIST_ID"
# stop terminal 2 with Ctrl-C, then
awk '$3 != 200' ~/eks-stage4-health.log                       # no line
```

No failed request is expected in the log. On 2026-12-30 there was none: 7,390 requests from the start of the switch until 32 minutes later, all 200.

```bash
bash scripts/smoke.sh --trace off
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
bash scripts/verify-origin.sh https://nfm.whchoi.net
# manual collection (the screens have no button for it)
last_cycle() {
  aws dynamodb get-item --table-name nfm-dashboard-meta \
    --key '{"pk":{"S":"STATUS#collect"},"sk":{"S":"latest"}}' --query Item.cycleTs.S --output text
}
last_cycle
jq -r 'first(.cookies[] | select(.name == "nfm_id_token")) | "cookie = \"nfm_id_token=\(.value)\""' e2e/.auth.json \
  | curl -q -sS -X POST -K - https://nfm.whchoi.net/api/nfm/refresh; echo     # {"triggered":true}
sleep 90; last_cycle                                                          # newer
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
# traffic, 5xx and response time of both ALBs
aws cloudformation list-exports --output table \
  --query "Exports[?contains(Name, 'LoadBalancerFullName')].[Name,Value]"
alb_metric() { # <LoadBalancer dimension> <metric> <statistic>
  aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name "$2" \
    --dimensions "Name=LoadBalancer,Value=$1" --statistics "$3" --period 300 \
    --start-time "$(date -u -d '-30 min' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)" \
    --query "sort_by(Datapoints, &Timestamp)[].[Timestamp,$3]" --output text
}
# for each of the two values above:
alb_metric <value> RequestCount Sum
alb_metric <value> HTTPCode_ELB_5XX_Count Sum
alb_metric <value> HTTPCode_Target_5XX_Count Sum
alb_metric <value> TargetResponseTime Average
```

**Expected:**
- all three scripts pass;
- `{"triggered":true}` and a newer collection time (the 5-minute schedule also advances it);
- `RequestCount` of the `NfmDash-Eks` ALB rises and that of the `NfmDash-App` ALB falls to near 0;
- for 30 minutes no 5xx on the new ALB; report its response time next to the old one;
- the distribution id is the same and no DNS record was changed.

**Observed on 2026-12-30:** the change set held the distribution and the user pool client (`ResourceAttribute`, `Dynamic`) and nothing else. Executed at 09:39:18 UTC, stack and distribution finished at 09:40:06. All scripts passed, the manual collection advanced the collection time, and 17 menu pages loaded without an error. The public ALB had its last request at 09:39; the new ALB had no 5xx, an average response time of 3 to 62 ms per 5 minutes, and two healthy targets throughout. In the hour before the switch the public ALB had almost no requests, so these figures come from the checks, not from users.

| Request | Pods, after the switch |
|---|---|
| scorecard | 0.11 s |
| 7-day cost | 23.99 s |
| history | 1.72 s |
| chat, first chunk | 7.60 s |
| chat, total | 9.30 s |

While the 7-day cost was computed (about 20 s), other requests took up to 2.3 s, and a login that ran at the same time took 19 s. One pod computes the 7 days and answers its other requests late. No request failed. This was not measured on ECS.

**Rollback:** the origin goes back first. If step 5 is already done, move the alarms back afterwards (the rollback of step 5). Revert the commit that switched the origin and check the value:

```bash
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): serve production from EKS$')"
git log -1 --oneline "$COMMIT"            # feat(infra): serve production from EKS
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "ecs"
```

If the revert stops, run `git revert --abort`, set the value to `ecs` by hand and commit. Then deploy. The output may show an update of the user pool client, which is expected (see above):

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e -c originTarget=ecs \
  --require-approval never)
aws cloudfront wait distribution-deployed --id "$DIST_ID"
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"                # 200
done
```

### Step 5: move the alarms (Task 11)
**Changes:** what the two ALB alarms of `NfmDash-Ops` watch (5xx and healthy host count).

```bash
(cd infra && npx cdk deploy NfmDash-Ops --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage5)
aws cloudformation describe-change-set --stack-name NfmDash-Ops --change-set-name eks-stage5 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** two alarms `Modify`, nothing else (the no-healthy-hosts alarm also gets a new description). Execute only after this check:

```bash
aws cloudformation execute-change-set --stack-name NfmDash-Ops --change-set-name eks-stage5
aws cloudformation wait stack-update-complete --stack-name NfmDash-Ops
```

```bash
# the alarms evaluate the new metrics only after their periods: read them 15 minutes after the deployment
aws cloudwatch describe-alarms --alarm-name-prefix nfm-dashboard- \
  --query 'MetricAlarms[].[AlarmName,StateValue,Dimensions[].Value]'
(cd infra && npx cdk diff --method=template NfmDash-App NfmDash-Eks NfmDash-Ops --exclusively -c imageTag=a40ef7e)
```

**Expected:** the three alarms are `OK`, the ALB alarm dimensions name the new ALB, `cdk diff` shows no difference. Then change the current state in `docs/architecture.md`, `docs/reference/`, `docs/runbooks/deploy.md`, `docs/runbooks/incident-response.md`, the root `CLAUDE.md`, `README.md` and `.claude/commands/deploy.md` (until that command is changed, `/deploy` updates only ECS and the smoke test passes against the old pods), and commit `docs: production runs on EKS`.

**Observed on 2026-12-30:** the change set held the two alarms and `AWS::CDK::Metadata`, executed from 10:30:24 to 10:30:56 UTC. The three alarms stayed `OK` until 10:47 and `cdk diff` showed no difference for the three stacks. The topic `nfm-dashboard-alarms` had no subscription at that time, so an alarm reaches nobody until one is added ([incident runbook](incident-response.md), section 1).

**Rollback:**

```bash
(cd infra && npx cdk deploy NfmDash-Ops --exclusively -c imageTag=a40ef7e -c originTarget=ecs \
  --require-approval never)
```

### Step 6: delete ECS and the public ALB (Task 12)
**Starts when** the user picks the time; 7 days without an alarm after step 5 is recommended.

1. Remove from `AppStack` the ECS cluster, task definition, service, public ALB, security groups, `exportValue` calls and the `eksOrigin` branch, and remove the `originTarget` context. Remove the `imageTag` check. Update the tests (the manifest test compares variable names with the task definition), documents and scripts. Commit as `feat(infra): remove the ECS service and its ALB`. Tests must show that Cognito, the distribution, the `origin-verify` secret and the admin user resources remain.
2. Report the deletion list from `cdk diff` and get it approved. Do not turn off deletion protection before that.
3. Turn off the protection of the old ALB and deploy.
4. Repeat the checks of step 4 (without the old ALB).

```bash
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)   # the deletion list to approve
```

Only after the list is approved:

```bash

OLD_ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-App --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$OLD_ALB_ARN" \
  --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=unused \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage6)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage6 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Expected change set:** `Remove` for the listed resources only; no `Remove` or replacement of the distribution, user pool, client or secret. Execute only after this check:

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage6
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
```

**Rollback:** revert the commit of item 1 (`feat(infra): remove the ECS service and its ALB`), check the value and deploy. ECS and the ALB are created again; the ALB gets a new DNS name. `originTarget` comes back as `eks`, so CloudFront stays on the pods.

```bash
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): remove the ECS service and its ALB$')"
git log -1 --oneline "$COMMIT"            # feat(infra): remove the ECS service and its ALB
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "eks": the deployment keeps CloudFront on the pods
```

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e --require-approval never)
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
```

## Changing the `origin-verify` value
CloudFront sends one value and the app compares the header with one value (`app/src/middleware.ts`). **No order of updates avoids a window**: while the two differ, requests get 403 `{"error":"forbidden"}`. `/api/health` and `/_next/static` skip the check, so health checks and alarms stay green. Accepting two values would need an app change.

Before you start, `originTarget` in `infra/cdk.json` must match the live origin: the deployment below would otherwise move it.

What has to be updated:
- **CloudFront** reads the secret only when CloudFormation updates the distribution. A new secret value does not change the template, so a plain `cdk deploy` does nothing. Another property of the distribution has to change (here: the comment). This follows the CloudFormation documentation on dynamic references and has not been tried on this stack.
- **Pods** read the Kubernetes Secret at start. `deploy-eks.sh` updates the Secret but does not restart pods.
- **ECS tasks** (until step 6) read Secrets Manager at start. A task or pod that is replaced by chance after its source changed takes the new value early.
- **`NfmDash-EksTest`**: delete it before the change.

To keep the window short, do it at a quiet time, prepare everything first, and restart the origin as soon as the CloudFront update has started, without waiting for it. The two then run in parallel and the window is about as long as the CloudFront propagation (minutes, not measured). One after the other adds both durations. During a rolling restart old and new pods answer side by side, so 403 responses are partial for that part.

**Preconditions:** step 1b is deployed (before that, this deployment would remove the alias) and `cdk diff NfmDash-App` shows no difference.

```bash
# A. record the current version id (no value is printed)
aws secretsmanager describe-secret --secret-id nfm-dashboard/origin-verify --query VersionIdsToStages
# B. the images in use
kube -n nfm-dashboard get deployment nfm-dashboard -o jsonpath='{.spec.template.spec.containers[0].image}' | awk -F: '{print $NF}'
TAG=<that-tag>
ECS_TAG=a40ef7e   # the image of the ECS task definition, while it exists
# C. precondition: the deployed stack and this checkout are the same
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

Now make the distribution resource differ. **Go on only if** `cdk diff` shows the distribution comment as the only difference and the dry run shows none. The secret is still unchanged.

```bash
# infra/lib/app-stack.ts:  comment: 'nfm-dashboard',  ->  comment: 'nfm-dashboard (origin secret 2)',
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # only the distribution comment
bash scripts/deploy-eks.sh --dry-run "$TAG"                                   # no difference
```

```bash
# 1. new value, through pipes only; tr removes the newline that --output text adds
aws secretsmanager get-random-password --password-length 48 --exclude-punctuation \
    --query RandomPassword --output text | tr -d '\n' \
  | aws secretsmanager put-secret-value --secret-id nfm-dashboard/origin-verify \
      --secret-string file:///dev/stdin --query VersionId --output text      # this is <new-id>
# 2. change set of the distribution (only the distribution may change)
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag="$ECS_TAG" \
  --require-approval never --method=prepare-change-set --change-set-name origin-secret)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name origin-secret \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**Go on only if** the change set holds the distribution, and at most the user pool client as `Modify` without replacement whose details all say `ResourceAttribute` and `Dynamic`. Otherwise stop as described below. The client appears only in the change set, not in the template diff above.

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name origin-secret --output table \
  --query "Changes[?ResourceChange.ResourceType=='AWS::Cognito::UserPoolClient'].ResourceChange.Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]"
```

```bash
# 3. Kubernetes Secret (running pods keep the old value)
bash scripts/deploy-eks.sh "$TAG"
# 4. CloudFront
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name origin-secret
# 5. immediately: restart the side CloudFront points at (run one of the two)
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard                # origin = pods
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName                          # origin = ECS
# 6. wait for CloudFront and for the restart, then check: 200 means they agree, 403 means they differ
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws cloudfront wait distribution-deployed --id "$DIST_ID"
kube -n nfm-dashboard rollout status deployment/nfm-dashboard       # origin = pods
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app   # origin = ECS
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"
done
# 7. restart the other side too (no user traffic there)
```

`rollout restart` and `update-service` return at once, and until the new pod or task has taken over, the old one still answers. Here and in the recoveries below, a 403 counts only after the wait for the restart.

Before step 2 of this runbook there are no pods: skip `deploy-eks.sh` and the `kube` commands. Commit the comment change so that a later deployment does not differ from production.

**Stopped before CloudFront was updated** (the change set was not executed): put the old value back. A pod or ECS task that was replaced while the new value was current holds the new one; restart it.

```bash
aws cloudformation delete-change-set --stack-name NfmDash-App --change-set-name origin-secret
aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify \
  --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>
bash scripts/deploy-eks.sh "$TAG"        # the Kubernetes Secret holds the old value again
# restart every side that exists, and wait for it
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard
kube -n nfm-dashboard rollout status deployment/nfm-dashboard
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"              # 200
done
# drop the comment edit
git checkout -- infra/lib/app-stack.ts
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

**The CloudFront update failed and was rolled back after the origin was restarted:** CloudFront still sends the old value, so put the old value back on the origin. No second CloudFront propagation is needed.

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify \
  --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>
bash scripts/deploy-eks.sh "$TAG"
# restart the side CloudFront points at and wait for it (run one of the two pairs)
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard                # origin = pods
kube -n nfm-dashboard rollout status deployment/nfm-dashboard
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName                          # origin = ECS
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"              # 200
done
# drop the comment edit
git checkout -- infra/lib/app-stack.ts
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

Only if `/login` still returns 403 after the wait, CloudFront holds the new value: move `AWSCURRENT` to `<new-id>` again, run `deploy-eks.sh` and restart the origin.

**Rollback after a completed change:** move `AWSCURRENT` back with `aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>`, change the comment again and repeat the procedure from step 2 of the blocks above.

---

<a id="korean"></a>

# 한국어

## 개요
CloudFront 배포판과 도메인은 그대로 두고 운영을 ECS Fargate에서 `icn-eks-01`의 Pod로 옮깁니다.

**2026-12-30 09:40(UTC)부터 운영은 Pod에서 동작합니다(1~5단계 완료, ALB 경보는 Pod의 ALB를 봄). ECS와 공개 ALB는 6단계 전까지 되돌릴 때 쓰려고 사용자 요청 없이 계속 동작합니다. 모든 단계는 AWS나 클러스터를 변경하므로 단계마다 따로 승인을 받습니다.**

단계마다 바꿀 대상과 되돌리는 방법을 알리고 승인을 받은 뒤, 변경 세트를 만들어 확인하고 실행한 다음 결과를 점검해 보고합니다. 배경은 [ADR-012](../decisions/ADR-012-eks-pods-behind-vpc-origin.md), [설계 문서](../superpowers/specs/2026-12-30-eks-migration-design.md), [구현 계획](../superpowers/plans/2026-12-30-eks-migration.md)에 있습니다. 스크립트는 [scripts/CLAUDE.md](../../scripts/CLAUDE.md), 매니페스트는 [k8s/CLAUDE.md](../../k8s/CLAUDE.md)를 봅니다.

| 단계 | 계획의 작업 | 바뀌는 것 | 사용자 영향 |
|---|---|---|---|
| 1a | 7 | 별칭, 인증서, Cognito 주소 | 없을 것으로 예상 |
| 1b | 7 | 로그인 주소 | ECS 태스크 교체, 다시 로그인 |
| 2 | 8 | ECS 옆에 EKS 리소스 생성 | 없음 |
| 3 | 9 | 임시 배포판 시험 | 없음 |
| 4 | 10 | 운영 원본 | 있음 |
| 5 | 11 | ALB 경보 | 없음 |
| 6 | 12 | ECS와 공개 ALB 삭제 | 없어야 함 |

## 모든 단계에 적용되는 사실
- **1a단계부터 이 브랜치가 병합될 때까지 `NfmDash-App`과 `NfmDash-Ops`는 이 브랜치(`feat/eks-migration`)에서만 배포합니다.** `feat/operator-home` 같은 다른 브랜치에는 별칭, 인증서, `originTarget`이 없습니다. 거기서 `NfmDash-App`을 배포하면 별칭이 지워지고 원본이 ECS로 돌아갑니다.
- **되돌리기는 마지막에 실행한 단계부터 거꾸로 합니다.** 어떤 단계를 되돌리기 전에 그 뒤에 실행한 단계를 모두 먼저 되돌립니다. 예외가 하나 있습니다. 4단계와 5단계를 되돌릴 때는 사용자에게 영향이 있는 원본(4단계)을 먼저 되돌리고 경보(5단계)를 나중에 옮깁니다. `NfmDash-App`과 `NfmDash-Ops`는 서로 의존하지 않습니다.
- `smoke.sh`는 항상 `--trace off`로 실행합니다. 실패한 로그인의 trace에는 비밀번호가 남습니다. 단계를 마치면(중간에 멈춘 경우에도) 세션 쿠키가 든 `e2e/.auth.json`과 `e2e/test-results/*/error-context.md`를 삭제합니다. Playwright는 trace를 꺼도 실패한 테스트의 `error-context.md`를 남기며 이 파일에 비밀번호가 들어갈 수 있습니다. `fill`이 실패하면 터미널에도 값이 출력됩니다. 실패한 로그인의 출력은 확인하기 전에 어디에도 복사하지 않습니다.
- 이 문서의 `cdk diff`는 모두 `--method=template`으로 템플릿만 비교합니다. CLI는 기본으로 변경 세트를 만들어 참조 때문에만 바뀌는 리소스도 함께 보여 주므로, 정상 결과가 멈춰야 하는 결과처럼 보입니다. 그런 리소스는 변경 세트에서 판단합니다.
- `originTarget`은 CloudFront 원본과 Ops가 보는 ALB를 함께 정합니다. 코드에 기본값이 없고 `infra/cdk.json`의 값은 4단계부터 `eks`입니다(그 전에는 `ecs`). `-c originTarget=...`는 그 명령 하나에만 적용되므로, 이후에 이 값 없이 배포하면 다시 `cdk.json`의 값을 따릅니다.
- `NfmDash-Eks`는 첫 배포부터 값 다섯 개(ALB DNS 이름, VPC Origin id, ALB full name, 대상 그룹 full name, 리스너 ARN)를 내보냅니다. 이 값을 쓰는 스택(`NfmDash-App`, `NfmDash-Ops`, `NfmDash-EksTest`)이 배포돼 있는 동안에는 CloudFormation이 ALB, 대상 그룹, 리스너, VPC Origin의 교체를 거부합니다.
- 전환이 끝날 때까지 ECS의 이미지는 `a40ef7e`로 둡니다. Pod는 5단계를 마친 뒤 2026-12-30부터 `44128e9`(v0.12.1)으로 동작하므로, ECS로 되돌리면 화면도 v0.11로 돌아갑니다.
- `authDisabled` context(ADR-005)는 Pod에 적용되지 않습니다. 매니페스트에 `AUTH_DISABLED`가 없습니다. `scripts/smoke.sh`는 `infra/cdk.json`에서 이 값을 읽으므로 꺼 둔 상태를 유지합니다.
- 변경 세트에 그 단계에 없는 항목이 있거나(`AWS::CDK::Metadata`는 나올 수 있음), 명령이 실패하거나, 확인 결과가 기대와 다르면 멈춥니다.

## 사전 요구 사항
계정 `<ACCOUNT_ID>`의 자격 증명, `kubectl`, `jq`, `envsubst`, 이전에 합성한 체크아웃의 `infra/cdk.context.json`(또는 CDK의 VPC 조회 권한), `smoke.sh`용 Playwright가 필요합니다. 모든 명령은 저장소 루트의 한 셸에서 실행합니다.

```bash
export AWS_REGION=ap-northeast-2
stack_output() { # <stack> <output key>
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}
kube() { kubectl --context icn-eks-01 "$@"; }
npm ci
npm -w collector run build        # CDK synthesizes every stack and reads collector/dist
aws eks update-kubeconfig --name icn-eks-01 --alias icn-eks-01   # also makes it the current kubectl context
DIST_ID="$(stack_output NfmDash-App DistributionId)"
```

각 단계가 쓰는 변경 세트 형식입니다.

```bash
(cd infra && npx cdk deploy <Stack> --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name <name>)
aws cloudformation describe-change-set --stack-name <Stack> --change-set-name <name> \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

결과를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name <Stack> --change-set-name <name>
aws cloudformation wait stack-update-complete --stack-name <Stack>   # new stack: stack-create-complete
# to drop it instead of executing:
aws cloudformation delete-change-set --stack-name <Stack> --change-set-name <name>
# a new stack then stays in REVIEW_IN_PROGRESS: aws cloudformation delete-stack --stack-name <Stack>
```

## 절차

### 1단계: 별칭, 인증서, 로그인 주소 (Task 7)
변경 세트를 따로 쓰는 배포 두 번으로 나눕니다. **1a**는 별칭, 인증서, Cognito 주소를 반영하고 **1b**는 로그인 주소를 바꿉니다. 한 번에 배포하면 안전하지 않습니다. ECS 서비스에 circuit breaker가 켜져 있어 새 태스크가 안정되지 않으면 CloudFormation이 스택 전체를 이전 템플릿으로 롤백합니다. 이전 템플릿에는 별칭과 인증서가 없어 운영 배포판에서 지워집니다. 작업 정의가 교체 대상이라 `--disable-rollback`도 쓸 수 없습니다.

**먼저 합의할 것:** 다른 브랜치의 담당자와 `feat/eks-migration`을 언제 병합할지 정합니다. 그때까지 `NfmDash-App`과 `NfmDash-Ops`는 이 브랜치에서만 배포합니다.

**먼저 확인(조회만).** 별칭과 인증서는 운영 배포판에만 있고 배포된 템플릿에는 없습니다. 차이가 이 두 가지뿐이어야 하며 다른 항목이 있으면 CDK에 먼저 추가합니다.

```bash
# Live distribution. The del() keeps the origin-verify header value off the screen.
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  | jq '.DistributionConfig | del(.Origins.Items[].CustomHeaders, .ViewerCertificate.Certificate)
        | .ViewerCertificate.ACMCertificateArn |= (. // "" | split("/") | last)'
# Deployed template, to compare with
aws cloudformation get-template --stack-name NfmDash-App --query TemplateBody
# Image the ECS service runs now
TD="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
aws ecs describe-task-definition --task-definition "$TD" \
  --query 'taskDefinition.containerDefinitions[].image' --output text | awk -F: '{print $NF}'
```

운영의 값과 1a가 적용할 값을 비교합니다. 하나라도 다르면 멈춥니다.

| 항목 | 기대값 |
|---|---|
| 별칭 | `nfm.whchoi.net` |
| 인증서 id (`us-east-1`) | `7d53182a-2a2a-4225-a319-4f94030561b7` |
| 최소 TLS 버전 | `TLSv1.2_2021` |
| `SSLSupportMethod` | `sni-only` |
| 동작 중인 이미지 태그 | `a40ef7e` |

#### 1a: 별칭, 인증서, Cognito 주소
**바뀌는 것:** 배포판(이미 갖고 있는 별칭과 인증서가 템플릿에 들어갑니다)과 Cognito 클라이언트(`nfm.whchoi.net` 주소 추가). 로그인 주소는 `cloudfront.net` 그대로입니다.
**사용자 영향:** 없을 것으로 예상합니다. ECS 태스크도 교체되지 않을 것으로 예상합니다.

이번 배포에서만 로그인 주소를 `cloudfront.net`으로 두고(커밋하지 않음) 바뀌는 내용을 봅니다.

```bash
sed -i -e 's/APP_URL: appUrl,/APP_URL: cloudFrontUrl,/' \
  -e "s/'AppUrl', { value: appUrl });/'AppUrl', { value: cloudFrontUrl });/" infra/lib/app-stack.ts
git diff infra/lib/app-stack.ts     # exactly these two lines
git status --short                  # no other file
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)
```

**기대하는 `cdk diff`:** 배포판의 `Aliases`와 `ViewerCertificate`, 사용자 풀 클라이언트의 `CallbackURLs`와 `LogoutURLs`입니다. 작업 정의, 서비스, 다른 속성은 없어야 합니다. 다르면 멈춥니다.

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage1a)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1a \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** 배포판과 사용자 풀 클라이언트가 교체 없는 `Modify`입니다. 작업 정의의 `APP_URL`이 배포판의 도메인 이름을 참조(`Fn::GetAtt`)하므로 작업 정의가 교체 여부 `Conditional`인 `Modify`로 나올 수 있고 이때 작업 정의를 참조하는 서비스도 `Modify`로 나옵니다. 2026-12-30의 변경 세트에 둘 다 이렇게 나왔고, 실행하자 배포판과 클라이언트만 갱신됐으며 새 작업 정의는 등록되지 않았습니다. 배포판을 뺀 모든 리소스의 상세를 봅니다.

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1a --output json \
  --query "Changes[?ResourceChange.ResourceType!='AWS::CloudFront::Distribution'].ResourceChange.{id:LogicalResourceId,replacement:Replacement,details:Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]}"
```

이 리소스들은 아래 조건을 만족할 때만 허용하고 아니면 멈춥니다.

- 작업 정의와 서비스: 상세의 모든 줄이 `Dynamic`이고 원인이 배포판(`DomainName`) 또는 작업 정의입니다.
- 사용자 풀 클라이언트: 위와 같습니다. 다만 이번 배포가 템플릿에서 직접 바꾸는 `CallbackURLs`와 `LogoutURLs`의 줄은 예외입니다.
- `Replacement`가 `True`이거나 작업 정의나 서비스에 `Static` 줄이 있거나 다른 리소스가 있으면 멈춥니다.

이를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage1a
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
```

```bash
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # dv4r4bnlhlpcx.cloudfront.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
git checkout -- infra/lib/app-stack.ts
git status --short                  # clean
```

이어서 태스크가 교체되지 않았는지 확인합니다.

```bash
# $TD was read under "Check first", before 1a
NOW="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
if [[ -n $TD && $NOW == "$TD" ]]; then echo "same task definition"; else echo "before: $TD  now: $NOW"; fi
```

**기대 결과:** `same task definition`입니다. 다르면 태스크가 교체된 것입니다(진행 중인 채팅 응답이 끊겼고 캐시가 비었습니다). 이 때문에 되돌릴 필요는 없으며 확인을 계속합니다.

**기대 결과:** 두 주소의 `/api/health`가 200이고 `cloudfront.net` 로그인이 동작합니다. 실행 전에 1a를 그만두려면 변경 세트를 삭제하고 `git checkout` 줄을 실행합니다.

**1a가 실패해 CloudFormation이 롤백한 경우** 별칭과 인증서가 지워져 `nfm.whchoi.net`이 동작하지 않을 수 있습니다. `cloudfront.net`은 로그인까지 계속 동작합니다. 확인합니다.

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws cloudformation describe-stack-events --stack-name NfmDash-App --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  --query 'DistributionConfig.[Aliases.Items, ViewerCertificate.SSLSupportMethod, ViewerCertificate.MinimumProtocolVersion]'
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
```

이벤트에서 원인을 찾습니다. 롤백이 작업 정의의 새 리비전을 등록할 수 있으므로 "먼저 확인"의 블록을 다시 실행해 `$TD`를 새로 읽은 뒤 `cdk diff`부터 1a를 다시 실행합니다(두 줄 수정은 1a가 성공할 때까지 유지합니다).

#### 1b: 로그인 주소
**바뀌는 것:** `NfmDash-App`의 ECS 작업 정의와 서비스. `APP_URL`이 `https://nfm.whchoi.net`이 됩니다.
**사용자 영향:** ECS 태스크가 한 번 교체됩니다. 진행 중인 채팅 응답은 끊기고 새 태스크는 빈 캐시로 시작합니다. `cloudfront.net`에 로그인해 있던 사용자는 한 번 더 로그인합니다.

```bash
git status --short                  # clean: the two lines say appUrl again
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)
```

**기대하는 `cdk diff`:** 작업 정의(교체)의 환경 변수 `APP_URL`과 출력 `AppUrl`입니다. 서비스는 템플릿 비교에 나오지 않고 변경 세트에 있습니다. 다르면 멈춥니다.

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage1b)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage1b \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** 작업 정의는 교체되는 `Modify`, 서비스는 `Modify`이며 그 밖의 항목은 없습니다. 이를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage1b
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
```

```bash
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
bash scripts/smoke.sh --trace off                                               # AppUrl is now nfm.whchoi.net
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
# where that login ended: the domain of the session cookie, not its value
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # nfm.whchoi.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
```

**기대 결과:** 두 상태 확인이 200이고 스모크 테스트 세 개가 통과합니다. `cloudfront.net`에서 시작한 로그인이 통과하고 `nfm.whchoi.net`에서 끝납니다. 세션 쿠키는 새 주소에만 있으므로 나머지 두 테스트는 `cloudfront.net`으로 실행하지 않습니다.

**1b가 실패해 CloudFormation이 롤백한 경우** 스택은 1a 상태로 돌아갑니다. 별칭, 인증서, Cognito 주소는 남고 로그인 주소는 다시 `cloudfront.net`입니다. 확인하고 원인을 찾은 뒤 1b를 다시 실행합니다.

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws cloudformation describe-stack-events --stack-name NfmDash-App --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  --query 'DistributionConfig.[Aliases.Items, ViewerCertificate.SSLSupportMethod, ViewerCertificate.MinimumProtocolVersion]'
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
```

**1b가 성공한 뒤 되돌리기:** `APP_URL`만 `cloudfront.net` 주소로 되돌리고 별칭과 인증서는 남깁니다. 이때 ECS 태스크가 다시 교체되어 진행 중인 채팅 응답이 끊기고 캐시가 비며 로그인 주소가 되돌아가므로 `nfm.whchoi.net`에 로그인해 있던 사용자는 한 번 더 로그인합니다. 수정한 내용은 커밋합니다. 커밋하지 않으면 다음 배포가 되돌립니다.

```bash
sed -i -e 's/APP_URL: appUrl,/APP_URL: cloudFrontUrl,/' \
  -e "s/'AppUrl', { value: appUrl });/'AppUrl', { value: cloudFrontUrl });/" infra/lib/app-stack.ts
git diff infra/lib/app-stack.ts     # exactly these two lines
git status --short                  # no other file
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e --require-approval never)
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/api/health"          # 200
done
bash scripts/smoke.sh -g login --trace off       # AppUrl is the cloudfront.net address again
jq -r '.cookies[] | select(.name == "nfm_id_token") | .domain' e2e/.auth.json   # dv4r4bnlhlpcx.cloudfront.net
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
# set the expected login address in infra/test/app-stack.test.ts, then commit both files
npm -w infra run test
git commit -m "fix(infra): return the login address to cloudfront.net" \
  infra/lib/app-stack.ts infra/test/app-stack.test.ts
```

### 2단계: EKS 리소스 (Task 8)
**바뀌는 것:** 새 스택 `NfmDash-Eks`(내부 ALB, 대상 그룹, VPC Origin, Pod 역할), 공용 노드 보안 그룹 `sg-0838bf952d03658e0`에 규칙 하나 추가, 네임스페이스 `nfm-dashboard`. 사용자 트래픽은 그대로 ECS로 갑니다.

**먼저 확인(조회만).** 결과가 기대와 다르면 멈춥니다.

```bash
VPC=vpc-02639535ebfce45b3
SUBNETS='subnet-0cf192f7718374fc6 subnet-0559928fa7c135be4 subnet-0657e5cee50ef1644 subnet-096951b8d12a462ee'
NODE_SG=sg-0838bf952d03658e0
# 1. internet gateway (a CloudFront VPC origin needs one in the VPC)
aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC" \
  --query 'InternetGateways[].InternetGatewayId'
# 2. free IP addresses in the four private subnets
aws ec2 describe-subnets --subnet-ids $SUBNETS \
  --query 'Subnets[].[SubnetId,AvailabilityZone,AvailableIpAddressCount]' --output table
# 3. network ACLs of those subnets (ephemeral ports 1024-65535 in both directions)
aws ec2 describe-network-acls --filters "Name=association.subnet-id,Values=$(echo $SUBNETS | tr ' ' ,)" \
  --query 'NetworkAcls[].[NetworkAclId,Entries]'
# 4. who manages the shared node security group, and its rules before the change
aws ec2 describe-security-groups --group-ids "$NODE_SG" --query 'SecurityGroups[0].[GroupName,Description,Tags]'
aws ec2 describe-security-group-rules --filters "Name=group-id,Values=$NODE_SG" \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort > ~/node-sg-rules.before.txt
# 5. Karpenter version of the cluster
kube get deployments -A -l app.kubernetes.io/name=karpenter \
  -o jsonpath='{range .items[*]}{.metadata.namespace}{" "}{.spec.template.spec.containers[0].image}{"\n"}{end}'
```

| 확인 항목 | 기대 결과 |
|---|---|
| `icn-vpc-01`의 인터넷 게이트웨이 | 하나가 연결돼 있음 |
| 여유 IP 주소 | 서브넷 네 개 모두 8개 이상 (2026-12-30에는 3,900개 이상) |
| 네트워크 ACL | 아웃바운드 TCP 1024-65535를 `0.0.0.0/0` 또는 CloudFront origin-facing 대역으로 허용(CloudFront로 돌아가는 경로이며 VPC Origin에서 오는 트래픽에는 인바운드 규칙이 적용되지 않음). 서브넷 네 개 사이에서는 TCP 3000과 1024-65535 허용(ALB와 Pod 사이) |
| 노드 보안 그룹 | 규칙을 관리하는 도구를 확인했으며 그 도구가 다른 스택이 추가한 규칙을 지우지 않음 |
| Karpenter | 동작 중인 버전의 릴리스 노트에 topology spread constraints의 `matchLabelKeys` 지원이 있음. 출력이 없으면 그 레이블의 Deployment로 동작하는 것이 아니므로 관리 주체를 확인 |

```bash
(cd infra && npx cdk deploy NfmDash-Eks --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage2)
aws cloudformation describe-change-set --stack-name NfmDash-Eks --change-set-name eks-stage2 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** `Add`만 있습니다. 이를 확인한 뒤에만 실행합니다. VPC Origin이 `Deployed`가 됩니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-Eks --change-set-name eks-stage2
aws cloudformation wait stack-create-complete --stack-name NfmDash-Eks
VPC_ORIGIN_ID="$(aws cloudformation list-exports --output text \
  --query "Exports[?starts_with(Name, 'NfmDash-Eks:') && contains(Name, 'VpcOrigin')].Value")"
aws cloudfront get-vpc-origin --id "$VPC_ORIGIN_ID" --query VpcOrigin.Status --output text   # Deployed
```

**생성이 실패한 경우**(wait가 오류로 끝남): CloudFormation은 만든 리소스를 삭제합니다. ALB에 삭제 방지가 있어 이 삭제가 `ROLLBACK_FAILED`로 끝날 수 있습니다. 생성에 실패한 스택의 값을 가져다 쓰는 스택은 없으므로 바로 삭제할 수 있습니다. 아래의 되돌리기는 export 다섯 개를 전제로 하므로 쓰지 않습니다. 먼저 이벤트에서 원인을 찾습니다.

```bash
aws cloudformation describe-stacks --stack-name NfmDash-Eks --query 'Stacks[0].StackStatus' --output text
aws cloudformation describe-stack-events --stack-name NfmDash-Eks --output text \
  --query "StackEvents[?ends_with(ResourceStatus, '_FAILED')].[Timestamp,LogicalResourceId,ResourceStatusReason]" | head -20
# ROLLBACK_FAILED: the deletion protection keeps the ALB from being removed
ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-Eks --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
if [[ -n $ALB_ARN ]]; then
  aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$ALB_ARN" \
    --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
fi
# ROLLBACK_COMPLETE or ROLLBACK_FAILED: delete the failed stack before the next attempt
aws cloudformation delete-stack --stack-name NfmDash-Eks
aws cloudformation wait stack-delete-complete --stack-name NfmDash-Eks
aws ec2 describe-security-group-rules --filters Name=group-id,Values=sg-0838bf952d03658e0 \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort | diff ~/node-sg-rules.before.txt -                   # no difference
```

```bash
stack_output NfmDash-App AppUrl                 # https://nfm.whchoi.net
bash scripts/deploy-eks.sh --dry-run a40ef7e    # show this output to the approver
bash scripts/deploy-eks.sh a40ef7e
```

`deploy-eks.sh`는 1b단계 이후에만 실행합니다. `NfmDash-App`의 `AppUrl` 출력이 Pod의 로그인 주소가 되기 때문입니다. 첫 실제 `--dry-run`은 스크립트의 `kubectl` 문법을 처음 확인하는 실행이기도 합니다(테스트는 가짜 `kubectl`을 씁니다). 첫 실행에는 네임스페이스가 없어 diff 대신 리소스 목록을 출력합니다.

```bash
kube -n nfm-dashboard get pods -o wide                  # 2 Ready, on two nodes
kube get nodes -L topology.kubernetes.io/zone           # the two nodes are in different zones
TG="$(stack_output NfmDash-Eks TargetGroupArn)"
aws elbv2 describe-target-health --target-group-arn "$TG" \
  --query 'TargetHealthDescriptions[].TargetHealth.State'   # healthy, healthy
kube -n nfm-dashboard port-forward service/nfm-dashboard 3200:80   # leave running; run the two curl lines in a second terminal, then Ctrl-C
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3200/api/health   # 200
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3200/             # 403 (no header)
kube -n nfm-dashboard logs -l app.kubernetes.io/name=nfm-dashboard --prefix --tail=500 \
  | grep -Ei 'AccessDenied|CredentialsProviderError|EROFS|EACCES'            # no line
aws ec2 describe-security-group-rules --filters Name=group-id,Values=sg-0838bf952d03658e0 \
  --query 'SecurityGroupRules[].[SecurityGroupRuleId,IsEgress,IpProtocol,FromPort,ToPort,ReferencedGroupInfo.GroupId,CidrIpv4,Description]' \
  --output text | sort | diff ~/node-sg-rules.before.txt -                   # one added line, port 3000
```

**기대 결과:** 주석에 적은 대로이며 노드 보안 그룹의 기존 규칙은 그대로입니다.

**되돌리기.** Pod를 삭제하고 그 ALB의 삭제 방지를 해제하는 작업입니다. 6단계부터 3단계까지 실행한 것이 있으면 위 사실에 적은 순서로 먼저 되돌립니다. 이어서 이 스택을 쓰는 곳이 없는지 확인합니다.

```bash
# 1. CloudFront is on the public ALB (only ids and domain names are printed)
aws cloudfront wait distribution-deployed --id "$DIST_ID"
aws cloudfront get-distribution-config --id "$DIST_ID" --output json \
  | jq '.DistributionConfig.Origins.Items[] | {Id, DomainName, VpcOriginId: .VpcOriginConfig.VpcOriginId}'
stack_output NfmDash-App AlbDns     # must equal DomainName; VpcOriginId must be null
# 2. no stack imports any of the five exports
EXPORTS="$(aws cloudformation list-exports --output text \
  --query "Exports[?starts_with(Name, 'NfmDash-Eks:')].Name")"
echo "$EXPORTS" | wc -w              # 5
for e in $EXPORTS; do
  echo "== $e"
  aws cloudformation list-imports --export-name "$e" --output text 2>&1
done
```

원본에 `VpcOriginId`가 있거나, 도메인 이름이 공개 ALB가 아니거나, export가 다섯 개가 아니거나, `list-imports`가 스택 이름을 출력하거나, `is not imported by any stack`이 아닌 다른 메시지로 실패하면 **멈춥니다**. 이 메시지가 기대 결과입니다. 가져다 쓰는 곳이 없는 export는 명령이 오류로 알립니다.

확인을 마친 뒤에만 네임스페이스를 삭제하고 삭제 방지를 해제한 다음 스택을 삭제합니다.

```bash
kube delete namespace nfm-dashboard
ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-Eks --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$ALB_ARN" \
  --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
(cd infra && npx cdk destroy NfmDash-Eks --exclusively -c imageTag=unused)
```

### 3단계: 임시 배포판 시험 (Task 9)
**바뀌는 것:** 임시 스택 `NfmDash-EksTest`를 만들고 끝나면 삭제합니다. 별칭과 맞는 Cognito 콜백이 없어 로그인은 동작하지 않습니다. 운영은 바뀌지 않습니다.

```bash
(cd infra && npx cdk deploy NfmDash-EksTest --exclusively -c testDistribution=true -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage3)
aws cloudformation describe-change-set --stack-name NfmDash-EksTest --change-set-name eks-stage3 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** `Add`만 있습니다. 이를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-EksTest --change-set-name eks-stage3
aws cloudformation wait stack-create-complete --stack-name NfmDash-EksTest
TEST_URL="$(stack_output NfmDash-EksTest TestUrl)"
```

**API 확인**

```bash
bash scripts/smoke.sh --trace off                        # against production; writes the cookie file
bash scripts/verify-origin.sh https://nfm.whchoi.net     # today's numbers on ECS
bash scripts/verify-origin.sh "$TEST_URL"                # the pods
```

**기대 결과:** 모두 통과합니다. Pod의 7일 조회 시간을 운영 값과 함께 기록합니다. 아래는 2026-12-30에 `scripts/verify-origin.sh`를 한 번씩 실행해 측정한 값입니다. 한 번씩만 측정했으므로 작은 차이에는 의미가 없고, 채팅 시간은 모델 응답에 따라 달라집니다.

| 요청 | ECS, 1단계 전 | ECS, 3단계 | Pod, 3단계 |
|---|---|---|---|
| scorecard | 0.20 s | 0.05 s | 1.54 s (첫 요청) |
| 7일 cost | 22.54 s | 28.28 s | 22.78 s |
| history | 1.73 s | 1.72 s | 1.73 s |
| 채팅 첫 chunk | 7.54 s | 3.72 s | 6.92 s |
| 채팅 전체 | 9.40 s | 5.45 s | 8.47 s |

조회 API(주소 23개)는 운영과 같은 상태 코드와 크기로 응답했고, 모든 화면이 오류 없이 열렸습니다. Pod 역할에는 앱이 쓰지 않는 DynamoDB 쓰기를 뺀 ECS 태스크 역할의 모든 권한이 있습니다.

`verify-origin.sh`는 채팅이 도구 없이 답하면 실패합니다. 호출한 뒤 실패한 도구는 찾아내지 못합니다.

**Pod를 삭제하는 동안의 가용성**

```bash
# terminal 1
for i in $(seq 60); do curl -s -o /dev/null -m 5 -w "%{http_code}\n" "$TEST_URL/api/health"; sleep 1; done | sort | uniq -c
# terminal 2, while terminal 1 runs
# (a second terminal has neither the kube function nor the variables)
kubectl --context icn-eks-01 -n nfm-dashboard get pods
kubectl --context icn-eks-01 -n nfm-dashboard delete pod <one-pod-name>
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard   # then repeat with the other original pod
```

**기대 결과:** 두 번 모두 `60 200`입니다. 2026-12-30에는 두 번 모두 `60 200`이었고 로그인한 조회 60건씩도 모두 200이었습니다. 새 Pod는 20초와 41초 만에 준비됐습니다.

**Pod 교체 중 채팅**

```bash
# terminal 1: a question that needs a long answer
jq -r 'first(.cookies[] | select(.name == "nfm_id_token")) | "cookie = \"nfm_id_token=\(.value)\""' e2e/.auth.json \
  | curl -q -sS -N --max-time 310 -K - -H 'Content-Type: application/json' \
      --data '{"messages":[{"role":"user","content":"Write a detailed report on the top talkers, retransmissions, cross-AZ traffic and DNS, with a section for each."}],"lang":"en"}' \
      "$TEST_URL/api/ai"
# terminal 2, right after the first "event: chunk"
kubectl --context icn-eks-01 -n nfm-dashboard rollout restart deployment/nfm-dashboard
kubectl --context icn-eks-01 -n nfm-dashboard rollout status deployment/nfm-dashboard
```

**기대 결과:** 응답이 `event: done`으로 끝나고 `event: error`가 없습니다. `preStop` 20초 안에 끝난 응답은 종료 동작을 시험하지 못하므로 더 긴 답을 요청합니다. 응답이 끊기면 `k8s/nfm-dashboard.yaml`의 `preStop`을 305초로 늘리고 `infra/test/k8s-manifest.test.ts`의 기대값도 바꾼 뒤 `deploy-eks.sh`를 실행해 다시 시험합니다. 2026-12-30에는 답변 두 개를 동시에 받았고 둘 다 `event: done`으로 끝났습니다. 그중 하나는 Pod 종료가 시작된 뒤 약 40초 동안 이어져 `preStop`보다 20초 길었습니다. `preStop`은 20초로 유지합니다.

**임시 스택 삭제(되돌리기도 같음):**

```bash
(cd infra && npx cdk destroy NfmDash-EksTest --exclusively --force -c testDistribution=true -c imageTag=unused)
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
```

### 4단계: 운영 원본 전환 (Task 10)
**바뀌는 것:** `NfmDash-App` 배포판의 원본. ECS와 공개 ALB는 계속 동작합니다. 5단계 전까지 ALB 경보는 공개 ALB를 보고 있으므로 새 ALB는 직접 관찰합니다.

```bash
# infra/cdk.json: "originTarget": "ecs" -> "originTarget": "eks"
npm -w infra run test
git commit -m "feat(infra): serve production from EKS" infra/cdk.json
```

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage4)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage4 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** 배포판이 교체 없는 `Modify`입니다. 사용자 풀 클라이언트의 주소가 배포판을 참조(`Fn::GetAtt`)하므로 클라이언트도 교체 없는 `Modify`로 나올 수 있습니다. 상세의 모든 줄이 `ResourceAttribute`와 `Dynamic`일 때만 허용합니다. 2026-12-30의 1a에서도 배포판을 참조하는 줄은 이렇게 나왔습니다. 그 밖의 항목은 없어야 합니다.

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage4 --output table \
  --query "Changes[?ResourceChange.ResourceType=='AWS::Cognito::UserPoolClient'].ResourceChange.Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]"
```

이 변경 세트나 아래 확인 때문에 **실행 전에 멈추면** 변경 세트를 삭제하고 `originTarget`을 `eks`로 바꾼 커밋을 되돌립니다. 그러지 않으면 다음 `NfmDash-App` 배포가 원본을 옮깁니다.

```bash
aws cloudformation delete-change-set --stack-name NfmDash-App --change-set-name eks-stage4
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): serve production from EKS$')"
git log -1 --oneline "$COMMIT"            # feat(infra): serve production from EKS
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "ecs"
```

revert가 멈추면 `git revert --abort`를 실행하고 값을 직접 `ecs`로 바꿔 커밋합니다.

**전환 직전 확인.** 하나라도 실패하면 변경 세트를 실행하지 않고 위의 방법으로 멈춥니다.

```bash
kube -n nfm-dashboard get pods                  # 2 pods, READY 1/1
TG="$(stack_output NfmDash-Eks TargetGroupArn)"
aws elbv2 describe-target-health --target-group-arn "$TG" \
  --query 'TargetHealthDescriptions[].TargetHealth.State'   # healthy, healthy
# the pods run the image that production runs: both lines a40ef7e
kube -n nfm-dashboard get deployment nfm-dashboard \
  -o jsonpath='{.spec.template.spec.containers[0].image}' | awk -F: '{print $NF}'
TD="$(aws ecs describe-services --cluster nfm-dashboard --services nfm-dashboard-app \
  --query 'services[0].taskDefinition' --output text)"
aws ecs describe-task-definition --task-definition "$TD" \
  --query 'taskDefinition.containerDefinitions[].image' --output text | awk -F: '{print $NF}'
# each pod accepts the header CloudFront will send. The value goes from Secrets Manager
# through pipes into curl's config: not printed, not an argument.
port=3200
for p in $(kube -n nfm-dashboard get pods -l app.kubernetes.io/name=nfm-dashboard -o name); do
  port=$((port + 1))     # its own port per pod
  # one address only, so that a port in use ends the port-forward instead of being half bound
  kubectl --context icn-eks-01 -n nfm-dashboard port-forward --address 127.0.0.1 "$p" "$port:3000" >/dev/null &
  pf=$!
  sleep 3
  kill -0 "$pf" 2>/dev/null || { echo "$p: port-forward failed on $port, STOP"; break; }
  aws secretsmanager get-secret-value --secret-id nfm-dashboard/origin-verify \
      --query SecretString --output text \
    | awk '{ printf "header = \"X-Origin-Verify: %s\"\n", $0 }' \
    | curl -q -sS -o /dev/null -w "$p %{http_code}\n" -K - "http://127.0.0.1:$port/"   # 302 (to /login)
  kill "$pf"; wait "$pf" 2>/dev/null
done
```

기대 결과는 두 Pod 모두 `302`입니다. 403이면 Pod가 가진 값이 CloudFront가 보낼 값과 다른 것입니다. port-forward가 실패하면 아무것도 확인하지 않은 것입니다.

**되돌리는 기준: 전환 뒤 상태 로그에 200이 아닌 결과(403, 5xx, `curl`의 10초 안에 응답이 없을 때의 `000`)가 하나라도 있거나 `smoke.sh`나 `verify-origin.sh`가 실패하면, 아래 되돌리기 명령을 바로 실행하고 원인은 그 뒤에 찾습니다.**

```bash
# terminal 2, started before the execution. /api/health skips the header check, /login does not.
# The terminal shows only the lines that are not 200; the log holds all of them.
while true; do
  for u in https://{nfm.whchoi.net,dv4r4bnlhlpcx.cloudfront.net}/{api/health,login}; do
    echo "$(date -u +%T) $u $(curl -s -o /dev/null -m 10 -w '%{http_code}' "$u")"
  done
  sleep 1
done | tee ~/eks-stage4-health.log | grep --line-buffered -v ' 200$'
# terminal 1
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage4
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws cloudfront wait distribution-deployed --id "$DIST_ID"
# stop terminal 2 with Ctrl-C, then
awk '$3 != 200' ~/eks-stage4-health.log                       # no line
```

로그에 실패한 요청이 없어야 합니다. 2026-12-30에는 전환 시작부터 32분 동안 보낸 요청 7,390건이 모두 200이었습니다.

```bash
bash scripts/smoke.sh --trace off
APP_URL=https://dv4r4bnlhlpcx.cloudfront.net bash scripts/smoke.sh -g login --trace off
bash scripts/verify-origin.sh https://nfm.whchoi.net
# manual collection (the screens have no button for it)
last_cycle() {
  aws dynamodb get-item --table-name nfm-dashboard-meta \
    --key '{"pk":{"S":"STATUS#collect"},"sk":{"S":"latest"}}' --query Item.cycleTs.S --output text
}
last_cycle
jq -r 'first(.cookies[] | select(.name == "nfm_id_token")) | "cookie = \"nfm_id_token=\(.value)\""' e2e/.auth.json \
  | curl -q -sS -X POST -K - https://nfm.whchoi.net/api/nfm/refresh; echo     # {"triggered":true}
sleep 90; last_cycle                                                          # newer
rm -f e2e/.auth.json
rm -f e2e/test-results/*/error-context.md
# traffic, 5xx and response time of both ALBs
aws cloudformation list-exports --output table \
  --query "Exports[?contains(Name, 'LoadBalancerFullName')].[Name,Value]"
alb_metric() { # <LoadBalancer dimension> <metric> <statistic>
  aws cloudwatch get-metric-statistics --namespace AWS/ApplicationELB --metric-name "$2" \
    --dimensions "Name=LoadBalancer,Value=$1" --statistics "$3" --period 300 \
    --start-time "$(date -u -d '-30 min' +%FT%TZ)" --end-time "$(date -u +%FT%TZ)" \
    --query "sort_by(Datapoints, &Timestamp)[].[Timestamp,$3]" --output text
}
# for each of the two values above:
alb_metric <value> RequestCount Sum
alb_metric <value> HTTPCode_ELB_5XX_Count Sum
alb_metric <value> HTTPCode_Target_5XX_Count Sum
alb_metric <value> TargetResponseTime Average
```

**기대 결과:**
- 스크립트 세 개가 통과합니다.
- `{"triggered":true}`가 나오고 수집 시각이 새로워집니다(5분 스케줄로도 바뀝니다).
- `NfmDash-Eks` ALB의 `RequestCount`가 늘고 `NfmDash-App` ALB는 0에 가까워집니다.
- 30분 동안 새 ALB에 5xx가 없습니다. 응답 시간을 이전 ALB와 함께 보고합니다.
- 배포판 ID가 같고 DNS 레코드는 바꾸지 않았습니다.

**2026-12-30 결과:** 변경 세트에는 배포판과 사용자 풀 클라이언트(`ResourceAttribute`, `Dynamic`)만 있었습니다. 09:39:18(UTC)에 실행했고 스택과 배포판은 09:40:06에 끝났습니다. 스크립트는 모두 통과했고 수동 수집으로 수집 시각이 바뀌었으며 메뉴 화면 17개가 오류 없이 열렸습니다. 공개 ALB의 마지막 요청은 09:39였습니다. 새 ALB는 5xx가 없었고 5분 평균 응답 시간은 3~62ms였으며 정상 대상은 계속 2개였습니다. 전환 전 한 시간 동안 공개 ALB에는 요청이 거의 없었으므로 이 수치는 사용자가 아니라 점검 요청에서 나온 값입니다.

| 요청 | 전환 후 Pod |
|---|---|
| scorecard | 0.11초 |
| 7일 비용 | 23.99초 |
| history | 1.72초 |
| 채팅 첫 조각 | 7.60초 |
| 채팅 전체 | 9.30초 |

7일 비용을 계산하는 약 20초 동안 다른 요청은 최대 2.3초가 걸렸고, 같은 시간에 실행한 로그인은 19초가 걸렸습니다. Pod 하나가 7일치를 계산하면서 자기가 받은 다른 요청에 늦게 답합니다. 실패한 요청은 없었습니다. ECS에서는 이 영향을 측정하지 않았습니다.

**되돌리기:** 원본을 먼저 되돌립니다. 5단계를 이미 실행했으면 경보는 그 뒤에 되돌립니다(5단계의 되돌리기). 원본을 바꾼 커밋을 revert하고 값을 확인합니다.

```bash
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): serve production from EKS$')"
git log -1 --oneline "$COMMIT"            # feat(infra): serve production from EKS
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "ecs"
```

revert가 멈추면 `git revert --abort`를 실행하고 값을 직접 `ecs`로 고쳐 커밋합니다. 그 뒤에 배포합니다. 출력에 사용자 풀 클라이언트 갱신이 보일 수 있으며 예상된 것입니다(위 설명).

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e -c originTarget=ecs \
  --require-approval never)
aws cloudfront wait distribution-deployed --id "$DIST_ID"
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"                # 200
done
```

### 5단계: 경보 이동 (Task 11)
**바뀌는 것:** `NfmDash-Ops`의 ALB 경보 두 개(5xx, 정상 대상 수)가 보는 대상.

```bash
(cd infra && npx cdk deploy NfmDash-Ops --exclusively -c imageTag=a40ef7e \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage5)
aws cloudformation describe-change-set --stack-name NfmDash-Ops --change-set-name eks-stage5 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** 경보 두 개의 `Modify`만 있습니다(no-healthy-hosts 경보는 설명 문구도 바뀝니다). 이를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-Ops --change-set-name eks-stage5
aws cloudformation wait stack-update-complete --stack-name NfmDash-Ops
```

```bash
# the alarms evaluate the new metrics only after their periods: read them 15 minutes after the deployment
aws cloudwatch describe-alarms --alarm-name-prefix nfm-dashboard- \
  --query 'MetricAlarms[].[AlarmName,StateValue,Dimensions[].Value]'
(cd infra && npx cdk diff --method=template NfmDash-App NfmDash-Eks NfmDash-Ops --exclusively -c imageTag=a40ef7e)
```

**기대 결과:** 경보 세 개가 `OK`이고 ALB 경보의 차원이 새 ALB를 가리키며 `cdk diff`에 차이가 없습니다. 이어서 `docs/architecture.md`, `docs/reference/`, `docs/runbooks/deploy.md`, `docs/runbooks/incident-response.md`, 루트 `CLAUDE.md`, `README.md`, `.claude/commands/deploy.md`의 현재 상태를 고치고(이 명령을 고치기 전에는 `/deploy`가 ECS만 갱신하고 스모크 테스트는 이전 버전 Pod에서 통과합니다) `docs: production runs on EKS`로 커밋합니다.

**2026-12-30 결과:** 변경 세트에는 경보 2개와 `AWS::CDK::Metadata`만 있었고 10:30:24부터 10:30:56(UTC)까지 실행했습니다. 경보 3개는 10:47까지 계속 `OK`였고 세 스택의 `cdk diff`에는 차이가 없었습니다. 이때 `nfm-dashboard-alarms` 주제의 구독은 0건이었으므로, 구독을 등록하기 전에는 경보가 아무에게도 전달되지 않습니다([장애 대응 런북](incident-response.md) 1절).

**되돌리기:**

```bash
(cd infra && npx cdk deploy NfmDash-Ops --exclusively -c imageTag=a40ef7e -c originTarget=ecs \
  --require-approval never)
```

### 6단계: ECS와 공개 ALB 삭제 (Task 12)
**시작 조건:** 사용자가 시점을 정합니다. 5단계 이후 7일 동안 경보가 없는 시점을 권고합니다.

1. `AppStack`에서 ECS 클러스터, 작업 정의, 서비스, 공개 ALB, 보안 그룹, `exportValue` 호출, `eksOrigin` 분기를 삭제하고 context `originTarget`도 삭제합니다. `imageTag` 검사를 삭제합니다. 테스트(매니페스트 테스트는 변수 이름을 작업 정의와 비교합니다), 문서, 스크립트를 고치고 `feat(infra): remove the ECS service and its ALB`로 커밋합니다. Cognito, 배포판, `origin-verify` 비밀값, 관리자 사용자 리소스가 남는지 테스트로 확인합니다.
2. `cdk diff`의 삭제 목록을 보고하고 승인을 받습니다. 그 전에는 삭제 방지를 해제하지 않습니다.
3. 기존 ALB의 삭제 방지를 해제하고 배포합니다.
4. 4단계의 확인을 반복합니다(기존 ALB 제외).

```bash
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag=a40ef7e)   # the deletion list to approve
```

목록을 승인받은 뒤에만 실행합니다.

```bash

OLD_ALB_ARN="$(aws cloudformation describe-stack-resources --stack-name NfmDash-App --output text \
  --query "StackResources[?ResourceType=='AWS::ElasticLoadBalancingV2::LoadBalancer'].PhysicalResourceId")"
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$OLD_ALB_ARN" \
  --attributes Key=deletion_protection.enabled,Value=false --query 'Attributes[0].Key'
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=unused \
  --require-approval never --method=prepare-change-set --change-set-name eks-stage6)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name eks-stage6 \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

**기대하는 변경 세트:** 목록의 리소스만 `Remove`이고 배포판, 사용자 풀, 클라이언트, 비밀값에는 `Remove`나 교체가 없습니다. 이를 확인한 뒤에만 실행합니다.

```bash
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name eks-stage6
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
```

**되돌리기:** 위 1번의 커밋(`feat(infra): remove the ECS service and its ALB`)을 revert하고 값을 확인한 뒤 배포합니다. ECS와 ALB가 다시 만들어지며 ALB의 DNS 이름은 달라집니다. `originTarget`은 `eks`로 돌아오므로 CloudFront는 계속 Pod를 씁니다.

```bash
COMMIT="$(git log -1 --format=%H --grep='^feat(infra): remove the ECS service and its ALB$')"
git log -1 --oneline "$COMMIT"            # feat(infra): remove the ECS service and its ALB
git revert --no-edit "$COMMIT"
grep -n '"originTarget"' infra/cdk.json   # "eks": the deployment keeps CloudFront on the pods
```

```bash
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag=a40ef7e --require-approval never)
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
```

## `origin-verify` 값 변경
CloudFront는 값 하나를 보내고 앱은 헤더를 값 하나와 비교합니다(`app/src/middleware.ts`). **어떤 순서로 갱신해도 중단 구간이 생깁니다.** 두 값이 다른 동안 요청은 403 `{"error":"forbidden"}`을 받습니다. `/api/health`와 `/_next/static`은 이 확인을 거치지 않아 상태 확인과 경보는 정상으로 보입니다. 두 값을 함께 받으려면 앱을 변경해야 합니다.

시작하기 전에 `infra/cdk.json`의 `originTarget`이 운영의 원본과 같은지 확인합니다. 다르면 아래 배포가 원본을 옮깁니다.

갱신할 대상은 다음과 같습니다.
- **CloudFront**는 CloudFormation이 배포판을 갱신할 때만 비밀값을 읽습니다. 비밀값이 바뀌어도 템플릿은 같아서 `cdk deploy`만으로는 아무 일도 일어나지 않습니다. 배포판의 다른 속성(여기서는 comment)을 함께 바꿔야 합니다. CloudFormation의 동적 참조 문서에 따른 방법이며 이 스택에서 시험하지는 않았습니다.
- **Pod**는 시작할 때 Kubernetes Secret을 읽습니다. `deploy-eks.sh`는 Secret을 갱신하지만 Pod를 재시작하지 않습니다.
- **ECS 태스크**(6단계 전까지)는 시작할 때 Secrets Manager를 읽습니다. 원천 값이 바뀐 뒤 우연히 교체된 태스크나 Pod는 새 값을 먼저 쓰게 됩니다.
- **`NfmDash-EksTest`**는 변경 전에 삭제합니다.

중단 구간을 줄이려면 사용자가 적은 시간에 하고 준비를 모두 끝낸 뒤 CloudFront 갱신이 시작되면 끝나기를 기다리지 않고 원본을 재시작하는 것을 권고합니다. 두 작업이 함께 진행되어 구간은 CloudFront 전파 시간(수 분, 측정하지 않음)과 비슷해집니다. 하나씩 기다리면 두 시간이 더해집니다. 롤링 재시작 중에는 이전 Pod와 새 Pod가 함께 응답하므로 그동안은 일부 요청만 403을 받습니다.

**선행 조건:** 1b단계를 배포했고(그 전에는 이 배포가 별칭을 지웁니다) `cdk diff NfmDash-App`에 차이가 없어야 합니다.

```bash
# A. record the current version id (no value is printed)
aws secretsmanager describe-secret --secret-id nfm-dashboard/origin-verify --query VersionIdsToStages
# B. the images in use
kube -n nfm-dashboard get deployment nfm-dashboard -o jsonpath='{.spec.template.spec.containers[0].image}' | awk -F: '{print $NF}'
TAG=<that-tag>
ECS_TAG=a40ef7e   # the image of the ECS task definition, while it exists
# C. precondition: the deployed stack and this checkout are the same
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

이제 배포판 리소스에 차이를 만듭니다. `cdk diff`에 배포판 comment 하나만 나오고 dry run에 차이가 없을 때만 **다음으로 넘어갑니다**. 비밀값은 아직 바꾸지 않았습니다.

```bash
# infra/lib/app-stack.ts:  comment: 'nfm-dashboard',  ->  comment: 'nfm-dashboard (origin secret 2)',
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # only the distribution comment
bash scripts/deploy-eks.sh --dry-run "$TAG"                                   # no difference
```

```bash
# 1. new value, through pipes only; tr removes the newline that --output text adds
aws secretsmanager get-random-password --password-length 48 --exclude-punctuation \
    --query RandomPassword --output text | tr -d '\n' \
  | aws secretsmanager put-secret-value --secret-id nfm-dashboard/origin-verify \
      --secret-string file:///dev/stdin --query VersionId --output text      # this is <new-id>
# 2. change set of the distribution (only the distribution may change)
(cd infra && npx cdk deploy NfmDash-App --exclusively -c imageTag="$ECS_TAG" \
  --require-approval never --method=prepare-change-set --change-set-name origin-secret)
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name origin-secret \
  --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
```

변경 세트에 배포판이 있고 그 밖에는 상세가 모두 `ResourceAttribute`와 `Dynamic`인 사용자 풀 클라이언트의 교체 없는 `Modify`만 있을 수 있습니다. 이때만 **다음으로 넘어갑니다**. 아니면 아래의 방법으로 중단합니다. 클라이언트는 변경 세트에만 나오고 위의 템플릿 비교에는 나오지 않습니다.

```bash
aws cloudformation describe-change-set --stack-name NfmDash-App --change-set-name origin-secret --output table \
  --query "Changes[?ResourceChange.ResourceType=='AWS::Cognito::UserPoolClient'].ResourceChange.Details[].[ChangeSource,Evaluation,CausingEntity,Target.Name]"
```

```bash
# 3. Kubernetes Secret (running pods keep the old value)
bash scripts/deploy-eks.sh "$TAG"
# 4. CloudFront
aws cloudformation execute-change-set --stack-name NfmDash-App --change-set-name origin-secret
# 5. immediately: restart the side CloudFront points at (run one of the two)
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard                # origin = pods
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName                          # origin = ECS
# 6. wait for CloudFront and for the restart, then check: 200 means they agree, 403 means they differ
aws cloudformation wait stack-update-complete --stack-name NfmDash-App
aws cloudfront wait distribution-deployed --id "$DIST_ID"
kube -n nfm-dashboard rollout status deployment/nfm-dashboard       # origin = pods
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app   # origin = ECS
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"
done
# 7. restart the other side too (no user traffic there)
```

`rollout restart`와 `update-service`는 바로 끝나며 새 Pod나 태스크로 넘어가기 전까지는 이전 것이 응답합니다. 여기와 아래 복구 절차에서 403은 재시작을 기다린 뒤의 결과만 판단에 씁니다.

이 런북의 2단계 전에는 Pod가 없으므로 `deploy-eks.sh`와 `kube` 명령을 건너뜁니다. 이후 배포가 운영과 달라지지 않도록 comment 변경을 커밋합니다.

**CloudFront를 갱신하기 전에 중단한 경우**(변경 세트를 실행하지 않음): 이전 값으로 되돌립니다. 새 값이 현재 값이던 동안 교체된 Pod나 ECS 태스크는 새 값을 갖고 있으므로 재시작합니다.

```bash
aws cloudformation delete-change-set --stack-name NfmDash-App --change-set-name origin-secret
aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify \
  --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>
bash scripts/deploy-eks.sh "$TAG"        # the Kubernetes Secret holds the old value again
# restart every side that exists, and wait for it
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard
kube -n nfm-dashboard rollout status deployment/nfm-dashboard
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"              # 200
done
# drop the comment edit
git checkout -- infra/lib/app-stack.ts
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

**원본을 재시작한 뒤 CloudFront 갱신이 실패해 롤백된 경우:** CloudFront는 계속 이전 값을 보내므로 원본 쪽을 이전 값으로 되돌립니다. CloudFront 전파를 다시 기다릴 필요는 없습니다.

```bash
aws cloudformation describe-stacks --stack-name NfmDash-App \
  --query 'Stacks[0].StackStatus' --output text      # UPDATE_ROLLBACK_COMPLETE
aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify \
  --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>
bash scripts/deploy-eks.sh "$TAG"
# restart the side CloudFront points at and wait for it (run one of the two pairs)
kube -n nfm-dashboard rollout restart deployment/nfm-dashboard                # origin = pods
kube -n nfm-dashboard rollout status deployment/nfm-dashboard
aws ecs update-service --cluster nfm-dashboard --service nfm-dashboard-app \
  --force-new-deployment --query service.serviceName                          # origin = ECS
aws ecs wait services-stable --cluster nfm-dashboard --services nfm-dashboard-app
sleep 30                                 # an old pod or task may answer a little longer
for h in nfm.whchoi.net dv4r4bnlhlpcx.cloudfront.net; do
  curl -s -o /dev/null -w "$h %{http_code}\n" "https://$h/login"              # 200
done
# drop the comment edit
git checkout -- infra/lib/app-stack.ts
(cd infra && npx cdk diff --method=template NfmDash-App --exclusively -c imageTag="$ECS_TAG")   # no difference
```

기다린 뒤에도 `/login`이 403일 때만 CloudFront가 새 값을 갖고 있는 것입니다. `AWSCURRENT`를 다시 `<new-id>`로 옮기고 `deploy-eks.sh`를 실행한 뒤 원본을 재시작합니다.

**변경을 마친 뒤 되돌리기:** `aws secretsmanager update-secret-version-stage --secret-id nfm-dashboard/origin-verify --version-stage AWSCURRENT --move-to-version-id <old-id> --remove-from-version-id <new-id>`로 `AWSCURRENT`를 되돌리고 comment를 다시 바꾼 뒤 위 블록의 2번부터 반복합니다.
