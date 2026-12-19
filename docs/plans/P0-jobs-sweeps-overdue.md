# P0-jobs-sweeps-overdue: the hourly board-discovery-sweep and jobs-index-sweep are overdue on live (light 6 red)

| Field | Value |
|---|---|
| Task / tier | `P0-jobs-sweeps-overdue` / Tier 2 |
| Lane / branch | `p0-jobs-sweeps-overdue` / `agent/queue/p0-jobs-sweeps-overdue` |
| Depends on | none |
| Tracked issue | none yet (register one when the fix lands, D-591) |
| Checked | main `ad889d86c`, D-752 |

## Why

The live release `1fe9f1173` is red on D-212 light 6 (Watched): `GET https://skipwait.me/api/health/jobs`
answers `ok: false` with exactly two jobs overdue — `board-discovery-sweep` and `jobs-index-sweep` — while
the other 35 registered jobs are not overdue. The public `/status` page reads the same probe (`jobs` →
`/api/health/jobs`, `watchdog/src/core.ts:34`, `functions/status.ts:17`), so it shows **Requests: down**
to every visitor. Under D-212/D-520 (5) a red light 4-7 holds every landing except the registered release
fix and documentation-only pull requests, so this row is the registered fix (`Fixes release:` below).

Measured 2026-12-19 14:03 UTC:

- `GET https://skipwait.me/api/health/jobs` → `{"ok":false,...}`; overdue: `board-discovery-sweep`,
  `jobs-index-sweep`; every other job `overdue: false` (including `job-catalog-sync`, `open-referrals-sweep`
  and `jobs-freshness-watchdog`).
- `GET https://skipwait.me/status` → `Requests down 2026-12-19 14:03 UTC`; Search, Sign-in, Email codes and
  Payments up.
- Live web `1fe9f1173761909a07e3467e6a7e7b00d73fbe68`; live API `8e6aab03b464fee802976a7fb310d2a517d8b0c3`
  (deployed 12:54 UTC).
- Both overdue jobs are the **last two** in `SCHEDULED_JOB_NAMES` (`server/scheduledJobRegistry.ts:344,353`),
  hourly (`windowMs: 60 * MINUTE`), and `isJobOverdue` allows `OVERDUE_WINDOWS = 3` windows
  (`server/scheduledJobsRoutes.ts:72-75`), so their last success is before about 11:03 UTC.
