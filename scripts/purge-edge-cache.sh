#!/usr/bin/env bash
# DEPLOY-asset-negative-cache (28 Dec 2026): a 404 for an asset path is cached at the edge under the /assets/*
# immutable rule, so one request for a hash a colo does not have yet poisons that colo for a year. On 28 Dec IAD
# answered 404 cf-cache-status HIT age 6930 for three hashes the origin and every other colo served 200, and every
# cold visitor at that colo got a document pointing at files the edge refused.
#
# The publish is the moment a new hash set exists, so the purge belongs here, and it purges everything: the poisoned
# set is whatever each colo happened to see first, which is not a list anyone can enumerate.
#
# Zone Cache Purge is a permission of its own, separate from the Pages write this token already performs. If it is
# missing the API answers 403/9109 and this script says so in one line, because that is the fact a person needs.
set -euo pipefail
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required}"
ZONE_NAME=${ZONE_NAME:-skipwait.me}
API=https://api.cloudflare.com/client/v4

zone_id=${CLOUDFLARE_ZONE_ID:-}
if [[ -z "$zone_id" ]]; then
  lookup=$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$API/zones?name=$ZONE_NAME")
  body=$(printf '%s' "$lookup" | sed '$d'); code=$(printf '%s' "$lookup" | tail -1)
  zone_id=$(printf '%s' "$body" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(String((j.result||[])[0]?.id||""))}catch{process.stdout.write("")}})')
  if [[ -z "$zone_id" ]]; then
    echo "::error::Cannot resolve the zone for $ZONE_NAME (HTTP $code). Purge needs Zone:Read and Zone Cache Purge on the Cloudflare token; the Pages write permission alone does not include either."
    printf '%s\n' "$body" | head -c 600
    exit 3
  fi
fi

response=$(curl -sS -w '\n%{http_code}' -X POST "$API/zones/$zone_id/purge_cache" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' \
  --data '{"purge_everything":true}')
body=$(printf '%s' "$response" | sed '$d'); code=$(printf '%s' "$response" | tail -1)
if [[ "$code" == "200" ]] && printf '%s' "$body" | grep -q '"success":true'; then
  echo "::notice::Purged the whole cache for $ZONE_NAME after publishing, so a stale 404 cannot outlive the deploy"
  exit 0
fi
echo "::error::Cache purge failed for $ZONE_NAME (HTTP $code). Zone Cache Purge is a separate permission from the Pages write; without it the token cannot clear a poisoned colo."
printf '%s\n' "$body" | head -c 600
exit 4
