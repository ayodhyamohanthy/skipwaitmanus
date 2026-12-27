# PROCESS-pending-decision-gate: the D-PENDING landing refusal (`scripts/decision-id-check.mjs`) is unreachable — `scripts/scope-check.mjs` returns 0 before `idCheck()`, so a placeholder decision file still lands and turns main red

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-pending-decision-gate-20261227.md) · `agent/queue/pending-decision-gate` · no dependencies. Implementation needs a separate assignment.

**Human:** every agent and the owner depend on main CI green and the live release moving. A `D-PENDING` decision file that lands on main fails `scripts/decisionIdAssign.test.ts` (`origin/main carries no pending decision file`) on every main CI run until an assign pull request lands, so landings hold (D-324), the deploy gate waits for green CI, and every lane pays a fix-main round. The owner ruled on 26 Dec (PROCESS-decision-id-pending-block) that a landing pull request carrying a placeholder must be refused cheaply at the pull request. That refusal is implemented in `scripts/decision-id-check.mjs` and wired only through `scripts/scope-check.mjs`'s `idCheck()`, which the 20 Dec gate removal (`c24e87b28`) made unreachable: `main()` prints "scope-check: ownership enforcement was removed on 20 Dec 2026 (founder: speed, not gates). Passing." and returns 0 at line 143 before `idCheck()` at line 148.

## (1) Evidence (27 Dec 2026; main `2a83681e9`)

