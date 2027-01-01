# Job-catalog-sync run-record readback — live verification (#7519)

Task `QA-admin-jobs-run-record-readback` (decision D-300000000000000000000000000000000000000000, packet `docs/plans/QA-admin-jobs-run-record-readback.md`, branch `agent/queue/qa-admin-jobs-run-record-readback`). Measured 31 Dec 2026 20:35Z–20:38Z UTC by dispatched Live QA mode `admin-jobs-readback` (run [53032314935](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53032314935), QA admin demo, D-542).

## Live release

- API: `GET https://skipwait.me/api/health/ready` → `9683ebdb8a2249b41038e9b2af068dfae974668c`.
- Web: `<meta name="git-commit">` → `9683ebdb8a2249b41038e9b2af068dfae974668c`.
- Summary artifact: `live-qa-admin-jobs-readback-9683ebdb8a2249b41038e9b2af068dfae974668c` (`summary.json`): `stableRelease: true`, `failureCode: null`, `failures: []`, admin demo identity verified (status 200).
- `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (PR #7596, fix `509b45cc49`) is in the release history; the `scheduled_job.run_notes` window checked is `2026-12-31T19:00Z`, after the fix went live.

## Measured run record (`legs.runRecord`, status `verified`)

- `GET /api/admin/jobs` → 200, `cache-control: private, no-store`.
  - `job-catalog-sync` latest run: `status: failed` with an `abandoned:` error (an abandoned run whose lease expired before an outcome; accepted by the check), `finishedAt: 2026-12-31T20:30:28.000Z`, `windowKey: 2026-12-31T20:00Z`, `processed: 0`, `failed: 0`, `overdue: false`. Not stuck at `running`, and `finishedAt` is set.
- `GET /api/admin/activity?action=scheduled_job.run_notes&limit=250` → 200, `cache-control: private, no-store`, 1 page read (`bounded: false`).
  - One `job-catalog-sync` row: `windowKey: 2026-12-31T19:00Z`, `createdAt: 2026-12-31T19:05:01.000Z`, `metadata.notes` carries `publish: 216 read, 180 published, 29 unchanged (304), 0 superseded, 7 failed, 452 closed`.

## Other legs in the same run

- `registryPreview`, `coverage`, `jobTech`: verified.
- `boundedRefusal`, `demandRanking`: recorded unproven with their existing honest reasons (not part of #7519).
- The run summary records only measured values: no admin email, user id, password or free-text note appears in the summary or artifacts.

## Result

#7519 **PASSED and closed**: the live run record is honest (latest run terminal, not stuck `running`, `finishedAt` set, abandoned failure named) and the catalog sweep's `publish:` counts are recorded in `scheduled_job.run_notes`. Fixing change: PR #7596 `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (commit `509b45cc49`). Closing comment on #7519 names the live release sha, the measured values above and the fixing commit.
