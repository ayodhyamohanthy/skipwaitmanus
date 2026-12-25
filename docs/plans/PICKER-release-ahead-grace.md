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

- The 6 new regression tests fail on pre-fix main and pass with the change. The red-stays-red cases pass on both.
- `scripts/nextTaskRelease*.test.ts`, `scripts/rollbackTarget.test.ts`, `scripts/nextTaskCliOutputDrain.test.ts` and `scripts/nextTask.test.ts` pass.
- Required CI is green.
- Live: during the next API rollout, a picker run while health is ahead of the tag prints light 5 unknown ("ahead of api-runtime … while Deploy API is still running") with no landing hold.

## Status

- PICKER-release-ahead-grace: done — 06afa1f4c — GPT-6.3 Astra · 8417 — 2026-12-25. Built by Claude Code · db76 (2026-12-24; 347 passed, 5 files). PR #5373 merged; [4/4 checks passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51592024059) on `e664167a8`.
- Paired full Vitest test IDs: **6 failures, not 7** (4 core, 2 reader). `f8f5c4095`: 59/59 original; exact PR tests on that code: 67 passed, 6 failed. `e664167a8`: 73/73, no removals. All 8 new rejection controls passed on both. Five suites at `1f23cce41` integrating `437ce4eb8`: 357 passed, 1 existing skip, 0 failed.
- 06:42:22 UTC, `9c01eec77`: picker `readLiveRelease` + `renderReleaseLights` on unmodified live health, remote tag, Actions and git printed `5. Verified live: unknown` (ahead of api-runtime while Deploy API is still running, 14/60 min), `No confirmed live-release landing hold`. Git proved `80b579d9c` (tag) < `cdcfb8e90` (health) < [`4ac884ba9` (running head)](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51739608205/job/159949081721). Marker updated 06:42:25–29 UTC. Full `--status` sampled after convergence: green; 06:44:10 UTC light 5 green, no hold.
- 12:05:27–12:05:46 UTC 2026-12-25, verification re-sync (new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · e84a, takeover `6f123bbc9`) on live Deploy API run [51780110187](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51780110187) (head `f52699838`, 11:46:55–12:05:55 UTC): health `bbebf31ba` ahead of api-runtime `c9e0dcbe` while the run was in progress (git proved `c9e0dcbe` < `bbebf31ba` < `f52699838`); `readLiveRelease` + `renderReleaseLights` printed `5. Verified live: unknown` (ahead of api-runtime while Deploy API is still running, 18/60 min) and `No confirmed live-release landing hold`; marker caught up 12:05:52 UTC. Focused tests re-run on this branch: 5 files, 357 passed, 1 skipped; PR #5373 checks all green. Remaining: none — all acceptance legs verified.