- **The refusal exists and is dead.** `scripts/decision-id-check.mjs:90-95` refuses a pull-request head carrying `docs/decisions/D-PENDING-*.md` (`pendingFilesOnHead`; added by PR #5738 / commit `7f64360bf`). Its only caller is `scripts/scope-check.mjs:129-130` (`idCheck()`), and `scripts/scope-check.mjs:139-151` returns 0 at line 143 before `const idCheckExit = await idCheck();` at lines 148-149. `reviewGate()` and `testIntegrity()` sit behind the same unreachable lines. `c24e87b28` (20 Dec) added the early return.
- **No other invocation.** A grep over `.github/workflows/` and `scripts/` finds no other call of `decision-id-check.mjs`/`runDecisionIdCheck`; `.github/workflows/ci.yml` step `Scope check (declared file ownership)` in the required `typecheck` (`check`) job runs `node scripts/scope-check.mjs --branch`, which prints the removal line and exits 0. `queue-decision-ids` runs `decisionIdCollision.mjs`, which only compares added `D-<id>.md` files and ignores `D-PENDING-*.md`.
- **D-PENDING files keep landing.** `git log origin/main --since=2026-12-26 --diff-filter=A -- 'docs/decisions/D-PENDING-*'` lists 13 added files in the last day, including `D-PENDING-start-smartrecruiters-preview.md` (`80c600661`), `D-PENDING-deploy-red-fallback-loud.md` (`185af1532`), `D-PENDING-refer-accept-ethics-target.md` (`f45d02701`), `D-PENDING-ceo-review-refer-accepted-actions-consent-band-20261227.md` (`cdd8fc97a`) and `D-PENDING-ceo-review-growth-perf-budget-unblock-20261227.md` (`a4d97c756`). Main carries `D-PENDING-ceo-review-agent-act-referral-calls-20261225.md` and `D-PENDING-ceo-review-growth-perf-budget-unblock-20261227.md` at this registration.
- **Main CI fails on the assertion.** Run 52065879415 (`80c600661`, 06:23Z): `scripts/decisionIdAssign.test.ts > origin/main carries no pending decision file` — `expected [ Array(1) ] to deeply equal []` (1 failed, 1810 passed). Run 52079148099 (`0926ba51c`, 08:52Z): the same assertion — `expected [ …(5) ] to deeply equal []` (1 failed, 1811 passed). Runs 52078722101 (`4bb731c8d`) and 52078715134 (`cb2966c5e`) failed the same way; the four newest completed main runs checked 27 Dec 2026 09:20Z all failed on it.
- **The 26 Dec tests cannot see it.** `scripts/decisionIdCheck.test.ts` tests the pure `decisionIdViolations`/`runDecisionIdCheck` on fixtures; nothing exercises the `scope-check.mjs` CLI. `docs/plans/PROCESS-decision-id-pending-block.md` states the check "runs from scope-check on pull requests only".
- **No coverage.** Board `docs/plans/assignments.json` (open and done rows) has no row for the unreachable `idCheck` wiring; open pull requests checked 27 Dec 2026 09:20Z (including #5927 assigning pending ids for red main, #5924, #5951, #5957) cover none of it. `PROCESS-decision-id-pending-block` and `PROCESS-decision-id-assign-at-land` are `done`.

## What to build (`owns`)

- **`scripts/scope-check.mjs`** — make `runDecisionIdCheck()` reachable on pull requests without re-enabling the ownership (`owns`) enforcement removed on 20 Dec (`c24e87b28`): run `idCheck()` (and keep `testIntegrity()` if its gate text is current) before the ownership pass-through return, or move the pass-through so it only skips `checkBranch()`. Keep the printed pass message and exit 0 on an all-clean branch.
- **`scripts/decisionIdCheck.test.ts`** (red first) — a process test on a fixture clone: a pull-request event (`GITHUB_EVENT_NAME=pull_request`, `GITHUB_EVENT_PATH` naming the head) whose branch adds `docs/decisions/D-PENDING-*.md` exits non-zero naming the file and `node scripts/decision-id-assign.mjs`; the same branch without a placeholder exits 0.
- **`.github/workflows/ci.yml`** (alternative only) — if the check is moved out of scope-check, add a step (e.g. in the required `typecheck` job or `queue-decision-ids`) that runs `node scripts/decision-id-check.mjs` for `pull_request` events; pin that step in the test. Do not restore the ownership, review or ten-gate.
- **`docs/plans/PROCESS-pending-decision-gate.md`**, **`docs/plans/tasks/1492-PROCESS-pending-decision-gate.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: re-enabling `owns` enforcement, the review gate or the ten-gate (20 Dec founder decision; D-370); changing `decision-id-assign.mjs` or `autoLand.mjs`; the `scripts/decisionIdAssign.test.ts` origin/main assertion (stays the backstop); weakening any test; any product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- Any lane: a pull request that adds a `docs/decisions/D-PENDING-*.md` fails the required `typecheck` check with the file named and `node scripts/decision-id-assign.mjs` in the message; running the assigner and pushing again is green.
- Non-landing contexts are unchanged: `runDecisionIdCheck()` returns 0 when `GITHUB_EVENT_NAME` is not `pull_request` (feature pushes, `merge_group`, main push, local run).
- A clean branch sees no new failure and no ownership/`owns` violation; CI time is unchanged.
- Rollback: revert the commit.

## Acceptance

- Red-first `scripts/decisionIdCheck.test.ts` fails on the current tree (a placeholder-carrying pull-request fixture exits 0) and passes after; `pnpm check` and focused vitest pass on the branch merged with latest main; required CI green on the exact head (D-082).
- On a throwaway pull request carrying only a `docs/decisions/D-PENDING-*.md` file the required `typecheck` check is red with the `decision-id-check:` message; after `node scripts/decision-id-assign.mjs` it is green (remove the throwaway pull request afterwards).

## Sources

- `scripts/scope-check.mjs:129-151`; `scripts/decision-id-check.mjs:32,90-95,139-177`; `scripts/decisionIdCheck.test.ts`; `.github/workflows/ci.yml:280-284`; commit `c24e87b28` (20 Dec gate removal); PR #5738 / commit `7f64360bf` (PROCESS-decision-id-pending-block); `docs/plans/PROCESS-decision-id-pending-block.md`; runs 52065879415 (`80c600661`), 52079148099 (`0926ba51c`), 52078722101 (`4bb731c8d`), 52078715134 (`cb2966c5e`).
- D-437, D-153, D-434, D-200, D-085, D-515, D-1275, D-1289, D-1302.

## Status

- PROCESS-pending-decision-gate: todo — registered by CEO review (27 Dec 2026); no build yet.
