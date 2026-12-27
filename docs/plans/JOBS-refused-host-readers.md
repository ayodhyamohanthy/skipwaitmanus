# JOBS-refused-host-readers: two career readers still request the hosts D-1211 refuses (HCLTech, Wipro, SAP)

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · L1.** [D-1253](../decisions/D-1253.md) · `agent/queue/jobs-refused-host-readers` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker looks up jobs at Wipro, HCLTech or SAP, or pastes a careers link there, and the shared career reader still requests those sites even though the employer's own terms forbid it (D-1211). The promise that we read only where robots.txt and terms allow must hold on every path, not only on the two that were fixed first. [D-452 (4)](../decisions/D-452.md).

## Evidence (24 Dec 2026)

Issue [#5461](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5461): `REFUSED_CAREER_HOSTS` and `refusedCareerHost()` (`server/jobSources/sourceAdmission.ts:238-266`) refuse `hcltech.com` and `wipro.com` by any path (their own terms forbid automated reading or copying) and `jobs.sap.com` (its pages challenge our client). The `careers_page` provider (D-1211) and the careers-site probe (`server/careersSite.ts`, D-1224 `JOBS-careers-probe-terms-refusal`) consult it. Two other readers reach the same hosts through the shared reader `permittedCareerRead` (`server/jobSources/careerRead.ts`) and never consult the list:

- **The worldwide jobs lookup's official-careers probe.** `probeOfficialCareers` (`server/jobSources/officialCareers.ts:24`) queues `https://<domain>/careers`, `https://www.<domain>/careers`, `https://jobs.<domain>/` and `https://careers.<domain>/`. It runs for every `GET /api/discovered-companies/jobs` lookup (`server/discoveredCompanyJobs.ts:211`). A lookup for `wipro.com` or `hcltech.com` therefore reads those addresses, robots.txt first.
- **A pasted job link.** `readJobPostingFromPage` (`server/search.ts:2200`) reads a pasted careers URL with `permittedCareerRead(careerIo, requestedUrl, "text")` after only the forbidden-job-link-host check, so a pasted `https://careers.wipro.com/...` link is read.

`permittedCareerRead` and its `readRobots` (`server/jobSources/careerRead.ts`) call `io.text`/`io.json` for any host after robots.txt; neither checks `refusedCareerHost()`.

## What to build (`owns`)

- **`server/jobSources/careerRead.ts`**: consult `refusedCareerHost()` once in the shared reader so every caller gets it. `permittedCareerRead` and `readRobots` answer `{ ok: false, reason: "refused_host" }` before any `io` call for a refused host — the parsed target host and every same-site redirect hop included. Accepted hosts, robots handling, pacing, redirects, caching and return shapes stay as today.
- **`server/jobSources/careerRead.test.ts`**: red-first tests that `permittedCareerRead` for a refused host (`hcltech.com`, `wipro.com`, `careers.wipro.com`, `jobs.sap.com`) makes zero `io` calls, robots.txt included; a same-site redirect from an allowed host into a refused host makes zero further `io` calls; an allowed host still reads as today.
- **`server/jobSources/officialCareers.test.ts`** (new): red-first test that `probeOfficialCareers` for `wipro.com` and `hcltech.com` makes zero `io` calls; a non-refused domain still probes as today.
- **`server/search.test.ts`**: red-first test that a pasted `https://careers.wipro.com/...` job link makes zero `io` calls through `readJobPostingFromPage`.
- **`docs/plans/JOBS-refused-host-readers.md`**, **`docs/plans/tasks/1469-JOBS-refused-host-readers.json`**, **`docs/plans/assignments.json`**: row state only.

Not in scope: changing `REFUSED_CAREER_HOSTS` or the D-452 (4) review, adding any other host, robots semantics, pacing, caching, any other provider's admission, or rebuilding the paths that already refuse (`careers_page`, `careersSite.ts`).

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- Every path that reads a careers URL (the worldwide lookup's official-careers probe, a pasted job link, `careers_page`, the careers-site probe) makes zero requests to `hcltech.com`, `wipro.com` or `jobs.sap.com` (subdomains included), robots.txt included; an allowed company still reads as today.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue [#5461](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5461).
- `server/jobSources/sourceAdmission.ts:238-266` (`REFUSED_CAREER_HOSTS`, `refusedCareerHost`); `server/jobSources/careerRead.ts` (`permittedCareerRead`, `readRobots`); `server/jobSources/officialCareers.ts:24`; `server/search.ts:2200`; `server/discoveredCompanyJobs.ts:211`.
- D-1211, D-1224, D-452 (4), D-437, D-153, D-434, D-200, D-085.

## Status

- JOBS-refused-host-readers: in progress — new-provider-18/deepseekv4.1-flash-1214 · 777e — 2026-12-25 — branch agent/queue/jobs-refused-host-readers.
- JOBS-refused-host-readers: built — Kimi k3.1 pro · 50ee — 2026-12-25 — takeover on branch agent/queue/jobs-refused-host-readers; preserved `3999ae3e1`, which makes `permittedCareerRead` and `readRobots` consult `refusedCareerHost()` before any `io` call (same-site redirect hops included) so the official-careers probe and a pasted careers link make zero requests to `hcltech.com`, `wipro.com`, `careers.wipro.com` and `jobs.sap.com`; focused `server/jobSources/careerRead.test.ts` 26/26, `server/jobSources/officialCareers.test.ts` 3/3 and `server/search.test.ts` 674/674 pass. Full gate on the branch merged with latest main and required CI on the exact head remain.
- JOBS-refused-host-readers: fixed — Kimi k3.1 pro · 50ee — 2026-12-25 — CI `unit tests (shard 2/3)` failed in `server/careersSite.test.ts`: the shared reader's early refusal bypassed the probe's refusal-recording wrapper, so the SAP jobs detail lost its refused-host sentence. `permittedCareerRead` now accepts an optional refusal observer (return shape unchanged) and `detectCareersSite`'s read records the refused entry through it; `server/careersSite.ts` added to owns. Focused `careersSite.test.ts` 53/53, `careerRead.test.ts` 26/26, `officialCareers.test.ts` 3/3 and `search.test.ts` 674/674 pass.
- JOBS-refused-host-readers: done — new-provider-20/deepseekv4.1-flash-1214 · 9636 — 2026-12-25 — D-942 landed-report resync: latest landed report (Kimi k3.1 pro · 50ee) names PR #5640 merged 5652a0cbb (head b7594a462, required CI green); row marked done in docs/plans/assignments.json.
