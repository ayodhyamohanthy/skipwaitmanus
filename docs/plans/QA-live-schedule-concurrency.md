# QA-live-schedule-concurrency: one `live-qa` concurrency group lets every post-deploy `workflow_run` cancel a pending scheduled (or manual) Live QA run before any job starts, so the schedule-only `a11y` and `network` checks do not run and fixed bug issues (#6790/#6791) cannot auto-close

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-70000000.md) · row `docs/plans/rows/70000000-QA-live-schedule-concurrency.json` · branch `agent/queue/qa-live-schedule-concurrency`.

**Human:** a phone visitor relies on the six-hour live QA to catch an accessibility or offline/network break before they hit it; two issues fixed on 29 Dec (#6790, #6791) sit open only because their passing run never happens. Giving the schedule its own concurrency group brings the safety net back.

## Evidence (31 Dec 2026; origin/main `bdf08c2548`; GitHub Actions runs read through `gh run`; code read)

- **The focus was checked first.** `gh issue list --state open --label bug` returns five: #6791 and #6790 (`bug,automated`, fixed by PRs #6868/#6872), #5774 (covered by `DEPLOY-sw-cache-header-middleware`, owner, and `QA-verify-open-bug-issues`, done), #2935 and #2914 (owner device checks in `QA-verify-fixed-bug-issues`, owner). No open issue carries `incident`. Open PR #7325 registers the four other fixed-but-open issues. No labelled issue is uncovered.
- **One concurrency group for every trigger.** `.github/workflows/live-qa.yml:34-36` is `concurrency: group: live-qa, cancel-in-progress: false`. The workflow runs on `workflow_dispatch` (`:8-21`), `workflow_run` for "Deploy API (Cloudflare Containers)" and "Deploy Web (Cloudflare Pages)" completed on main (`:22-25`), and the schedule `17 */6 * * *` (`:28-29`).
- **GitHub's rule.** GitHub's concurrency docs: "At most one job or workflow run can be pending in the concurrency group" and "any existing pending job or workflow run in the same group is canceled and replaced." `cancel-in-progress: false` protects only the in-progress run; a pending run is replaced by a newer arrival in the same group.
- **Trigger volume.** `gh run list --workflow=live-qa.yml --limit 400`: 400 runs between 27 Dec 19:13:12Z and 30 Dec 22:09:01Z (about 125 a day), almost all `workflow_run`; 7 are `schedule`.
- **Scheduled runs are starved.** 60 scheduled runs since 30 Nov 08:36:50Z: 9 success, 42 failure, 9 cancelled. Last success `52014697298` (26 Dec 21:58:30Z → 22:10:51Z; `live-qa`, `a11y`, `network` success). All 9 after it: 8 cancelled and 1 failure (`52471642864`, 29 Dec 07:18:37Z; `a11y` and `network` failure, which filed #6790/#6791).
- **Each cancellation followed a `workflow_run` arrival about a second earlier, with zero jobs started.** `52603042249` cancelled 29 Dec 20:06:05Z after `52603223106` created 20:06:04Z; `52696946525` cancelled 30 Dec 06:43:32Z after `52696958988` created 06:43:31Z; `52825566843` cancelled 30 Dec 19:42:04Z after `52825915297` created 19:42:03Z; also `52180793968`, `52242849998`, `52400553588` each cancelled one second after a `workflow_run` arrival. `gh run view` for the three latest shows `jobs=0`.
- **The schedule-only jobs.** `a11y` (`:145-146`) and `network` (`:709-710`) run only on `github.event_name == 'schedule'` or a manual dispatch of that mode; `workflow_run` never runs them. No a11y or network check has completed since 29 Dec 07:18Z.
- **The open bug issues stuck.** #6790 and #6791 are fixed by PRs #6872 (merged 29 Dec 17:02:35Z) and #6868 (merged 29 Dec 16:32:35Z), and both say "This issue closes itself when a later live QA run passes for this role and page (D-409)". Three scheduled runs after the fixes were cancelled pending with 0 jobs: `52603042249`, `52696946525`, `52825566843`.
- **Manual dispatch too.** `52829809609` (`workflow_dispatch`, 30 Dec 20:05:17Z) was cancelled at 20:06:30Z.
- **Not the settle fix.** `QA-scheduled-capture-starvation` (row 1280, done) fixed the deploy-settle wait that skipped captures on a busy main; these cancelled runs never started a job. `QA-live-settle-budget` bounded the wait; `QA-auto-issues` (D-409) built filing and auto-close. None touches the shared concurrency group.
- **Not covered** (31 Dec 2026, origin/main `bdf08c2548`; `docs/plans/rows/`, `docs/decisions/` and every open PR's files checked): no row, packet, decision or open pull request names the live-qa concurrency group or the scheduled-run cancellations.

## What to build (`owns`)

`.github/workflows/live-qa.yml`, `scripts/liveQaWorkflows.test.ts`, this packet and its row file.

- **`.github/workflows/live-qa.yml` (`:34-36`)** — replace the single shared group with a group keyed by trigger and dispatch mode:
  ```yaml
  concurrency:
    group: live-qa-${{ github.event_name }}${{ github.event_name == 'workflow_dispatch' && format('-%s', inputs.mode) || '' }}
    cancel-in-progress: false
  ```
  `schedule` → `live-qa-schedule`; `workflow_run` → `live-qa-workflow_run`; `workflow_dispatch` → `live-qa-workflow_dispatch-<mode>`. Deploy-triggered runs still collapse among themselves (only one pending) and dispatches of one mode still queue; a scheduled or manual run can no longer be replaced by a deploy trigger. Keep every trigger, job condition, timeout, permission, secret and step unchanged.
- **`scripts/liveQaWorkflows.test.ts`** — red-first pins: the workflow's `concurrency` group is keyed by `github.event_name` and not the bare `group: live-qa`; the `workflow_dispatch` branch carries `inputs.mode`; `cancel-in-progress: false` stays; the schedule-only `a11y` and `network` job conditions stay.

## Red-first test (fails before the change)

A test asserting the concurrency block is `group: live-qa-${{ github.event_name }}...` (and not `group: live-qa` alone), with `cancel-in-progress: false`, fails on current main (`live-qa.yml:35` is `group: live-qa`) and passes after the change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the change only separates concurrency groups; no copy or claim changes.
- **Any entry path and network:** the live-qa workflow's scheduled, deploy-triggered and manual runs all keep their existing triggers and jobs; no new job, permission, secret, timeout or dependency.
- **Empty, error, offline:** none touched; a skipped job and bug-filing behaviour are unchanged.
- **Trust:** the six-hour live QA measures the live site again under active merges; fixed bug issues can auto-close on a passing run.

## Acceptance

- Red-first pin in `scripts/liveQaWorkflows.test.ts` fails on `bdf08c2548` and passes after; `pnpm vitest run scripts/liveQaWorkflows.test.ts`, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- After release, the next scheduled run (cron `17 */6 * * *`) completes with `a11y`, `network` and `live-qa` jobs executed (not cancelled, `jobs` > 0), and a `workflow_run` triggered run and a scheduled run do not cancel each other; report the run id and the a11y/network result. #6790/#6791 close on a passing run for their keys, or the run names what still fails.
- No change to the workflow triggers, schedule, job conditions, timeouts, permissions or secrets; no product, route, copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking change.

## Sources

- Code on origin/main `bdf08c2548`: `.github/workflows/live-qa.yml:8-21,22-25,28-29,34-36,39-40,145-146,709-710`; `scripts/liveQaWorkflows.test.ts`.
- GitHub Actions runs read 31 Dec 2026 through `gh run list --workflow=live-qa.yml` (scheduled window 30 Nov–30 Dec; 400-run window 27 Dec 19:13:12Z–30 Dec 22:09:01Z; runs `52014697298`, `52471642864`, `52603042249`, `52696946525`, `52825566843`, `52603223106`, `52696958988`, `52825915297`, `52829809609`).
- GitHub docs "Control workflow concurrency": https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency.
- Issues #6790, #6791, #5774, #2935, #2914; PRs #6868, #6872; rows `QA-scheduled-capture-starvation` (1280), `QA-auto-issues` (372), `QA-live-settle-budget` (1080); decisions D-409, D-438, D-591, D-848, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-live-schedule-concurrency: in progress — DeepSeek V4.1 Flash 1214 · 5123 — 2026-12-31 — branch agent/queue/qa-live-schedule-concurrency
- QA-live-schedule-concurrency: done — 392aa5f23d — DeepSeek V4.1 Flash 1214 · 5123 — 2026-12-31 — branch agent/queue/qa-live-schedule-concurrency — `.github/workflows/live-qa.yml:34-36` now keys the concurrency group by trigger and dispatch mode (`live-qa-${{ github.event_name }}...` with `format('-%s', inputs.mode)` for `workflow_dispatch`), so `schedule` (`live-qa-schedule`), deploy-triggered runs (`live-qa-workflow_run`) and each manual mode queue independently and a post-deploy `workflow_run` can no longer replace a pending scheduled or manual run; `cancel-in-progress: false`, triggers, schedule, job conditions, timeouts, permissions and secrets unchanged; red-first pin in `scripts/liveQaWorkflows.test.ts` failed 1/28 on the bare `group: live-qa` and passes 28/28 after the change, with pins keeping the schedule-only `a11y` and `network` job conditions; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with origin/main; post-release scheduled-run proof (the next `17 */6 * * *` run executes `live-qa`, `a11y` and `network` and #6790/#6791 close on a passing run or it names what still fails) remains.
- QA-live-schedule-concurrency: make-green takeover — DeepSeek V4.1 Flash · 175c — 2026-12-31 — branch agent/queue/qa-live-schedule-concurrency — PR #7353 red CI fixed: the three older pins (`scripts/liveQaSignedIn.test.ts`, `scripts/liveQaJourneys.test.ts`, `scripts/liveQaInboxSignin.test.ts`) still asserted the bare `group: live-qa` and now pin the trigger-and-mode key with `cancel-in-progress: false`; the `inbox-signin` workflow comment no longer claims cross-mode serialization; merged origin/main `8cdd429431`; focused 4 files 239/239 pass; full gate and exact-head CI follow; post-release scheduled-run proof remains.
