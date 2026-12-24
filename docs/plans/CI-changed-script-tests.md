# CI-changed-script-tests: the PR unit job misses tests that run a changed script as a process

| Field | Value |
|---|---|
| Task / tier | `CI-changed-script-tests` / Tier 2 |
| Lane / branch | `ci-changed-script-tests` / `agent/queue/ci-changed-script-tests` |
| Packet | `docs/plans/CI-changed-script-tests.md` |
| Depends on | none |
| Checked | main `828fa1c50`, D-1225 |

## Why

A branch push runs `pnpm vitest run --changed="$BASE_SHA"` (`.github/workflows/ci.yml:325`), which selects tests by their import graph. A test that runs a changed script as a child process (`spawnSync`, `execFileSync`, `spawn`) never imports it, so a change to that script selects no test that exercises it.

24 Dec 2026 (issue #5350): PR #5329 changed `scripts/e2e-server.mjs` (`supplyRewardGrants` added to `DEPLOY_OWNED_TABLES`); every required check passed and it merged as `ff067867b`. Main CI then failed in `scripts/migrationGateCleanup.test.ts` (`[DB-2] deploy-owned tables drop after the primary push and before both migrations and drift reads`, `R01: exact deploy-owned drop list, children first`), which runs `scripts/e2e-server.mjs` through `spawnSync` (`SUBJECT_FILE = scripts/e2e-server.mjs`, line 42). Main stayed red from 10:59 to about 11:39 UTC (runs 51570690010, 51570829025, 51571586083, 51571794951, 51572867099) until #5341 added the line to the test; Deploy API skipped every run and the web stayed on `21c4f7e71` while it was red.

`vitest.config.ts` has no `forceRerunTriggers`. 63 test files under `scripts/` call `spawnSync`, `execFileSync` or `spawn` (issue #5350).

## What to build (`owns`)

- **`.github/workflows/ci.yml`**, **`vitest.config.ts`** and a small script under `scripts/`: make the PR unit job's selection include tests that run a changed script as a process. Either add the spawned scripts to `forceRerunTriggers` for their tests, or keep an explicit map `{ script: [tests] }` that the job adds to the `--changed` set (the issue names both options). Keep the full suite on main and the merge queue unchanged.
- **A unit test** that pins it: changing `scripts/e2e-server.mjs` selects `scripts/migrationGateCleanup.test.ts` (the issue's own example), and the selection still falls back to the full shard when the base is unreadable.
- **`docs/plans/CI-changed-script-tests.md`**: Status entry with the proof.

## Never

- Do not weaken the full-suite run on main or the merge queue, the required checks, or the deploy gate.
- Do not add a workflow-level path filter or change `classifyCiChange.mjs`'s docs-only rules.
- No application runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Acceptance

- Red-first test fails before the change and passes after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A PR that changes `scripts/e2e-server.mjs` alone selects and runs `scripts/migrationGateCleanup.test.ts` in the PR unit job (proven by a run or the selection output on the PR).
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Status

- CI-changed-script-tests: done — 28311fd3e — Claude Code · db76 — 2026-12-24 — PR #5444 merged as `28311fd3e`.
  - **Leg 1: an e2e-server-only change.** I replayed the merged CI step locally on a scratch commit that changed only `scripts/e2e-server.mjs`.
    - `--changed` alone found "No test files found".
    - The selector printed "Tests that run a changed script as a process: scripts/ciChangedScriptTests.test.ts scripts/migrationGateCleanup.test.ts", and both ran (80 passed).
  - **Leg 2: a real pull-request run.** PR #5451's unit job (run 51641931330, shard 1/3) printed "Tests that run a changed script as a process: scripts/migrationGateCleanup.test.ts" after `--changed`, and ran it in the same shard (61 passed).
    - PR #5451 changed server modules that the spawned e2e server loads, which is the documented "what the spawned script itself loads" rule.
    - Shards 2/3 and 3/3 ran the step and selected nothing.
  - **Issue.** #5350 is closed with this proof.
- CI-changed-script-tests: in review — Claude Code · db76 — 2026-12-24 — branch agent/queue/ci-changed-script-tests.
  - **What changed.**
    - `scripts/ciChangedScriptTests.mjs --base <commit>` lists the vitest test files that run a changed script as a process:
      - the test, or a helper module it imports, names a script under `scripts/` and starts a process (`spawnSync`, `execFileSync`, `spawn`, `exec`, `fork`, a worker; a shell script always counts);
      - the change can also sit in what that script itself imports or starts.
    - A test whose own import graph already holds the change is left out, so `--changed` never runs it twice.
    - A script named only in a comment, or by a module that starts no process, adds nothing.
    - An unreadable base exits non-zero.
    - The PR unit job's `--changed` branch in `.github/workflows/ci.yml` runs that list in the same shard after `--changed`, and a failed selection fails the step under `set -e`.
    - Unchanged: the full suite on main, the merge queue and an unreadable base; no path filter; `classifyCiChange.mjs`.
    - `scripts/ciMarkerSkip.test.ts` pins the one added vitest line, and is added to `owns`.
  - **Proof (#5329's own diff).**
    - In a worktree at `ff067867b` (PR #5329's merge), `node scripts/ciChangedScriptTests.mjs --base ff067867b^1` prints `scripts/migrationGateCleanup.test.ts` and nothing else.
    - That test then fails there exactly as main did (`[DB-2] deploy-owned tables drop after the primary push and before both migrations and drift reads`).
    - So that pull request's unit job would have gone red instead of green.
  - **Cost.** About 0.5 s for the selection.
    - Counts below leave out this task's own test, which names these scripts.
    - `scripts/e2e-server.mjs` selects 1 test (`scripts/migrationGateCleanup.test.ts`), `scripts/classify-api-changes.sh` 4, `scripts/nextTaskCore.mjs` 10 beyond `--changed`.
    - `scripts/next-task.mjs` selects 34, the picker tests that run the picker as a process. Before this, a picker change ran none of them.
    - `client/src/App.tsx` selects 0.
  - **Tests.** `scripts/ciChangedScriptTests.test.ts` has 19 tests: red first on the missing module, then 2 more red on comment-only mentions before the spawn gate. It passes with `scripts/ciMarkerSkip.test.ts`, and all 26 test files that read `ci.yml` pass (903 tests).
- CI-changed-script-tests: registered by CEO review (D-515 stand-in, uncovered bug issues focus; D-1225) on 24 Dec 2026 from issue #5350; `todo`.
