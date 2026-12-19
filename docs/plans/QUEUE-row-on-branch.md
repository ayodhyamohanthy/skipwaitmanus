# QUEUE-row-on-branch

**Row:** QUEUE-row-on-branch · **Branch:** `agent/queue/queue-row-on-branch` · opened 20 Dec 2026.

## Why

D-166 requires a pull request's head to match a task branch, and the task list lives on `main`. So a row
had to land before the code that needed it could even be judged, and landing it costs a full CI cycle. On
19 Dec 2026 that turned every change into two waits: #3706 carried the row for #3703, and until it merged,
#3703's `queue gate` and `typecheck` both refused it with "This branch matches no queue row". The founder's
words on 20 Dec 2026: agents are getting WAIT, they should get work, and speed is what we want.

The row requirement is worth keeping: it names who owns which files. The round trip is not.

## What this changes

`scripts/nextTaskCore.mjs` adds `tasksWithHeadRows(mainTasks, headTasks)`. `scripts/queue-gate.mjs` and
`scripts/scope-check.mjs` now read the branch's own `docs/plans/assignments.json` as well, so a row can
travel on the same branch as its code.

The rule that keeps the registry honest: **only rows whose id does not already exist on `main` are read from
the branch.** A branch cannot edit an existing row's `branch` or `owns` to claim that row's work, and a
branch cannot add a row for a branch `main` already assigns to another row. `scope-check` then judges the
branch against the `owns` of the row it declared, exactly as if that row had landed first.

Neither the release gate nor the deploy gate is touched: production still never serves a commit its own CI
has not passed, and nothing merges without a named row.

## Proof

`scripts/tasksWithHeadRows.test.ts` pins both halves: a row that exists only on the branch is added; a row
that `main` already has is kept as `main` has it even when the branch rewrote its branch name; a branch
cannot take a branch name `main` already gives to another row; a row without an id or a branch is ignored;
an unreadable branch list leaves `main`'s list untouched.

## Not in scope

The e2e suite's duration, which is the larger wait and gets its own row. The release gate, the deploy gate,
the ten-gate and the decision-id check are unchanged.

## Status

- QUEUE-row-on-branch: in progress — new-provider-18/deepseekv4.1-flash-1214 · b93c — 2026-12-20 — branch agent/queue/queue-row-on-branch; merged current main (`64f46c90b`) and fixed the stale D-790 `server/jobExplorerStore.test.ts` fixture for the D-783 listed-companies read (the test now mocks the listed-companies read and expects 9 execute calls); focused `server/jobExplorerStore.test.ts` 132/132 and `scripts/nextTask.test.ts` + `scripts/nextTaskPriority.test.ts` + `scripts/tasksWithHeadRows.test.ts` 233 passed; `pnpm check`, token audit, migration lint, deploy triggers and scope check pass; full gate, exact-head CI and landing pending (live release lights 5 red holds landings).
