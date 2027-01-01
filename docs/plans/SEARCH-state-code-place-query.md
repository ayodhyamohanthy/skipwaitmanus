# SEARCH-state-code-place-query: bare USPS state codes in the location typeahead and the inline search splitter resolve to foreign cities/countries or nothing (D-963)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-state-code-place-query` / Tier 2 |
| Lane / branch | `search-state-code-place-query` / `agent/queue/search-state-code-place-query` |
| Checked | main `5deb95e5b`, D-963 |

## Why

Live 20 Dec 2026 (API `47fb0d200`, web `cb156940c`), signed out, no location given:

| Query | `/api/locations` | `/api/search` | `/api/jobs/results` | Same state via the Location filter |
|---|---|---|---|---|
| `tx` | `Chengdu, Sichuan, China` [city], `Chelyabinsk, Russia` [city], `Cheboksary, Chuvash Republic, Russia` [city] | `engineer in tx` → `kind: "job-title"`, `jobs: []`, no `locationResult` | `engineer in tx` → `total: 9`, no `splitQuery`/`splitLocation` (first `Staff Field Solutions Engineer (SD/TX)` [Dallas, TX, US], `Staff Software Engineer, Customer Care Platforms` [Menlo Park, CA]) | `engineer&location=texas` → `total: 834` |
| `fl` | `Philadelphia, Pennsylvania, United States` [city], `Vladivostok, Primorye, Russia` [city], `Florianópolis, Santa Catarina, Brazil` [city] | `engineer in fl` → `jobs: []`, no `locationResult` | `engineer in fl` → `total: 156`, no split (first `Summer 2027 - Flight Test Engineering Intern` [Dallas, TX, US], `Senior Fluid System Engineer` [Parsdorf, Bavaria, Germany]) | `engineer&location=florida` → `total: 4` |
| `nj` | `New York City, New York, United States` [city], `N'Djamena, N'Djaména, Chad` [city], `Neijiang, Sichuan, China` [city] | `engineer in nj` → `jobs: []`, no `locationResult` | `engineer in nj` → `total: 5`, no split (first `Sr. Equipment Engineer, Injection Molding (Starlink)` [Bastrop, TX]) | `engineer&location=new%20jersey` → `total: 14` |
| `oh` | `Oslo, Norway` [city], `Kohat, Khyber Pakhtunkhwa, Pakistan` [city], `Sohar, Al Batinah North, Oman` [city] | `engineer in oh` → `jobs: []`, no `locationResult` | `engineer in oh` → `total: 1`, no split (`Senior Customer Engineer, Named - Cincinnati, OH` [Distributed]) | `engineer&location=ohio` → `total: 6` |
| `mi` | `Istanbul, Turkey` [city], `Cairo, Egypt` [city], `Fuzhou, Fujian, China` [city] | `engineer in mi` → `jobs: []`, no `locationResult` | `engineer in mi` → `total: 308`, no split (first `Senior Technical Services Engineer, FedRamp Migration Factory` [Austin, United States], `[Job-33096] Mid Level Data Engineer, Brazil` [Brazil]) | `engineer&location=michigan` → `total: 49` |
| `vt` / `wv` / `wy` | foreign cities | `jobs: []` | `total: 0`, no split | — |
| `ca` | `Canada` [country], `Remote in Canada` [remote], `Cameroon` [country] | `engineer in ca` → 20 jobs, `locationResult: { location: "ca", state: "matched", query: "engineer" }` | `engineer in ca` → `total: 1554`, `splitLocation: "ca"` | `engineer&location=california` → `total: 1525` |
| `ga` | `Gabon` [country], `Remote in Gabon` [remote], `Shanghai, China` [city] | `engineer in ga` → 20 jobs, `locationResult: { location: "ga", state: "matched" }` | `engineer in ga` → `total: 43`, `splitLocation: "ga"` | `engineer&location=georgia` → `total: 5` |
| `wa` | `Wa, Upper West, Ghana` [city], `Seoul, South Korea` [city], `Huizhou, Guangdong, China` [city] | `engineer in wa` → 20 jobs, matched | `engineer in wa` → `total: 879`, `splitLocation: "wa"` | `engineer&location=washington` → `total: 227` |
| `ma` | `Morocco` [country], `Remote in Morocco` [remote], `Malaysia` [country] | `engineer in ma` → 20 jobs, matched | `engineer in ma` → `total: 72`, `splitLocation: "ma"` | `engineer&location=massachusetts` → `total: 72` |
| `il` | `Israel` [country], `Remote in Israel` [remote], `Cairo, Egypt` [city] | `engineer in il` → 20 jobs, matched | `engineer in il` → `total: 99`, `splitLocation: "il"` | `engineer&location=illinois` → `total: 99` |
| `pa` | `Chongqing, China` [city], `Panama` [country], `Remote in Panama` [remote] | `engineer in pa` → 20 jobs, matched | `engineer in pa` → `total: 37`, `splitLocation: "pa"` | `engineer&location=pennsylvania` → `total: 36` |
| `nc` | `New Caledonia` [country], `Remote in New Caledonia` [remote], `Newcastle, KwaZulu-Natal, South Africa` [city] | `engineer in nc` → 20 jobs, matched | `engineer in nc` → `total: 23`, `splitLocation: "nc"` | `engineer&location=north%20carolina` → `total: 23` |

