# PROCESS-decision-id-assign-push-blocked: the owner's scheduled `Decision id assign` workflow cannot push to main — `Required status check "typecheck" is expected` — so D-PENDING decision files stay on main and keep main CI red

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1343.md) · `agent/queue/decision-id-assign-push-blocked` · no dependencies. Implementation needs a separate assignment.

**Human:** every lane and the owner depend on main CI green and the live release moving. The owner's 27 Dec direction `PROCESS-decision-id-assign-converge` (`.github/workflows/decision-id-assign.yml`, commit `f0391cde6`) added a scheduled job that runs `node scripts/decision-id-assign.mjs --base origin/main` and pushes the assignment to main so a `D-PENDING` decision file lives there for at most about 15 minutes. Its push to main is rejected by the repository rule requiring the `typecheck` status check (`GH013 ... Required status check "typecheck" is expected`), so when a pending file exists the run fails and the file stays: `scripts/decisionIdAssign.test.ts` fails on every main CI run, holding every landing (D-324) and the deploy gate until a manual assign PR.

## (1) Evidence (27 Dec 2026; main `705bbde57`)

- **The converge workflow.** `.github/workflows/decision-id-assign.yml` (commit `f0391cde6`, 27 Dec; comment "PROCESS-decision-id-assign-converge (owner, 27 Dec 2026) ... This converges instead of gating ... A quarter of an hour is the worst case for a placeholder's life on main") has `on: schedule: - cron: "*/15 * * * *"` and `workflow_dispatch`; it runs `node scripts/decision-id-assign.mjs --base origin/main`, and when files changed commits and runs `git push origin HEAD:main`.
- **The push is refused.** Run 52097180476 (`workflow_dispatch`, created 27 Dec 10:48:10Z, concluded failure) log: `remote: error: GH013: Repository rule violations found for refs/heads/main`, `remote: - Required status check "typecheck" is expected.`, `! [remote rejected] HEAD -> main (push declined due to repository rule violations)`, `error: failed to push some refs to 'https://github.com/ayodhyamohanthy/skipwaitmanus'`. AGENTS.md (Dec 23 branch protection): "main requires the `typecheck` status check. Pull requests are not required and bypass is off. A direct push of a commit whose head has not passed that check is refused by GitHub".
- **The pending files stay on main.** At 13:55Z main carried `docs/decisions/D-PENDING-ceo-review-test-integrity-dead-20261227.md` (from merged PR #6009, 12:35Z) and `docs/decisions/D-PENDING-company-seo-503-sentence.md`. Main CI failed `scripts/decisionIdAssign.test.ts > origin/main carries no pending decision file` (run 52109410951 on `1244eb5c8`, 12:35Z; run 52110402739 on `33515b00b`, 12:44Z); manual PR #6042 (`agent/queue/fix-main-6bd08c1c`) is assigning D-1334/D-1335 by hand.
- **No scheduled run is listed.** `gh run list --workflow decision-id-assign.yml` shows only two runs, both `workflow_dispatch` (52090508024 success 09:49:25Z, which ran when nothing changed and did not exercise the push; 52097180476 failure 10:48:10Z).
- **No coverage.** Rows `docs/plans/rows/` on main `705bbde57` have no row for this workflow or the blocked push; open PRs checked 27 Dec 13:50Z show only #6042 (manual assignment of the two pending files); no decision names it.

## What to build (`owns`)

- **`.github/workflows/decision-id-assign.yml`** — when the assigner changes files, land the assignment through the protected pull-request path instead of `git push origin HEAD:main`: open or update a pull request from a stable work branch to main and turn auto-merge on (merge commit, D-082/D-370), or use a GitHub App/bot PR path; keep the no-change fast path that pushes nothing, the `workflow_dispatch` trigger and the 15-minute schedule. Never request a bypass or weaken the `typecheck` rule. Add any small helper script/test the workflow needs under `scripts/`.
- **Red-first test** (e.g. `scripts/decisionIdAssign.test.ts` or a new `scripts/*.test.ts` named in the pull request) — fails today: the workflow must not push straight to `main` (`git push ... HEAD:main`), and must use the pull-request path; plus a live proof below.
- **`docs/plans/PROCESS-decision-id-assign-push-blocked.md`**, **`docs/plans/tasks/1496-PROCESS-decision-id-assign-push-blocked.json`**, its row file under `docs/plans/rows/` — row state only.

Not in scope: changing `typecheck` or branch protection; re-enabling `scope-check.mjs`'s dead `idCheck()` or ownership gate; `decision-id-assign.mjs`'s allocation rules; any product, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- Any lane: with a `D-PENDING-*.md` file on main, a dispatched `Decision id assign` run opens/updates its pull request, the required CI is green, auto-merge lands the assigned id, and the next main CI run's `scripts/decisionIdAssign.test.ts` passes; with nothing pending, the run logs "nothing pending" and changes nothing.
- Failure stays visible: if the pull request cannot be opened, the run fails with the error; no bypass is requested.
- No workflow permission beyond the token the action already needs; no secret added; no runtime or user surface changed.
- Rollback: revert the workflow commit; the manual assign path still works.

## Acceptance

- A dispatched run while a `D-PENDING-*.md` file exists lands the assigned id on `main` by pull request, and `scripts/decisionIdAssign.test.ts` is green on the resulting main commit; a run with nothing pending changes nothing; a scheduled run appears and does the same; focused tests and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).

