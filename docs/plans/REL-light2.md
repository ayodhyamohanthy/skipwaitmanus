# REL-light2: release light 2 "Required CI" reads red because it judges the whole CI workflow run instead of the required checks

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zslrz8b65iui4r4n9rgut1u0jeoe92t30ukgahoyslrkheoln7d0rz7ww3ftpsu08szaic2bcs9rit26esfsp5a4remwhinew319o8hjev2syxerrk1roa9vykvyj7h9k24ecs1oxfyzk5cabo568a101ucrzopqiermt71xqc09rknmw9a03iee6434jn85y0shmonffhatevv8zedyl29mxcn229ozt1y28vlewhotnrulp44tgntz.md) · row `docs/plans/rows/20270102900000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731559-REL-light2.json` · branch `agent/queue/rel-light2`.

## Why

**Human:** An operator reading the seven release lights (D-212) sees "Required CI: red" on a release whose every required check was green and which landed on auto-merge — the light says the required CI failed when only a non-required queue check failed.

The released commit `1df2aea7d1…` (live web and API at 1 Jan 2027 21:30–21:36 UTC; PR #8013, head `ada6cbb944…`, merged 19:54:33Z) has exactly one `ci.yml` pull_request run on its head: 53187856168, conclusion `failure`. Its only failed job is `queue checks (no two pull requests claim the same decision id)` (job 164706144552, `scripts/decisionIdCollision.mjs` exited 1 naming a colliding D-999… id). On the same head the ruleset's required checks are green: `Analyze (javascript-typescript)` success, `typecheck` success, `production build` success, `unit + component + route tests` skipped, and the PR merged.

## Evidence (1 Jan 2027; origin/main `ecdcc507dd`; status board read 21:30 UTC; live API/web `1df2aea7d1`)

- Status board: `2. Required CI: red — CI workflow on the exact released PR head (D-370); no review dependency`; `No confirmed live-release landing hold`. Live `/api/health?cb=` at 21:36 UTC: `commitSha: 1df2aea7d1acdf72b3d984fb48c4a7af0f314b37`; `/build-info.json` `targetSha` the same (Deploy Web run 53197410856, builtAt 2027-01-01T20:53:41.179Z).
- `GET /commits/1df2aea7…/pulls`: PR #8013, `merge_commit_sha` `1df2aea7…`, head sha `ada6cbb944e5567b72999a0bc2a4505311ea24fc`, merged 2027-01-01T19:54:33Z.
- `GET /actions/workflows/ci.yml/runs?head_sha=ada6cbb944…&event=pull_request&per_page=10`: one run, 53187856168, `completed`/`failure`, created 19:27:44Z. Its jobs: all `success` except `queue checks (no two pull requests claim the same decision id)` `failure` (job 164706144552) and `unit + component + route tests` `skipped`.
- `GET /commits/ada6cbb944…/check-runs`: `Analyze (javascript-typescript)` success, `typecheck` success, `production build` success, `unit + component + route tests` skipped. `GET /rules/branches/main`: required status checks are those four names; the decision-id collision job is not one of them.
- Code: `scripts/nextTaskReleaseCore.mjs:5-7` `workflowState(run)` → red when a completed run's conclusion is `failure`; `:63` light 2 = `workflowState(e.checks)`. `scripts/nextTaskReleaseRead.mjs:88-91`: `checks` = newest `ci.yml` `pull_request` run on `pr.head.sha`. Pins: `scripts/nextTaskReleaseRead.test.ts:68-76` (failed exact-head CI run → light 2 red).
- Landing hold: `scripts/nextTaskCore.mjs:2597` reads lights 4-7 only, so light 2 red holds no landing.
- Not covered: `REL-light3` (registered 2 Jan) covers light 3's two-parent check only; `BUG-7996` (done) covered light 3's heartbeat markers; `PICKER-fullstack-lights` (0739, done) built the lights.

## What to build (`owns`)

`scripts/nextTaskReleaseRead.mjs`, `scripts/nextTaskReleaseCore.mjs`, `scripts/nextTaskReleaseRead.test.ts`, `scripts/nextTaskRelease.test.ts`, this packet and its row file.

- **`scripts/nextTaskReleaseRead.mjs`** — for the released PR head (`pr.head.sha`), read the check runs (`/commits/<head>/check-runs?per_page=100`, or the required runs from `ci.yml` plus the CodeQL check) and the required check names (`GET /rules/branches/main` `required_status_checks[].context` when readable, with the fixed fallback `["typecheck", "unit + component + route tests", "production build", "Analyze (javascript-typescript)"]`). Pass the required-check states and any failed non-required check names into the release object so light 2 can judge them separately from the workflow run conclusion.
- **`scripts/nextTaskReleaseCore.mjs`** — light 2 "Required CI": green when every required check on the exact head is `success` or `skipped`; red when any required check is `failure`, `error` or `timed_out`; unknown when a required check is pending or absent or the read fails (keep today's unknown path). When a non-required CI job failed, keep light 2's state as the required verdict and add a non-red detail note naming the failed non-required check(s) (for example `required checks green; non-required failed: queue checks (no two pull requests claim the same decision id)`). Lights 1 and 3-7, `releaseLandingHold` and the release gate are unchanged.
- **`scripts/nextTaskReleaseRead.test.ts` and `scripts/nextTaskRelease.test.ts`** (red first) — a released PR head with green required checks and a failed non-required job → light 2 green with the note; a required check failure on the head → light 2 red; pending or absent required check → unknown; a missing or unreadable check-runs or rules read keeps the unknown path; the existing D-370 pins updated to the required-check model (a failed required check stays red; a passing review step never turns it green); `releaseLandingHold` unchanged for light 2.

## 10/10 precheck (D-437)

- **Any operator, any release:** the "Required CI" light says green exactly when the required checks on the exact released PR head passed, and any non-required failure stays visible as a note.
- **Truth (D-153):** names the real required check names and the real failed non-required check; no invented state.
- **No new cost or risk:** no workflow, ruleset, gate, runtime, schema, migration, switch, price, money, login, identity, privacy or legal change; the light is a reader only.

## Acceptance

- Red-first pins fail before and pass after; `scripts/nextTaskReleaseRead.test.ts` and `scripts/nextTaskRelease.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082); on a release whose required checks passed and a non-required check failed, `--status` prints light 2 green with the non-required note; no change to lights 1 and 3-7, `releaseLandingHold`, the release gate or any runtime path.

## Sources

- Code: `scripts/nextTaskReleaseCore.mjs:5-7,63`; `scripts/nextTaskReleaseRead.mjs:88-91`; `scripts/nextTaskCore.mjs:2596-2598`; `scripts/nextTaskReleaseRead.test.ts:68-76`; `scripts/require-green-release.mjs:77` (`REQUIRED_JOBS`), `scripts/dependabotMergeGate.mjs:38`.
- Decisions: D-2027010290000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000731559, D-212, D-370, D-082, D-437, D-153, D-434, D-200, D-085, D-515.
- Rows: `REL-light3`, `0739-PICKER-fullstack-lights.json`, `BUG-7996`.
- Live reads 1 Jan 2027 21:30–21:36 UTC: status board (`--status`), `/api/health?cb=`, `/build-info.json`, GitHub commits/check-runs/rules/actions APIs for `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37` and `ada6cbb944e5567b72999a0bc2a4505311ea24fc`.

## Status

- REL-light2: registered by CEO review (D-085, D-515 stand-in, the board's red, blocked and re-sync rows) on `docs/ceo-review-rel-light2-20270102`. `todo`, no build yet.
- REL-light2: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0eaa — 2027-01-02 — branch agent/queue/rel-light2.
- REL-light2: verify — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0eaa — 2027-01-02 — built on branch agent/queue/rel-light2 (d2dc15ab3d; merged main 291263d7ac): light 2 reads the required status checks from GET /rules/branches/main (fixed fallback) and the head check-runs — green when every required check is success/skipped, red on failure/error/timed_out, unknown on pending/missing/unreadable, naming failed non-required jobs beside the verdict; red-first pins in nextTaskReleaseRead.test.ts and nextTaskRelease.test.ts pass; focused suites 97/97, tsc clean; live --status at 02:2xZ reads light 2 green ("required checks green; exact released PR head (D-370)") on live 9e48ba8ca3; waiting on required CI and merge.
