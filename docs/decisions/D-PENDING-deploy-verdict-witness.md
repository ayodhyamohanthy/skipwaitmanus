---
id: D-PENDING
date: 2027-01-01
status: active
affects: none
---
**Owner ruling on PR #7849 (1 Jan 2027): the Deploy API requested-vs-shipped witness is not a production step and does not live inside `deploy-api.yml`; it is its own `workflow_run` reader, `.github/workflows/deploy-verdict.yml` + `scripts/deployVerdict.mjs`, which reads a completed Deploy API run's requested head, its resolve-target output, their ancestry and the live API sha, and fails its own run loudly when the run did not ship the commit it was dispatched for.**

Owner ruling, 1 Jan 2027, on PR #7849 (comment on the pull request, closed as superseded rather than merged). The evidence it rests on:

- **The verdict in the deploy job is skipped exactly when the deploy is.** Run **53094223516** was dispatched for `970f4bfe92a318fa6e7f67c3300fdf4dca405d5f`; resolve-target printed `deploy requested: 970f4bfe…` and `deploy target: f3b7114cd58b6e2eb778857055224f20ae5fb240`, and `f3b7114c` was already live, so release-gate and every job after it were skipped and the run concluded **success having shipped nothing**.
- **The workflow's own shape pin refuses a second `if:` there.** `scripts/requireGreenRelease.test.ts:965` pins that a job in `deploy-api.yml` carrying a `require-green-release` step has no `if:` at all or exactly its `needs` condition; PR #7849's `if: always()` failed that pin (run 53096073643, shard 3/3). The assertion is correct and stays: a production step must not run regardless of the gate.
- **The witness is a reader, not a production step.** Move it to its own workflow, triggered on `workflow_run` for Deploy API completion, reading the completed run's inputs and its `resolve-target` output, comparing them, and failing loudly with both shas, the ancestry and the live sha. It never changes what is deployed and never stops a deploy.
- **A deploy that never started, or was cancelled before `resolve-target` ran, has no pair to compare.** The honest report is "no target resolved" (red naming that fact), not silence and not green.
- **The pair printed by `resolve-target` stays printed.** `resolve-target` keeps `deploy requested:` and `deploy target:` so the completed run's log carries the pair; the in-workflow verdict step added by PR #7840 (`DEPLOY-requested-vs-resolved`) is removed, because it made every mismatched run red at deploy time instead of leaving the verdict to the reader.

Rule:

1. `.github/workflows/deploy-verdict.yml` runs on `workflow_run` of `Deploy API (Cloudflare Containers)` with `types: [completed]`, `contents: read` and `actions: read`, keyed by the Deploy API run id so two runs never cancel each other, and invokes `node scripts/deployVerdict.mjs --run "${{ github.event.workflow_run.id }}"`.
2. `scripts/deployVerdict.mjs` reads the run's `head_sha`, the `resolve-target` job log's `deploy requested:` / `deploy target:` pair, the GitHub compare ancestry, and `/api/health/ready`'s `commitSha` cache-busted. Green only when the resolved target equals the requested head; otherwise red, naming both shas, their ancestry, the deploy job's state and the live sha. No target resolved, an unreadable log or an unreadable head is red saying which read was missing.
3. `deploy-api.yml` no longer carries the step; `scripts/requireGreenRelease.test.ts`'s `if:` pin stays untouched and green.

Unchanged: the deploy gates and readiness polls, the Cloudflare container build/image, the release gate's own evidence walk, prices, money, login, identity, privacy, legal text and ranking order. Step 1 of the owner's fix shape ("resolve-target honours the dispatched head or refuses loudly") is `DEPLOY-honour-dispatched-head`, landed as PR #7924 on 1 Jan 2027.

Rating 8/10. Counterargument: the verdict workflow is a second workflow reading a run whose resolver deliberately picked the newest journey-tested commit at execution (`DEPLOY-newest-tested-at-execution`), so before `DEPLOY-honour-dispatched-head` (PR #7924) it reported red on mismatched runs where the deploy itself succeeded. Answer: that is the owner's stated rule - a deploy that cannot ship the commit it was dispatched for is red, not green - and the red names the pair, ancestry and live sha without blocking or repeating the deploy failure. Not 10 because a red verdict workflow does not itself make dispatches ship the requested head; step 1 does.
