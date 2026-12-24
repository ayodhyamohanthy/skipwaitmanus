# PROCESS-nextTask-failopen

**Row:** PROCESS-nextTask-failopen · **Branch:** `agent/queue/process-nexttask-failopen` · opened 19 Dec 2026.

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
