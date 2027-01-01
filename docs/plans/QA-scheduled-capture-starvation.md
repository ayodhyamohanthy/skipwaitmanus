# QA-scheduled-capture-starvation: the scheduled Live QA skips every capture while main deploys continuously, so the 6-hourly QA measures nothing and its open auto-closing issues cannot close

| Field | Value |
|---|---|
| Task / tier | `QA-scheduled-capture-starvation` / Tier 2 |
| Lane / branch | `qa-scheduled-capture-starvation` / `agent/queue/qa-scheduled-capture-starvation` |
| Packet | `docs/plans/QA-scheduled-capture-starvation.md` |
| Checked | main `7cbfcc40c` (live API `f3d46a346`, web `aa70aba2f`, read 2026-12-20), D-848 |
| Depends on | none |

## Why

D-409 (QA-auto-issues): the scheduled Live QA (every 6 hours, `.github/workflows/live-qa.yml`
cron `17 */6 * * *`) checks navigation, accessibility and slow-network/offline for the demo
accounts and keeps one keyed bug issue per failing role and route, closing it when a later run
passes. D-240/QA-live-deploy-settle added `scripts/liveQaWaitForDeploys.mjs`: each scheduled job
waits while any Deploy API or Deploy Web run on main is active, then waits a 3-minute propagation
grace and checks the live release's hashed assets answer 200. When the 15-minute bound elapses it
returns `reason: "timeout"`, the workflow writes `settled=false`, and the capture steps are
skipped (`if: steps.settle.outputs.settled == 'true'`).

With main deploying continuously (many merges per hour), there is almost always an active Deploy
API/Web run, so the 15-minute bound elapses and every scheduled job skips its capture — and the
run still concludes success. Evidence on 20 Dec 2026:

| Run | Trigger | Head | live-qa capture | a11y scan | network measure | Settle log |
|---|---|---|---|---|---|---|
| 50584796779 (05:13:35Z) | schedule | `fb6c7d245` | skipped | skipped | skipped | `still settling after 15 min (Deploy API (Cloudflare Containers) run 50585591995 is in_progress; Deploy Web (Cloudflare Pages) run 50585656721 is pending; Deploy Web (Cloudflare Pages) run 50581843970 is in_progress); skipping capture` / `settled=false` |
| 50541770541 (21:26:33Z, 19 Dec) | schedule | `0908319ac` | skipped | skipped | skipped | `still settling after 15 min (Deploy API (Cloudflare Containers) run 50543106151 is pending; Deploy API (Cloudflare Containers) run 50542322202 is in_progress; Deploy Web (Cloudflare Pages) run 50542322293 is in_progress); skipping capture` / `settled=false` |
| 50487111563 (12:25:28Z, 19 Dec) | schedule | `e6587d164` | skipped | skipped | failed (release unreadable) | — |
| 50448562678 (05:23:28Z, 19 Dec) | schedule | `3665fafca` | skipped | skipped | failed (LCP 4232 ms on `/jobs`) | — |
| 50398453177 (22:07:26Z, 18 Dec) | schedule | `2169800c8` | skipped | skipped | failed | — |

So the scheduled QA has not captured the navigate or a11y checks since at least 18 Dec 22:07Z, and
has not measured the network checks since 19 Dec 05:23Z. The open auto-closing issues from the
last measured runs cannot close: #3628–#3636 (9 network QA issues from the aborted 19 Dec 12:25Z
run; comments on #3631 and #3635 say the root cause is fixed by PR #3639 and #3642 and the issue
stays open until a later live QA run passes), #3449 (fixed by PR #3451, stays open for matching
later live QA), #2184, #2888 and #2665.

Code on main `7cbfcc40c`:

- `.github/workflows/live-qa.yml:79-86` (live-qa), `:181-188` (a11y), `:655-662` (network):
  `Wait for deploys to settle` then capture only when `steps.settle.outputs.settled == 'true'`;
  `:117`, `:194`, `:667` file bugs only when `settled != 'false'`.
- `scripts/liveQaWaitForDeploys.mjs:16` `WAIT_MAX_MS = 15 * 60_000`; `:24-28` `activeDeployRuns`;
  `:40-48` `settleDecision` waits while any active deploy run exists or a completed one is within
  the 3-minute propagation grace; `:77-119` `pendingLiveAsset` checks the live HTML's referenced
  assets answer 200; `:141-171` `waitForDeploys` returns `reason: "timeout"` at the bound;
  `:175-177` `settleOutput` writes `settled=false` for a timeout.
- `scripts/live-qa-a11y.mjs:203-208` and `scripts/live-qa-network.mjs:53-58` already have
  `releaseStable(start, after)` and retry when the release changes mid-run (up to 3 attempts);
  `scripts/live-qa-seeker-journey.mjs:35-45` has `releaseStable`/`shouldRetryJourney`;
  `scripts/live-qa-signed-in.mjs:210` records the release once at the start and does not check it
  again.

No open row or pull request covers it: `QA-live-deploy-settle` (PR #3301 merged 18 Dec 13:42Z; row
still `todo`) added the settle wait; `QA-live-settle-budget` (done) bounded it; `QA-slow-network`
(done) built the network mode; open PRs #2919 and #2923 handle a mid-scan release change in the
a11y job only.

## What to build (`owns`)

