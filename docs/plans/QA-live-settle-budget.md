# QA-live-settle-budget: the deploy-settle wait must fit inside the live QA job timeout

| Field | Value |
|---|---|
| Task / tier | `QA-live-settle-budget` / Tier 2 |
| Lane / branch | `qa-live-settle-budget` / `agent/queue/qa-live-settle-budget` |
| Depends on | none (`QA-live-deploy-settle` merged as PR #3301, `b33402b46`) |
| Checked | main `159e17651`, D-591 |

## Why

`QA-live-deploy-settle` (PR #3301, merge `b33402b46`, 18 Dec 2026 13:42:07Z) added `scripts/liveQaWaitForDeploys.mjs`
and a "Wait for deploys to settle" step before "Sign in and capture" in the `live-qa` job and before the
accessibility scan in the `a11y` job. Its wait bound is **15 minutes** (`WAIT_MAX_MS = 15 * 60_000`, 10 s poll), but
the jobs it sits in have `timeout-minutes: 20` (`live-qa`) and `25` (`a11y`). On a busy main the wait reaches its
bound and the capture has only ~4 minutes left before the job timeout cancels it:

| Run (18 Dec, workflow_run) | Wait step | "Sign in and capture" | Result |
|---|---|---|---|
| [50307988622](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50307988622) (13:45Z, `b33402b4`) | 13:46:25 → 14:01:29 (15m04s) | 14:01:29 → 14:05:47 **cancelled** | filed #3304 (closed 14:48:38Z on a later pass) |
| [50313529921](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50313529921) (14:17Z, `c043100c`) | 14:18:20 → 14:33:26 (15m06s) | 14:33:26 → 14:37:20 **cancelled** | no summary |
| [50331627626](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50331627626) (15:53Z, `35ee1ccb`) | 15:54:27 → 16:09:32 (15m05s) | 16:09:32 → 16:13:47 **cancelled** | filed #3322 (open, `run:no-summary`) |

The wait log's last line in run 50331627626 is `still active after 15 min (Deploy API ... pending;
Deploy API ... in_progress; Deploy Web ... pending; Deploy Web ... in_progress); proceeding` — on the bound the script
proceeds into capture while the deploy runs are still active, which is the mixed old/new hashed-chunk race (#3278)
the wait was added to prevent, and then the job's 20-minute timeout cancels the capture 4 minutes later.

Successful `live-qa` runs the same day (before the guard) took **4–7 minutes total with 2–5 minutes in "Sign in and
capture"**: 50318582330 (4 min / 2 min), 50304375970 (6 / 5), 50300208483 (7 / 5), plus ~1 minute of setup. So
15 (wait) + 1 (setup) + 5 (capture) = **21 > 20** minutes. The `a11y` job measured a 10-minute scan in run
50299764584: 15 + 1 + 10 = **26 > 25** minutes. On any day when main moves every few minutes (today it did), the
guard cancels live QA instead of protecting it. No QA run reaches any route, so bugs are not found or closed, and
because `File bugs for failures` runs with `always()` the cancelled job sees no `live-qa/summary.json` and files the
`Live QA: the run wrote no summary` bug issue (#3322; #3304, #2618) — which the picker routes as a pickable
`bug+automated` issue.

No open row or pull request covers this: `QA-live-deploy-settle` is done, and no other open PR touches
`scripts/liveQaWaitForDeploys.mjs`, the settle step, or the `live-qa`/`a11y` job timeouts.

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**:
  - Size every job that runs `scripts/liveQaWaitForDeploys.mjs` so the whole capture fits after a 15-minute wait:
    raise the `live-qa` job `timeout-minutes` from `20` to at least `30` and the `a11y` job from `25` to at least
    `30` (measured worst cases 21 and 26 minutes), or use a smaller wait bound that keeps the same measured margin;
    keep step order, permissions and every existing `if:`/`always()` upload otherwise unchanged.
  - Never start "Sign in and capture" (or the a11y scan) while a deploy is still active: make the settle step expose
    a machine-readable settled result (for example a `GITHUB_OUTPUT` value) and gate the capture/scan `if:` on it.
    When the wait bound elapses with an active deploy, log the active run and skip capture cleanly (the job ends
    without capturing; the next trigger/schedule covers the release). A read failure may keep proceeding as today.
  - Do not file cancellation noise: add `job.status != 'cancelled'` to the `File bugs for failures` step's `if:` so
    a cancelled job never creates or comments the `run:no-summary` issue; a genuine failure or crash with no
    summary keeps today's issue. Leave `qa-file-bugs.mjs` behavior unchanged.
- **`scripts/liveQaWaitForDeploys.mjs`**: return/emit the settled-versus-timeout result the workflow gates on (keep
  the pure `activeDeployRuns` / `settleDecision` helpers, the 10 s poll and the read-failure proceed); no new
  dependency, provider or token permission.
- **`scripts/liveQaWaitForDeploys.test.ts`**: keep the existing helper cases and add red-first pins that read
  `.github/workflows/live-qa.yml` and `WAIT_MAX_MS`: each job running the settle step has `timeout-minutes` at
  least the wait bound plus setup + capture worst case (30 for both `live-qa` and `a11y`), the capture/scan steps
  require the settled result, and `File bugs for failures` is not run for a cancelled job.
- **This packet** and **`docs/plans/assignments.json`**: status and evidence only.

No product, route, copy, schema, migration, switch, env key, dependency, price, money, login, identity, privacy or
legal-text change. `#3322` closes itself on the next passing live QA run (D-409) and needs no separate row.

## Acceptance

- Red-first focused tests in `scripts/liveQaWaitForDeploys.test.ts` pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; exact-head required CI green.
- In the workflow, both settle-step jobs have timeout budget ≥ `WAIT_MAX_MS` + measured capture/scan + setup; the
  capture/scan steps are gated on the settled result; `File bugs for failures` is skipped when `job.status ==
  'cancelled'`.
- After merge, a workflow_run live QA run on a busy main is not cancelled in "Sign in and capture" after the 15-min
  wait, and no new `run:no-summary` issue is created for a cancelled job; a later matching live QA run passes on
  main (D-409, D-547). No UI captures or Gauge/Agent ten-gate apply (no user surface).

## Status

- QA-live-settle-budget: done — 41df65ad1 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · decc — 2026-12-18 — branch agent/queue/qa-live-settle-budget — live-qa and a11y timeouts 30, settle step outputs settled=false on the 15-minute bound (read failure still true), capture and a11y scan require it, timeout logs skip capture, cancelled jobs skip bug filing; red-first 5 pins, 9/9 focused + 42/42 liveQaSignedIn tests pass, check/token audit/migration lint/deploy triggers/build pass; post-merge busy-main live QA proof follows landing.
