# DEPLOY-throttle

**Row:** DEPLOY-throttle · **Branch:** `agent/queue/deploy-throttle` · opened 19 Dec 2026.

## Why

Every deploy replaces the container, and a starting container answers 503 for a moment. On 19 Dec 2026 five
such 503s were recorded on two routes (`GET /api/jobs/results` four times, `GET /api/jobs/:id` once), each
inside or within minutes of a deploy. main took merges every few minutes, so `Deploy API catch-up`
dispatched a deploy after nearly every green CI completion and the site restarted continuously.

## What this changes

`scripts/deployApiCatchUp.mjs`: the decision now also reads when the newest finished Deploy API run that
**actually shipped** finished, meaning its `release-gate` job succeeded. If that was less than
**ten minutes** ago, the catch-up skips with a reason that says so and the next green main CI checks again.

- A run that only skipped at the tip gate does not start the window: it never replaced the container.
- Nothing is dropped: the next green main CI re-evaluates, so a deploy is late by minutes at worst.
- The existing checks are untouched: green push CI on the tip, live readable and an ancestor, an API-path
  change, no rollback, no run in flight, no failure after the gate.

## Proof

`scripts/deployApiCatchUp.test.ts` gains two cases: three minutes after a shipped deploy the decision is a
skip whose reason names the window; eleven minutes after it, the decision deploys again. The pure decision
was also exercised directly: no recent deploy → deploy, 3 min → skip with the window reason, 11 min → deploy.

## Not in scope

Merge rate itself, which the founder manages. The 503 retry (`DEPLOY-restart-503`) protects a visitor who
is already on the site; this reduces how often the restart happens at all.
