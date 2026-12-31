#!/usr/bin/env bash
# Deploys the Strands Decider (GPU node, pod, network policy) to icn-eks-01.
# NfmDash-Decider must be deployed and its bucket and repository filled first,
# see docs/runbooks/decider.md. The node costs about 2.3 USD an hour while the pod exists.
#   bash scripts/deploy-decider.sh [--dry-run]
# --dry-run stops after `kubectl diff`.
set -euo pipefail
cd "$(dirname "$0")/.."

REGION="${AWS_REGION:-ap-northeast-2}"
CLUSTER=icn-eks-01
NAMESPACE=nfm-decider
STACK=NfmDash-Decider
REPO=nfm-decider
TAG=0.4.0
MODEL=strands-decider-12B-gemma4-v2-2611
MANIFEST=k8s/decider.yaml

die() { echo "deploy-decider: $*" >&2; exit 1; }
usage() { echo 'usage: bash scripts/deploy-decider.sh [--dry-run]' >&2; exit 2; }
kube() { kubectl --context "$CLUSTER" "$@"; }
awsr() { aws "$@" --region "$REGION"; }
stack_output() { # <output key>
  awsr cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

DRY_RUN=
if [[ ${1:-} == --dry-run ]]; then DRY_RUN=1; shift; fi
[[ $# -eq 0 ]] || usage

# The context name alone does not prove which cluster or account it points at.
endpoint="$(awsr eks describe-cluster --name "$CLUSTER" --query cluster.endpoint --output text)"
server="$(kube config view --minify -o 'jsonpath={.clusters[0].cluster.server}')" \
  || die "no usable kubectl context named $CLUSTER"
[[ -n $server && $server == "$endpoint" ]] \
  || die "kubectl context $CLUSTER does not point at the endpoint of cluster $CLUSTER in this account and region"

repository="$(stack_output RepositoryUri)"
MODEL_BUCKET="$(stack_output ModelBucketName)"
DECIDER_IMAGE="$repository:$TAG"
for name in repository MODEL_BUCKET; do
  [[ ${!name} =~ ^[a-z0-9][a-z0-9./-]+$ ]] || die "$name is not an output of $STACK"
done
export MODEL_BUCKET DECIDER_IMAGE
# A pod without its image or model would only wait on a node that costs money.
awsr ecr describe-images --repository-name "$REPO" --image-ids "imageTag=$TAG" >/dev/null \
  || die "image tag $TAG not found or not readable in ECR repository $REPO"
awsr s3api head-object --bucket "$MODEL_BUCKET" --key "models/$MODEL/model.safetensors" >/dev/null \
  || die "models/$MODEL/model.safetensors not found or not readable in the model bucket"

rendered="$(envsubst '${DECIDER_IMAGE} ${MODEL_BUCKET}' < "$MANIFEST")"
namespace_document="$(awk '/^---$/ { exit } { print }' <<< "$rendered")"
grep -qx 'kind: Namespace' <<< "$namespace_document" || die "the first document of $MANIFEST is not the Namespace"

if [[ -n "$(kube get namespace "$NAMESPACE" --ignore-not-found -o name)" ]]; then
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
kube apply -f - <<< "$namespace_document" || die 'the Namespace was not applied'
kube apply -f - <<< "$rendered" || die "the manifest was not applied completely; check: $next get all"
# A new node, 24 GB of weights and the warm-up: about 6 minutes.
kube -n "$NAMESPACE" rollout status deployment/decider --timeout=20m \
  || die "rollout did not finish; check: $next describe pods"
echo "Deployed the Decider ($REPO:$TAG): rollout complete."
