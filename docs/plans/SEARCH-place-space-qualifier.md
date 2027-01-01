# SEARCH-place-space-qualifier: "London UK", "Austin TX", "New York NY" and "San Francisco CA" without a comma return no location suggestion and no search split (D-856)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-place-space-qualifier` / Tier 2 |
| Lane / branch | `search-place-space-qualifier` / `agent/queue/search-place-space-qualifier` |
| Checked | main `23489aaf5`, D-856 |

## Why

Live 20 Dec 2026 (API `f3d46a346`, web `aa70aba2f`), signed out, no location given:

| Query | `/api/locations` | `/api/jobs/results` | Same query without the code |
|---|---|---|---|
| `london uk` | `[]` | `engineer in london uk` → `total: 2`, no split | `engineer in london` → `total: 488`, `splitQuery: "engineer"`, `splitLocation: "london"` |
| `austin tx` | `[]` | `engineer in austin tx` → `total: 4`, no split | `engineer in austin` → `total: 201` |
| `new york ny` | `[]` | `engineer in new york ny` → `total: 1`, no split | `engineer in new york` → `total: 1059` |
| `san francisco ca` | `[]` | `engineer in san francisco ca` → `total: 3`, no split | `engineer in san francisco` → `total: 1804` |
| `toronto on` | `[]` | `engineer in toronto on` → `total: 16`, no split | `engineer in toronto` → `total: 233` |
| `sydney nsw` | `[]` | `engineer in sydney nsw` → `total: 0`, no split | `engineer in sydney` → `total: 68` |
| `bengaluru india` | `[]` | `engineer in bengaluru india` → `total: 1`, `splitQuery: "engineer in bengaluru"`, `splitLocation: "india"` | `engineer in bengaluru` → `total: 334` |

With a comma the same queries work: `/api/locations?q=london,%20uk` answers `London, England,
United Kingdom`; `austin,%20tx` answers `Austin, Texas, United States`; `new%20york,%20ny` answers
`New York City, New York, United States`; `san%20francisco,%20ca` answers `San Francisco,
California, United States`; `bengaluru,%20india` answers `Bengaluru, Karnataka, India`.

`GET https://skipwait.me/api/search?q=engineer%20in%20london%20uk&locationDetails=1` answers
`kind: "job-title"`, `jobs: []`, no `locationResult`; `?q=engineer%20in%20london` answers 20 jobs
with `locationResult: { location: "london", state: "matched", query: "engineer" }`.

Cause — the qualifier rewriting only runs on a comma:

- `server/locationSearch.ts:226-251` `splitTrailingLocation` tries tails of up to five tokens and
  accepts a tail only when it is an exact gazetteer place or a country alias (`:245-247`); "london
  uk", "austin tx", "new york ny" and "san francisco ca" are not exact gazetteer names, and a
  one-word tail of two characters or fewer is skipped unless it follows "in" (`:241`), so the
  trailing "uk" is not split either. For "bengaluru india" the one-word tail "india" is a country
  alias, so it splits "india" alone and leaves "engineer in bengaluru" as the query.
- `server/locationSearch.ts:63-69` `withCountryQualifiers` and `:96-111` `withRegionQualifiers`
  (D-793, D-816) rewrite a comma qualifier to the country/region gazetteer name, but they split on
  commas (`query.split(",")`), so they only rewrite comma-qualified tails; `findLocationSuggestions`
  calls them for the typeahead, so "london, uk" works and "london uk" returns nothing.
- `server/jobPlaces.ts:81-101` `COUNTRY_NAMES`, `regionPostalCode` and `extraNames` already hold
  the everyday country names and the US/CA/AU postal codes the filter and typeahead resolve.

