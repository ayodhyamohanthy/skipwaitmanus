---
id: D-PENDING
date: 2026-12-27
status: active
affects: PROCESS-test-integrity-dead
---
**Register `PROCESS-test-integrity-dead`: GATE-test-integrity (`scripts/test-integrity.mjs`, D-212) never runs — `scripts/scope-check.mjs` returns 0 at the top since the 20 Dec gate removal (`c24e87b28`) before `testIntegrity()`, while the wrapper's own contract says the required `typecheck` job runs it on pull requests — so a pull request can delete, focus, skip or thin tests and stay green; make `testIntegrity()` reachable on pull requests without restoring the ownership gate (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, uncovered defect focus), D-212, D-370, D-1127, D-324, D-437, D-434, D-153 and D-200. Register [PROCESS-test-integrity-dead](../plans/PROCESS-test-integrity-dead.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `c7fba6315`)

- **The gate's contract says it runs in the required job.** `scripts/test-integrity.mjs` header: "GATE-test-integrity (docs/plans/GATE-delivery.md, D-212): fail a pull request that deletes, focuses, skips or thins tests... It runs from scripts/scope-check.mjs, so the required typecheck job runs it, and only for a pull request". The rules are in `scripts/testIntegrityCore.mjs` (deleted/renamed test files, new `.only`/`.skip`/`.todo`, fewer assertion lines, pinned login and money assertions). The wrapper was added by `c64258f0f` (30 Oct) and the `GATE-test-integrity` row is `done`.
- **The call is unreachable.** `scripts/scope-check.mjs:139-151`: `main()` prints "scope-check: ownership enforcement was removed on 20 Dec 2026 (founder: speed, not gates). Passing." and returns 0 at line 143; `const testIntegrityExit = await testIntegrity(); if (testIntegrityExit !== 0) return testIntegrityExit;` at lines 150-151 is dead code, as are `idCheck()` (148-149) and `reviewGate()` (146-147). The early return and its comment ("Ownership enforcement is removed from the merge path") came from `c24e87b28` (20 Dec, "Remove the queue row, ownership, ten-gate and deploy-throttle gates from the merge path") — its title names those four gates and not test integrity.
- **No other invocation.** A grep over `.github/workflows/` and `scripts/` finds `test-integrity.mjs` referenced only by `scripts/scope-check.mjs` (lines 134-136, 150-151) and its own test (`scripts/testIntegrity.test.ts`). `.github/workflows/ci.yml` step `Scope check (declared file ownership)` in the required `typecheck` (`check`) job runs `node scripts/scope-check.mjs --branch`, which exits 0 on the removal line, so `runTestIntegrity()` never runs on any pull request.
- **The rule is still binding.** AGENTS.md standing rule 5: "never weaken tests or bypass protection"; `docs/DELEGATION.md` §7.8: "Never weaken, skip or delete a test to get green"; D-1127 (22 Dec, "What stays"): the required checks are "unchanged and not to be weakened". Since 20 Dec, nothing in pull-request CI has enforced `testIntegrityCore`'s five rules.
- **The sibling dead calls are accounted for or obsolete.** `reviewGate()` was retired by D-370 (no review dependency); `idCheck()`'s D-PENDING refusal was superseded on 27 Dec by the owner's converge workflow `PROCESS-decision-id-assign-converge` (`.github/workflows/decision-id-assign.yml`, `f0391cde6`). `testIntegrity()` was not named by the 20 Dec sweep and has no replacement.
- **No coverage.** Board `docs/plans/assignments.json` checked 27 Dec 2026 has only the done `GATE-test-integrity` row; open pull requests checked 27 Dec 2026 (titles and branches for `test-integrity|scope-check|idCheck`) include none for it; no decision file names the dead `testIntegrity()` call.

## (2) Ruling

Register Tier 2 row `PROCESS-test-integrity-dead` (lane `test-integrity-dead`, branch `agent/queue/test-integrity-dead`, packet `docs/plans/PROCESS-test-integrity-dead.md`, task row `docs/plans/tasks/1495-PROCESS-test-integrity-dead.json`, `syncedTo: D-1326`, `dependsOn: []`, owns `scripts/scope-check.mjs`, `scripts/test-integrity.mjs`, `scripts/testIntegrityCore.mjs`, `scripts/testIntegrity.test.ts`, `.github/workflows/ci.yml`, the packet, its task row file and `docs/plans/assignments.json`):

- **Run `testIntegrity()` before the ownership pass-through.** In `scripts/scope-check.mjs` `main()`, call `testIntegrity()` before the pass-through return (keeping the ownership `owns` enforcement dead — the 20 Dec founder decision removed that gate, `c24e87b28`), or move the pass-through so it only skips `checkBranch()`. Keep the printed removal line and exit 0 on a clean branch. Do not restore the ownership gate, the review gate (D-370) or the ten-gate.
- **Red-first test that would have caught it.** A process test in `scripts/testIntegrity.test.ts` on a fixture clone: a pull-request event (`GITHUB_EVENT_NAME=pull_request`, `GITHUB_EVENT_PATH` naming the head and the PR body) whose branch deletes a test file or removes an assertion line, run through the `scope-check.mjs --branch` CLI, exits non-zero with the test-integrity message; a clean branch exits 0. If a dedicated CI step is chosen instead, pin the workflow step/command in the same test.
- **Scope boundary.** Not in scope: re-enabling `owns` enforcement, the review gate or the ten-gate (20 Dec founder decision; D-370); changing `test-integrity.mjs`'s five rules; the 27 Dec `decision-id-assign-converge` workflow; weakening any test; product/runtime behaviour.
- **Acceptance.** Red-first test fails on the current tree and passes after; `pnpm check` and focused vitest pass on the branch merged with latest main; required CI green on the exact head; on a throwaway pull request that deletes an assertion line the required `typecheck` check is red with the `test-integrity:` message and green with the test restored (throwaway removed afterwards).

## (3) Why 7/10, and the case against

The gate that implements "tests can be added, not quietly removed" has not run on a pull request since 20 Dec because the gate-removal sweep short-circuited `scope-check.mjs` before it, while the wrapper, its rules row (`GATE-test-integrity`, done) and its header all still say the required typecheck job runs it. The fix is a few lines in one script plus a process test, inside the existing required check, with no added waits.

**Strongest counterargument:** the owner's 20 Dec instruction was "speed, not gates" and the sweep meant to remove merge-path gates broadly; restoring any of the calls in `scope-check.mjs` could be read as undoing that instruction, and the check adds a CI gate that can fail a pull request. Answer: the sweep named four gates (queue row, ownership, ten-gate, deploy-throttle) and did not name test integrity; D-1127 (22 Dec) keeps the required checks "unchanged and not to be weakened", and "never weaken, skip or delete a test to get green" is a standing rule; this adds no person-approval, no wait and no new required check — it only makes the existing required `typecheck` job run a check it already documents. Rated 7 not 8 because the owner may prefer the simpler cleanup (remove the unreachable calls and the stale claims) instead of restoring the gate; the build is small either way.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report rewritten; no block lifted; no gate weakened.

Affects tasks: PROCESS-test-integrity-dead
