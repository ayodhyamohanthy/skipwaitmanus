# QA-admin-jobs-run-record-readback: extend the read-only admin-jobs Live QA mode to verify #7519's live run record and close it

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-300000000000000000000000000000000000000000.md) · row `docs/plans/rows/300000000000000000000000000000000000000000-QA-admin-jobs-run-record-readback.json` · branch `agent/queue/qa-admin-jobs-run-record-readback`.

| Field | Value |
|---|---|
| Task / tier | `QA-admin-jobs-run-record-readback` / Tier 2 |
| Lane / branch | `qa-admin-jobs-run-record-readback` / `agent/queue/qa-admin-jobs-run-record-readback` |
| Depends on | none |
| Tracked issue | #7519 |
| Out of scope | the job fix itself (PR #7596 done), other admin modes, any new switch, secret, schema or migration, any write on production, closing any other issue |
| Checked | main `300958b43f`, live API `8d3245d67bacd316975835fb249033353f897357`, D-300000000000000000000000000000000000000000 |

## Why

`QA-close-fixed-north-york-run-record` (PR #7685, merge `4807c8fca4`, row done) verified #7547 live and closed it; it left #7519 open because the post-deploy job-run record is admin-gated:

- `GET /api/admin/jobs` answers `401 {"error":"Sign in to continue"}` without an administrator session (18:50Z), and `scheduled_job.run_notes` activity rows live on the same admin-only `/api/admin/activity`.
- No existing Live QA mode reads either: the `admin-jobs-readback` mode (`scripts/liveQaAdminJobs.mjs`, D-1200000000) reads `/api/admin/job-sources`, `/api/admin/companies/import`, `/api/admin/jobs-coverage`, company pages, `/api/admin/company-referral-demand` and `/api/admin/activity` with `action=company_referral_demand.request` only.
- Public `/api/health/jobs` answers `ok: true` with `job-catalog-sync` not overdue (17:33Z and 18:02Z, after the 18:00Z tick) but exposes no run status, finishedAt, `publish:` note or activity row.

The fix is merged (PR #7596 `585d91f0c8`, fix `509b45cc49`, `OPS-run-record-honest` row done) and live (API `8d3245d67b` contains `585d91f0c8`); the packet `docs/plans/OPS-run-record-honest.md` records the post-deploy tick readback as unverified. What the readback needs: `GET /api/admin/jobs` (`server/scheduledJobsRoutes.ts:176-201`, `summarize()` gives the latest row `status`, `finishedAt`, `processed` per job) and one `scheduled_job.run_notes` activity row per job with notes (`server/scheduledJobsRoutes.ts:162-165`: `resourceId: job.name`, `metadata.windowKey`, `metadata.notes`, including the catalog sweep's `publish:` line with read/published/unchanged (304)/superseded/failed/closed counts). Both are readable with the fixed QA admin demo (D-542).

## What to build (`owns`)

`scripts/liveQaAdminJobs.mjs`, `scripts/liveQaAdminJobs.test.ts`, `docs/qa/admin-jobs-run-record-verification.md`, this packet and its row file.

- **Extend the existing manual-dispatch `admin-jobs-readback` Live QA mode** (no new mode, no new secret, no workflow input change unless a pin needs one) with one read-only admin check as the QA admin demo (D-542):
  - `GET /api/admin/jobs`: the `job-catalog-sync` entry's latest run is terminal — not `running` past its lease; `finishedAt` set; `status` `succeeded`, or `failed` with an `abandoned:` error from an abandoned run — and record the measured values.
  - `GET /api/admin/activity?action=scheduled_job.run_notes` (bounded pages): a `job-catalog-sync` row whose `metadata.notes` carries a `publish:` line with `read`, `published`, `unchanged (304)`, `superseded`, `failed` and `closed` counts, for a `windowKey` after the live deploy of `585d91f0c8`.
  - Record the measured booleans/values in the mode summary (no admin address, user id, secret or free text) and keep every existing leg and route allow-list unchanged.
- **Red-first pins** in `scripts/liveQaAdminJobs.test.ts`: the two new GET routes are in the allowed route list; a `job-catalog-sync` latest row still `running` fails the run; a missing `publish:` run-notes row fails; a passing record reports it; no admin email or secret reaches the summary or artifacts.
- **Close #7519** with one comment naming the live release sha, the measured record (job-catalog-sync latest status/finishedAt, the `publish:` counts and windowKey) and fixing commit PR #7596 `585d91f0c8`, once a dispatched `admin-jobs-readback` run passes on the release that carries `585d91f0c8`; otherwise leave #7519 open and report the failing check with the measured value. Write the evidence in `docs/qa/admin-jobs-run-record-verification.md`.
- **Acceptance:** red-first pins fail before and pass after; focused suites green; `pnpm check` and required CI on the exact head pass (D-082); one dispatched `admin-jobs-readback` run on main (QA admin demo, D-542) records the #7519 run-record readback and #7519 is closed with the evidence or left open with the failing check recorded.
- **Never:** write or mutate production state, sign in as anything but the fixed QA admin demo, add a switch/secret/schema/migration/dependency, or close any issue other than #7519.

## Sources

- Issue: #7519 (open, `bug` only, 31 Dec 2026).
- Fix: PR #7596 merge `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (15:36:40Z, fix `509b45cc49`); `docs/plans/OPS-run-record-honest.md`; `docs/plans/QA-close-fixed-north-york-run-record.md`; `docs/qa/fixed-north-york-run-record-verification.md`.
- Code: `server/scheduledJobsRoutes.ts:162-165,176-201`; `scripts/liveQaAdminJobs.mjs`; `server/scheduledJobRunner.ts`; `server/jobRunStore.ts`.
- Decisions: D-300000000000000000000000000000000000000000, D-50000000000000000000000, D-150000000000, D-542, D-409, D-153, D-437, D-434, D-200, D-085, D-515.
- Live at registration: `GET https://skipwait.me/api/health/ready` → `8d3245d67bacd316975835fb249033353f897357`; `GET https://skipwait.me/api/admin/jobs` → `401 {"error":"Sign in to continue"}`; `GET https://skipwait.me/api/health/jobs` → `ok: true`, `job-catalog-sync` not overdue.

## Status

- QA-admin-jobs-run-record-readback: done — 9683ebdb8a2249b41038e9b2af068dfae974668c — DeepSeek V4.1 Flash 1214 · 18f3 — 2027-01-01 — PR #7723 landed the `runRecord` leg (42/42 focused tests, `pnpm check`); dispatched `admin-jobs-readback` Live QA run 53032314935 passed on API+web `9683ebdb8a` (stableRelease true, failures none): `/api/admin/jobs` 200 private, no-store — `job-catalog-sync` latest run failed with `abandoned:` error, finishedAt 2026-12-31T20:30:28Z, windowKey 2026-12-31T20:00Z, processed 0, failed 0, overdue false; `/api/admin/activity?action=scheduled_job.run_notes` 200 private, no-store — one `job-catalog-sync` row windowKey 2026-12-31T19:00Z createdAt 2026-12-31T19:05:01Z with `publish: 216 read, 180 published, 29 unchanged (304), 0 superseded, 7 failed, 452 closed` (pagesRead 1, bounded false). Evidence: docs/qa/admin-jobs-run-record-verification.md. #7519 closed with the measured record and fix PR #7596 `585d91f0c8`.