The codes that do split (`ca`, `ga`, `wa`, `ma`, `il`, `pa`, `nc`, `tn`, `az`, `al`, `ar`, `de`,
`id`, `ky`, `la`, `me`, `mn`, `ms`, `mo`, `mt`, `ne`, `sc`, `sd`) split only because the two-letter
code collides with a gazetteer place (a country or a foreign city); the location matcher then
matches the raw state code text in the job locations, so the results happen to be the state's jobs
while the typeahead suggests the foreign place. The codes that collide with nothing (`tx`, `fl`,
`nj`, `oh`, `mi`, `vt`, `wv`, `wy`) do not split at all: `/explore` answers 0 jobs and `/jobs`
answers text matches (`Flight`/`Fluid` for `fl`, `Migration`/`Mid` for `mi`, `SD/TX` for `tx`).

Cause:

- `server/locationSearch.ts:226-251` `splitTrailingLocation` accepts a tail only as an exact
  gazetteer place or a country alias (`:245-247`); a bare state code that is not a gazetteer place
  (`tx`, `fl`, `nj`, `oh`, `mi`, `vt`, `wv`, `wy`) is not a place, so no split.
- `server/locationSearch.ts:63-69` `withCountryQualifiers` and `:96-111` `withRegionQualifiers`
  (D-793, D-816) rewrite a comma qualifier to the country/region gazetteer name, and
  `findLocationSuggestions` calls them for the typeahead — so `Austin, TX` works and `tx` alone
  suggests foreign cities/countries.
- `server/jobPlaces.ts:81-101` `COUNTRY_NAMES`, `regionPostalCode` and `extraNames` already hold
  the US/CA/AU postal codes (D-816); `regionNamesByCode` in `locationSearch.ts` maps them to region
  names for comma-qualified tails only.

