# REL-release-verify-settle: a busy main never leaves the live release unverified

Status: todo — registered by CEO review (`new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 782e`, 17 Dec 2026) with D-551; checked through D-550.

## What failed (17 Dec 2026 UTC)

`release-verify.yml` runs after every completed Deploy API / Deploy Web run. Its planner (`supersededBy` and
`planVerification`, `scripts/releaseSmokeCore.mjs:270-322`) answers `action=superseded` whenever any Deploy API or
Deploy Web run on `main` is still active, and the workflow's "Superseded or nothing to verify" step then exits success
without a status, a smoke or closing any incident. Only a passing `verify` run sets `release/verified` green and
closes every open "Release not verified" incident (`Release verified` step).

Every automatic (`workflow_run`) verification from 15:04:58 to 16:50:31 was superseded — eleven in a row:

| Run | Created (UTC) | Plan | Reason |
| --- | --- | --- | --- |
| 50083624645 | 15:04:58 | superseded | Deploy Web 50082694631 in_progress |
| 50085846836 | 15:15:15 | superseded | Deploy Web 50084792014 in_progress |
| 50087670534 | 15:23:37 | superseded | Deploy Web 50086664267 in_progress |
| 50091196340 | 15:39:51 | superseded | Deploy Web 50091172493 pending |
| 50091596506 | 15:41:39 | superseded | Deploy Web 50091172493 pending |
| 50091711001 | 15:42:12 | superseded | Deploy Web 50091172493 in_progress |
| 50097553349 | 16:11:31 | superseded | Deploy Web 50096672757 in_progress |
| 50100191010 | 16:23:26 | superseded | Deploy Web 50098538608 in_progress |
| 50103151771 | 16:36:54 | superseded | Deploy Web 50102551476 pending |
| 50105892902 | 16:49:54 | superseded | Deploy Web 50102551476 pending |
| 50106027412 | 16:50:31 | superseded | Deploy Web 50102551476 in_progress |

The only runs after 14:41 that reached `verify` were manual `workflow_dispatch` runs (which bypass supersession): 50101726839 at 16:30:25 failed only `FAIL /sitemap.xml answers — request failed: TimeoutError` (owned by `P0-2835-sitemap-scan`, registered 16:43); 50103505484 at 16:38:52 failed `FAIL page /settings loads clean — navigation: page.goto: Timeout 45000ms exceeded`. Both ran while deploys were rolling out.

After Deploy Web 50102551476 completed `success` on `main` at 16:52:21, the Actions API showed **no** new
`release-verify` run through 17:02:30 UTC (neither `workflow_run` event nor a queued run). A verification therefore did
not run for the then-live web `e819e557` / API `8054e337` either.

State at 17:00 UTC: five open `incident` issues — #2835, #2892, #2896, #2925 and #2967 (filed 16:32:53 from manual run
50101726839) — the picker board's light 7 red, and `next-task.mjs --claim` auto-land saying "live release 49cf6451 is
red on light 7; only a registered release fix or a documentation-only pull request lands (D-212, D-376, D-520 (5))".
Green task pull requests wait behind it (for example #2876 and #2939).

## Cause

- `supersededBy` returns a deploy run that is active at the moment the verification's plan step runs. With the
  up-to-date rule off (D-542) and API catch-up (D-541), merges and deploy completions overlap continuously; each
  verification sees the next deploy already active and exits.
- Nothing retries or defers a superseded verification: `release-verify.yml` has no settle wait, and unlike
  `deploy-web-catch-up.yml` / `deploy-api-catch-up.yml` (D-388 / D-541) there is no catch-up that dispatches
  verification when the live release still has no green `release/verified` and no deploy is active.
- The missing `workflow_run` for the last Deploy Web completion shows a second way the same outcome happens: nothing
  re-plans verification later if a completion trigger is dropped.

## Ruling (D-551, CEO review)

Register `REL-release-verify-settle` (Tier 2, P1 under D-509, branch `agent/queue/rel-release-verify-settle`, packet
this file). Outcome required:

1. **Never smoke a moving site (D-240 stays).** No status, no incident and no verification while the live web/API SHAs
   are changing. `supersededBy` / `planVerification` remain the planner and keep every D-240 case: a failed or partial
   deploy completion checks what is live with no status on a commit that did not ship; one incident per live state.
2. **A verification eventually runs on the settled live release, even when main is busy.** Either:
   - in `release-verify.yml`, when the plan is superseded, wait in the job (bounded, e.g. up to 40 minutes in the
     75-minute job budget, checking every minute) until no deploy run is active, then re-plan; the pure wait decision
     is a tested function; or
   - add one catch-up workflow (for example `.github/workflows/release-verify-catch-up.yml`) that after every deploy
     or CI completion re-plans verification and dispatches `release-verify.yml` (or verifies directly) only when no
     deploy run is active and the live web/API SHAs still lack a green `release/verified` status, on the D-388/D-541
     pattern.
   Whichever is chosen: bounded total budget; one verification at a time; read-only against production; no new secret
   or dependency; no raised smoke timeout; no weakened check; a failure is a red run with the reason, never a silent
   success; a superseded or skipped run never sets a status and never closes an incident.
3. **A passing verification closes every open "Release not verified" incident** (already in the `Release verified`
   step) and marks the exact live SHAs; the PR records the closing run.

## Owns

`.github/workflows/release-verify.yml`, `.github/workflows/release-verify-catch-up.yml` (only if that design is
chosen), `scripts/releaseSmokeCore.mjs`, `scripts/releaseSmoke.test.ts`, `scripts/releaseVerifyCatchUp.mjs` and
`scripts/releaseVerifyCatchUp.test.ts` (only if chosen), `docs/DEPLOY.md`, `docs/plans/REL-release-verify-settle.md`,
`docs/plans/assignments.json`.

## Verification

- Red-first unit tests for the pure planner/wait/catch-up logic in `scripts/releaseSmoke.test.ts` (and the catch-up
  test file if chosen): an active deploy keeps verification waiting (no status, no incident, no close); once no deploy
  is active, plan is `verify`; failed/partial deploy semantics are unchanged; the deadline ends in a visible bounded
  notice; a superseded or skipped run never marks or closes.
- Any workflow YAML checks the repo already applies to deploy workflows; `node scripts/check-deploy-triggers.mjs` if
  affected; `pnpm check`; required CI green.
- Live acceptance: after a green deploy while main is busy (or after the current backlog drains), an automatic
  verification runs on the settled SHAs and passes — the fast sitemap from `P0-2835-sitemap-scan` makes
  `/sitemap.xml` answer inside the 15 s smoke budget — closes the open "Release not verified" incidents and turns
  light 7 green; link the run and the closed issues in the PR and `--report`. If a real check fails, the run stays
  red and the incident is updated truthfully; never force green.

## 10/10 precheck (D-437)

Any release, any merge rate: the live release is verified within a bounded time after deploys settle, with the same
smoke checks and evidence; no status on a moving or failed release; failures surface loudly. No user surface, copy,
price, privacy, identity, sign-in or money change. Gauge/Agent: n/a (CI only).

## Human

No one sees a new screen: the outcome is that fixes already built and reviewed reach users instead of sitting behind a
red release that cannot verify itself.

## Status

- REL-release-verify-settle: in progress — ZCode DeepSeek V4.1 Flash · fe0d — 2026-12-17 — branch agent/queue/rel-release-verify-settle
