#!/usr/bin/env bash
set -euo pipefail
workflow=.github/workflows/deploy-api.yml
grep -q 'workflow_dispatch:' "$workflow"
# DEPLOY-on-ci-completion (20 Dec 2026): Deploy API no longer triggers on a push, so it has no push path
# list. The selection those paths made - deploy only when a runtime input changed - is now made inside the
# workflow by classify-api-changes.sh against the last deployed commit, so that is what this asserts.
# DEPLOY-one-dispatch-guard (20 Dec 2026, 342e6ba75): the workflow_run trigger was removed too, so every
# automatic deploy comes from deploy-api-catch-up.yml or deploy-reconcile.yml through the shared guard;
# Deploy API itself is manual dispatch only.
! grep -q '^  workflow_run:' "$workflow"
! grep -q '^  push:' "$workflow"
grep -q 'scripts/classify-api-changes.sh' "$workflow"
classifier=scripts/classify-api-changes.sh
grep -q 'server/' "$classifier"
grep -q 'shared/' "$classifier"
grep -qF 'wrangler\.jsonc' "$classifier"
# API deploy reporting must name the API plane and retain the deployed SHA.
grep -q 'Verify active Cloudflare container release' "$workflow"
# Release verification must run for every runtime deployment and precede the
# runtime marker. A disabled or reordered acceptance gate makes the marker lie.
verify_line=$(grep -n 'name: Verify active Cloudflare container release' "$workflow" | cut -d: -f1)
marker_line=$(grep -n 'name: Update deployed runtime marker' "$workflow" | cut -d: -f1)
test -n "$verify_line" -a -n "$marker_line" -a "$verify_line" -lt "$marker_line"
sed -n "$verify_line,$((verify_line+6))p" "$workflow" | grep -q "if: steps.changes.outputs.classification == 'runtime'"
! sed -n "$verify_line,$((verify_line+6))p" "$workflow" | grep -Eq 'if:.*false'