No open row or pull request covers the typeahead and the inline splitter: `JOBS-1930-location-state-codes`
(D-628, todo) is the Location filter (`server/jobPlaces.ts` only; its owns do not include
`server/locationSearch.ts`); `SEARCH-place-postal-qualifier` (D-850, done) is comma-qualified
places; `SEARCH-place-space-qualifier` (D-856, in progress PR #3985) is a city plus a code without
a comma ("Austin TX") and its `spaceQualifierQueries` needs a head plus a qualifier, so a bare
`tx` tail is not covered; `LOC-typeahead-state-qualified` (D-816, done) is the comma-qualified
typeahead; `LOC-typeahead-country-short-names` (D-854, done) is short country names;
`SEARCH-bare-place-query` (D-862, in progress PR #3989) is bare multi-word places.

## What to build (`owns`)

1. **`server/locationSearch.ts`**: read a bare two-letter USPS state code (the 50 states plus DC,
   from the same `regionPostalCode`/`regionNamesByCode` table D-816 uses) as that US region.
   - In `findLocationSuggestions`, when the query is a bare two-letter state code (one token, no
     comma), suggest the state's region first (`Texas, United States` for `tx`, `Florida, United
     States` for `fl`, `New Jersey, United States` for `nj`, `Ohio, United States` for `oh`,
     `Michigan, United States` for `mi`, `California, United States` for `ca`, `Georgia, United
     States` for `ga`, `Washington, United States` for `wa`, `Massachusetts, United States` for
     `ma`, `Illinois, United States` for `il`, `Pennsylvania, United States` for `pa`, `North
     Carolina, United States` for `nc`, `Vermont, United States` for `vt`, `West Virginia, United
     States` for `wv`, `Wyoming, United States` for `wy`), keeping the existing country/city
     suggestions after it (so `ca` still shows Canada too).
   - In `splitTrailingLocation`, when the tail is a bare two-letter USPS state code, split it as
     the location (`engineer in tx` → query `engineer` + location `tx`) and resolve the location
     to the US region so the matcher returns the state's jobs (Texas 834, Florida 4, New Jersey
     14, Ohio 6, Michigan 49, California 1525, Georgia 5, Washington 227, Massachusetts 72,
     Illinois 99, Pennsylvania 36, North Carolina 23).
   - Keep the comma-qualified (D-850), space-qualified (D-856), short country names (D-854), bare
     multi-word places (D-862), the D-793/D-804/D-816/D-837/D-829/D-789 rules and every existing
     fixture unchanged; a code that is not a US state code stays as today; a qualifier word that
     is a job-title, employment-type, career-stage or common-word place alias is never read as a
     state code.
2. **Tests (red first):** `server/locationSearch.test.ts` (the bare state codes suggest the state
   first; `engineer in tx` splits to `engineer` + `tx`; `engineer in fl`, `nj`, `oh`, `mi`, `vt`,
   `wv`, `wy`; `engineer in ca` splits to `engineer` + `ca` and resolves California; the
   comma-qualified, space-qualified and short-country fixtures unchanged); `server/jobExplorerStore.test.ts`
   and `server/search.test.ts` (the queries answer the state's jobs with `splitQuery: "engineer"`
   and the typed location; `engineer in tx` 834; `fl` 4; `nj` 14; `oh` 6; `mi` 49; `ca` 1525;
   `ga` 5; `wa` 227; `ma` 72; `il` 99; `pa` 36; `nc` 23); `server/jobExplorerRoutes.test.ts`
   (additive `splitQuery`/`splitLocation`); `client/src/pages/jobs/JobsResultsPage.test.tsx` and
   `client/src/pages/explore/universalSearch.test.tsx` (the split mirrors into the box/URL and the
   alert).
3. **Live readback after deploy**: `GET /api/locations?q=tx` answers `Texas, United States` first;
   `GET /api/jobs/results?q=engineer%20in%20tx` answers the then-current `engineer&location=texas`
   count (834 today) with `splitQuery: "engineer"` and `splitLocation: "tx"`; the same for `fl`,
   `nj`, `oh`, `mi`, `vt`, `wv`, `wy`, `ca`, `ga`, `wa`, `ma`, `il`, `pa`, `nc`; `GET /api/search?q=engineer%20in%20tx`
   answers the Texas engineer jobs with `locationResult` matched; signed out at 1280 and 390
   `/jobs?q=engineer%20in%20tx` and `/explore?q=engineer%20in%20tx` show the Texas jobs.

Owns: `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
`server/search.test.ts`, `server/jobExplorerRoutes.test.ts`,
`client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx`,
`docs/plans/SEARCH-state-code-place-query.md`, `docs/plans/assignments.json`.

Shares `server/locationSearch.ts` with the open `SEARCH-place-space-qualifier` (D-856, PR #3985),
`SEARCH-bare-place-query` (D-862, PR #3989) and `JOBS-1930-location-state-codes` (D-628) rows;
whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing "engineer in tx", "engineer in fl" or "engineer in
  nj" finds the state's jobs, and the location box suggests the state for a bare state code.
- **Truth:** the state comes from the bundled gazetteer and the shared USPS state-code table the
  filter and comma-qualified typeahead already use; no place is invented; a code that is not a US
  state code stays as today.
- **No regression:** comma-qualified places (D-850), space-qualified places (D-856), short country
  names (D-854), bare multi-word places (D-862), the Location filter (D-628) and every existing
  fixture keep their current answers.

## Status

- SEARCH-state-code-place-query: done — 4bf0d5f40 — new-provider-19/deepseekv4.1-flash-1214 · 7f19 — 2026-12-21 — branch agent/queue/search-state-code-place-query. Bare USPS state codes now read as their US region in the typeahead (state first, existing country/city suggestions after) and in `splitTrailingLocation` (`engineer in tx` → `engineer` + `tx`, resolved by the existing `jobPlaces` matcher); red-first tests in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`, `server/jobExplorerRoutes.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx`; gate: `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0, full vitest 28,694 passed / 70 skipped with the 3 known macOS script failures (branchHygiene, syncClone, syncTidy); local branch server readback: `/api/locations?q=tx` answers `Texas, United States` first and `/api/jobs/results?q=engineer%20in%20tx` answers `splitQuery: "engineer"`, `splitLocation: "tx"`; live readback pending the red live release (incident #4166).
- Registered by CEO review D-963 (20 Dec 2026): Tier 2, todo, no dependency.
