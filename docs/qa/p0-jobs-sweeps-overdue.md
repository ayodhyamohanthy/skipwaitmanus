# P0-jobs-sweeps-overdue: live readback and root cause

Task `P0-jobs-sweeps-overdue` (Tier 2, P0 release fix, D-752). Packet:
`docs/plans/P0-jobs-sweeps-overdue.md`.

## Live evidence before the fix (19 Dec 2026)

- 14:03 UTC: `GET https://skipwait.me/api/health/jobs` answered `ok: false` with exactly two overdue jobs,
  `board-discovery-sweep` and `jobs-index-sweep`; the other 35 registered jobs were `overdue: false`.
  `GET https://skipwait.me/status` showed `Requests down 2026-12-19 14:03 UTC`.
- 14:13 UTC: the same endpoint answered `ok: true` with both jobs `overdue: false`, after the 14:00 UTC
  tick completed them. `/status` showed Requests up.
- The 14:00 UTC tick had no deploy rollout during it. The 10:00, 11:00, 12:00 and 13:00 UTC ticks each
  overlapped a deploy rollout (`deploy-api.yml` "Deploy container image + worker" steps: 10:12:54,
  10:55:09, 11:56:18, 12:54:10 UTC; the next rollout started 14:09:54 UTC, still in release-gate at
  14:16 UTC).
- A cloud session has no admin session, so `/api/admin/jobs` and the Sentry Crons monitor were not read
  here; the cause is confirmed from the code and the live health reads.

## Root cause

The hourly tick runs all 37 registered jobs sequentially in one HTTP request from the Worker cron
(`src/worker.ts` `scheduled()` → `POST /api/internal/jobs/tick` → `runScheduledJobs`). Cloudflare Workers
cron triggers have a 15-minute wall-clock limit, and the Sentry Crons monitor `scheduled-jobs-tick` uses
`maxRuntime: 15`. The two heaviest jobs sit last in `SCHEDULED_JOBS`:

- `board-discovery-sweep`: up to 12 steps × 5 s gap plus request time (CDX index 15 s timeout; raw-index
  fallback cluster fetch 120 s, block fetch 30 s).
- `jobs-index-sweep`: up to 2 min ladder + 2 min recorded lane.

The first 35 jobs take about 10-14 minutes (`job-catalog-sync` 4 min, `careers-site-refresh` up to
2 min, `company-seo-refresh` ~1.4 min, plus the rest), so the two sweeps start at the edge of the
15-minute limit and are cut off when the tick runs long or a deploy restarts the container mid-tick.
That is why only these two jobs went overdue while the other 35 stayed fresh.

## Fix

- `wrangler.jsonc` declares a second cron trigger `30 * * * *` (`JOBS_SWEEPS_CRON` in
  `shared/jobsTick.ts`) beside the hourly `0 * * * *` (`JOBS_CRON`).
- `src/worker.ts` `scheduled()` sends `scope=sweeps` for the `:30` trigger and `scope=main` for the
  hourly trigger; the HMAC tick token is unchanged (`HMAC(JWT_SECRET, "jobs-tick:" + minute)`).
- `server/scheduledJobsRoutes.ts` filters the tick's jobs by scope with `jobInTickScope`
  (`shared/scheduledJobs.ts`): `scope=sweeps` runs only `board-discovery-sweep` and `jobs-index-sweep`;
  `scope=main` runs every other job; no scope (an older Worker during a deploy) runs every job as before;
  an unknown scope answers 400 and runs nothing.
- Both triggers are hourly, so `jobWindowKey(nowMs + 60 s, 60 min)` is the same hourly window for the
  `:00` and `:30` ticks: every job still runs once per window, and the `jobRuns` unique key keeps the
  single-flight lock.
- The `:30` sweeps tick checks in to its own Sentry Crons monitor `scheduled-jobs-sweeps-tick`
  (`30 * * * *`, `maxRuntime: 15`); the hourly tick keeps `scheduled-jobs-tick` (`0 * * * *`).
- No overdue rule, window, cap or D-452 (4) back-off changed; no schema, migration, switch, env key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Tests (red first)

- `server/scheduledJobsRoutes.test.ts`: `scope=sweeps` runs only the two sweeps; `scope=main` runs the
  rest; no scope runs all; an unknown scope answers 400 and runs nothing.
- `server/scheduledJobHeartbeat.test.ts`: the sweeps monitor slug/config and the per-scope check-ins.
- `server/scheduledJobsWorker.test.ts`: `wrangler.jsonc` declares `[JOBS_CRON, JOBS_SWEEPS_CRON]`; every
  job is in exactly one scope; the `:30` tick lands in the same hourly window as the `:00` tick;
  `scheduled()` selects the scope from `controller.cron`.
- Focused suites: 96/96 scheduled-jobs tests, 188/188 sweep tests; `pnpm check` clean.

## Live readback after deploy

Pending the deploy of this branch; the post-deploy readback is reported in the task's `--report` note
(D-520 (4)).
