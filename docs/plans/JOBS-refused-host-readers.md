# JOBS-refused-host-readers: two career readers still request D-1211 refused hosts (#5461)

| Field | Value |
|---|---|
| Task / tier | `JOBS-refused-host-readers` / Tier 2 |
| Lane / branch | `jobs-refused-host-readers` / `agent/queue/jobs-refused-host-readers` |
| Packet | `docs/plans/JOBS-refused-host-readers.md` |
| Checked | main `030256147`, D-1261 |
| Depends on | none |

## Why

Issue [#5461](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5461) (24 Dec 2026, `bug`): D-1211 refuses
three career hosts by any path — `hcltech.com` and `wipro.com` (their own terms forbid automated reading) and
`jobs.sap.com` (its pages challenge our client). The list is `REFUSED_CAREER_HOSTS` and `refusedCareerHost()` in
`server/jobSources/sourceAdmission.ts:238,262`.

Two readers already consult it:
- the `careers_page` provider (`server/jobSources/careersPage.ts:171`, D-1211);
- the careers-site probe (`server/careersSite.ts:151,169`, JOBS-careers-probe-terms-refusal, D-1224).

Two other readers reach the same hosts through the shared reader `permittedCareerRead`
(`server/jobSources/careerRead.ts`), and neither consults the list:
1. **The worldwide jobs lookup's official-careers probe.** `probeOfficialCareers`
   (`server/jobSources/officialCareers.ts:24`) queues `https://<domain>/careers`,
   `https://www.<domain>/careers`, `https://jobs.<domain>/` and `https://careers.<domain>/`. It runs for every
   `GET /api/discovered-companies/jobs` lookup (`server/discoveredCompanyJobs.ts:211`). A lookup for `wipro.com`
   or `hcltech.com` therefore reads those addresses, robots.txt first.
2. **A pasted job link.** `server/search.ts:2200` reads a pasted careers URL with
   `permittedCareerRead(careerIo, requestedUrl, "text")` after only the forbidden-job-link-host check. A pasted
   `https://careers.wipro.com/...` link is read.

**The person's moment (D-454).** A seeker pastes a Wipro or HCLTech job link, or looks up the company. They
expect the same honest answer as any other company; they do not expect us to read a site whose terms forbid it.

**The principle.** D-452 (4) and D-1211: read only where robots.txt and published terms allow. A refusal is
enforced once in the shared reader so every caller gets it, never per caller.

## What to build (`owns`)

**`server/jobSources/careerRead.ts`: consult the refusal list once in the shared reader.**
- In `permittedCareerRead` and `readRobots`, answer `{ ok: false, reason: "refused_host" }` before any `io` call
  for a refused host (`refusedCareerHost(hostname)`), the target of each same-site redirect included.
- No robots.txt read, no page, no redirect hop to a refused host.
- Today every caller treats `refused_host` as "nothing to read here" (`nothingToReadHere`), so nothing retries it.
- The per-path checks in `careersPage.ts` and `careersSite.ts` stay (harmless, and they carry the detail line).

**Tests (red-first) in `server/jobSources/careerRead.test.ts` and `server/search.test.ts`.**
- `permittedCareerRead` for `https://careers.wipro.com/...` and `https://www.hcltech.com/careers` makes zero `io`
  calls and answers `refused_host`.
- A same-site redirect whose target is a refused host is not followed and makes no request to it.
- `probeOfficialCareers` for `wipro.com` makes zero `io` calls.
- A pasted `https://careers.wipro.com/...` link in the search path makes zero `io` calls.
- An admitted host still reads exactly as before (robots.txt first, then the page).

**This packet**, **`docs/plans/tasks/1470-JOBS-refused-host-readers.json`** and
**`docs/plans/assignments.json`:** status and evidence only.

**Not in scope:**
- no change to `REFUSED_CAREER_HOSTS`, its entries or its evidence;
- no new switch, environment key, schema, migration or dependency;
- no change to pricing, money, login, identity, privacy text or legal text.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, the design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- A `probeOfficialCareers` run for `wipro.com` and a pasted `careers.wipro.com` link make zero `io` calls.
- No request to a refused host by any path (D-1211): no robots.txt, no page, no redirect hop.
- An admitted host's read is unchanged.
- No price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency
  change.

## Status

- JOBS-refused-host-readers: registered by CEO review (D-515 stand-in, open bug issues focus; D-1261) on 25 Dec 2026 from issue #5461; `todo`.
