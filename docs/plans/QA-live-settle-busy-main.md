# QA-live-settle-busy-main: the scheduled Live QA skips capture and reports success on a busy main, so the open network QA issues #3628–#3636 stay open and the scheduled navigate, a11y and network QA is dark

| Field | Value |
|---|---|
| Task / tier | `QA-live-settle-busy-main` / Tier 2 |
| Lane / branch | `qa-live-settle-busy-main` / `agent/queue/qa-live-settle-busy-main` |
| Depends on | none (shares `scripts/liveQaWaitForDeploys.mjs` and `.github/workflows/live-qa.yml` with the done `QA-live-deploy-settle` and `QA-live-settle-budget` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-240, D-409, D-438, D-591) |
| Checked | main `de39dc424` (live API `f3d46a346`, web `aa70aba2f`, 2026-12-20), D-847 |

## Why

The scheduled Live QA (every 6 hours, `cron: "17 */6 * * *"`) waits for deploys to settle before it captures.
`scripts/liveQaWaitForDeploys.mjs` waits while any Deploy API or Deploy Web run on `main` is active
(`activeDeployRuns`, `settleDecision`), polls every 10 s up to a 15-minute bound, and on the bound returns
`reason: "timeout"` → `settled=false`. The `live-qa`, `a11y` and `network` jobs then skip capture
(`if: steps.settle.outputs.settled == 'true'`) and the job still concludes **success**.

On a busy `main` the deploy queue never empties: `deploy-api.yml` and `deploy-pages.yml` run serially
(`concurrency: group: deploy-api|deploy-pages, cancel-in-progress: false`), GitHub keeps one run in progress and
one pending, and merges arrive every few minutes. Every scheduled run since the network QA fix landed has skipped
capture and reported success:

| Run (scheduled) | Head | Settle result | Jobs |
|---|---|---|---|
| [50584796779](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50584796779) (20 Dec 05:13Z) | `fb6c7d245` | `still settling after 15 min (Deploy API run 50585591995 is in_progress; Deploy Web run 50585656721 is pending; Deploy Web run 50581843970 is in_progress); skipping capture` → `settled=false` | `live-qa`, `a11y`, `network` all skipped capture, all concluded **success** |
| [50541770541](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50541770541) (19 Dec 21:26Z) | `0908319ac` | `still settling after 15 min (Deploy API run 50543106151 is pending; Deploy API run 50542322202 is in_progress; Deploy Web run 50542322293 is in_progress); skipping capture` → `settled=false` | `live-qa`, `a11y`, `network` all skipped capture, all concluded **success** |
| [50487111563](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50487111563) (19 Dec 12:25Z) | `e6587d164` | `live-qa` skipped capture; `network` failed and filed #3628–#3636 | `live-qa` success (captured nothing), `network` failure |
| [50448562678](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50448562678) (19 Dec 05:23Z) | `3665fafca` | `live-qa` skipped capture; `network` failed | `live-qa` success (captured nothing), `network` failure |

