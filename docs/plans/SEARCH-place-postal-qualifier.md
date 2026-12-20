# SEARCH-place-postal-qualifier: "engineer in San Francisco, CA" and "engineer in London, UK" are not split into a place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-place-postal-qualifier` / Tier 2 |
| Lane / branch | `search-place-postal-qualifier` / `agent/queue/search-place-postal-qualifier` |
| Depends on | none (shares `server/locationSearch.ts` and `server/locationSearch.test.ts` with the open `LOC-*` and `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-793, D-804, D-816, D-837) |
| Checked | main `7cbfcc40c` (live API `4834fab27`, web `6c6d5c739`, 20 Dec 2026), D-850 |

## Why

The location typeahead and the Location filter already resolve comma-qualified places with a state,
province or everyday country name: `GET /api/locations?q=San%20Francisco%2C%20CA` suggests `San
Francisco, California, United States` [city], `?q=London%2C%20UK` suggests `London, England, United
Kingdom` [city], and `GET /api/jobs/results?q=engineer&location=San%20Francisco%2C%20CA` answers 1790
(D-793, D-816). The search query splitter does not: "engineer in San Francisco, CA" is searched as
literal title words and answers 3 jobs on `/jobs` and 0 on `/explore`, while "engineer in Bengaluru,
Karnataka" splits correctly (333) because the gazetteer region name is a qualifier.

Live reads, 20 Dec 2026 (main `7cbfcc40c`, API `4834fab27`, web `6c6d5c739`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=engineer%20in%20San%20Francisco%2C%20CA&offset=0` | `total` 3, no `splitQuery`/`splitLocation` |
| `GET /api/jobs/results?q=engineer&location=San%20Francisco%2C%20CA&offset=0` | `total` 1790 |
| `GET /api/jobs/results?q=engineer%20in%20London%2C%20UK&offset=0` | `total` 2 |
| `GET /api/jobs/results?q=engineer&location=London%2C%20UK&offset=0` | `total` 269 |
| `GET /api/jobs/results?q=engineer%20in%20New%20York%2C%20NY&offset=0` | `total` 3 |
| `GET /api/jobs/results?q=engineer&location=New%20York%2C%20NY&offset=0` | `total` 1019 |
| `GET /api/jobs/results?q=engineer%20in%20Austin%2C%20TX&offset=0` | `total` 4 |
| `GET /api/jobs/results?q=engineer&location=Austin%2C%20TX&offset=0` | `total` 201 |
| `GET /api/jobs/results?q=engineer%20in%20Toronto%2C%20ON&offset=0` | `total` 16 |
| `GET /api/jobs/results?q=engineer&location=Toronto%2C%20ON&offset=0` | `total` 233 |
| `GET /api/jobs/results?q=engineer%20in%20Sydney%2C%20NSW&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=engineer&location=Sydney%2C%20NSW&offset=0` | `total` 68 |
| `GET /api/jobs/results?q=engineer%20in%20Bengaluru%2C%20Karnataka&offset=0` | `total` 333, `splitQuery: "engineer"`, `splitLocation: "Bengaluru, Karnataka"` |
| `GET /api/search?q=engineer%20in%20San%20Francisco%2C%20CA&offset=0&locationDetails=1` | `kind: "job-title"`, `total` 0, no `locationResult` |
| `GET /api/search?q=engineer%20in%20Bengaluru%2C%20Karnataka&offset=0&locationDetails=1` | `total` 11878, `locationResult: { location: "Bengaluru, Karnataka", state: "matched", query: "engineer" }` |
| `GET /api/locations?q=San%20Francisco%2C%20CA` | `San Francisco, California, United States` [city] |
| `GET /api/locations?q=London%2C%20UK` | `London, England, United Kingdom` [city] |
| `/jobs?q=engineer%20in%20San%20Francisco%2C%20CA` | `3 jobs match this search.` |
| `/jobs?q=engineer%20in%20London%2C%20UK` | `2 jobs match this search.` |

Source on main `7cbfcc40c`:

- `server/locationSearch.ts:226-250` — `splitTrailingLocation` checks `places.search(scoped ?? tail, {
  exact: true })` on the gazetteer's own terms and qualifiers only.
- `server/locationSearch.ts:63-110` — `withCountryQualifiers`, `regionNamesByCode` and
  `withRegionQualifiers` (D-793, D-816) rewrite a comma qualifier to the country/region gazetteer name,
  but only `mergedMatches` (the typeahead) calls them.
- `server/jobPlaces.ts:81-101` — `COUNTRY_NAMES`, `regionPostalCode` and `extraNames` hold the everyday
  country names and the US/CA/AU postal codes the filter and typeahead resolve.
- `server/gazetteer.ts:120-134` — `search` qualifiers are only the country/region names and aliases.

No open row or pull request covers the splitter: `LOC-typeahead-state-qualified` (D-816, done) is the
typeahead and filter; `LOC-typeahead-country-names` (D-793, done) is the typeahead; `SEARCH-in-the-place-query`
(D-837) is "in the <place>"; `SEARCH-common-word-place-split` (D-829) is common-word aliases;
`SEARCH-employment-type-query` (D-789) is employment-type words.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `splitTrailingLocation`, when the tail contains a comma, also try
  the same qualifier rewriting the typeahead uses (`withCountryQualifiers` and `withRegionQualifiers`,
  shared from the one alias table) before deciding the tail is not a place, so "engineer in San
  Francisco, CA" splits to query "engineer" + location "San Francisco, CA" (1790), "engineer in London,
  UK" → 269, "engineer in New York, NY" → 1019, "engineer in Austin, TX" → 201, "engineer in Toronto,
  ON" → 233, "engineer in Sydney, NSW" → 68; keep the D-793/D-804/D-816/D-837/D-829/D-789 rules, the
  typeahead, the filter and every existing fixture unchanged; a tail that resolves to no place stays
  unsplit.
- **Tests (red first):** `server/locationSearch.test.ts` (the six comma-qualified tails split to the
  place the typeahead resolves; "engineer in Bengaluru, Karnataka" unchanged; a tail that resolves to no
  place stays unsplit; the D-758/D-789/D-829/D-837 fixtures unchanged); `server/jobExplorerStore.test.ts`
  and `server/search.test.ts` (`engineer in San Francisco, CA` → the San Francisco engineer jobs with
  `splitQuery: "engineer"`, `splitLocation: "San Francisco, CA"`; `engineer in London, UK` → 269;
  `engineer in New York, NY` → 1019; `engineer in Austin, TX` → 201; `engineer in Toronto, ON` → 233;
  `engineer in Sydney, NSW` → 68; `engineer in Bengaluru, Karnataka` unchanged); keep every existing
  fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in San Francisco, CA" or "engineer in London, UK" on `/jobs` or
  `/explore` gets the same jobs as choosing that place in the Location box (1790, 269), with the query
  shown as "engineer" and the place as the Location filter.
- **Truth:** the place comes from the bundled gazetteer and the shared postal-code/country-name tables
  the typeahead and filter already use; no place is invented; a tail that resolves to no place stays
  unsplit.
- **First page and other inputs unchanged:** the D-793/D-804/D-816/D-837/D-829/D-789 rules, the
  typeahead, the filter and every existing fixture stay as today.
- **Failure stays honest:** a failed gazetteer read keeps the existing error answer; no invented job.
- **No new cost or risk:** one shared qualifier rewrite in the existing splitter; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and
  `server/search.test.ts`; affected location, search and job-explorer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20San%20Francisco%2C%20CA&offset=0`
  answers the then-current San Francisco engineer count (1790 on 20 Dec 2026) with `splitQuery:
  "engineer"`, `splitLocation: "San Francisco, CA"`; `?q=engineer%20in%20London%2C%20UK` 269,
  `?q=engineer%20in%20New%20York%2C%20NY` 1019, `?q=engineer%20in%20Austin%2C%20TX` 201,
  `?q=engineer%20in%20Toronto%2C%20ON` 233, `?q=engineer%20in%20Sydney%2C%20NSW` 68; `GET
  /api/search?q=engineer%20in%20San%20Francisco%2C%20CA&locationDetails=1` answers the San Francisco
  engineer jobs with `locationResult`; `/jobs?q=engineer%20in%20San%20Francisco%2C%20CA` and
  `/explore?q=engineer%20in%20San%20Francisco%2C%20CA` show the jobs; `engineer in Bengaluru, Karnataka`
  and a query with no comma-qualified place are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `7cbfcc40c`, API `4834fab27`, web `6c6d5c739`):
  `GET /api/jobs/results?q=engineer%20in%20San%20Francisco%2C%20CA&offset=0` (3),
  `?q=engineer&location=San%20Francisco%2C%20CA` (1790), `?q=engineer%20in%20London%2C%20UK` (2),
  `?q=engineer&location=London%2C%20UK` (269), `?q=engineer%20in%20New%20York%2C%20NY` (3),
  `?q=engineer&location=New%20York%2C%20NY` (1019), `?q=engineer%20in%20Austin%2C%20TX` (4),
  `?q=engineer&location=Austin%2C%20TX` (201), `?q=engineer%20in%20Toronto%2C%20ON` (16),
  `?q=engineer&location=Toronto%2C%20ON` (233), `?q=engineer%20in%20Sydney%2C%20NSW` (0),
  `?q=engineer&location=Sydney%2C%20NSW` (68), `?q=engineer%20in%20Bengaluru%2C%20Karnataka` (333,
  split); `GET /api/search?q=engineer%20in%20San%20Francisco%2C%20CA&offset=0&locationDetails=1` (0,
  no `locationResult`), `?q=engineer%20in%20Bengaluru%2C%20Karnataka` (11878, `locationResult`
  matched); `GET /api/locations?q=San%20Francisco%2C%20CA` (`San Francisco, California, United States`
  [city]), `?q=London%2C%20UK` (`London, England, United Kingdom` [city]); `/jobs?q=engineer%20in%20San%20Francisco%2C%20CA`
  (`3 jobs match this search.`), `/jobs?q=engineer%20in%20London%2C%20UK` (`2 jobs match this search.`).
- `server/locationSearch.ts:63-110,226-250`; `server/jobPlaces.ts:81-101`; `server/gazetteer.ts:120-134`.
- D-503, D-793, D-804, D-816, D-837, D-770, D-795, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-place-postal-qualifier: done — df3c0515c — new-provider-18/deepseekv4.1-flash-1214 · a081 — 2026-12-20 — branch agent/queue/search-place-postal-qualifier. `server/locationSearch.ts` `splitTrailingLocation` now resolves a comma-qualified tail through the shared `withCountryQualifiers`/`withRegionQualifiers` rewriting (`commaQualifiedPlace`), so "engineer in San Francisco, CA" splits to query "engineer" + location "San Francisco, CA" (and London, UK; New York, NY; Austin, TX; Toronto, ON; Sydney, NSW); a tail that resolves to no place stays unsplit and every existing rule/fixture is unchanged. Red-first `server/locationSearch.test.ts` (9 new), `server/jobExplorerStore.test.ts` (7 new) and `server/search.test.ts` (7 new) pass; the three suites 834 pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 26,894 passed / 70 skipped with 22 failures all pre-existing on main or load flakes (3 macOS script tests, 4 client files, picker lock tests, 6 server files passing alone). Live readback pending the merge and deploy.