- The tick runs all 37 jobs **sequentially in one HTTP request** from the Worker cron
  (`src/worker.ts` `scheduled()` → `POST /api/internal/jobs/tick` → `runScheduledJobs`,
  `server/scheduledJobRunner.ts`). Cloudflare Workers cron triggers have a **15-minute wall-clock limit**
  (https://developers.cloudflare.com/workers/platform/limits/), and the Sentry Crons monitor
  `scheduled-jobs-tick` uses `maxRuntime: 15` (`server/scheduledJobHeartbeat.ts:18-28`).
- The jobs before the two sweeps already carry large budgets: `job-catalog-sync` 4 min
  (`server/jobSources/catalogSyncStore.ts:20`), `company-seo-refresh` 25 copies 4 at a time 12 s each,
  `board-discovery-sweep` 12 steps × 5 s gap with a 15 s request timeout
  (`server/boardDiscoveryIntegration.ts:44-45,134`), `jobs-index-sweep` 2 min ladder + 2 min lane
  (`shared/jobsIndex.ts:25`, `server/jobsIndexSweep.ts:499,512`).
- Recent changes in the window: `e71f3a09f` (10:13 UTC, JOBS-india-readable-boards, commit `ca3f6c1b1`)
  changed `server/jobsIndexSweep.ts` (lane throttle snapshot) and `server/jobsIndexSeedBoards.ts` (three
  Indian boards first); `8e6aab03b` (12:54 UTC, GROUP-api) added three `group-plan-*` jobs to the tick.
- The owner's 19 Dec request (D-749, JOBS-india-readable-boards) moved three Indian recorded boards
  (Fam, Athena Education, Playpower Labs) to the front of the recorded lane; while `jobs-index-sweep` is
  overdue they cannot be admitted — live `GET /api/search?q=Athena%20Education` and `?q=Playpower` list the
  companies with 0 jobs.

## What to build (`owns`)

1. **Read the evidence first.** As admin, `GET /api/admin/jobs` (or the `jobRuns` rows for
   `board-discovery-sweep` and `jobs-index-sweep`): last outcome, error, attempt, processed/failed, and the
   Sentry Crons monitor `scheduled-jobs-tick` (duration, error). Decide which of the two causes it is:
   - **The tick is cut off before the last two jobs** (the tick exceeds the Worker's 15-minute wall-clock
     limit or the container request ends early): bound the tick so every registered job runs inside it —
     e.g. split the two sweeps onto their own cron trigger in `wrangler.jsonc` (a second `crons` entry
     calling the same tick with a job filter, or a separate tick path), or move the two sweeps earlier and
     keep every job's own window and budget. A second cron entry is a runtime config change and is allowed
     for this P0 fix; keep the same Worker, the same HMAC tick contract and the same job windows.
   - **A sweep fails on its own** (a thrown error, a failing board, a DB error, a timeout): fix the root
     cause in the sweep, with a red-first test.
2. **Never weaken the overdue rule, the windows, the caps or the D-452 (4) back-off** to make the light go
   green. The health endpoint must answer `ok: true` because both jobs really succeeded.
3. **Tests:** a red-first test for the root cause; the scheduled-jobs contract tests
   (`server/scheduledJobsContract.test.ts`), the runner/route/heartbeat tests and the sweep tests stay
   green; if a second cron trigger is added, a test pins that every job still runs once per its own window.
4. **Live proof:** after deploy, `GET https://skipwait.me/api/health/jobs` answers `ok: true` with both
   jobs `overdue: false`, `GET https://skipwait.me/status` shows Requests up, and the picker's light 6 is
   green. Record the readback in `docs/qa/p0-jobs-sweeps-overdue.md`.

No change to what a seeker sees, no schema, migration, switch, price, money, login, identity, privacy or
legal-text change; no new dependency.

## 10/10 precheck (D-437)

- **Every visitor** sees the true service state on `/status` (Requests up) and the live release can land
  again; the two sweeps keep growing the job catalog and the board discovery under their existing caps.
- **Truth:** the light goes green only from a real succeeded run; the overdue rule and windows are
  unchanged.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** the fix is a bounded code/config change; the rollback is the previous commit.

## Acceptance

- `GET /api/health/jobs` answers `ok: true` with `board-discovery-sweep` and `jobs-index-sweep`
  `overdue: false` on live; `/status` shows Requests up; D-212 light 6 is green.
- The root cause is named with its evidence (job run row or Sentry Crons monitor) and pinned by a
  red-first test.
- Required CI green on the exact head; live readback recorded in `docs/qa/p0-jobs-sweeps-overdue.md`.

## Sources

- Live reads 2026-12-19 14:03 UTC: `https://skipwait.me/api/health/jobs`, `https://skipwait.me/status`,
  `https://skipwait.me/api/health`.
- `server/scheduledJobRegistry.ts`, `server/scheduledJobsRoutes.ts`, `server/scheduledJobRunner.ts`,
  `server/scheduledJobHeartbeat.ts`, `server/boardDiscoveryIntegration.ts`, `server/jobsIndexSweep.ts`,
  `shared/jobsIndex.ts`, `src/worker.ts`, `wrangler.jsonc`.
- D-212, D-520 (5), D-019, D-434, D-085, D-752.

## Status

- P0-jobs-sweeps-overdue: done — 2b1bd2450 — DeepSeek V4.1 Flash 1214 · 07dc — 2026-12-19 — branch agent/queue/p0-jobs-sweeps-overdue
- Root cause and fix recorded in `docs/qa/p0-jobs-sweeps-overdue.md`: the hourly tick ran all 37 jobs in one request and the last two heavy sweeps were cut off at the Worker's 15-minute limit; the `:30` sweeps tick now runs only `board-discovery-sweep` and `jobs-index-sweep`. Red-first tests green (96 scheduled-jobs + 188 sweep tests), `pnpm check` clean; live readback pending deploy.
- 19 Dec 2026: registered by CEO review D-752 under D-200; docs-only carrier. The live release is red on
  light 6 and the public `/status` page shows Requests down; this row is the registered release fix.
