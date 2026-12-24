# PICKER-release-ahead-grace: a live API ahead of the marker during its own deploy is rolling out, not red (D-1210)

## Problem

Deploy API serves its target before acceptance moves `refs/tags/api-runtime`. For 45–90 seconds of every rollout, `/api/health` therefore answers a descendant of the tag. Light 5 called that red, and the picker printed "Confirmed red: landings only are held…" (issue #5368).

## Change

- `scripts/nextTaskReleaseRead.mjs`: when the live API is not an ancestor of the tag, it also proves two things with git: that the live API descends from the tag, and that it is inside the newest Deploy API run's head (`liveApiAheadInDeploy`).
- `scripts/nextTaskReleaseCore.mjs`: `liveApiIdentity` reads such a live API as unknown, with the ancestor's 60-minute window (red when stalled), only while that run's status is not `completed`. Every other case the tag does not contain stays red at once.
- Tests:
  - `scripts/nextTaskRelease.test.ts` pins the window, the finished/failed/missing run, the unproven and unreadable proof, and the unreadable age.
  - `scripts/nextTaskReleaseRead.test.ts` pins the git proofs:
    - inside the running head (including equal to it);
    - outside it;
    - after the run finished;
    - off the line, where the containment read is never made.

## Acceptance

- The new tests fail on main (7 of them) and pass with the change. The red-stays-red cases pass on both.
- `scripts/nextTaskRelease*.test.ts`, `scripts/rollbackTarget.test.ts`, `scripts/nextTaskCliOutputDrain.test.ts` and `scripts/nextTask.test.ts` pass.
- Required CI is green.
- Live: during the next API rollout, a picker run while health is ahead of the tag prints light 5 unknown ("ahead of api-runtime … while Deploy API is still running") with no landing hold.

## Status

- PICKER-release-ahead-grace: built — Claude Code · db76 — 2026-12-24 — 7 new tests red on main, 347 passed with the change (5 files). Live leg pending the next API rollout.
