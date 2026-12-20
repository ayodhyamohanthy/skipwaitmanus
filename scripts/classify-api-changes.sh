#!/usr/bin/env bash
set -euo pipefail
head_sha=${HEAD_SHA:-${GITHUB_SHA:-HEAD}}
event=${EVENT_NAME:-${GITHUB_EVENT_NAME:-push}}
before=${BEFORE_SHA:-}
last=${LAST_DEPLOYED_SHA:-}
# What matters is the delta production has not seen: `$last` is the commit the live API runs (the
# api-runtime tag). On 20 Dec 2026 deploy run 1259 shipped nothing because it mixed the push's `before`
# (relative to the pushed commit e1cf63c99) with a resolved target that was older (31782c69a), so the diff
# came out empty and the run classified skip while production stayed a commit behind. The push `before` is
# only the right base when production is already at or past it.
if [ -n "$last" ] && [ "$last" != "$head_sha" ] && git merge-base --is-ancestor "$last" "$head_sha" 2>/dev/null; then base=$last
elif [ "$event" = push ] && [ -n "$before" ] && [[ ! "$before" =~ ^0+$ ]]; then base=$before
elif [ "$event" = workflow_dispatch ] && [ -n "$last" ]; then base=$(git merge-base "$head_sha" "$last")
else base="${head_sha}^"
fi
files=$(git diff --name-only "$base" "$head_sha")
runtime='^(server/|shared/|drizzle/|src/worker\.ts$|Dockerfile$|\.dockerignore$|package\.json$|pnpm-lock\.yaml$|patches/|wrangler\.jsonc$|tsconfig\.json$|vite\.config\.ts$)'
if grep -Eq '^server/cloudflareContainerRelease\.test\.ts$' <<<"$files" && ! grep -Eqv '^(server/cloudflareContainerRelease\.test\.ts|scripts/|.github/workflows/)' <<<"$files"; then classification=pipeline
elif grep -Eq "$runtime" <<<"$files"; then classification=runtime
elif [ -z "$files" ] || ! grep -Eqv '^(docs/|README\.md$)' <<<"$files"; then classification=skip
else classification=pipeline
fi
# Workflow and deploy-script changes validate the pipeline, while unrelated
# non-runtime source changes remain pipeline-only rather than deploying API.
if [ "$classification" = pipeline ] && ! grep -Eq '^(.github/workflows/deploy-api\.yml|scripts/(classify-api-changes|verify-cloudflare-container-release|poll-cloudflare-readiness|deploy-cloudflare-two-phase|assert-api-workflow-selection)\.sh|server/cloudflareContainerRelease\.test\.ts)$' <<<"$files"; then classification=skip; fi
printf 'classification=%s\nbase=%s\n' "$classification" "$base"
printf '%s\n' "$files" >&2
