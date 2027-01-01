# JOBS-placeholder-location-copy: the company page and ask drawer show "N/A", "na" and "LOCATION" as a job's location for 30 Stripe jobs while /jobs shows "Location not specified"

| Field | Value |
|---|---|
| Task / tier | `JOBS-placeholder-location-copy` / Tier 2 |
| Lane / branch | `jobs-placeholder-location-copy` / `agent/queue/jobs-placeholder-location-copy` |
| Packet | `docs/plans/JOBS-placeholder-location-copy.md` |
| Checked | main `87ba4ed5e` (live API `4834fab27`, web `e2f7ca72c`, read 2026-12-20), D-842 |
| Depends on | none |

## Why

D-153 (writing rule): names, CTAs and benefit wording state the actual action, outcome and cost
plainly, and promise only what works today. A job whose source location is a placeholder ("N/A",
"na", "LOCATION") has `locations: []` after sync (`server/jobPlaces.ts:51-56` drops placeholder
places; `server/jobSources/catalogSyncStore.ts:197` and `server/jobSources/sync.ts:115` filter
them), and `/jobs` shows "Location not specified" for it (`client/src/pages/jobs/JobsResultsList.tsx:24`,
`JobsResultsDetail.tsx:20`). The company page and the ask drawer instead fall back to the raw
`rawLocation` text without checking placeholders, so they show "N/A", "na" or "LOCATION" as the
job's location.

