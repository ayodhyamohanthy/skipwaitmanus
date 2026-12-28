# DEPLOY-tip-only

**Row:** DEPLOY-tip-only · **Branch:** `agent/queue/deploy-tip-only` · opened 19 Dec 2026.

## What was measured

On 19 Dec 2026 main received merges every few minutes from several lanes. `deploy-api.yml` runs with
`concurrency: group: deploy-api, cancel-in-progress: false` (lines 33-35), so each push queued its own
serial run, and every run did a full typecheck, build, two-phase Cloudflare deploy and release
verification of its own older commit.

Observed at 21:16 IST: `/api/health` reported `9f66257c0…` (the 20:42 merge) while main was
`b4454422…`, and the intervening `Deploy API catch-up` runs concluded `success` while doing nothing —
their log reads `Deploy API catch-up skipped: main moved on to bb13fd20…; that commit's own CI decides`.

The deploy is not broken and there is no human gate: the repository has one environment (`copilot`)
with zero protection rules. Production simply trails main by however long the queue takes to drain,
and no individual merge is guaranteed to reach the site before the next one arrives.

## What this changes

One new job, `resolve-target`, before `release-gate`:

- reads the tip of `origin/main` (`git rev-parse` after `fetch --no-tags origin main`);
- reads the commit production actually runs from `https://skipwait.me/api/health` (never the
  workflow's own sha, never a deploy run's conclusion);
- outputs `tip`, `live` and `is_tip` (true only when this run's commit is still the tip).

`release-gate` gains `needs: resolve-target` and
`if: github.event_name == 'workflow_dispatch' || needs.resolve-target.outputs.is_tip == 'true'`.
Every other job already depends on `release-gate` (directly or through `migrate-db`), so a stale run
stops there in seconds instead of doing ten minutes of work.

The run that proceeds still deploys, verifies and tags exactly the commit its own CI passed on, and the
workflow summary now records the tip and the production commit it saw when the run started, so the run
says which commit it deployed instead of assuming it got the tip.

## What it deliberately does not change

- `cancel-in-progress` stays `false`. `migrate-db` and `source-retirement` must never be cancelled
  mid-flight; a cancelled migration is a worse outcome than a late deploy.
- No change to what is deployed, to `release-gate`'s green-CI requirement, to the two-phase deploy, to
  the container release verification, to the `api-runtime` tag or to migrations.
- `workflow_dispatch` (manual recovery) is never skipped.

## Proof

- The run block was executed locally against the live endpoint: with this run's commit equal to the tip
  it wrote `is_tip=true` and reported `production: 9f66257c0…`; with the commit one behind the tip it
  wrote `is_tip=false`.
- `server/deployTipOnly.test.ts` pins the gate wiring and the unchanged `cancel-in-progress: false`.
