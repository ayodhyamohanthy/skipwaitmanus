# PICKER-red-main-starvation

Tier 2 · lane `picker-red-main-starvation` · branch `agent/queue/picker-red-main-starvation` · decision D-1219 · issue #5422

## Why

**The fix is never handed out.** D-324 says red main's one fix is handed out first. On 24 Dec 2026, main went red at 15:12:30 UTC on `7ae6c50db`. Four pull requests then merged with auto-merge already armed: #5396, #5413, #5418 and #5421. Each push started a new main CI run, and `pickNextTaskLegacy` reads a running CI after a red one as `running-after-red`. That state only sets a wait (`scripts/nextTaskCore.mjs:1527`), so `fix-main` is handed out only in the gaps where no main CI run is in progress. There were three such gaps, each under six minutes. In 50 minutes nobody was handed the fix.

**A decision can turn main red by itself.** The registry property in `scripts/nextTask.test.ts` ("hands the live registry's first eligible row in that row's own kind, and never that row again", step 6) expects the restamped row's next pick in `oracle.kind`. When the live first eligible row is a `resync`, that is wrong. The D-202 flow puts a row in exactly that state whenever a decision names it without stamping it (D-1217 named SEARCH-universal). So a correct registry fails CI on main.

## What to build (`owns`)

Files: `scripts/nextTaskCore.mjs` and `scripts/nextTask.test.ts`. Also `scripts/next-task.mjs`, but only if the main CI reader must pass more through (the red run's completion time already rides along as `at`). Plus this packet, its task row file and `docs/plans/assignments.json`.

1. **Hand out the fix during `running-after-red`.** In `pickNextTaskLegacy`, treat `running-after-red` like `red` when no fix is in flight:
   - Hand out `fix-main` for `mainCi.sha` (the last red commit) on `fixMainLockOf(mainCi.sha)`. The parent and from rules are the same as for `red`.
   - A fix is in flight when either of these holds:
     - a `fix-main-*` lock is not quiet;
     - a `fix-main-*` lock merged after `mainCi.at`.
   - In flight: keep today's wait (`mainHold`) and branch work. Merged locks are currently filtered out of `fixMainLocks`, so read the merged ones separately with the same clock.
   - The claimant's own lock still gives `continue`, and `--task` still refuses with the red-main sentence.
   - The `green` and `running` paths are unchanged.
   - If the heartbeat and status-board helpers at `nextTaskCore.mjs:2110-2140` decide fix-main state the same way, keep them consistent.
2. **Correct step 6 of the registry property.** The restamped row's expected kind is the row's own kind:
   - `architect` for a row whose status is `architect`;
   - `build` otherwise. This matches the step's comment, which already says so.

   Keep every other assertion, the assertion-count pin (10) and the oracle comparison on the following line.
3. **Red-first tests** in `scripts/nextTask.test.ts`. Each must fail on main before the change, for the stated reason:
   - `running-after-red`, no lock: `fix-main` for the red commit.
   - `running-after-red`, busy lock: wait (with branch work where eligible).
   - `running-after-red`, a fix-main lock merged after the red run's `at`: wait, never a second `fix-main`.
   - `running-after-red`, a fix-main lock merged before the red run's `at`: `fix-main`.
   - Own lock: `continue`. `--task`: refuses with the red-main sentence.
   - `running` and `green`: unchanged.
   - The step-6 property on a live-shaped registry whose first eligible row is out of sync behind a decision that names it.

## Never

- Change CI workflows, required checks, auto-merge arming (D-371), lock naming or `ciStateFromRuns`.
- Hand out two fix-main locks at once.
- Weaken, skip or loosen any other assertion in the property.
- Stamp or re-sync SEARCH-universal here: that is its own held re-sync.

## Acceptance

1. The red-first tests above fail on `origin/main` and pass on the branch.
2. `scripts/nextTask.test.ts` passes on the branch merged with the latest `origin/main`, and `node scripts/taskRows.mjs --check` is OK.
3. A board read during `running-after-red` with no fix in flight prints `FIX main` for the last red commit.

## Status

- PICKER-red-main-starvation: todo — registered by CEO review (D-1219), 24 Dec 2026, main `f0a1f013c`.