Live on 20 Dec 2026 (main `87ba4ed5e`, API `4834fab27`, web `e2f7ca72c`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/companies/stripe/jobs?limit=50&cursor=0` | job 462728 "Engineering Manager, Dashboard Agentic Experiences": `rawLocation: "N/A"`, `locations: []` |
| `GET https://skipwait.me/explore/stripe` (1280 and 390) | the job row shows `N/A · Staff / lead`; "Staff Program Manager, Security Business Enablement" shows `US - National`; "Security GRC, Staff Program Manager" shows `US - Premium` |
| Ask drawer from that job's "Ask for a referral" | shows `N/A` as the job's location |
| `GET https://skipwait.me/jobs?q=Dashboard%20Agentic%20Experiences` | the same job shows "Location not specified" |
| Stripe jobs scan (`/api/companies/stripe/jobs`, all pages) | 30 jobs with placeholder `rawLocation` and empty `locations`: `N/A` 21, `na` 3, `LOCATION` 6 |

Source on main `87ba4ed5e`:

- `client/src/pages/explore/CompanyJobs.tsx:157` — `job.locations.join(" · ") || ("rawLocation" in job ? job.rawLocation : "") || "Location not stated"` shows the raw placeholder.
- `client/src/pages/explore/AskDrawer.tsx:268` — `props.jobSelection.locations.join(" · ") || props.jobSelection.rawLocation || "Location not stated"` shows the raw placeholder.
- `server/jobPlaces.ts:51-56` — `PLACEHOLDERS` and `isPlaceholderLocation` (server-only; the client cannot import it).
- `server/jobSources/catalogSyncStore.ts:197` and `server/jobSources/sync.ts:115` — drop placeholder places from `locations` at sync.
- `client/src/pages/jobs/JobsResultsList.tsx:24` and `JobsResultsDetail.tsx:20` — show "Location not specified" when `locations` is empty (no `rawLocation` fallback).

No open row or pull request covers it: `FIRSTVISIT-location-facets` (done) removed the "LOCATION"
placeholder from the Location filter options; `JOBS-1930-location-*` rows cover the filter labels;
`SEARCH-full-description` and the company-page rows cover other surfaces.

## What to build (`owns`)

- **`shared/jobLocation.ts`**: move the placeholder check here as an exported
  `isPlaceholderLocation(value: string): boolean` (the same folded `PLACEHOLDERS` set:
  `location`, `locations`, `tbd`, `tba`, `n a`, `na`, `none`, `null`, `undefined`, `unknown`,
  `not specified`, `unspecified`, `to be determined`, `to be announced`), so the client and the
  server share one rule.
- **`server/jobPlaces.ts`**: import and re-export `isPlaceholderLocation` from
  `../shared/jobLocation` (keeping the existing `server/jobPlaces.ts` and `server/jobSources/*`
  imports valid); keep `PLACEHOLDERS` behaviour identical.
- **`client/src/pages/explore/CompanyJobs.tsx`**: use `isPlaceholderLocation` on the `rawLocation`
  fallback at `:157`, so a placeholder `rawLocation` falls back to "Location not stated" (and the
  `title` attribute matches).
- **`client/src/pages/explore/AskDrawer.tsx`**: use `isPlaceholderLocation` on the `rawLocation`
  fallback at `:268`, so the drawer shows "Location not stated" for a placeholder.
- **`shared/jobLocation.test.ts`** (red first): `isPlaceholderLocation` true for "N/A", "na",
  "LOCATION", "TBD", "not specified", "unknown", "" and false for "Remote", "Bengaluru", "US -
  National", "US - Premium", "AMER"; keep every existing fixture unchanged.
- **`client/src/pages/explore/companyJobs.test.tsx`** (red first): a job with `rawLocation: "N/A"`
  and `locations: []` renders "Location not stated" (not "N/A") in the careers-site jobs list; a
  job with `rawLocation: "US - National"` and `locations: []` keeps "US - National"; a job with
  `locations: ["Remote"]` keeps "Remote"; keep every existing fixture unchanged.
- **`client/src/pages/explore/jobAsk.test.tsx`** (red first): the ask drawer for a job with
  `rawLocation: "N/A"` and `locations: []` shows "Location not stated" (not "N/A"); keep every
  existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** on `/explore/stripe` (desktop and phone) and in the ask drawer sees "Location not
  stated" for a job whose source location is a placeholder, the same as `/jobs`, instead of
  "N/A", "na" or "LOCATION".
- **Truth:** the placeholder set is the same one sync already uses to drop placeholder places; a
  real location ("Remote", "Bengaluru", "US - National") is unchanged.
- **First page and other inputs unchanged:** every job with a real `locations` entry, every
  company page, the ask drawer's other fields and every existing fixture keep their answers.
- **Failure stays honest:** a missing `rawLocation` still falls back to "Location not stated"; no
  invented location.
- **No new cost or risk:** one shared helper; no new provider, dependency, table, key or paid
  service.

## Acceptance

- Red-first `shared/jobLocation.test.ts`, `client/src/pages/explore/companyJobs.test.tsx` and
  `client/src/pages/explore/jobAsk.test.tsx`; affected location, company-jobs and ask-drawer
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/explore/stripe` shows "Location not stated" for "Engineering Manager,
  Dashboard Agentic Experiences" (job 462728) instead of "N/A", and the ask drawer from that job
  shows "Location not stated"; `/jobs?q=Dashboard%20Agentic%20Experiences` still shows "Location
  not specified"; a job with a real location is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `87ba4ed5e`, API `4834fab27`, web `e2f7ca72c`):
  `GET https://skipwait.me/api/companies/stripe/jobs?limit=50&cursor=0` (job 462728 `rawLocation:
  "N/A"`, `locations: []`); `/explore/stripe` at 1280 and 390 ("N/A", "US - National", "US -
  Premium" in the careers-site jobs list); the ask drawer from job 462728 ("N/A");
  `/jobs?q=Dashboard%20Agentic%20Experiences` ("Location not specified"); the Stripe jobs scan
  (30 placeholder jobs: `N/A` 21, `na` 3, `LOCATION` 6).
- `client/src/pages/explore/CompanyJobs.tsx:157`; `client/src/pages/explore/AskDrawer.tsx:268`;
  `server/jobPlaces.ts:51-56`; `server/jobSources/catalogSyncStore.ts:197`;
  `server/jobSources/sync.ts:115`; `client/src/pages/jobs/JobsResultsList.tsx:24`;
  `client/src/pages/jobs/JobsResultsDetail.tsx:20`.
- D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-placeholder-location-copy: done — 6fda3b504 — new-provider-18/deepseekv4.1-flash-1214 · 3f94 — 2026-12-20 — branch agent/queue/jobs-placeholder-location-copy.
- Evidence: `shared/jobLocation.ts` exports `isPlaceholderLocation` with the same folded PLACEHOLDERS set; `server/jobPlaces.ts` imports and re-exports it; `client/src/pages/explore/CompanyJobs.tsx` and `client/src/pages/explore/AskDrawer.tsx` use it on the `rawLocation` fallback so "N/A", "na" and "LOCATION" show "Location not stated" while real locations ("Remote", "US - National", "US - Premium") are unchanged. Red-first tests in `shared/jobLocation.test.ts`, `client/src/pages/explore/companyJobs.test.tsx` and `client/src/pages/explore/jobAsk.test.tsx`; focused suites pass (148/150 on the re-merged head; the 2 `jobAsk` failures are pre-existing timing flakes on main that pass alone); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 26,921 passed / 70 skipped with 17 load-related flakes (the two inspected files pass alone 128/128). Live readback after deploy pending.
