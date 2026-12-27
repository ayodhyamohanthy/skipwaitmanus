# SEO-workday-workmode: Workday stores every posting as workMode unknown, so a remote Workday role is published to Google as a located job (#5730)

Fixes issue [#5730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5730) (open, `bug`, `seo`). Registered by CEO review (D-085; D-515 stand-in, uncovered bug issues focus; D-871, SEO-remote-jobposting, D-595, D-769, D-153, D-437, D-434, D-200) on 27 Dec 2026 from main `8911b718c`, live API `91dc60d58`. Tier 2 · no dependencies.

**Human:** A seeker searching for a remote Workday role lands on skipwait.me and Google is told the job sits in one country (a `jobLocation` with no `TELECOMMUTE`), so it is matched to and shown for the wrong place and never as remote. The page also states something about the job the employer never said.

## Measured, 27 Dec 2026 (live `91dc60d58`, main `8911b718c`)

- **The reader stores every Workday posting with `workMode: "unknown"`.** `server/jobSources/workday.ts:188` (`workdayJobOf`) sets `workMode: "unknown"` — the comment says the board list carries no work mode. Live `/api/companies/salesforce/jobs` → 50 jobs, 50 `unknown`; `/api/companies/genpact/jobs` → 50/50 `unknown`; `/api/companies/postman/jobs` → 50/50 `unknown`.
- **A remote Workday role is published as a located job.** `functions/jobs/[id].ts:196-209` (`jobPageJsonLd`) emits `jobLocation` for every resolved place and adds `jobLocationType: "TELECOMMUTE"` and `applicantLocationRequirements` only when `job.workMode === "remote"`. Live pages on `91dc60d58`:
  - `/jobs/662754` (Postman, "Remote, UK"): `JobPosting` has `jobLocation: [{addressCountry: "GB"}]`, **no** `jobLocationType`, **no** `applicantLocationRequirements`.
  - `/jobs/662755` (Postman, "Remote, South Korea"): `jobLocation: [{addressCountry: "KR"}]`, no `jobLocationType`.
  - `/jobs/662720` (Postman, "Remote, WA, US"): `jobLocation: [{addressRegion: "WA", addressCountry: "US"}]`, no `jobLocationType`.
  - `/jobs/748707` (Salesforce, "Taiwan - Remote") emits no block at all (the place does not resolve), so it is absent rather than false.
- **The board gives no work-mode field anywhere.** Probed the Workday detail endpoint for JR1000125 on 27 Dec 2026: `GET https://postman.wd108.myworkdayjobs.com/wday/cxs/postman/careers/job/Remote-UK/Business-Development-Associate_JR1000125-1` → `jobPostingInfo` keys: `id, title, jobDescription, location ("Remote, UK"), postedOn, startDate, timeType, jobReqId, jobPostingId, jobPostingSiteId, country ({descriptor: "United Kingdom"}), canApply, posted, includeResumeParsing, jobRequisitionLocation, externalUrl, questionnaireId` — **no work-mode / remote / workplace field**. The posting page's own JSON-LD `JobPosting` also carries no `jobLocationType` (`jobLocation` London, UK). So the only statement Workday makes about the mode is its own location label (`Remote, UK`, `Remote, WA, US`, `Taiwan - Remote`).
- **The sibling readers already read the label.** `parseGreenhouseLocation` (`server/jobSources/greenhouse.ts:756-768`) reads `\bhybrid\b` → hybrid, `\bremote\b` → remote, else onsite; Ashby reads `workplaceType` / `isRemote`. Workday hard-codes `unknown`, which the page treats the same as located.
- **No row or open pull request covers it** (`docs/plans/assignments.json`, 1,588 rows; open PRs checked 27 Dec 2026; no commit on main mentions `#5730`).

## The change (`owns`)

- **`server/jobSources/workday.ts`**: derive the mode from the posting's own location label in `workdayJobOf` — `\bhybrid\b` → `"hybrid"`, `\bremote\b` → `"remote"`, no mode word → `"unknown"` (do **not** default to `"onsite"`, and do not change the stored `locations`). Update the comment that says the list carries no work mode. With `"remote"`, the existing `jobPageJsonLd` remote branch emits `TELECOMMUTE` + `applicantLocationRequirements` (D-871 / SEO-remote-jobposting) using the place the label already resolves to.
- **`functions/jobs/[id].ts`**: a mode that is still `unknown` must stop implying a located job. In `jobPageJsonLd`, omit the `JobPosting` block when `job.workMode === "unknown"` (the issue's named honest fallback: "Omit the JobPosting block for a row whose mode is unknown and whose location resolves to a country. That costs the entry but claims nothing."). Known `onsite` / `hybrid` / `remote` blocks stay exactly as today.
- **`server/jobSources/workday.test.ts`** and **`server/jobPageJsonLd.test.ts`** (red first): `workdayJobOf` maps "Remote, UK" / "Remote, WA, US" / "Taiwan - Remote" to `remote`, "Hybrid - London" to `hybrid`, a plain place ("Japan - Tokyo") to `unknown`; `jobPageJsonLd` returns a `TELECOMMUTE` block for a remote Workday job with the resolved country, returns `null` (no block) for an `unknown` mode whose location resolves, and leaves the existing onsite/hybrid/remote fixtures byte for byte.
- **This packet**, **`docs/plans/tasks/1487-SEO-workday-workmode.json`** and **`docs/plans/assignments.json`**: row state only.
- No migration: the next Workday sweep writes the label-derived mode. Record in the PR evidence how a stored row heals (fresh read vs the 304 `reparseStoredLocations` path, `server/jobSources/catalogSyncStore.ts` — read only, not owned) and confirm live after deploy that `/jobs/662754` carries `TELECOMMUTE` and `applicantLocationRequirements`, and a plain-location Workday job emits no block.

Not in scope: changing the label-derived `onsite` default of greenhouse / careers_page / successfactors (`parseGreenhouseLocation`, `careerPage.ts`, `careerJson.ts` and their fixtures), the Workday sweep limits, the Workday detail endpoint reads, the `resumeRemoved`-style accepted-only flags, or any price, money, login, identity, privacy, legal-text or ranking change.

## Never

- No product copy beyond the structured-data block change; no claim about a job the employer did not state.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.
- No weakening or removal of the remote `TELECOMMUTE` branch or the country requirement (D-871 stands: a block claiming a location we cannot name is worse than no block).

## Acceptance

- Red-first tests fail before the change and pass after: `workdayJobOf` reads remote/hybrid/unknown from the label; `jobPageJsonLd` emits `jobLocationType: "TELECOMMUTE"` + `applicantLocationRequirements` for a remote Workday job whose place resolves, returns `null` for `unknown`, and keeps every existing onsite/hybrid/remote test unchanged.
- `pnpm check`, the focused `server/jobSources/workday.test.ts` and `server/jobPageJsonLd.test.ts` suites and required CI pass on the exact head.
- Live after deploy: `/jobs/662754` (Postman, "Remote, UK") carries `jobLocationType: "TELECOMMUTE"` and an `applicantLocationRequirements` naming GB; a Workday job whose label names no mode carries no `JobPosting` block; issue #5730 closes on that readback.

## Status

- SEO-workday-workmode: registered by CEO review (D-515 stand-in) on 27 Dec 2026 for issue #5730; `todo`.
