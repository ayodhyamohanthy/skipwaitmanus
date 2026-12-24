# FIX-red-main-ci-vitest-lines (red main 3ba98a6c)

This row registers the red-main fix branch `agent/queue/fix-red-main-ci-vitest-lines` in the queue, following the `FIX-red-main-install-bar-outcomes` precedent. The D-166 queue gate refuses any branch that no row names, and the row travels with the fix in the same pull request.

## What failed

From #5181 (CI-ui-relevant, merged as `3ba98a6c7`), every main CI run has failed `unit tests (shard 1/1)`, including runs 51497192502, 51497800655, 51498801562 and 51499431324.

- #5181 added `vitest\.config|vitest\.setup` to the path pattern that decides whether a branch push runs the journeys.
- `scripts/ciMarkerSkip.test.ts` ("each shard runs its slice of the full suite, and nothing is excluded") counted every non-comment `ci.yml` line containing "vitest" as a vitest command. It read the new grep pattern as a fourth command and expected three.
- The PR's own run tested only the files its change touched (`--changed`). That set did not include this test, so the failure first showed on main.

While main CI keeps re-running after each merge, the picker reports `running-after-red` and opens no fix-main lock. This row is how the fix lands.

## Owning fix (tests only)

- **`scripts/ciMarkerSkip.test.ts`:**
  - It counts a line only when it runs vitest: the word itself, not a `vitest.*` file name in a path pattern.
  - A new case pins that predicate. `pnpm vitest`, `pnpm exec vitest`, `npx vitest` and bare `vitest run` still count, so a new, excluded or filtered vitest command still fails the test.
  - A path-only mention does not count.
- `.github/workflows/ci.yml` and product code are unchanged.

## Evidence

- Red first: the file fails 1 of 49 on main.
- After the fix:
  - the file passes 50/50;
  - all 24 test files that read `ci.yml` pass (862 tests, 1 skipped).

## Status

- FIX-red-main-ci-vitest-lines: in review — Claude Code · db76 — 2026-12-24 — branch `agent/queue/fix-red-main-ci-vitest-lines`. Main turns green on the merge commit's CI.
- FIX-red-main-ci-vitest-lines: done — `95dd930aa` — Claude Code · db76 — 2026-12-24 — [#5195](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5195) merged as `95dd930aa`; main CI [51503099309](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51503099309) on that commit is green (unit shard and all four e2e shards).