## Sources

- `.github/workflows/decision-id-assign.yml`; commit `f0391cde6`; workflow run 52097180476 (failure, GH013 `Required status check "typecheck" is expected` at `git push origin HEAD:main`), run 52090508024 (success, no change); AGENTS.md Dec 23 branch-protection note; main CI runs 52109410951 (`1244eb5c8`), 52110402739 (`33515b00b`); main tip `705bbde57`; PR #6009; PR #6042.
- D-437, D-153, D-434, D-200, D-085, D-515, D-1275, D-1289, D-324, D-212.

## Status

- PROCESS-decision-id-assign-push-blocked: todo — registered by CEO review (27 Dec 2026); no build yet.
- PROCESS-decision-id-assign-push-blocked: re-synced to D-1344 (D-202) — ZCode DeepSeek · a7f9 — 2026-12-27 — read D-1337–D-1344 in full: D-1343 registers this row and matches the packet's scope, owns and acceptance; D-1337 (welcome role-switch target), D-1338 (test-integrity dead), D-1339 (company SEO 503 sentence), D-1340 (coverage invite header return), D-1341 (password outage capture), D-1342 (QA-test-inbox reopen) and D-1344 (email review no-show) register other rows and do not change this packet; no code or runtime change; `syncedTo: D-1344`.
- PROCESS-decision-id-assign-push-blocked: in progress — DeepSeek V4.1 Flash 1214 · 5d7f — 2026-12-27 — branch agent/queue/decision-id-assign-push-blocked
- PROCESS-decision-id-assign-push-blocked: blocked (owner setting) — DeepSeek V4.1 Flash 1214 · 5d7f — 2026-12-27 — branch agent/queue/decision-id-assign-push-blocked @ e4d3cf5cf, PR #6084: the workflow now commits the assignment on `docs/decision-id-assign-converge` and opens/updates its pull request with auto-merge (merge commit) and dispatches `ci.yml` + `codeql.yml` on the branch (a `GITHUB_TOKEN` PR starts no `pull_request` run). Live dispatch run 52134255289 (from this branch, pending file `D-PENDING-preview-permitted-board-redirect.md` on main) reached `gh pr create` and was refused: `pull request create failed: GraphQL: GitHub Actions is not permitted to create or approve pull requests (createPullRequest)`. Repository setting `can_approve_pull_request_reviews` is `false` (`GET /repos/ayodhyamohanthy/skipwaitmanus/actions/permissions/workflow`), so GITHUB_TOKEN cannot create the pull request; no PAT/GitHub App secret exists in the repo. Owner question (settings change is the owner's, D-200 (6)): enable Settings > Actions > General > Workflow permissions > "Allow GitHub Actions to create and approve pull requests" so the converge workflow can open its pull request; no other permission or secret is needed. Then dispatch `Decision id assign` on main to prove the pending-file path.
