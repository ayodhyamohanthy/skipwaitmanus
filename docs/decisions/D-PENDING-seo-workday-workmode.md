---
id: D-PENDING
date: 2026-12-27
status: active
affects: SEO-workday-workmode
---
**Register `SEO-workday-workmode`: Workday stores every posting as `workMode: "unknown"`, so a remote Workday role whose location resolves to a country is published to Google as a located job with no `TELECOMMUTE` (#5730) — read the mode from Workday's own location label and omit the `JobPosting` block for a mode that stays unknown (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, uncovered bug issues focus), D-871, SEO-remote-jobposting, D-595, D-769, D-153, D-437, D-434 and D-200. Register [SEO-workday-workmode](../plans/SEO-workday-workmode.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `8911b718c`, live API `91dc60d58`)

- Issue [#5730](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5730) (open, `bug`, `seo`, filed 26 Dec 2026 17:47Z): `server/jobSources/workday.ts` stores every Workday posting with `workMode: "unknown"`, and `functions/jobs/[id].ts` emits `jobLocation` (and no `jobLocationType`) for anything that is not `"remote"`. So a remote Workday role whose location resolves to a country is published to Google as a located, onsite job — the same false claim #5728 just removed from the Ashby path, arriving through a different reader.
- **The reader hard-codes unknown.** `server/jobSources/workday.ts:188` (`workdayJobOf`) sets `workMode: "unknown"`. Live `/api/companies/salesforce/jobs` → 50 jobs, 50 `unknown`; `/api/companies/genpact/jobs` → 50/50 `unknown`; `/api/companies/postman/jobs` → 50/50 `unknown`.
- **The page publishes a remote role as located.** `functions/jobs/[id].ts:196-209` (`jobPageJsonLd`) adds `jobLocationType: "TELECOMMUTE"` and `applicantLocationRequirements` only when `job.workMode === "remote"`, and emits `jobLocation` whenever the locations resolve. Live pages on `91dc60d58`:
  - `/jobs/662754` (Postman, "Remote, UK"): `jobLocation: [{addressCountry: "GB"}]`, no `jobLocationType`, no `applicantLocationRequirements`.
  - `/jobs/662755` (Postman, "Remote, South Korea"): `jobLocation: [{addressCountry: "KR"}]`, no `jobLocationType`.
  - `/jobs/662720` (Postman, "Remote, WA, US"): `jobLocation: [{addressRegion: "WA", addressCountry: "US"}]`, no `jobLocationType`.
  - `/jobs/748707` (Salesforce, "Taiwan - Remote") emits no block at all (place unresolved): absent rather than false.
- **The board gives no work-mode field anywhere.** Probed the Workday detail endpoint for JR1000125 on 27 Dec 2026: `GET https://postman.wd108.myworkdayjobs.com/wday/cxs/postman/careers/job/Remote-UK/Business-Development-Associate_JR1000125-1` → `jobPostingInfo` keys `id, title, jobDescription, location ("Remote, UK"), postedOn, startDate, timeType, jobReqId, jobPostingId, jobPostingSiteId, country ({descriptor: "United Kingdom"}), canApply, posted, includeResumeParsing, jobRequisitionLocation, externalUrl, questionnaireId` — no work-mode / remote / workplace field. The posting page's own JSON-LD `JobPosting` also has no `jobLocationType` (`jobLocation` London, UK). The only statement Workday makes about the mode is its own location label.
- **The sibling readers already read the label.** `parseGreenhouseLocation` (`server/jobSources/greenhouse.ts:756-768`) reads `\bhybrid\b` → hybrid, `\bremote\b` → remote, else onsite; Ashby reads `workplaceType` / `isRemote`. Workday's hard-coded `unknown` is what the page treats as located.
- **No row or open pull request covers it**: `docs/plans/assignments.json` (1,588 rows, main `8911b718c`) has no row for `#5730` or `workday` `workMode`, no open PR names `#5730`, and no commit on main mentions it (checked 27 Dec 2026).

## (2) Ruling

Register Tier 2 row `SEO-workday-workmode` (lane `seo-workday-workmode`, branch `agent/queue/seo-workday-workmode`, packet `docs/plans/SEO-workday-workmode.md`, task row `docs/plans/tasks/1487-SEO-workday-workmode.json`, `dependsOn: []`, owns `server/jobSources/workday.ts`, `server/jobSources/workday.test.ts`, `functions/jobs/[id].ts`, `server/jobPageJsonLd.test.ts`, the packet, its task row file and `docs/plans/assignments.json`), `syncedTo` set to the newest decision at registration:

- **Read the mode from Workday's own location label in `workdayJobOf`**: `\bhybrid\b` → `"hybrid"`, `\bremote\b` → `"remote"`, no mode word → `"unknown"` (do not default to `"onsite"`; do not change the stored `locations`). With `"remote"`, `jobPageJsonLd`'s existing remote branch emits `TELECOMMUTE` + `applicantLocationRequirements` from the place the label already resolves to (D-871, SEO-remote-jobposting).
- **A mode that stays `unknown` must stop implying a located job.** In `jobPageJsonLd` (`functions/jobs/[id].ts`), omit the `JobPosting` block when `job.workMode === "unknown"` — the issue's named honest fallback ("that costs the entry but claims nothing"). Known `onsite` / `hybrid` / `remote` blocks stay byte for byte.
- **Red-first tests** in `server/jobSources/workday.test.ts` and `server/jobPageJsonLd.test.ts`: "Remote, UK" / "Remote, WA, US" / "Taiwan - Remote" → `remote`, "Hybrid - London" → `hybrid`, "Japan - Tokyo" → `unknown`; `jobPageJsonLd` emits the `TELECOMMUTE` block with the resolved country for a remote Workday job, returns `null` for an `unknown` mode with a resolved place, and keeps existing onsite/hybrid/remote fixtures unchanged.
- No migration: the next Workday sweep writes the label-derived mode; the builder records how a stored row heals (fresh sweep vs the 304 `reparseStoredLocations` path, read only) and verifies live that `/jobs/662754` carries `TELECOMMUTE` + `applicantLocationRequirements` and a plain-location Workday job emits no block.
- Not in scope: the label-derived `onsite` default of greenhouse / careers_page / successfactors, the Workday sweep limits or detail reads, and any price, money, login, identity, privacy, legal-text or ranking change.

## (3) Why 7/10, and the case against

A live, measurable false claim in structured data across a large reader (all Workday boards store `unknown`), the same defect class SEO-remote-jobposting just fixed for Ashby, with an existing remote branch and test file to extend. Rated 7 not higher because omitting the block for `unknown` mode removes JobPosting from every Workday role whose label names no mode (a real SEO cost that is the honest trade), and the row needs a Workday sweep to heal stored rows.

**Strongest counterargument:** the mode field is not in the payload, so reading the label is an inference, and dropping the block for the rest costs valid entries. Answer: the label is the employer's own statement ("Remote, UK") and reads the same way the Greenhouse reader already reads labels; for the rest, the issue itself names omitting the block as the only honest fallback — a located claim the employer never made is the worse error, and the alternative (defaulting to onsite) is exactly what #5728 removed.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report rewritten; no block lifted.

Affects tasks: SEO-workday-workmode
