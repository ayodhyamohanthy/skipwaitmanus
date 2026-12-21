# JOBS-1930-location-street-numeric: the Location filter still shows street addresses, bare numbers, test labels and region phrases as places

| Field | Value |
|---|---|
| Task / tier | `JOBS-1930-location-street-numeric` / Tier 2 |
| Lane / branch | `jobs-1930-location-street-numeric` / `agent/queue/jobs-1930-location-street-numeric` |
| Depends on | none (the earlier location rows `JOBS-1930-location-leftovers` (D-769), `JOBS-1930-location-office-suffix` (D-726), `JOBS-1930-location-country-region` (D-743), `JOBS-1930-location-multi-city` (D-747) and `JOBS-1930-location-places` (D-625) are done; whoever lands second merges current main and keeps both changes) |
| Tracked issue | [#1930](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/1930) (closed; follow-up) |
| Checked | live API `47fb0d20`, web `22e0c47b`, main `d6cb39af9`, D-883 |

## Why

Issue #1930 expects "Every location label is a whole place name". Live `GET https://skipwait.me/api/jobs/results?sort=newest&offset=0`
(38,444 jobs, 2,104 location labels) still shows 16 non-place labels covering 102 jobs:

| Live label | Jobs | Company | Shape |
|---|---:|---|---|
| `02` | 60 | Lucid Motors | bare number beside `King Abdullah Economic City` |
| `West Coast - United States` | 11 | Databricks | region phrase |
| `z-Test & Templates Only` | 6 | Coupang | test/placeholder label |
| `US Central` | 3 | LaunchDarkly | region phrase |
| `815 W Pershing St` | 3 | Tovala | street address beside `Chicago` |
| `75` | 3 | Lucid Motors | bare number |
| `5041 W 2400 S` | 3 | Tovala | street address |
| `31` | 2 | Lucid Motors | bare number |
| `248 Tubeway Drive` | 2 | Tovala | street address beside `Carol Stream, IL` |
| `1021 W Adams St` | 2 | Tovala | street address beside `Chicago` |
| `Tel Aviv 1` | 2 | Okta | city with a trailing numeric suffix |
| `USCA` | 1 | Databricks | region abbreviation |
| `US West Coast` | 1 | Okta | region phrase |
| `Central & Texas Region` | 1 | Odeko | region phrase |
| `Alexandra Road` | 1 | Ninja Van | street name |
| `01` | 1 | Lucid Motors | bare number |

Live evidence, 20 Dec 2026 (API `47fb0d20`, web `22e0c47b`):

- `GET /api/jobs/results?sort=newest&offset=0` facets include every label and count above (102 jobs).
- `GET /api/jobs/results?location=02` answers 60 jobs, first `Sr. Tool & Die Maker` (Lucid Motors) with
  `locations: ["King Abdullah Economic City", "02"]`; `?location=75` 3, `?location=31` 2, `?location=01` 1
  (all Lucid Motors); `?location=815%20W%20Pershing%20St` 3, `?location=5041%20W%202400%20S` 3,
  `?location=248%20Tubeway%20Drive` 2, `?location=1021%20W%20Adams%20St` 2 (all Tovala);
  `?location=z-Test%20%26%20Templates%20Only` 6 (Coupang); `?location=West%20Coast%20-%20United%20States` 11
  (Databricks); `?location=US%20Central` 3 (LaunchDarkly); `?location=USCA` 1 (Databricks);
  `?location=US%20West%20Coast` 1 (Okta); `?location=Tel%20Aviv%201` 2 (Okta);
  `?location=Central%20%26%20Texas%20Region` 1 (Odeko); `?location=Alexandra%20Road` 1 (Ninja Van).
- `GET /api/companies/lucid-motors/jobs` facets show `02` 60, `31` 2, `75` 3 beside
  `King Abdullah Economic City` 60; `GET /api/companies/tovala/jobs` shows raw
  `248 Tubeway Drive, Carol Stream, IL` parsed to `["248 Tubeway Drive", "Carol Stream, IL"]` and
  `815 W Pershing St, Chicago, IL` to `["815 W Pershing St", "Chicago"]`; `GET /api/companies/coupang/jobs`
  shows `z-Test & Templates Only` 6.
- `server/jobPlaces.ts` `option()` returns `kind: "text"` for each facet label, so each is offered as
  written in the Location filter; `server/jobSources/ashby.ts:64-91` parses every Ashby location through
  `parseGreenhouseLocation`.
- The earlier rows cover other families: `JOBS-1930-location-leftovers` (D-769) covered 28 other raw labels,
  `JOBS-1930-location-office-suffix` (D-726) the Office/HQ suffixes, `JOBS-1930-location-in-office` (D-632)
  the work-mode words, `JOBS-1930-location-state-codes` (D-628) the bare state codes,
  `JOBS-1930-location-apac-uganda` (D-741) the APAC region code and `SEARCH-abbreviation-place-alias`
  (D-876) the role-word place aliases; none covers a bare number, a street address, a test label or a
  region phrase.

## What to build (`owns`)

- **`server/jobSources/greenhouse.ts`**: in `parseGreenhouseLocation`'s comma-part filters (`:706-716`),
  drop a comma part that is:
  - a bare number (`02`, `01`, `31`, `75`), when another place part remains;
  - a street address — a leading house number plus a street word (`St`, `Street`, `Drive`, `Road`, `Ave`,
    `Avenue`, `Blvd`, `Lane`, `Way`, `Court`, `Place`) — when another place part remains;
  - a test/placeholder label (`z-Test & Templates Only`, and the existing placeholder list);
  - a region phrase (`US Central`, `USCA`, `US West Coast`, `West Coast - United States`,
    `Central & Texas Region`) when another place part remains;
  and drop a trailing numeric suffix from a city label (`Tel Aviv 1` → `Tel Aviv`). Keep every existing
  fixture and every real place label unchanged (including `Central, Singapore`, `West Coast, New Zealand`,
  `Belgrade, Central Serbia` and `Central Visayas, Philippines`, which are real places).
- **Tests (red first):** `server/jobSources/greenhouse.test.ts` with the live strings above — `02`, `75`,
  `31`, `01`, `815 W Pershing St`, `5041 W 2400 S`, `248 Tubeway Drive`, `1021 W Adams St`,
  `z-Test & Templates Only`, `US Central`, `USCA`, `US West Coast`, `West Coast - United States`,
  `Central & Texas Region`, `Alexandra Road`, `Tel Aviv 1` — plus the unchanged controls (`King Abdullah
  Economic City, 02` → `["King Abdullah Economic City"]`; `248 Tubeway Drive, Carol Stream, IL` →
  `["Carol Stream, IL"]`; `815 W Pershing St, Chicago, IL` → `["Chicago"]`; `Tel Aviv 1` → `["Tel Aviv"]`;
  `Central, Singapore`, `West Coast, New Zealand`, `Belgrade, Central Serbia`, `Central Visayas,
  Philippines` unchanged; every existing fixture unchanged).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/jobSources/greenhouse.ts` and `server/jobSources/greenhouse.test.ts` with the open
`JOBS-1930-location-state-codes`, `JOBS-1930-location-in-office` and `JOBS-1930-location-apac-uganda` rows;
whoever lands second merges current main and keeps both changes.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
matching, ranking, filter or API-shape change.

## 10/10 precheck (D-437)

- **Any seeker:** the Location filter lists whole place names only; a street address, a bare number, a test
  label or a region phrase never appears as a place.
- **Truth:** the filter drops only a segment that is not a place; real places that contain "Central" or
  "West Coast" stay unchanged; no job is hidden or invented.
- **Device and inputs:** no UI change; the same facet labels appear on job rows and in the public MCP
  `search_referrals` answer.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the filter is a pure parser
  change.
- **No new cost or risk:** no new provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobSources/greenhouse.test.ts`; affected job-explorer, search and `/jobs` suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?sort=newest&offset=0` facets contain none of
  the 16 labels above, and `?location=02`, `?location=815%20W%20Pershing%20St`,
  `?location=z-Test%20%26%20Templates%20Only` and `?location=West%20Coast%20-%20United%20States` answer 0
  jobs; `King Abdullah Economic City`, `Carol Stream, IL`, `Chicago`, `Tel Aviv`, `Central, Singapore` and
  `West Coast, New Zealand` stay unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
  matching, ranking, filter or API-shape change.

## Sources

- Live reads 20 Dec 2026 (API `47fb0d20`, web `22e0c47b`): `GET /api/jobs/results?sort=newest&offset=0`
  (38,444 jobs, 2,104 location labels); `?location=02` (60), `?location=West%20Coast%20-%20United%20States`
  (11), `?location=z-Test%20%26%20Templates%20Only` (6), `?location=US%20Central` (3),
  `?location=815%20W%20Pershing%20St` (3), `?location=75` (3), `?location=5041%20W%202400%20S` (3),
  `?location=31` (2), `?location=248%20Tubeway%20Drive` (2), `?location=1021%20W%20Adams%20St` (2),
  `?location=Tel%20Aviv%201` (2), `?location=USCA` (1), `?location=US%20West%20Coast` (1),
  `?location=Central%20%26%20Texas%20Region` (1), `?location=Alexandra%20Road` (1), `?location=01` (1);
  `GET /api/companies/lucid-motors/jobs`, `/api/companies/tovala/jobs`, `/api/companies/coupang/jobs`.
- `server/jobSources/greenhouse.ts:653-760`; `server/jobPlaces.ts`; `server/jobSources/ashby.ts:64-91`.
- D-726, D-632, D-793, D-829, D-769, D-747, D-743, D-625, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-1930-location-street-numeric: done — a80012f9a — DeepSeek V4.1 Flash 1214 · be3f — 2026-12-21. `parseGreenhouseLocation` drops bare numbers, street addresses, `z-Test & Templates Only` and region phrases, and strips a trailing numeric suffix only from known city labels (`Tel Aviv 1` → `Tel Aviv`), keeping real places (`Central, Singapore`, `West Coast, New Zealand`, `Central Visayas, Philippines`, `Fictional Harbor 1`, `US East Coast`); 321 greenhouse tests and 1,635 focused job/search tests pass, plus `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`. Live facet readback after deploy remains.
