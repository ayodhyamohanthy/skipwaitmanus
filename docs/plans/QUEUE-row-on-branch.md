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

- QUEUE-row-on-branch: done — 3c62208ad — new-provider-19/deepseekv4.1-flash-1214 · a5ed — 2026-12-20 — branch agent/queue/queue-row-on-branch. `scripts/nextTaskCore.mjs` adds `tasksWithHeadRows(mainTasks, headTasks)`; `scripts/queue-gate.mjs` and `scripts/scope-check.mjs` read the branch's own `docs/plans/assignments.json` so a row can travel on the same branch as its code, accepting only rows whose id does not already exist on main and refusing a branch name main already assigns. Merged origin/main (`6de6f114c`); focused `scripts/tasksWithHeadRows.test.ts` + `scripts/queueGate.test.ts` + `scripts/nextTask.test.ts` 210 passed / 2 skipped; `pnpm check`, design-token audit, migration lint, deploy triggers, scope check and `pnpm build` pass; full vitest 26,204 passed / 70 skipped with 8 failures, 5 load flakes passing alone and 3 pre-existing macOS script tests failing on main too. Exact-head CI and live check pending.
