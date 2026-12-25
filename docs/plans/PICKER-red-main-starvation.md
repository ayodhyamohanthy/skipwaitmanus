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

- PICKER-red-main-starvation: in review — Claude Code · db76 — 2026-12-25 — branch agent/queue/picker-red-main-starvation.
  - Built as §1 says: during `running-after-red` with no fix in flight, the picker hands out `fix-main` for `mainCi.sha` on `fixMainLockOf(sha)`, with the same parent and from rules as for `red`.
    - The claimant's own lock gives `continue`.
    - A lock someone is still pushing to gives the wait, which now names its holder.
    - `--task` refuses with the red-main sentence.
    - `red`, `green`, `running`, lock naming and `ciStateFromRuns` are unchanged.
    - The heartbeat helpers already received main's red commit during `running-after-red`.
  - One finding changed where "merged after `mainCi.at`" is read. GitHub deletes a lock's branch when its pull request merges (`delete_branch_on_merge` is on; #5468 and #5456 left no `fix-main` branch), and the picker fetches with `--prune`, so merged locks are almost never in `branches`.
    - The picker therefore also reads the merged `fix-main` pull requests it already loads: `fixMainMergesOf`, passed from `state()` into `pickNextTask` in `scripts/next-task.mjs`, using `merged_at`.
    - A merged lock branch that survives still counts, by the same clock as an open lock.
    - If merges cannot be read, or the red run has no time while merges are on record, today's wait stands. A second `fix-main` is never handed out on a guess.
  - Tests: `scripts/nextTask.test.ts` has 9 new cases.
    - On origin/main, 6 fail for their stated reason: it builds instead of `fix-main`, gives no `continue` for the claimant's own lock, no `--task` refusal, and a generic wait that names neither the holder nor the landed lock.
    - The guards for unknown merges and for `running`/`green` pass both before and after the change, as they should.
    - Two CLI fixtures had main in `running-after-red` with nobody fixing it, a state that now hands out the fix. `scripts/nextTaskCliOutputDrain.test.ts` and `scripts/nextTaskClaimTaskCli.test.ts` now serve a `fix-main` pull request merged after the red run, so they still reach WAIT and BUILD B with every assertion kept. Both files were added to `owns`.
    - All 76 picker-related test files pass: 1,384 tests.
  - Acceptance 3: the real read-only preview, with only main's CI answer replaced by a `running-after-red` pair on main `60a531f8b`, printed `NEXT: FIX RED MAIN (P0) — 60a531f8` on lock `agent/queue/fix-main-60a531f8`. Every other read was live, and nothing was claimed.
- PICKER-red-main-starvation: done — 91f90f8bb — verified 2026-12-25 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · f2a1 — [PR #5493](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5493) (head `7a17f9402`, merged 2026-12-25T02:38:44Z) merged as `91f90f8bb`, an ancestor of `origin/main`. Acceptance re-verified on the merged code: (1) red-first — on pre-merge main `b7d81b73e`, 7 of the 9 new cases fail for their stated reasons (build instead of `fix-main`, no `continue` for the claimant's own lock, no `--task` refusal, generic wait) and the 2 guards pass; all 9 pass on the merged branch; (2) `scripts/nextTask.test.ts`, `scripts/nextTaskCliOutputDrain.test.ts` and `scripts/nextTaskClaimTaskCli.test.ts` pass on the branch merged with `origin/main` (244 passed, 1 skipped) and `node scripts/taskRows.mjs --check` is OK; (3) a read-only preview with only main's CI answer replaced by a `running-after-red` pair on main `60a531f8b` printed `NEXT: FIX RED MAIN (P0) — 60a531f8` on lock `agent/queue/fix-main-60a531f8` and claimed nothing. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal change.
