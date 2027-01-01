# QA-admin-jobs-readback: one manual-dispatch Live QA mode that proves the remaining admin-gated jobs readbacks as the QA admin demo

| Field | Value |
|---|---|
| Task / tier | `QA-admin-jobs-readback` / Tier 2 |
| Lane / branch | `qa-admin-jobs-readback` / `agent/queue/qa-admin-jobs-readback` |
| Packet | `docs/plans/QA-admin-jobs-readback.md` |
| Checked | main `c070a8d8c7071077edd67c2d2d8c2d86b8f6ef78`, D-1200000000 (CEO review, 31 Dec 2026) |
| Depends on | none |

## Why

Four open rows carry `needsAccess: "admin-session"` and each reason says some form of "the owner holds the admin login and no live QA mode signs in to /admin":

- **`P1-job-source-create-bounded`** (row 1405, `owner`): one live admin `POST /api/admin/job-sources` for a slow board that answers `422 board_unproven` within 20 s and writes nothing.
- **`JOBS-company-registries-wire`** (row 1397, `todo`): the admin company import preview (`POST /api/admin/companies/import`) shows a `registryMatches` entry for a known company and Companies House stays `no_key` until the owner's key is set.
- **`JOBS-coverage-report`** (row 0090, `todo`): the signed-in live admin panel/API response, keyboard/screen-reader checks and 1280/390/320 captures (its Monday-email receipt stays the owner's leg, D-1200000000 (d)).
- **`JOBS-official-feeds-wire`** (row 1395, `owner` for the §3.17 ruling only): the live JobTech readback — an administrator creates a Swedish public-agency company (e.g. Arbetsförmedlingen) and a verified `jobtech` source on production, then reads back `/api/jobs/results` and the company page.

That premise stopped being true on 25 Dec 2026. The fixed production QA admin demo `admin@reviewer.skipwait.me` is built and shipped (`QA-admin-demo-access` done, D-542 (2); `REVIEWER_ALLOW_ADMIN=true` at `wrangler.jsonc:149`; `server/_core/reviewerLogin.ts:84-86` sets its account role to `admin`), and the manual-dispatch Live QA modes `admin-ops` and `admin-flow-health` already sign in as it with the masked repository secret `REVIEWER_ADMIN_PASSWORD` (`QA-admin-ops-mode` and `QA-admin-flow-health` done 25 Dec 2026; live dispatch `51752213113` passed: "the QA admin demo signed in with the admin role"). Every admin gate these legs call checks `role === "admin"` (`server/companyDirectoryRoutes.ts:155`, `server/jobCatalogRoutes.ts:439,471`, `server/jobsCoverageRoutes.ts:50`), so a manual-dispatch mode using the same sign-in reaches them with no session holding the password (D-373 (3)).

## What to build (`owns`)

- **`.github/workflows/live-qa.yml`**: add `admin-jobs-readback` to the `mode` input options and a manual-dispatch-only job (`if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-jobs-readback'`) on `ubuntu-24.04` that masks `REVIEWER_ADMIN_PASSWORD`, runs `node scripts/live-qa-admin-jobs.mjs`, and uploads the redacted summary and captures as an artifact. Keep every existing mode and job unchanged.
- **`scripts/live-qa-admin-jobs.mjs`** (new entry) and **`scripts/liveQaAdminJobs.mjs`** (new config, checks, summary shape, redaction, runner): sign in as the fixed QA admin demo (`admin@reviewer.skipwait.me`, `REVIEWER_ADMIN_PASSWORD`) through `POST /api/auth/reviewer/sign-in` and verify the identity and `admin` role, then in one run prove:
  1. **Bounded job-source refusal:** `POST /api/admin/job-sources` with `{ companySlug, provider, boardToken, evidenceUrl }` for a board that cannot be proved inside the 20 s bound answers `422` with `code: "board_unproven"` within the 20 s bound (plus a small network allowance), and `GET /api/admin/job-sources?slug=<companySlug>` shows no source row was written. Pick the board deliberately and record the elapsed time; if no board that actually exceeds the bound can be named, record that one leg as unproven and close the other three (D-1200000000 (3)).
  2. **Registry import preview:** `POST /api/admin/companies/import` with `apply: false` and one known company row returns `200` with a `plan` whose row carries a non-empty `registryMatches` array (`registryDegraded`, `registrySources` recorded), and Companies House reports `no_key` while the owner's `COMPANIES_HOUSE_API_KEY` is unset.
  3. **Jobs coverage:** `GET /api/admin/jobs-coverage` returns `200` with the report; the `/admin` Jobs coverage panel renders signed in at 1280x900, 390x844 and 320x640 with no error state, no horizontal scroll, keyboard and screen-reader checks, honest loading/empty/error/retry states and figures matching the API answer; captures are of the panel alone (no unmasked admin page) and redacted.
  4. **JobTech live readback:** `POST /api/admin/companies` creates the Swedish public-agency company (e.g. Arbetsförmedlingen, its official domain) and `POST /api/admin/job-sources` registers the verified `jobtech` source (`provider: "jobtech"`, `boardToken` = the employer name, `evidenceUrl` the employer's own careers page), then `GET /api/jobs/results?q=<employer>` returns jobs and the company page serves them. These are the real production directory rows the feature is meant to add (not test data) and are left in place; the mode is idempotent — an existing company or a `409 already_registered` source is treated as present and read back, never duplicated — and it records the created ids in the redacted summary.
- **`scripts/liveQaAdminJobs.test.ts`** (red first): the pure contracts (sign-in identity check, each leg's expected status/shape, elapsed-bound check, no-write check, idempotent 409 handling, summary shape, redaction never printing the email or password, manual-only workflow pin).
- **`scripts/ciMarkerSkip.test.ts`**: update the Playwright job inventory for the new manual-only job (the QA-admin-flow-health precedent).
- **This packet** and **`docs/plans/rows/1200000000-QA-admin-jobs-readback.json`**.

No other files are owned. No change to the job-source, company-import, jobs-coverage or JobTech route code, schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## Never

- Never run on push, pull_request, schedule or workflow_run; never use the founder account; never fail open without `REVIEWER_ADMIN_PASSWORD`.
- Never print, capture or store the admin email or password in an artifact; redact before writing.
- Never spend, pay, send email or mutate a row outside the four named admin calls; the JobTech company and source are the only persistent writes and are left in place on purpose.
- Never treat a missing leg as a pass: a failed sign-in or check is a named finding in the summary.

## 10/10 precheck (D-437)

- **Any operator:** one dispatch proves all four admin legs with a redacted summary and captures; the rows named in D-1200000000 close against that run.
- **Truth:** real live responses, real elapsed time, no simulated fixtures; a leg that cannot be shown is reported as unproven, never green.
- **Failure stays honest:** a wrong status, a written row, a slow-beyond-bound answer, an error state or a missing panel is a finding with its evidence.
- **No new cost or risk:** GitHub-hosted minutes only; no paid service, secret, dependency, schema or product change.

## Acceptance

- Red-first tests fail before the mode and pass after; affected suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A dispatched `mode=admin-jobs-readback` run on live passes and its redacted summary records the four legs (bounded refusal, registry preview, coverage API/panel, JobTech readback) with the observed answers and elapsed time; captures are uploaded.
- `P1-job-source-create-bounded` and `JOBS-company-registries-wire` close against that run; `JOBS-coverage-report`'s admin legs close and its remaining Monday-email receipt stays the owner's; `JOBS-official-feeds-wire`'s live readback closes and its §3.17 ruling stays the owner's.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity, privacy, legal or ranking-order change.

## Sources

- Row files `docs/plans/rows/1395-JOBS-official-feeds-wire.json`, `1405-P1-job-source-create-bounded.json`, `1397-JOBS-company-registries-wire.json`, `0090-JOBS-coverage-report.json` and their reasons.
- `server/_core/reviewerLogin.ts:84-86,119`; `wrangler.jsonc:149`; `.github/workflows/live-qa.yml` (`admin-ops` :855, `admin-flow-health` :904); `scripts/liveQaPrivacy.mjs:17`; `scripts/liveQaAdminFlowHealth.mjs:356`; `docs/plans/QA-admin-flow-health.md` Status (live dispatch `51752213113`); `server/companyDirectoryRoutes.ts:152-159,366,381-396`; `server/jobCatalogRoutes.ts:176,191-203,237-245,436-439,468-474,647`; `server/jobsCoverageRoutes.ts:50`; `server/companyDirectoryImport.ts:41-79`; `shared/companyImport.ts:23-33`; `server/jobSources/officialFeeds.ts:13-22,131`; `server/dailyOpsCheck.ts:176-190`.
- Decisions: D-1200000000, D-542, D-400, D-1028, D-1209, D-1221, D-1228, D-1240, D-497, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-admin-jobs-readback: done — d16223a75f — verification re-sync DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-31 — PR #7448 merged d16223a75f98baf2e177d02ee7720095e7011381 (head f746048125c3f0ce105b60974fea2ca0e55bb13a). Live dispatch run 52916190180 (workflow_dispatch, mode admin-jobs-readback, head d16223a75f, 2026-12-31 06:29:56Z–06:50:26Z) passed: admin-jobs-readback job success, QA admin demo sign-in ok (identityVerified true, status 200), summary release api/web 922c9f57b871e6dae5a59dc2ab6874b64129dac2 stableRelease true; artifact live-qa-admin-jobs-readback-922c9f57b871e6dae5a59dc2ab6874b64129dac2 (25 files, 898,920 bytes). Legs: (1) boundedRefusal — unproven as a >20 s slow-board case because no board exceeding the bound was shown (D-1200000000 (3)); the live POST /api/admin/job-sources answered 422 board_unproven in 1667 ms against the 20000 ms bound and wrote no row (matchesBefore 0, matchesAfter 0, companySlug skipwait, provider greenhouse); (2) registryPreview verified — 200, decision add, 8 registryMatches, degraded false, sources gleif/sec-edgar/companies-house ok (Companies House ok, key now configured), problems []; (3) coverage verified — GET /api/admin/jobs-coverage 200, catalogState ok, topSearchedState disabled; panel verified signed in at 1280/390/320 in ready, simulated empty, simulated error and retry states, no horizontal scroll, no page errors, figures match API, keyboard reachable/activated; (4) jobTech verified — companyId 891 (created), sourceId 795 (created), 35 /api/jobs/results jobs and 35 company-page jobs, production directory rows left in place. Remaining owner legs unchanged: JOBS-coverage-report Monday-email receipt stays owner; JOBS-official-feeds-wire §3.17 ruling stays owner; P1-job-source-create-bounded's actual slow-board-exceeds-20s case remains unproven in this run.
- Evidence — QA-admin-jobs-readback — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 1ab7 — 2026-12-31
  Branch agent/queue/qa-admin-jobs-readback @ f76b5c9103, merged with origin/main a4a5d436d9
  Red first: scripts/liveQaAdminJobs.test.ts failed to load (module missing) before scripts/liveQaAdminJobs.mjs; 28 tests pass
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · vitest 1993 files passed, 7 skipped, 8 load flakes pass serially, 3 known Mac-env script tests fail (branchHygiene, syncClone, syncTidy) · build 0
  Live: not dispatched yet; mode=admin-jobs-readback runs on main after landing
  Left out / follow-ups: live dispatch; the four rows close against that run; JOBS-official-feeds-wire §3.17 ruling and JOBS-coverage-report Monday-email receipt stay owner
