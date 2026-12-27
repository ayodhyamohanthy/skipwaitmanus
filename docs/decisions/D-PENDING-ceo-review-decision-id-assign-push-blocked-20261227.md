---
id: D-PENDING
date: 2026-12-27
status: active
affects: PROCESS-decision-id-assign-push-blocked
---
**Register `PROCESS-decision-id-assign-push-blocked`: the owner's scheduled `Decision id assign` workflow (`PROCESS-decision-id-assign-converge`, `.github/workflows/decision-id-assign.yml`, commit `f0391cde6`) cannot push to main — its `git push origin HEAD:main` is rejected with GH013 `Required status check "typecheck" is expected` — so the converge path assigns nothing, D-PENDING decision files stay on main and main CI keeps failing `scripts/decisionIdAssign.test.ts`, holding every landing and deploy until a manual assign PR; make the converge path land through a pull request (auto-merge on green required CI) instead of a direct push (changeable; rated 8/10).**

CEO review under D-085, D-515 (stand-in, uncovered defect focus), D-1275, D-1289, D-1324 (owner converge direction), D-324, D-212, D-437, D-434, D-153 and D-200. Register [PROCESS-decision-id-assign-push-blocked](../plans/PROCESS-decision-id-assign-push-blocked.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `705bbde57`)

- **The owner's converge workflow exists.** `.github/workflows/decision-id-assign.yml` (added by commit `f0391cde6`, 27 Dec; comment "PROCESS-decision-id-assign-converge (owner, 27 Dec 2026) ... This converges instead of gating ... A quarter of an hour is the worst case for a placeholder's life on main") runs every 15 minutes and on `workflow_dispatch`: it runs `node scripts/decision-id-assign.mjs --base origin/main`, and when something changed, commits and runs `git push origin HEAD:main`.
- **Its push to main is refused.** Run 52097180476 (`workflow_dispatch`, created 27 Dec 10:48:10Z, concluded failure): `remote: error: GH013: Repository rule violations found for refs/heads/main`, `remote: - Required status check "typecheck" is expected.`, `! [remote rejected] HEAD -> main (push declined due to repository rule violations)`, `error: failed to push some refs to 'https://github.com/ayodhyamohanthy/skipwaitmanus'`, `##[error]Process completed with exit code 1`. AGENTS.md (Dec 23 branch protection): "main requires the `typecheck` status check. Pull requests are not required and bypass is off. A direct push of a commit whose head has not passed that check is refused by GitHub".
- **D-PENDING files therefore stay on main.** At 13:55Z main carried `docs/decisions/D-PENDING-ceo-review-test-integrity-dead-20261227.md` (from merged PR #6009, 12:35Z) and `docs/decisions/D-PENDING-company-seo-503-sentence.md`. Main CI failed `scripts/decisionIdAssign.test.ts > origin/main carries no pending decision file` (run 52109410951 on `1244eb5c8`, 12:35Z; run 52110402739 on `33515b00b`, 12:44Z), and a manual fix-main PR #6042 (`agent/queue/fix-main-6bd08c1c`) is assigning D-1334/D-1335 by hand — the recurring cost the scheduled job was added to remove.
- **No scheduled run is listed either.** `gh run list --workflow decision-id-assign.yml` shows only two runs, both `workflow_dispatch` (52090508024 success 09:49:25Z, 52097180476 failure 10:48:10Z); the cron `*/15 * * * *` has produced no run listed in the hours since the workflow landed on main (the success ran when nothing changed, so it did not exercise the push).
- **No row or open PR covers it.** Rows `docs/plans/rows/` on main `705bbde57` have no row for the workflow or the blocked push; open PRs checked 27 Dec 13:50Z show only #6042 (manual assignment of the two pending files).
- **The sibling id-check refusal is not the cause.** `scripts/scope-check.mjs`'s `idCheck()` is dead code since 20 Dec, and the owner chose converge over that gate on 27 Dec; the converge path itself does not run.

## (2) Ruling

Register Tier 2 row `PROCESS-decision-id-assign-push-blocked` (lane `decision-id-assign-push-blocked`, branch `agent/queue/decision-id-assign-push-blocked`, packet `docs/plans/PROCESS-decision-id-assign-push-blocked.md`, task row `docs/plans/tasks/1496-PROCESS-decision-id-assign-push-blocked.json`, `syncedTo: D-1336`, `dependsOn: []`, owns `.github/workflows/decision-id-assign.yml`, `scripts/decision-id-assign.mjs`, `scripts/decisionIdAssign.test.ts`, the packet, its task row file and its row file under `docs/plans/rows/`):

- **Land the assignment through a pull request.** When `node scripts/decision-id-assign.mjs --base origin/main` changes files, open or update a pull request from a stable work branch to `main` (the existing protected path with auto-merge on green required CI, D-082/D-370), instead of `git push origin HEAD:main`. Keep the `workflow_dispatch` trigger and the 15-minute schedule; keep the no-change fast path that pushes nothing; never request a bypass or weaken the `typecheck` rule.
- **Red-first verification.** A workflow/script test that fails today: the converge step must not push straight to `main` (assert the workflow uses the pull-request path, not `git push ... HEAD:main`), and a live `workflow_dispatch` run on main with a pending file must end in a merged id-assignment commit on main and a clean `scripts/decisionIdAssign.test.ts` on the next main CI run.
- **Scope boundary.** Not in scope: changing `typecheck` or branch protection; re-enabling `scope-check`'s dead `idCheck()` or ownership gate; `decision-id-assign.mjs`'s allocation rules; any product/runtime change.
- **Acceptance.** A dispatched run while a D-PENDING file exists lands the assigned id on `main` by pull request with `scripts/decisionIdAssign.test.ts` green on the resulting main commit; a run with nothing pending changes nothing; a scheduled run appears and does the same; focused tests and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).

## (3) Why 8/10, and the case against

The owner put a scheduled converge job on main this morning explicitly to end the D-PENDING red-main cycle; hours later main is red from two D-PENDING files because the workflow's direct push is refused by the `typecheck` status-check rule — the job reports failure and cannot converge. The fix is to use the existing pull-request path (open/update a PR, auto-merge on green CI) inside the same workflow.

**Strongest counterargument:** opening a PR for an id assignment adds a CI wait to the 15-minute converge, so a placeholder can live longer than the "quarter of an hour" the owner named, and the branch could collide with other changes to `docs/decisions`. Answer: a PR still removes the indefinite red state (the step is automated, no manual fix-main cycle) and the alternative — a required status on a bot commit pushed directly — needs a ruleset change the owner has not asked for. Rated 8 not 9 because the real convergence latency depends on the CI queue and the owner may prefer to allow the workflow to bypass or to fold assignment into the landing path instead.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report rewritten; no block lifted; no gate weakened.

Affects tasks: PROCESS-decision-id-assign-push-blocked
