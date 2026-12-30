#!/usr/bin/env bash
# Checks a dashboard address with read requests and one chat question.
#   bash scripts/verify-origin.sh <base-url>
# The login cookie comes from e2e/.auth.json (written by scripts/smoke.sh), or
# from the file named by VERIFY_AUTH_FILE. Exit status 1 when any check fails.
set -euo pipefail
export LC_ALL=C # decimal point in times

die() { echo "verify-origin: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die 'usage: bash scripts/verify-origin.sh <base-url>'
base=${1%/}
# The cookie is sent to this address: TLS, or this machine only.
[[ $base =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ || $base =~ ^http://(127\.0\.0\.1|localhost)(:[0-9]+)?$ ]] \
  || die 'the base url must be https://<host>, or http:// on 127.0.0.1 or localhost'

set +x # a trace would print the cookie
auth_file=${VERIFY_AUTH_FILE:-$(dirname "$0")/../e2e/.auth.json}
hint='create it with: bash scripts/smoke.sh'
[[ -r $auth_file ]] || die "no cookie file $auth_file; $hint"
token="$(jq -r --argjson now "$(date +%s)" 'first(.cookies[]
  | select(.name == "nfm_id_token" and (.expires <= 0 or .expires > $now)) | .value)' "$auth_file")" \
  || die "cannot read $auth_file; $hint"
# A JWT; anything else could add lines to the curl config below.
[[ $token =~ ^[A-Za-z0-9._-]+$ ]] || die "no unexpired nfm_id_token cookie in $auth_file; $hint"

# Read by `curl -K -`, so the cookie is never an argument.
cookie_config() { printf 'cookie = "nfm_id_token=%s"\n' "$token"; }
# -q comes first: a ~/.curlrc could follow redirects or retry.
curl_args=(-q -sS --noproxy '127.0.0.1,localhost')
timeout=${VERIFY_TIMEOUT_SECONDS:-60}
failures=0

report() { # <passed 0|1> <request> <status> <seconds> <details> <expectation>
  local mark=ok details=${5:+  $5}
  if (($1 == 0)); then mark=FAIL; details+="  expected $6"; failures=$((failures + 1)); fi
  printf '%-4s %s  %s  %.2fs%s\n' "$mark" "$2" "$3" "$4" "$details"
}

check() { # <path> <cookie|no cookie> <expected status>
  local args=("${curl_args[@]}" --max-time "$timeout" -o /dev/null -w '%{http_code} %{time_total}')
  local out rc=0 status seconds passed=0
  if [[ $2 == cookie ]]; then
    out="$(cookie_config | curl "${args[@]}" -K - "$base$1")" || rc=$?
  else
    out="$(curl "${args[@]}" "$base$1")" || rc=$?
  fi
  read -r status seconds <<< "${out:-000 0}"
  if [[ $rc -eq 0 && $status == "$3" ]]; then passed=1; fi
  report "$passed" "GET $1 ($2)" "$status" "$seconds" '' "$3 within ${timeout}s"
}

check_chat() {
  local body='{"messages":[{"role":"user","content":"Which pod is the top talker right now? Answer in one sentence."}],"lang":"en"}'
  local line chunks=0 finished=0 errors=0 status=000 seconds=0 rc=1 first=- passed=0
  local started=$EPOCHREALTIME event= tools=0 fallbacks=0
  while IFS= read -r line || [[ -n $line ]]; do
    line=${line%$'\r'}
    # Stages count only in status events: answer text may hold the same characters.
    case $event$line in
      'event: statusdata: {"stage":"tool:'*) tools=$((tools + 1)) ;;
      'event: statusdata: {"stage":"fallback"}') fallbacks=$((fallbacks + 1)) ;;
    esac
    case $line in
      'event: '*) event=$line ;;
      '') event= ;;
    esac
    case $line in
      'event: chunk')
        chunks=$((chunks + 1))
        if [[ $first == - ]]; then
          first="$(awk -v a="$started" -v b="$EPOCHREALTIME" 'BEGIN { printf "%.2fs", b - a }')"
        fi ;;
      'event: done') finished=$((finished + 1)) ;;
      'event: error') errors=$((errors + 1)) ;;
      'curl-result '*) read -r _ status seconds rc <<< "$line" ;;
    esac
  done < <(cookie_config | curl "${curl_args[@]}" -N --max-time 310 -K - \
    -H 'Content-Type: application/json' --data "$body" \
    -w '\ncurl-result %{http_code} %{time_total} %{exitcode}\n' "$base/api/ai")
  # A fallback means the gateway was unreachable and the model answered without tools.
  if ((rc == 0 && status == 200 && chunks >= 2 && finished == 1 && errors == 0 && tools >= 1 && fallbacks == 0)); then
    passed=1
  fi
  report "$passed" 'POST /api/ai (cookie)' "$status" "$seconds" "chunks=$chunks first_chunk=$first  tools=$tools" \
    "200, at least 2 chunk events (got $chunks), 1 done (got $finished), 0 error (got $errors), at least 1 tool: status (got $tools), no fallback status (got $fallbacks) within 310s"
}

today="$(date -u +%F)"
check /api/health 'no cookie' 200
check /login 'no cookie' 200
check '/api/analytics/scorecard?buckets=12' 'no cookie' 401
check '/api/analytics/scorecard?buckets=12' cookie 200
check '/api/analytics/cost?buckets=2016' cookie 200 # 7 days
check "/api/history?from=$today&to=$today&limit=1" cookie 200 # Athena, Glue and S3
check_chat

if ((failures > 0)); then
  echo "$failures check(s) failed for $base"
  exit 1
fi
echo "All checks passed for $base"