No open row or pull request covers the no-comma case: `SEARCH-place-postal-qualifier` (D-850, open
PR #3922) rewrites a comma-qualified tail and its packet leaves "a query with no comma-qualified
place unchanged"; `JOBS-1930-location-state-codes` (D-628) is a bare state code in the Location
filter; `LOC-typeahead-country-short-names` (D-854) is short country names; `LOC-typeahead-state-qualified`
(D-816) and `LOC-typeahead-country-names` (D-793) are the comma-qualified typeahead.

## What to build (`owns`)

1. **`server/locationSearch.ts`**: share the qualifier rewriting so a space-separated qualifier
   works as well as a comma. In `findLocationSuggestions`, when the query has no comma and no direct
   match, try the last word as a qualifier (a country alias or a region postal code from the same
   tables `withCountryQualifiers`/`withRegionQualifiers` use), rewrite the query as
   `"<head>, <qualifier>"` and run the existing comma-qualifier path; return the resolved place
   (`London, England, United Kingdom` for "london uk", `Austin, Texas, United States` for "austin
   tx", `New York City, New York, United States` for "new york ny", `San Francisco, California,
   United States` for "san francisco ca", `Bengaluru, Karnataka, India` for "bengaluru india"). In
   `splitTrailingLocation`, when the tail has no comma, try the same head + last-word qualifier
   rewrite before deciding the tail is not a place, so the longest tail wins: "engineer in london
   uk" splits to query "engineer" + location "london uk" (488), "engineer in austin tx" → 201,
   "engineer in new york ny" → 1059, "engineer in san francisco ca" → 1804, "engineer in toronto
   on" → 233, "engineer in sydney nsw" → 68, and "engineer in bengaluru india" splits to query
   "engineer" + location "bengaluru india" (334) instead of splitting "india" alone. Keep the
   D-793/D-804/D-816/D-837/D-829/D-789 rules, the comma-qualified path (D-850), the typeahead, the
   filter and every existing fixture unchanged; a tail that resolves to no place stays unsplit; a
   qualifier word that is a job-title, employment-type, career-stage or common-word place alias is
   never read as a qualifier.
2. **Tests (red first):** `server/locationSearch.test.ts` (the seven space-qualified queries above
   suggest the resolved place; the comma-qualified fixtures unchanged; "engineer in london uk"
   splits to "engineer" + "london uk"; "engineer in bengaluru india" splits to "engineer" +
   "bengaluru india"; a tail that resolves to no place stays unsplit; the D-758/D-789/D-829/D-837
   fixtures unchanged); `server/jobExplorerStore.test.ts` and `server/search.test.ts` (the seven
   queries answer the same totals as the place alone with `splitQuery: "engineer"` and the typed
   location; `engineer in bengaluru india` answers 334; `engineer in london` unchanged); keep every
   existing fixture unchanged.
3. **Live readback after deploy**: `GET /api/locations?q=london%20uk` answers `London, England,
   United Kingdom` first; `GET /api/jobs/results?q=engineer%20in%20london%20uk` answers the
   then-current `engineer in london` count (488 today) with `splitQuery: "engineer"` and
   `splitLocation: "london uk"`; the same for `austin tx`, `new york ny`, `san francisco ca`,
   `toronto on`, `sydney nsw` and `bengaluru india`; `GET /api/search?q=engineer%20in%20london%20uk`
   answers the London engineer jobs with `locationResult` matched; signed out at 1280 and 390
   `/jobs?q=engineer%20in%20london%20uk` and `/explore?q=engineer%20in%20london%20uk` show the
   London jobs.

Owns: `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobPlaces.ts`,
`server/jobPlaces.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
`docs/plans/SEARCH-place-space-qualifier.md`, `docs/plans/assignments.json`.

`server/jobPlaces.ts` and `server/jobPlaces.test.ts` are added to the packet's owns because the
space-qualified state/province tails must also resolve in the Location filter: today
`places.resolve(["Austin TX"])` and `["New York NY"]` resolve no place (the filter answers 144 vs 201
and 0 vs 1059) and a no-comma qualified query's raw term does not widen to the city name ("London UK"
272 vs "London" 488); the space-qualified forms must answer the same totals as the place alone while
the comma-qualified forms (D-850/D-816) stay unchanged.

Shares `server/locationSearch.ts` with the open `SEARCH-place-postal-qualifier` (D-850) and
`LOC-typeahead-country-short-names` (D-854) rows; whoever lands second merges current main and keeps
both changes.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing "engineer in London UK", "engineer in Austin TX" or
  "engineer in New York NY" without a comma finds the same jobs as choosing that place in the
  Location box, and the location box suggests the place.
- **Truth:** the place comes from the bundled gazetteer and the shared postal-code/country-name
  tables the typeahead and filter already use; no place is invented; a tail that resolves to no
  place stays unsplit.
- **No regression:** comma-qualified places (D-850), bare state codes (D-628), short country names
  (D-854), multi-word place names and every existing fixture keep their current answers.

## Status

- SEARCH-place-space-qualifier: done — 7b40eb5c7 — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/search-place-space-qualifier. Landed after merging origin/main (ef668b890) and resolving the append-only test conflicts in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and `server/search.test.ts`; focused 6 files 1603/1603; full gate green.
