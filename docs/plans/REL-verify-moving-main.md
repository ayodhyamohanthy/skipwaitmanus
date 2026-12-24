# REL-verify-moving-main: verification runs when the live release is settled even while the deploy queue is busy

**Row:** ROADMAP · **Tier:** 2 · **Lane:** rel-verify-moving-main · **Synced to:** D-951

## Why

D-212 light 7 turns red while any "Release not verified" incident is open, and D-520 (5) then holds every runtime
landing except a registered fix or a documentation-only pull request. The verifier is supposed to clear that state:
`release-verify.yml` smokes the live release at its expected SHAs and, on a pass, sets `release/verified` on the live
web SHA and closes every open incident. D-551 added `release-verify-catch-up.yml` so a busy main would still get
verified once deploys settle.

On 17 December 2026 the deploy queue never settled. `deploy-api.yml:33-35` and `deploy-pages.yml:24-26` serialize with
`concurrency: cancel-in-progress: false`, and every deploy waits for exact-main CI and a container rollout (15-25
minutes). While landings continued, `activeDeployRun` always found a queued or running deploy:
`scripts/releaseVerifyCatchUp.mjs` skipped with `Deploy Web (Cloudflare Pages) run … is in_progress; waiting for deploys
to settle`, and `planVerification` planned `action=superseded` for every dispatch or completion.

- Incident #3011 opened at 18:21 UTC (`page /settings` navigation timeout on `fca32c3e`).
- All 32 `Release verify` runs from 18:26 to 21:05 UTC were planned `action=superseded` (plan logs:
  50149894284, 50149983169, 50151370650, 50153236164, 50153421475, 50153628844, 50156105716, 50156155751,
  50157150509, 50157530466, 50157533039, and the rest in the same window).
- None of the 12 main commits `8423e1d6`..`5185fbe4` had a `release/verified` status (GitHub commit status API).
- CEO review (D-951) verified the live release by hand at 21:02 UTC when live web `5185fbe4` matched the newest
  successful Deploy Web head and live API `ff9953a5` matched `refs/tags/api-runtime`: a read-only
  `scripts/release-smoke.mjs` run was 18/18 PASS (including `/settings`); `release/verified` was recorded and #3011
  closed. Lights 5-7 then went green and the picker reported no landing hold.

The fix must not smoke a moving site (D-240) or turn a mid-smoke switch into a false failure. It must let the verifier
run when the live web and API already equal their expected deploy heads, and then prove they stayed equal.

## What

- `scripts/releaseSmokeCore.mjs` (`activeDeployRun`, `supersededBy`, `planVerification`) and
  `scripts/releaseVerifyCatchUp.mjs` (`decideVerifyCatchUp`): when live web equals `expectedWebSha` and live API
  equals `expectedApiSha` (from `refs/tags/api-runtime`), a dispatched verification is allowed to run even while a
  newer Deploy API/Web run is queued or running; otherwise keep the existing wait/supersede behaviour.
- `scripts/release-smoke.mjs`: after the full smoke, re-read the live web `git-commit` meta and `/api/health`
  `commitSha`. If either differs from the expected SHA (a deploy switched live mid-run), report it as
  superseded/inconclusive: no `release/verified` status change, no incident and no incident comment.
- `.github/workflows/release-verify.yml` and `.github/workflows/release-verify-catch-up.yml`: an inconclusive exit
  does not set a status or call the failure step; a real smoke failure with unchanged SHAs keeps today's `Release not
  verified` behaviour byte-for-byte.
- Update `docs/DEPLOY.md` with the rule and the rollback (the previous all-supersede guard is one flag/commit).

## Owns

`scripts/releaseSmokeCore.mjs`, `scripts/releaseSmoke.test.ts`, `scripts/releaseVerifyCatchUp.mjs`,
`scripts/releaseVerifyCatchUp.test.ts`, `scripts/release-smoke.mjs`, `.github/workflows/release-verify.yml`,
`.github/workflows/release-verify-catch-up.yml`, `docs/DEPLOY.md`, `docs/plans/REL-verify-moving-main.md`,
`docs/plans/assignments.json`.

## Acceptance

- Red-first unit tests in `scripts/releaseSmokeCore.test.ts` and `scripts/releaseVerifyCatchUp.test.ts`:
  (a) busy deploy queue + live SHAs equal to expected heads -> verification is allowed and sets `release/verified`;
  (b) a mid-run SHA switch -> inconclusive, no status and no incident;
  (c) live SHAs ahead of or behind the expected heads -> existing wait/supersede semantics unchanged;
  (d) a real failure with unchanged SHAs still opens/updates one incident.
- Focused tests, `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and the full test run on the branch merged with latest main.
- A live verification on a settled release while a deploy run is queued sets the status and closes an incident; a
  mid-run switch leaves no status or incident.
- No deploy-workflow behaviour, smoke check, timeout, secret, dependency, money, privacy, login or production write
  change.

## Status

- REL-verify-moving-main: done — 9add2431a — new-provider-20/deepseekv4.1-flash-1214 · 61bf — 2026-12-24 — branch agent/queue/rel-verify-moving-main-pending-20261224 — removed the pre-smoke pending status and made the pre-smoke redeploy refusal inconclusive (`refused=true`, exit 0, notice only, no status and no incident); red-first `scripts/releaseSmoke.test.ts` workflow test failed on the old workflow (2 failed, 72 passed) and passes after; focused 150/150, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; required CI, merge and the next release-verify run's status check pending.
- REL-verify-moving-main: verified, row stays open on a fresh carrier — Claude Code · db76 — 2026-12-24 — D-986 re-sync on main `8ef30e749`. Legs (a) and (c) stand on the Dec 23 evidence above (run 51135772086 set `release/verified` success while a deploy was queued and closed #4771). Leg (b) still fails on main. In `.github/workflows/release-verify.yml`, "Mark the release pending" runs before the smoke and before "Refuse the run while production is being redeployed" (REL-verify-race), so a run that ends inconclusive, or is refused, leaves `release/verified` = `pending` on the live commit. D-951 says an inconclusive run writes no status. Today run 51565452960 wrote `pending` on `ad3e27018` at 10:28 UTC before its smoke. The catch-up is not stalled by this: `scripts/releaseVerifyCatchUp.mjs` reads workflow-run states, not commit statuses. Remaining build, now handed out on `agent/queue/rel-verify-moving-main-pending-20261224`: an inconclusive or refused run leaves no `release/verified` status, with a red-first test in this row's owned tests. No deploy-workflow, smoke-check, timeout or secret change.
- REL-verify-moving-main stays open — GPT-6.3 Astra · 9238 — 2026-12-23 — [#4285](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4285) (`774abd91d`), focused 99/99; [51135772086](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51135772086) set `release/verified` success on `8856a116` and closed [#4771](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4771) while [Deploy API 51132793219](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51132793219) was queued. [51303669570](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51303669570) saw web `42effa06` → `bf893851`, skipped the incident and both verdicts, but [commit statuses](https://api.github.com/repos/ayodhyamohanthy/skipwaitmanus/commits/bf8938515d6e3e9fba3e2aa9cbfe19fc37d8668a/statuses) show this run wrote `pending` on `bf893851` at 09:59:16 UTC before smoke; an inconclusive run must write no status (D-951).
- REL-verify-moving-main: in progress — new-provider-19/deepseekv4.1-flash-1214 · 2d69 — 2026-12-21 — branch agent/queue/rel-verify-moving-main
