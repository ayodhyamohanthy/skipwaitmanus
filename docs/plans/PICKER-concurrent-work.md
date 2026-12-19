# PICKER-concurrent-work

Tier 2, branch `agent/queue/picker-concurrent-work`. Applies D-515, D-470,
D-509 and the owner's December 20 request to keep every agent working.

## What was reproduced

On `99448a523`, the CLI calls `waitForRunTurn` before `neverIdle`. A live
holder kept two ordinary claims waiting for the duration of a ten-second test.
The queue timeout is 30 minutes. An unreadable legacy lock returned exit 4.
Separately, an owned P0 landing waiting for another session's slot returned
a review even with an eligible P2 build. A run that lost six claim attempts
ended without an assignment.

## Work and limits

- In `scripts/next-task.mjs`, give unrestricted claims local review work
  before joining an occupied queue and after six lost attempts. Keep the
  reason visible. Avoid another GitHub scan or claim on a busy checkout.
- In `scripts/nextTaskStandIn.mjs`, distribute read-only test checks by
  session. The local list can suggest a review topic only. Keep avoidance
  flags. If there is no usable list, check an acceptance criterion in the PRD.
- For an owned landing waiting on another agent, pass the same board to
  the normal picker, adding just the agent's landing rows to its exclusions
  for one pass. Prefer an eligible assignment to a general review. Keep the
  original hold when no alternative exists. Leave all claims and slots intact.
- Keep explicit task selection, status, marker operations, required checks,
  release rules, GitHub backoff and the existing STOP behavior. Do not relax
  review or ownership rules. No change to product code or scheduled workers.
- Update the picker instructions in `AGENTS.md`. Add regressions in
  `scripts/nextTaskConcurrentWork.test.ts`. Keep existing tests intact.

## Verification

Run `pnpm vitest run scripts/nextTaskConcurrentWork.test.ts scripts/nextTaskNeverIdle.test.ts scripts/nextTaskLandingWaitFallthrough.test.ts scripts/nextTaskPriority.test.ts scripts/nextTaskRunQueue.test.ts scripts/nextTaskCommonDirLock.test.ts scripts/nextTaskSingleFlight.test.ts`.
Use temporary clones with mock GitHub reads. Verify no fetches or ref changes
while contended, no duplicate claims, and normal claiming after the lock frees.
Check that occupied and avoided tasks stay excluded and the original landing
resumes once the slot is available. Require the normal PR checks.
