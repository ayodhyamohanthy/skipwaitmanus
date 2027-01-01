# P0-deploy-api-workflow-assert: every Deploy API run fails at Assert API workflow selection because the assertion still requires a `workflow_run` trigger that commit `342e6ba75` removed (D-509, D-212, D-082)

| Field | Value |
|---|---|
| Task / tier | `P0-deploy-api-workflow-assert` / Tier 2 |
| Lane / branch | `p0-deploy-api-workflow-assert` / `agent/queue/p0-deploy-api-workflow-assert` |
| Depends on | none |
| Tracked issue | incident #4093 (Deploy failed: Deploy API (Cloudflare Containers)); #4081 (Deploy failed: Deploy Web) stays open until the API converges |
| Checked | main `a8147264c` (evidence 2026-12-20/21), D-932 |

## Why

Commit `342e6ba75` (20 Dec 2026, 22:37 IST, "fix(deploy): the deploy accepts a dispatch, it no longer starts on CI
completing") removed the `workflow_run:` trigger from `.github/workflows/deploy-api.yml` so every automatic deploy
comes from `deploy-api-catch-up.yml` and `deploy-reconcile.yml` through `scripts/deployDispatchGuard.mjs`. The
workflow now has only `workflow_dispatch:` (`.github/workflows/deploy-api.yml:24`), and
`scripts/deployApiCatchUp.test.ts:226` already pins `expect(API).not.toMatch(/^ {2}workflow_run:/m)`.

`scripts/assert-api-workflow-selection.sh:8` was not updated: it still runs `grep -q 'workflow_run:' "$workflow"`,
which now fails on every run. The `deploy` job runs it at `.github/workflows/deploy-api.yml:327-329`
(`Assert API workflow selection`, `if: steps.changes.outputs.classification != 'skip'`), so every Deploy API run
that reaches the deploy job fails there and ships nothing.

Evidence, 20 Dec 2026:

- Deploy API run `50664884131` (head `fb754c6be6f20009d29044498b80fb447f4ad664`, dispatched 18:41Z): jobs
  `resolve-target`, `release-gate`, `reviewer-reset-preflight`, `source-retirement` and `migrate-db` all succeeded;
  `deploy` failed at 18:51:00Z on `Assert API workflow selection` (`bash scripts/assert-api-workflow-selection.sh`
  exit 1) with no further step run.
- Incident #4093 "Deploy failed: Deploy API (Cloudflare Containers)" opened; incident #4081 "Deploy failed: Deploy
  Web (Cloudflare Pages)" remains open because Deploy Web waits for the live API to converge.
- Live API `GET https://skipwait.me/api/health` answers `commitSha` `d218554fa089599a925f633d4703ebc7386cd1ac`
  while main is `a8147264c`; live web `1210a3618fac3205cb3cdf3cb1247807515f3dec`.
- Local reproduction on `origin/main` `a8147264c`: copying `scripts/assert-api-workflow-selection.sh`,
  `.github/workflows/deploy-api.yml` and `scripts/classify-api-changes.sh` into a scratch tree and running
  `bash -x scripts/assert-api-workflow-selection.sh` stops at line 8 (`grep -q 'workflow_run:' "$workflow"`,
  exit 1); the workflow has no `^  workflow_run:` and no `^  push:` trigger, only `^  workflow_dispatch:`.
- The live release is red on light 4 (Deploy API red) and light 7 (two open incidents), which holds every landing
  except a registered incident/release fix and documentation-only pull requests (D-212, D-520 (5)).

## What to build (`owns`)

- **`scripts/assert-api-workflow-selection.sh`**: assert the current dispatch-only trigger shape instead of the
  removed `workflow_run` trigger:
  - keep `grep -q 'workflow_dispatch:' "$workflow"` and `! grep -q '^  push:' "$workflow"`;
  - replace `grep -q 'workflow_run:' "$workflow"` with `! grep -q '^  workflow_run:' "$workflow"` (the
    DEPLOY-one-dispatch-guard rule: Deploy API is never started by CI completing on its own; the catch-up and
    reconciliation workflows own that trigger) and update the comment above it to name `342e6ba75` and the
    one-dispatch guard;
  - keep every other assertion unchanged: `scripts/classify-api-changes.sh` present in the workflow and covering
    `server/`, `shared/` and `wrangler.jsonc`; `Verify active Cloudflare container release` present and before
    `Update deployed runtime marker`; the verify step's `classification == 'runtime'` condition and no `if:.*false`.
- **`scripts/deployApiCatchUp.test.ts`**: add a red-first test that runs `bash scripts/assert-api-workflow-selection.sh`
  against the repository and expects exit 0 (it fails on main `a8147264c` at line 8 and passes after the fix), and
  keep the existing trigger pins (`API` has `workflow_dispatch:` and no `push:` or `workflow_run:`; catch-up and
  reconcile keep their `workflow_run` on CI completed on main) unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No application runtime, schema, migration, switch, environment key, dependency,
provider call, price, money, login, identity, privacy or legal-text change. The dead
`github.event_name == 'workflow_run'` branches left in `.github/workflows/deploy-api.yml` by `342e6ba75` are
harmless and stay out of this P0 fix; cleaning them is a follow-up if a row is registered for it.

## 10/10 precheck (D-437)

- **Any operator and any deploy path**: the assertion passes on main and the next Deploy API run reaches the
  deploy step; the catch-up and reconciliation triggers stay pinned.
- **Truth:** the assertion checks the workflow's actual trigger shape (manual dispatch only, no push, no
  CI-completion trigger) and the classifier and verify-step rules it already checked.
