#!/usr/bin/env bash
# Deploys the dashboard pods to icn-eks-01. NfmDash-App and NfmDash-Eks must be
# deployed first.
#   bash scripts/deploy-eks.sh [--dry-run] <image-tag>
# --dry-run stops after `kubectl diff`.
set -euo pipefail
cd "$(dirname "$0")/.."

REGION="${AWS_REGION:-ap-northeast-2}"
CLUSTER=icn-eks-01
NAMESPACE=nfm-dashboard
REPO=nfm-dashboard-app
ORIGIN_SECRET_ID=nfm-dashboard/origin-verify
MANIFEST=k8s/nfm-dashboard.yaml

die() { echo "deploy-eks: $*" >&2; exit 1; }
usage() { echo 'usage: bash scripts/deploy-eks.sh [--dry-run] <image-tag>' >&2; exit 2; }
kube() { kubectl --context "$CLUSTER" "$@"; }
awsr() { aws "$@" --region "$REGION"; }
stack_output() { # <stack> <output key>
  awsr cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

DRY_RUN=
if [[ ${1:-} == --dry-run ]]; then DRY_RUN=1; shift; fi
[[ $# -eq 1 && $1 =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || usage
TAG=$1

# The context name alone does not prove which cluster or account it points at.
endpoint="$(awsr eks describe-cluster --name "$CLUSTER" --query cluster.endpoint --output text)"
server="$(kube config view --minify -o 'jsonpath={.clusters[0].cluster.server}')" \
  || die "no usable kubectl context named $CLUSTER"
[[ -n $server && $server == "$endpoint" ]] \
  || die "kubectl context $CLUSTER does not point at the endpoint of cluster $CLUSTER in this account and region"

repository="$(awsr ecr describe-repositories --repository-names "$REPO" \
  --query 'repositories[0].repositoryUri' --output text)"
awsr ecr describe-images --repository-name "$REPO" --image-ids "imageTag=$TAG" >/dev/null \
  || die "image tag $TAG not found or not readable in ECR repository $REPO"
[[ -n $repository && $repository != None ]] || die "APP_IMAGE: no uri for ECR repository $REPO"
# The value is read only after the Namespace is applied: fail before any change.
awsr secretsmanager describe-secret --secret-id "$ORIGIN_SECRET_ID" >/dev/null \
  || die "secret $ORIGIN_SECRET_ID not found or not readable"

APP_IMAGE="$repository:$TAG"
APP_URL="$(stack_output NfmDash-App AppUrl)"
COGNITO_USER_POOL_ID="$(stack_output NfmDash-App UserPoolId)"
COGNITO_CLIENT_ID="$(stack_output NfmDash-App ClientId)"
COGNITO_DOMAIN="$(stack_output NfmDash-App CognitoDomain)"
TARGET_GROUP_ARN="$(stack_output NfmDash-Eks TargetGroupArn)"
MONITORS="$(jq -r '.context.nfmMonitors // ""' infra/cdk.json)"

for name in APP_IMAGE APP_URL COGNITO_USER_POOL_ID COGNITO_CLIENT_ID COGNITO_DOMAIN TARGET_GROUP_ARN MONITORS; do
  case ${!name} in
    '' | None | *'"'* | *\\* | *$'\n'*) die "$name is empty, \"None\" or has a quote, backslash or newline" ;;
  esac
  export "${name?}"
done
# The app appends paths to it, as it does to the value the ECS task gets.
[[ $COGNITO_DOMAIN == https://*.amazoncognito.com ]] \
  || die 'COGNITO_DOMAIN is not of the form https://<prefix>.auth.<region>.amazoncognito.com'

rendered="$(envsubst '${APP_IMAGE} ${TARGET_GROUP_ARN} ${APP_URL} ${COGNITO_USER_POOL_ID} ${COGNITO_CLIENT_ID} ${COGNITO_DOMAIN} ${MONITORS}' < "$MANIFEST")"
namespace_document="$(awk '/^---$/ { exit } { print }' <<< "$rendered")"
grep -qx 'kind: Namespace' <<< "$namespace_document" || die "the first document of $MANIFEST is not the Namespace"

existing="$(kube get namespace "$NAMESPACE" --ignore-not-found -o name)"
if [[ -n $existing ]]; then
  # Exit status 1 only means that there are differences.
  status=0
  kube diff -f - <<< "$rendered" || status=$?
  ((status <= 1)) || die "kubectl diff failed with exit status $status"
else
  echo "Namespace $NAMESPACE does not exist yet. Resources to create:"
  awk '/^kind: / { kind = $2 }
       /^  name: / && name == "" { name = $2 }
       /^---$/ { print "  " kind "/" name; name = "" }
       END { print "  " kind "/" name }' <<< "$rendered"
fi
if [[ -n $DRY_RUN ]]; then
  echo 'Dry run: nothing was changed.'
  exit 0
fi

next="kubectl --context $CLUSTER -n $NAMESPACE"
kube apply -f - <<< "$namespace_document" \
  || die "the Namespace was not applied; check: kubectl --context $CLUSTER get namespace $NAMESPACE -o yaml"

# The value only passes through pipes: jq builds the Secret and emits nothing
# when the value is missing or empty, so apply gets no object. Server-side apply,
# because client-side apply would copy the content into an annotation.
awsr secretsmanager get-secret-value --secret-id "$ORIGIN_SECRET_ID" --output json \
  | jq -ce --arg namespace "$NAMESPACE" '.SecretString | strings | select(length > 0)
      | {apiVersion: "v1", kind: "Secret", type: "Opaque",
         metadata: {name: "nfm-dashboard-origin-verify", namespace: $namespace},
         data: {ORIGIN_VERIFY_SECRET: @base64}}' \
  | kube apply --server-side --field-manager=nfm-dashboard-deploy -f - \
  || die "Secret not applied ($ORIGIN_SECRET_ID unreadable or empty, or apply failed); check: $next get secret"

kube apply -f - <<< "$rendered" || die "the manifest was not applied completely; check: $next get all"
kube -n "$NAMESPACE" rollout status deployment/nfm-dashboard --timeout=10m \
  || die "rollout did not finish; check: $next describe pods"

deadline=$((SECONDS + ${TARGET_WAIT_SECONDS:-120}))
while :; do
  healthy="$(awsr elbv2 describe-target-health --target-group-arn "$TARGET_GROUP_ARN" --output json \
    | jq '[.TargetHealthDescriptions[] | select(.TargetHealth.State == "healthy")] | length')" || healthy=unknown
  [[ $healthy == 2 ]] && break
  ((SECONDS < deadline)) \
    || die "healthy targets: $healthy, expected 2; check: $next describe targetgroupbinding nfm-dashboard"
  sleep "${TARGET_POLL_SECONDS:-5}"
done
echo "Deployed $REPO:$TAG: rollout complete, 2 healthy targets."