- **`scripts/liveQaWaitForDeploys.mjs`**: let the settle wait proceed when the live release is
  ready and consistent even while a newer deploy run is active on main. Read the live release
  identity (`/api/health/ready` state `ready` with a commit SHA, and the web `git-commit` meta)
  and the existing `pendingLiveAsset` check; when the live release is ready and its referenced
  assets answer 200, return settled (reason names the ready release) instead of waiting for no
  active deploy run. Keep waiting while the live release is not ready or its assets answer 404 (a
  rollout is mid-flip), and keep the 15-minute bound and `settled=false` skip for that case. Keep
  the read-failure behaviour (proceed) and the existing `settleDecision`/`activeDeployRuns`/
  `recentCompletedDeploys` exports and tests valid.
- **`scripts/live-qa-signed-in.mjs`**: record the live release identity before and after the
  capture and treat a mid-run change as inconclusive (retry the capture, or skip without filing
  bugs), reusing the `releaseStable`/`shouldRetryJourney` pattern from
  `scripts/live-qa-seeker-journey.mjs` (or the a11y/network scripts' `releaseStable`).
- **`.github/workflows/live-qa.yml`**: keep the capture gating on
  `steps.settle.outputs.settled == 'true'`; no new job, secret, permission or trigger.
- **`scripts/liveQaWaitForDeploys.test.ts`** (red first): an active deploy run with a ready live
  release whose assets answer 200 proceeds (settled=true); a live release whose assets answer 404
  still waits; a not-ready `/api/health/ready` still waits; the 15-minute bound still returns
  `settled=false`; a release that changes mid-run is detected as inconclusive.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No product, route, copy, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any scheduled run** (6-hourly) captures the navigate, a11y and network checks against the
  ready live release even while main deploys continuously, instead of skipping every capture.
- **Truth:** a run that cannot get a ready, stable live release still skips cleanly and files no
  false bug; a mid-run release change is inconclusive, never a filed bug.
- **No new cost or risk:** no new job, secret, permission, provider or dependency; the existing
  settle wait, propagation grace and asset check stay.
- **Failure stays honest:** a skipped capture is still visible in the run log (`settled=false`),
  and the open auto-closing issues close when a later run passes.

## Acceptance

- Red-first `scripts/liveQaWaitForDeploys.test.ts`; focused `scripts/liveQaWaitForDeploys.test.ts`,
  `scripts/liveQaA11y.test.ts`, `scripts/liveQaNetwork.test.ts` and
  `scripts/liveQaSeekerJourney.test.ts` pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, the next scheduled Live QA run (or a manual `workflow_dispatch` of the same
  workflow) captures the navigate, a11y and network checks while main is deploying, and the open
  auto-closing issues (#3628–#3636, #3449, #2184, #2888, #2665) close on a passing run.
- No product, route, copy, money, login, identity, privacy, legal or ranking-order change.

## Status

- QA-scheduled-capture-starvation: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8008 — 2026-12-20 — branch agent/queue/qa-scheduled-capture-starvation; taken over from new-provider-18/deepseekv4.1-flash-1214 · 4c1a (no prior work beyond the claim). Implementation `951db989a`: `liveQaWaitForDeploys.mjs` probes the ready live release while main deploys and settles on a ready release whose assets answer 200; `live-qa-signed-in.mjs` reads the release before/after, retries on a change and records an inconclusive run with no bugs after 3 attempts. Red-first tests pass (`liveQaWaitForDeploys.test.ts` 20/20, `liveQaSignedIn.test.ts` 45/45; 6 focused suites 210 tests); `pnpm check`, token audit, migration lint, deploy triggers and build pass; full local Vitest running; no live scheduled QA run proof yet.
- QA-scheduled-capture-starvation: done — c62622195 — DeepSeek V4.1 Flash 1214 · cc45 — 2026-12-24 — verification re-sync (D-986): PR #3987 (merge `c62622195`, 20 Dec 11:06Z) landed the settle-on-ready-release fix and the signed-in release-stability retry; every check green on its head. Live acceptance verified: scheduled run 50625460050 (20 Dec 12:31Z, first scheduled after the merge) logged `live-qa deploy settle: live release ready (API 47fb0d20, web cb156940) while main deploys; assets answer 200` and `settled=true`, then ran live-qa (success, 133 files captured), a11y (`accessibility QA: PASS`) and network (measured; failed on real LCP findings, not skipped); scheduled runs 50738248196, 51195332064, 51263246067 and 51349820955 settled the same way while main deployed. All named auto-closing issues are closed: #3629, #3630, #3631, #3634, #3635, #3636 by run 50625460050; #3633 by 50683900975; #3632 by 50808584121; #2184 and #2888 by 50603670608; #3628, #3449 and #2665 closed after verification. The remaining network failure is the separate `/jobs` LCP finding #4987, not the starvation. No product, route, copy, money, login, identity, privacy, legal or ranking-order change.
- QA-scheduled-capture-starvation: follow-up (#7693) — Claude Code · db76 — 2026-12-31 — the retry now has a time budget. Scheduled run 53009236047 saw the web change mid-run (29ee2ecd -> 8d3245d6) and restarted the full walk. The first pass had taken 15 minutes (105 pages), and the job's `timeout-minutes: 30` cancelled the retry at the 63rd seeker page, with no verdict. `scripts/live-qa-signed-in.mjs` now has `SIGNED_IN_RUN_BUDGET_MS` = 24 minutes: the 30-minute job, less about 4 minutes of setup and about 2 to write and upload, pinned against the job block in `scripts/liveQaSignedIn.test.ts`. A retry starts only when another pass as long as the last one still fits. Otherwise the run records the existing D-848 inconclusive verdict (no bugs filed), and the Live QA run that the deploy's own completion starts (`workflow_run` on Deploy API and Deploy Web) checks the new release. With no timing, behaviour is unchanged, so the D-848 tests still pass. Refs #7693; the admin-flow-health rollout-window half of that issue stays open.
