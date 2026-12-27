# PROCESS-test-integrity-dead: GATE-test-integrity (`scripts/test-integrity.mjs`, D-212) never runs — `scripts/scope-check.mjs` returns 0 before `testIntegrity()`, so a pull request can delete, focus, skip or thin tests and stay green

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-test-integrity-dead-20261227.md) · `agent/queue/test-integrity-dead` · no dependencies. Implementation needs a separate assignment.

**Human:** every user, the owner and every lane rely on the suite that ships: the standing rule is "tests can be added, not quietly removed" (`AGENTS.md` "never weaken tests", `docs/DELEGATION.md` §7.8 "never weaken, skip or delete a test to get green", D-1127 keeping the required checks "unchanged and not to be weakened"). The gate that enforces that rule — `scripts/test-integrity.mjs` (GATE-test-integrity, D-212) — has not run on a pull request since 20 Dec: `scripts/scope-check.mjs` `main()` prints "scope-check: ownership enforcement was removed on 20 Dec 2026 (founder: speed, not gates). Passing." and returns 0 before `testIntegrity()`, while the gate's own header says the required `typecheck` job runs it.

## (1) Evidence (27 Dec 2026; main `c7fba6315`)

- `scripts/test-integrity.mjs` header: "GATE-test-integrity (docs/plans/GATE-delivery.md, D-212): fail a pull request that deletes, focuses, skips or thins tests... It runs from scripts/scope-check.mjs, so the required typecheck job runs it, and only for a pull request". The rules are `scripts/testIntegrityCore.mjs` (deleted or renamed test files, new `.only`/`.skip`/`.todo`, fewer assertion lines, pinned login and money assertions). The wrapper was added by `c64258f0f` (30 Oct); the `GATE-test-integrity` row is `done`.
- `scripts/scope-check.mjs:139-151`: `main()` returns 0 at line 143; `const testIntegrityExit = await testIntegrity(); if (testIntegrityExit !== 0) return testIntegrityExit;` (lines 150-151) is unreachable, as are `idCheck()` (148-149) and `reviewGate()` (146-147). The early return came from `c24e87b28` (20 Dec, "Remove the queue row, ownership, ten-gate and deploy-throttle gates from the merge path"); its title names those four gates and not test integrity, and its scope-check comment says only "Ownership enforcement is removed from the merge path".
- No other invocation: a grep over `.github/workflows/` and `scripts/` finds `test-integrity.mjs` referenced only by `scripts/scope-check.mjs` (134-136, 150-151) and its own test `scripts/testIntegrity.test.ts`. `.github/workflows/ci.yml` step `Scope check (declared file ownership)` in the required `typecheck` (`check`) job runs `node scripts/scope-check.mjs --branch`, which exits 0 on the removal line.
- The sibling calls are accounted for or obsolete: `reviewGate()` was retired by D-370 (no review dependency); `idCheck()`'s D-PENDING refusal was superseded on 27 Dec by the owner's converge workflow `PROCESS-decision-id-assign-converge` (`.github/workflows/decision-id-assign.yml`, `f0391cde6`). `testIntegrity()` was not named by the 20 Dec sweep and has no replacement.
- No coverage: board `docs/plans/assignments.json` checked 27 Dec 2026 has only the done `GATE-test-integrity` row; open pull requests checked 27 Dec 2026 (titles and branches for `test-integrity|scope-check|idCheck`) include none for it; no decision file names the dead `testIntegrity()` call.

## What to build (`owns`)

- **`scripts/scope-check.mjs`** — make `runTestIntegrity()` reachable on pull requests without re-enabling the ownership (`owns`) enforcement removed on 20 Dec (`c24e87b28`): call `testIntegrity()` before the ownership pass-through return, or move the pass-through so it only skips `checkBranch()`. Keep the printed removal line and exit 0 on a clean branch. Do not restore the ownership gate, the review gate (D-370) or the ten-gate.
- **`scripts/testIntegrity.test.ts`** (red first) — a process test on a fixture clone: a pull-request event (`GITHUB_EVENT_NAME=pull_request`, `GITHUB_EVENT_PATH` naming the head and the PR body) whose branch deletes a test file or removes an assertion line, run through the `scope-check.mjs --branch` CLI, exits non-zero with the test-integrity message; a clean branch exits 0.
- **`.github/workflows/ci.yml`** (alternative only) — if the check is moved out of scope-check, add a step (e.g. in the required `typecheck` job) that runs `node scripts/test-integrity.mjs` for `pull_request` events; pin that step in the same test. Do not restore the ownership, review or ten-gate.
- **`docs/plans/PROCESS-test-integrity-dead.md`**, **`docs/plans/tasks/1495-PROCESS-test-integrity-dead.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: re-enabling `owns` enforcement, the review gate or the ten-gate (20 Dec founder decision; D-370); changing `test-integrity.mjs`'s five rules; the 27 Dec `decision-id-assign-converge` workflow; weakening any test; any product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- Any lane: a pull request that deletes a test file, adds `.only`/`.skip`/`.todo`, removes assertion lines or edits a pinned login/money test without the recorded exception fails the required `typecheck` check with the test-integrity message; the same branch with the change fixed is green.
- Branch-type coverage: `scripts/test-integrity.mjs` passes immediately for non-`pull_request` events (push, `merge_group`, local run); a clean pull request sees no new failure; CI time is unchanged.
- No ownership/`owns` violation is enforced; no new required check is added (the call sits in the existing required `typecheck` job).
- Rollback: revert the commit.

## Acceptance

- Red-first `scripts/testIntegrity.test.ts` fails on the current tree (a placeholder-free fixture that deletes an assertion line through the `scope-check.mjs` CLI exits 0) and passes after; `pnpm check` and focused vitest pass on the branch merged with latest main; required CI green on the exact head (D-082).
- On a throwaway pull request whose branch deletes an assertion line the required `typecheck` check is red with the `test-integrity:` message; with the test restored it is green (remove the throwaway pull request afterwards).

## Sources

- `scripts/test-integrity.mjs:1-15`; `scripts/testIntegrityCore.mjs:1-30`; `scripts/testIntegrity.test.ts`; `scripts/scope-check.mjs:129-151`; `.github/workflows/ci.yml:280-284`; commit `c24e87b28` (20 Dec gate sweep); commit `c64258f0f` (30 Oct, GATE-test-integrity); `.github/workflows/decision-id-assign.yml` / `f0391cde6` (PROCESS-decision-id-assign-converge; the D-PENDING path superseded on 27 Dec).
- D-212, D-370, D-1127, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PROCESS-test-integrity-dead: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dc26 — 2026-12-27 — branch agent/queue/test-integrity-dead
- PROCESS-test-integrity-dead: done — c212177d3 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dc26 — 2026-12-27 — GATE-test-integrity runs again from the required typecheck job's scope-check CLI: scripts/scope-check.mjs calls testIntegrity() before the 20 Dec ownership pass-through (it returns 0 at once unless GITHUB_EVENT_NAME is pull_request); the red-first scripts/testIntegrity.test.ts CLI tests failed on the old tree (a pull request that removes an assertion line or deletes a test file through `scope-check.mjs --branch` exited 0) and pass after, with a clean branch passing; focused testIntegrity.test.ts + scopeCheck.test.ts 45 passed / 9 skipped; pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; full local vitest 33,656 passed / 70 skipped / 7 failed (4 scripts process tests host-env/main-state; 3 server files pass alone 41/41); required CI on the exact head and the throwaway-PR red/green proof follow the pull request; no schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
