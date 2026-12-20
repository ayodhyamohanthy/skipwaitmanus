# QUEUE-deploy-reconcile: reconcile production with main on a clock, not behind a queued trigger

Deploy API is triggered by each CI completion on main. GitHub keeps one pending run per concurrency group and a
newly queued run replaces the pending one, so every new green commit queued a deploy that took the place of the
one before it.

## Measured, 20 Dec 2026

- Last successful Deploy API run: 10:39Z (16:09 IST) for `96c5f032c`.
- Since then, 34 Deploy API runs on main: 22 cancelled, 11 skipped, 1 failed, none successful.
- Every cancelled run checked has zero jobs: they were cancelled while queued and never started.
- Production served `47fb0d200` from 16:09 IST onward while merges continued, so nothing merged after that
  moment could be live, including #3991.
- In the same window main took fourteen tips between 12:12Z and 12:28Z, and the last 100 workflow runs include
  52 catch-up runs and four `dynamic/github-code-scanning/codeql` push scans in flight.

A trigger that queues can lose its place; a decision on a clock cannot.

## Change

`scripts/deployReconcile.mjs`, run by `.github/workflows/deploy-reconcile.yml` every ten minutes and on demand:
read the live commit from `/api/health`, find the newest main commit whose own CI run completed successfully, and
dispatch `deploy-api.yml` when live is behind it. It does nothing when live already matches, when a deploy for
that commit is queued or running, or when production reports no commit.

## The guarantee

It only ever asks for a commit whose own CI completed successfully, and `deploy-api.yml`'s release gate still
resolves the target and refuses a commit whose checks are not green. No gate is bypassed; the trigger changes.

## Why a missed tick is safe

The reconciler is stateless: it asks the question from scratch every tick. A late or skipped tick costs a delay,
never a deploy, and it never leaves a half-finished decision behind.

## Verified rather than assumed

`on.schedule` workflows run on the latest commit on the default branch
(https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), so merging this changes the
trigger immediately even while deploys are stuck. The first tick after the merge asks the question and dispatches.

## Tests

`scripts/deployReconcile.test.ts` (6 tests): dispatches when live is behind; does nothing when live matches;
skips a red commit and takes the newest green one; never deploys a commit whose CI has not run; does not queue a
second deploy for a commit already waiting; refuses to guess when production reports no commit.
