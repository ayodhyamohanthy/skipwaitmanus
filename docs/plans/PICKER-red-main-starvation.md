# PICKER-red-main-starvation

Tier 2 · lane `picker-red-main-starvation` · branch `agent/queue/picker-red-main-starvation` · decision D-1231 · evidence #5422

## Why

D-324 says red main's one fix is handed out first.

On 24 Dec 2026, main was red from 15:12:30 to 16:22 UTC. In that time four pull requests merged with auto-merge already armed: #5396, #5413, #5418 and #5421. Each push started a new main CI run. `pickNextTaskLegacy` reads that state as `running-after-red` and only sets a wait (`scripts/nextTaskCore.mjs:1527`). So `fix-main` was handed out only in the three gaps when no main CI run was in progress, each under six minutes, and nobody took the fix stage in 70 minutes. Main came back green through a bug-issue branch (#5419/#5420), not through the fix stage.

## What to build (`owns`)

You may change:
- `scripts/nextTaskCore.mjs`
- `scripts/nextTask.test.ts`
- `scripts/next-task.mjs`, only if the main CI reader must pass more through. The red run's completion time already rides along as `at`.
- this packet, its task row file and `docs/plans/assignments.json`.

1. **Hand out the fix during `running-after-red`.** In `pickNextTaskLegacy`, treat `running-after-red` like `red` when no fix is in flight.
   - **The fix to hand out:** `fix-main` for `mainCi.sha` (the last red commit) on `fixMainLockOf(mainCi.sha)`, with the same parent and from rules as for `red`.
   - **A fix is in flight when:** a `fix-main-*` lock is not quiet, or a `fix-main-*` lock merged after `mainCi.at`. Merged locks are filtered out of `fixMainLocks` today, so read them separately with the same clock.
   - **While a fix is in flight:** keep today's wait (`mainHold`) and branch work.
   - **Kept as today:** the claimant's own lock still gives `continue`, and `--task` still refuses with the red-main sentence.
   - **Unchanged:** the `green` and `running` paths.
   - **Keep consistent:** the heartbeat and status-board helpers that decide fix-main state (`nextTaskCore.mjs:2110-2140`).
2. **Red-first tests** in `scripts/nextTask.test.ts`. Each must fail on `origin/main` before the change, for the stated reason:

   | Case | Expected |
   |---|---|
   | `running-after-red`, no lock | `fix-main` for the red commit |
   | `running-after-red`, busy lock | wait, with branch work where eligible |
   | `running-after-red`, a fix-main lock merged after the red run's `at` | wait, never a second `fix-main` |
   | `running-after-red`, a fix-main lock merged before the red run's `at` | `fix-main` |
   | Claimant's own lock | `continue` |
   | `--task` | refuses with the red-main sentence |
   | `running` | unchanged |
   | `green` | unchanged |

## Never

- Change CI workflows, required checks, auto-merge arming (D-371), lock naming or `ciStateFromRuns`.
- Hand out two fix-main locks at once.
- Weaken, skip or loosen an existing assertion.
- Touch the SEARCH-universal re-sync, which is held by its own task.

## Acceptance

1. The red-first tests above fail on `origin/main` and pass on the branch.
2. `scripts/nextTask.test.ts` passes on the branch merged with the latest `origin/main`, and `node scripts/taskRows.mjs --check` is OK.
3. A board read during `running-after-red` with no fix in flight prints `FIX main` for the last red commit.

## Status

- PICKER-red-main-starvation: in progress — Claude Code · db76 — 2026-12-25 — branch agent/queue/picker-red-main-starvation
