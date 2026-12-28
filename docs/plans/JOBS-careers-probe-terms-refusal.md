# JOBS-careers-probe-terms-refusal: the careers-site probe reads employer sites whose terms forbid automated reading (HCLTech, Wipro)

| Field | Value |
|---|---|
| Task / tier | `JOBS-careers-probe-terms-refusal` / Tier 2 |
| Lane / branch | `jobs-careers-probe-terms-refusal` / `agent/queue/jobs-careers-probe-terms-refusal` |
| Packet | `docs/plans/JOBS-careers-probe-terms-refusal.md` |
| Depends on | none |
| Checked | main `828fa1c50`, D-1224 |

## Why

The careers-site probe (`server/careersSite.ts`, `CAREERS_SITE_ENABLED = true`) reads an employer's own site to find its careers link and, where no board is readable, the JobPosting data on its job pages. It honours robots.txt, but it has no per-employer terms refusal. D-1211 added `REFUSED_CAREER_HOSTS` and `refusedCareerHost()` to `server/jobSources/sourceAdmission.ts` (HCLTech, Wipro, SAP) and `server/jobSources/careersPage.ts` consults them; the probe does not.

Live 24 Dec 2026 (issue #5381): `GET /api/careers-site?name=Wipro&domain=wipro.com` answered `careersUrl https://careers.wipro.com/`, `checkedAt 2026-12-24T13:23:27Z`, so the probe visited wipro.com that day; `name=HCLTech&domain=hcltech.com` answered `careersUrl null, checkedAt null` (the check did not settle inside the route's 8 s wait, so the next view or the hourly refresh would read it). HCLTech's terms forbid any automated crawl or spider of its website; Wipro's disclaimer forbids copying or reproducing material without written permission (both quoted in `REFUSED_CAREER_HOSTS`, D-1211).

## What to build (`owns`)

- **`server/careersSite.ts`**: consult `refusedCareerHost()` before any request. At the top of `detectCareersSite` (line 139), a refused `company.domain` returns the existing "nothing to read" result (`state: "none"`, `careersUrl: null`, `board: null`, `schemaJobs: null`, `checkedAt: nowMs`, a `detail` naming the refusal) with zero network requests. Also check the host of every URL the probe would read (the homepage, sitemap, careers page and job pages) so a link or redirect to a refused host is never followed. The same refusal covers the hourly `careers-site-refresh` job, because it goes through `detectCareersSite`.
- **`server/careersSite.test.ts`**: red-first tests that a refused domain (hcltech.com, wipro.com, jobs.sap.com and a subdomain such as careers.wipro.com) makes no `io.text`/`io.json` call and returns the none state with the refusal detail; a non-refused domain still reads as today; a refusal is not cached as a found site.
- **`docs/plans/JOBS-careers-probe-terms-refusal.md`**: Status entry with the proof.

## Never

- Do not read HCLTech, Wipro or SAP by any path (rendering, sitemap, posting pages) — D-1211.
- Do not change `REFUSED_CAREER_HOSTS`, the D-452 (4) review, robots handling, pacing, the cache shape, any other provider's admission, or add a stored hand-checked careers URL in this row.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- Live readback after deploy: `GET /api/careers-site?name=Wipro&domain=wipro.com` and `name=HCLTech&domain=hcltech.com` answer `careersUrl: null` with no probe request to the refused host, and a non-refused company still resolves its careers page.
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Status

- JOBS-careers-probe-terms-refusal: in progress — DeepSeek V4.1 Flash · 914c — 2026-12-24 — branch agent/queue/jobs-careers-probe-terms-refusal
- JOBS-careers-probe-terms-refusal: done — 8433daa74 — Claude Code · db76, 2026-12-24 — took over from DeepSeek V4.1 Flash · 914c (quiet since 17:35 UTC, no code pushed). Red first: 8 new tests in `server/careersSite.test.ts`, 7 failed at 29a029da1 because the probe requested the refused host (the suffix-of-label guard passed already), and all pass at 8433daa74. A refused official domain (hcltech.com, www.hcltech.com, wipro.com, careers.wipro.com, jobs.sap.com) makes zero `io` calls, robots.txt included, and settles `none` with the D-1211 refusal and its evidence in `detail`. On a permitted site (sap.com), a careers link, a same-site redirect hop and sitemap job pages on jobs.sap.com are never requested. notwipro.com still reads. A refusal caches as `none` and the hourly refresh reads nothing. Probe suites: `careersSite`, `careersSite.release`, `careersSiteRoutes`, `discoveredCompanyJobs.careersFreshness`, `discoveredCompanyJobs.careersRetry`, `careersPage` and `sourceAdmission`, 129 passed; `pnpm check` passed. The worldwide lookup's official-careers probe and the pasted-link read in `search.ts` still reach refused hosts through the shared reader; they are outside this packet and are filed as #5461. Live leg after deploy: `GET /api/careers-site?name=Wipro&domain=wipro.com` and `name=HCLTech&domain=hcltech.com` answer `careersUrl: null`, and a non-refused company still resolves its careers page.
