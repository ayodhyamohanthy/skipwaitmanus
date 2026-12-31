# Fixed North York location filter and job-run record — live verification (#7547, #7519)

Task `QA-close-fixed-north-york-run-record` (decision D-50000000000000000000000, packet `docs/plans/QA-close-fixed-north-york-run-record.md`, branch `agent/queue/qa-close-fixed-north-york-run-record`). Measured 31 Dec 2026 17:25Z–18:05Z from this Mac over the public internet.

## Live release

- API: `GET https://skipwait.me/api/health/ready` → `29ee2ecd045983cd54a67fab01e02c06191abbc9` (read three times, 17:32Z–17:33Z).
- Web: page `<meta name="git-commit">` → `29ee2ecd045983cd54a67fab01e02c06191abbc9`.
- `git merge-base --is-ancestor` against that release: `b029f94a6efb71de7c2ffc1cc714caad5625bdc9` (PR #7550, the #7547 fix) present; `585d91f0c88aa13753e3bb5c58dc0d84e2e68a87` (PR #7596, the #7519 fix, commit `509b45cc49`) present.
- Later at 18:02Z the API served `8d3245d67bacd316975835fb249033353f897357`, which also contains both fix merges (checked with `git merge-base --is-ancestor`).

## #7547 — York, England filter — PASSED, issue closed

| Request (17:31Z–17:33Z) | Status | `total` | Measured result |
|---|---|---|---|
| `GET https://skipwait.me/api/jobs/results?location=York%2C%20England` | 200 | 1 | one job `Field Sales Executive` at `["York, England, United Kingdom"]`; `facets.locations["York, England, United Kingdom"]` = 1; no North York / Ontario job |
| `GET https://skipwait.me/api/jobs/results?location=York%2C%20England%2C%20United%20Kingdom` | 200 | 1 | the same single `Field Sales Executive` job at `["York, England, United Kingdom"]`; facet = 1 |

- Control: `GET https://skipwait.me/api/jobs/results?location=North%20York%2C%20Ontario%2C%20Canada` → 200, `total: 0`.
- Before the fix (issue #7547): `location=York, England` returned 3 jobs, 2 of them `North York / Ontario, Canada`. After the live release `29ee2ecd04` (which contains PR #7550 `b029f94a6e`), only the England job is returned.
- Closed #7547 at 2026-12-31T17:34:41Z with one comment naming the live release sha, the measured totals/facets and fixing commit PR #7550 `b029f94a6e`.

## #7519 — job-catalog-sync run record — NOT PASSED (issue stays open)

- The live release `29ee2ecd04` contains the fix merge `585d91f0c8` / commit `509b45cc49` (PR #7596; ancestry above).
- Public health readback: `GET https://skipwait.me/api/health/jobs` → `ok: true`, `job-catalog-sync: {"name":"job-catalog-sync","overdue":false}` at 17:33Z and again after the 18:00Z hourly tick at 18:02Z (live API now `8d3245d67bacd316975835fb249033353f897357`, which also contains both fixes; `/api/health/jobs` still `ok: true`, `job-catalog-sync` not overdue).
- Admin record readback check: `GET https://skipwait.me/api/admin/jobs` without an administrator session answers `401 {"error":"Sign in to continue"}` (17:34Z; the route requires `role === "admin"`). `scheduled_job.run_notes` rows live on the same admin-gated `/api/admin/activity`, and no existing Live QA mode reads `/api/admin/jobs` or the run-notes activity (the `admin-jobs-readback` mode reads `/api/admin/job-sources`, `/api/admin/companies/import`, `/api/admin/jobs-coverage`, company pages, `/api/admin/company-referral-demand` and `/api/admin/activity` filtered to `company_referral_demand.request`).
- Therefore the post-deploy run-record check (no `job-catalog-sync` row stuck `running` past its lease, a `publish:` note with read/published/unchanged/superseded/failed/closed counts recorded, `scheduled_job.run_notes` written) is **not verified** here; #7519 stays open and needs an administrator-session (QA admin demo, D-542) readback of `/api/admin/jobs` and a `scheduled_job.run_notes` activity row after a tick on the release containing `585d91f0c8`.

## Summary

| Issue | Live release check on `29ee2ecd04` | Result | Issue state |
|---|---|---|---|
| #7547 | `location=York, England` and `location=York, England, United Kingdom` | PASS — `total: 1`, only the England job, facet 1 | Closed 31 Dec 2026 17:34:41Z |
| #7519 | Live contains the fix; `/api/health/jobs` ok, `job-catalog-sync` not overdue; admin record readback returns 401 without an admin session | NOT PASSED — admin-gated readback not available in this docs-only change | Left open |