- **Failures stay honest:** a future re-addition of a `push:` or `workflow_run:` trigger to `deploy-api.yml` fails
  the assertion loudly, exactly as before.
- **Money and consent:** no price, plan, payment, login, identity, privacy or legal change.

## Acceptance

- Red-first test in `scripts/deployApiCatchUp.test.ts` fails on main `a8147264c` (the assertion script exits 1 at
  line 8) and passes after the fix; `bash scripts/assert-api-workflow-selection.sh` exits 0 on the branch merged
  with current main; `scripts/deployApiCatchUp.test.ts`, `scripts/deployReconcile.test.ts`,
  `scripts/deployWebCatchUp.test.ts` and `scripts/releaseSmoke.test.ts` stay green.
- `pnpm check` and `node scripts/check-deploy-triggers.mjs` pass on the branch merged with current main.
- Required CI green on the exact head; the fix lands as the registered incident/release fix for #4093 (D-520 (5));
  after deploy, the next Deploy API run passes `Assert API workflow selection`, the live API converges on the
  current main commit, incident #4093 closes and the Deploy Web catch-up closes #4081.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text
  change.

## Sources

- Deploy API run `50664884131` (head `fb754c6be6f20009d29044498b80fb447f4ad664`, 2026-12-20T18:41:12Z; `deploy`
  job failed at `Assert API workflow selection`, 18:51:00Z); incidents #4093 and #4081; live
  `GET https://skipwait.me/api/health` (`d218554fa089599a925f633d4703ebc7386cd1ac`); live web
  `1210a3618fac3205cb3cdf3cb1247807515f3dec`; main `a8147264c`.
- `scripts/assert-api-workflow-selection.sh:4-10`; `.github/workflows/deploy-api.yml:24,327-329`;
  `scripts/deployApiCatchUp.test.ts:216-232`; commit `342e6ba75`; `scripts/classify-api-changes.sh:26`.
- D-509, D-212, D-520 (5), D-082, D-370, D-200, D-085.

## Status

- P0-deploy-api-workflow-assert: done — 9443ef7fa — verified 22 Dec 2026 (D-986 verification re-sync, DeepSeek V4.1 Flash · ca8f): PR #4097 from the row's own branch `agent/queue/p0-deploy-api-workflow-assert` merged as `9443ef7fa` (2026-12-20T19:20:24Z). On main `ccdb3bd8d`: `bash scripts/assert-api-workflow-selection.sh` exits 0 (asserts `workflow_dispatch:`, no `^  workflow_run:` and no `^  push:`); `scripts/deployApiCatchUp.test.ts`, `scripts/deployReconcile.test.ts`, `scripts/deployWebCatchUp.test.ts` and `scripts/releaseSmoke.test.ts` pass (177 tests); `node scripts/check-deploy-triggers.mjs` passes; Deploy API run 51018776729 (head `1c273d192`) succeeded with the `Assert API workflow selection` step in the deploy job; the live API (`GET https://skipwait.me/api/health`) answers `bbdadbf144442134e63c4b755d6d63a7f6bede2f`, a commit in main's history, and a Deploy API run on the latest main (`ccdb3bd8d`) is in progress; incident #4093 closed 2026-12-20T19:47:35Z and incident #4081 closed 2026-12-20T19:11:38Z. Row set to done.
