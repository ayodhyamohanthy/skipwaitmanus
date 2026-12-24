# PROCESS-nextTask-failopen

**Status:** done — 8cff7b7cb · **Row:** PROCESS-nextTask-failopen · **Branch:** `agent/queue/process-nexttask-failopen` · opened 19 Dec 2026.

## The flake

`scripts/nextTask.test.ts` has a case, "fails open when it cannot run at all, and says so", that spawns
`scripts/scope-check.mjs no-such-task` with `GITHUB_EVENT_NAME=push` and expects exit 0 plus the line
`could not run`.

`scope-check.mjs` runs several gates before its own fail-open path: `runQueueGate`, `reviewGate`,
`idCheck`, `testIntegrity`. The first three stand aside outside a pull request. `testIntegrity` does not:
it reads the pull-request body from `GITHUB_EVENT_PATH`, which the spawned child inherits from CI, so on
a pull-request run it judges the pull request under test and can return 1 before scope-check reaches its
own fail-open.

Observed on 19 Dec 2026: it failed on #3589, #3663 and #3664 and passed on #3658, #3659, #3665 and
#3668. An intermittently red queue test costs merges and makes every later red look like noise.

## The fix

Clear `GITHUB_EVENT_PATH`, `GITHUB_HEAD_REF` and `GITHUB_BASE_REF` in that one spawn's environment, beside
the `GITHUB_EVENT_NAME=push` already there, so every gate stands aside and the case tests scope-check's
own fail-open in CI exactly as it does locally. The comment above the case says why.

Test-only change: no product code, no gate behaviour, no workflow.

## Proof

The same case, run with and without the inherited event file, must agree. Locally the spawn with
`GITHUB_EVENT_PATH` set returns 1 when the pull request's own test edits trip `test-integrity`; cleared,
it returns 0 with `could not run`. CI on the pull request is the second witness.

## Status

- PROCESS-nextTask-failopen: done — 8cff7b7cb — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · 9427 — [PR #3675](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3675) merged as `8cff7b7cb` (branch `agent/queue/process-nexttask-failopen`); the merge is an ancestor of `origin/main`, and every check on the PR passed (typecheck, production build, e2e journeys, unit tests shards 1/3, 2/3 and 3/3). The fix is in `scripts/nextTask.test.ts`: the spawn clears `GITHUB_EVENT_PATH`, `GITHUB_HEAD_REF` and `GITHUB_BASE_REF` beside `GITHUB_EVENT_NAME=push`. Local proof on the merge commit `8cff7b7cb` (shared clone, `origin/main` at the PR base `65f91bf0f`): with `GITHUB_EVENT_PATH` set to a pull-request event and a test edit that adds a skipped test, `node scripts/scope-check.mjs no-such-task` exits 1 (`test-integrity: scripts/nextTask.test.ts: adds a skipped or todo test ... 1 violation(s)`); with the three variables cleared it exits 0 with `scope-check: could not run (task no-such-task is not in origin/main's task list) — not failing the branch.` On current main the case is `it.skip` (GATE-removal, 20 Dec 2026, commit `1184879fb`) because the founder removed the ownership, queue row and ten-gate checks from the merge path, and `scripts/scope-check.mjs` now returns 0 immediately with `scope-check: ownership enforcement was removed on 20 Dec 2026 (founder: speed, not gates). Passing.` — the CLI behaviour the case exercised no longer exists, so the flake cannot recur. Every acceptance leg in the packet passed; no live leg remains unverified.