The network QA fixes merged at 14:10Z on 19 Dec — PR #3639 (`8a24b9173`, "wait for deploys to settle before the
network QA captures") and PR #3642 (`cc1eb8631`, "file one run-level bug instead of a per-route cascade") — and no
network QA run has measured since. The nine open bug issues they were meant to close are still open on 20 Dec 2026
(all `bug,automated`, 0 comments except #3631/#3635):

- #3628 `network-public /run` — Network QA could not complete; no passing proof
- #3629 `network-public /release` — Exact ready releases were missing or changed during QA
- #3630 `network-public /` — Required network check did not run
- #3631 `network-public /explore` — Required network check did not run
- #3632 `network-public /explore/wipro` — Required network check did not run
- #3633 `network-public /jobs` — Required network check did not run
- #3634 `network-public /sign-in` — Required network check did not run
- #3635 `network-public /offline` — Required network check did not run
- #3636 `network-seeker sign-in fails (no answer)`

They close themselves only when a later live QA run of that role passes (D-409, `scripts/qa-file-bugs.mjs`), and
the `network` job never captures while the settle wait times out. The same skip makes the scheduled `live-qa`
(navigate) and `a11y` jobs dark: a green scheduled run that checked nothing (D-153 truth).

Source on main `de39dc424`:

- `scripts/liveQaWaitForDeploys.mjs:16` `WAIT_MAX_MS = 15 * 60_000`; `:24-27` `activeDeployRuns` (any
  queued/in_progress/waiting/requested/pending Deploy API/Web run on `main`); `:40-50` `settleDecision` returns
  `wait: true` while any is active; `:175-177` `settleOutput` emits `settled=false` only for `reason: "timeout"`.
- `.github/workflows/live-qa.yml:39` (`live-qa` job), `:145` (`a11y`), `:620-621` (`network`): each runs
  `Wait for deploys to settle` and gates capture on `steps.settle.outputs.settled == 'true'`; the job still
  concludes success when capture is skipped.
- `scripts/live-qa-network.mjs:50-60,275-286` and `scripts/live-qa-a11y.mjs:201-210,438-460` already retry the whole
  run up to 3 attempts when the ready release moves mid-run (`releaseStable`, `shouldRetry*`, `RELEASE_UNSTABLE`);
  `scripts/live-qa-signed-in.mjs:149-156,210` reads the release once at start and has no release-stability retry.
- Deploy queue on 20 Dec 07:04Z: `deploy-api` 50594431830 pending, 50593834610 in_progress; `deploy-pages`
  50593670800 pending, 50591647925 in_progress; recent deploy durations 12–52 minutes.

No open row or pull request covers it: `QA-live-deploy-settle` (PR #3301) added the settle wait,
`QA-live-settle-budget` (D-591) made the timeout skip capture cleanly and raised the job timeouts to 30 minutes,
and `QA-live-settle-busy-main` is the first row to make the scheduled QA capture on a busy main.

## What to build (`owns`)

- **`scripts/liveQaWaitForDeploys.mjs`**: settle on a ready live release instead of an empty deploy queue.
  - `settleDecision` no longer waits while a deploy run is merely queued/in progress; it waits only while a deploy
    finished within the propagation grace (`recentCompletedDeploys`, 3 min) — the live release is the previous one
    until the next deploy finishes, and the scripts' own release-stability retry handles a deploy that finishes
    mid-run. Keep `activeDeployRuns` exported and unchanged for the tests and the read-failure path.
  - `waitForDeploys` also waits while the live release is not ready: `GET /api/health/ready` must answer
    `state: "ready"` with a `commitSha` and `GET /` must carry a `git-commit` meta (the same `releaseOf` reads the
    QA scripts use); an unreadable origin or a read failure proceeds as today.
  - Keep the 10 s poll, the 15-minute bound, the read-failure proceed and `settled=false` on timeout.
- **`scripts/live-qa-signed-in.mjs`**: add the release-stability retry the network and a11y scripts already have —
  read `releaseOf` before and after the run, retry the whole run up to 3 attempts when the release changed and the
  attempt is clean (`releaseStable`, `shouldRetrySignedIn`, `RELEASE_UNSTABLE`), wait the propagation grace
  (`PROPAGATION_GRACE_MS`, 3 min) between attempts so a just-finished deploy's hashed assets propagate, and record
  `RELEASE_UNSTABLE` only when the attempts cannot settle. Keep the summary shape, the redaction and the exit code.
- **`.github/workflows/live-qa.yml`**: keep the settle step and the `settled == 'true'` capture gates; update the
  settle step comment to say the wait is for a ready live release (not an empty deploy queue). No job timeout,
  permission, trigger or `if:` change beyond the comment.
- **Tests (red first):** `scripts/liveQaWaitForDeploys.test.ts` (an active deploy run on main does not block when
  the live release is ready; a deploy finished within the grace still waits; a not-ready release or a 404 asset
  still waits; the bound still yields `settled=false`; the read-failure proceed and the existing grace/asset pins
  stay), `scripts/liveQaSignedIn.test.ts` (a release that changes mid-run retries up to 3 attempts and records
  `RELEASE_UNSTABLE` only when it cannot settle; a stable release does not retry; an unclean attempt does not
  retry), and `scripts/liveQaWorkflows.test.ts` (the settle step still gates capture in all three jobs). Keep every
  existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, provider call, price, money, login, identity, privacy,
legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any scheduled run** on a busy main captures the live release and measures every route; the network QA issues
  #3628–#3636 close on the first passing run (D-409).
- **Truth:** a run that still cannot settle (a deploy finished within the grace for 15 minutes, or the live release
  is not ready) still skips capture with `settled=false` and files no false bug; a run that captures reports the
  real release and real route results.
- **Phone and desktop:** the QA scripts' 390 and 1280 captures are unchanged.
- **Failure stays honest:** a release that moves mid-run retries on one stable release and records
  `RELEASE_UNSTABLE` only when it cannot settle; a read failure proceeds as today.
- **No new cost or risk:** reuses the existing settle step, release reads and retry helpers; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `scripts/liveQaWaitForDeploys.test.ts`, `scripts/liveQaSignedIn.test.ts` and
  `scripts/liveQaWorkflows.test.ts`; affected live-QA suites pass; `pnpm check`, design-token audit, migration
  lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a scheduled or dispatched `network` run on a busy main captures and measures the live release;
  #3628–#3636 close on a passing run or are re-filed only for a real failure; a `live-qa` scheduled run captures.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `de39dc424`, API `f3d46a346`, web `aa70aba2f`): scheduled runs 50584796779,
  50541770541, 50487111563, 50448562678 (job logs and conclusions); open issues #3628–#3636; PRs #3639
  (`8a24b9173`) and #3642 (`cc1eb8631`); deploy runs 50594431830, 50593834610, 50593670800, 50591647925.
- `scripts/liveQaWaitForDeploys.mjs:16,24-27,40-50,175-177`; `.github/workflows/live-qa.yml:39,145,620-621`;
  `scripts/live-qa-network.mjs:50-60,275-286`; `scripts/live-qa-a11y.mjs:201-210,438-460`;
  `scripts/live-qa-signed-in.mjs:149-156,210`; `scripts/qa-file-bugs.mjs`.
- D-240, D-409, D-438, D-591, D-153, D-437, D-434, D-200, D-085.

## Status

- QA-live-settle-busy-main: todo — registered by CEO review D-847, 2026-12-20.
