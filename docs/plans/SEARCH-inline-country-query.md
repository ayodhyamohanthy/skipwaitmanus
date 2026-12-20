# SEARCH-inline-country-query: "engineer in uk" answers 25 jobs (0 with the India default) and "engineer in czech republic" 0 while the Location filter has 470 and 10

| Field | Value |
|---|---|
| Task / tier | `SEARCH-inline-country-query` / Tier 2 |
| Lane / branch | `search-inline-country-query` / `agent/queue/search-inline-country-query` |
| Depends on | none (shares the location/search files with the todo `LOC-typeahead` and `JOBS-*`/`SEARCH-*` rows, D-804) |
| Tracked issue | none (measured live on 20 Dec 2026; D-793, D-770, D-798, D-441) |
| Checked | main `ef1f1e068` (live API `68af2fde3`, web `efbf0817f`, read 2026-12-20), D-804 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "engineer in uk", "engineer in uae",
"engineer in korea", "engineer in netherlands", "engineer in great britain", "engineer in czech
republic", "engineer in turkiye" and "engineer in united states of america" are ordinary ways a
seeker asks for a role in a country. The Location filter already resolves every one of those names
(`location=uk` 470, `location=uae` 18, `location=korea` 148, `location=netherlands` 90,
`location=great%20britain` 467, `location=czech%20republic` 10, `location=turkiye` 3,
`location=united%20states%20of%20america` 5559), and D-793 added the same everyday country names
(`COUNTRY_NAMES`/`extraNames`) to the location typeahead and comma qualifiers. The inline-place
split (`splitTrailingLocation`) never consults them: it asks the gazetteer for an exact match, and
the gazetteer's country aliases are only ISO codes (`GB`/`GBR`, `AE`/`ARE`, `KR`/`KOR`, `NL`/`NLD`,
`CZ`/`CZE`, `TR`/`TUR`, `US`/`USA`). So the query is searched as title words instead of the
Location filter, and "engineer in czech republic" even mis-splits the city "Republic" out of the
country name.

Live on 20 Dec 2026 (main `ef1f1e068`, API `68af2fde3`, web `efbf0817f`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20uk` | `total` 25, no split (text matches "UK" in titles) |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20uk&location=India&locDefault=1` | `total` 0, no split (the connection default wins) |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=uk` | `total` 470 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20united%20kingdom` | `total` 470, `splitQuery: "engineer"`, `splitLocation: "united kingdom"` |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20uae` | `total` 3, no split; `?q=engineer&location=uae` 18; `?q=engineer%20in%20united%20arab%20emirates` 18 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20korea` | `total` 19, no split; `?q=engineer&location=korea` 148; `?q=engineer%20in%20south%20korea` 148 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20netherlands` | `total` 3, no split; `?q=engineer&location=netherlands` 90; `?q=engineer%20in%20the%20netherlands` 89 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20great%20britain` | `total` 0, no split; `?q=engineer&location=great%20britain` 467 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20czech%20republic` | `total` 0, `splitQuery: "engineer in czech"`, `splitLocation: "republic"` (mis-split); `?q=engineer&location=czech%20republic` 10; `?q=engineer%20in%20czechia` 10 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20turkiye` | `total` 0, no split; `?q=engineer&location=turkiye` 3; `?q=engineer%20in%20turkey` 3 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20united%20states%20of%20america` | `total` 0, no split; `?q=engineer&location=united%20states%20of%20america` 5559 |
| `GET https://skipwait.me/api/search?q=engineer%20in%20uk&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `total` 0, `jobs: []`, `locationResult: {"location":"India","state":"none"}` |
| `GET https://skipwait.me/api/search?q=engineer%20in%20united%20kingdom&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `locationResult: {"location":"united kingdom","state":"matched","query":"engineer"}`, `locationTotal` 470, 20 jobs |
| `GET https://skipwait.me/api/search?q=engineer&loc=uk&locationDetails=1` | `locationTotal` 470 (`loc=uae` 18, `loc=korea` 148, `loc=netherlands` 90, `loc=great%20britain` 467, `loc=czech%20republic` 10, `loc=turkiye` 3, `loc=united%20states%20of%20america` 5559) |
| `GET https://skipwait.me/jobs?q=engineer%20in%20uk` | renders "25 jobs match this search." |
| `GET https://skipwait.me/jobs?q=engineer%20in%20united%20kingdom` | renders "470 jobs match this search." |
| `GET https://skipwait.me/jobs?q=engineer%20in%20czech%20republic` | renders "0 jobs match this search. No jobs match this search." |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20uk` | `total` 27, `splitQuery: "in uk"`, `splitWorkMode: "remote"` (live predates D-798); `?workMode=remote&location=uk` 178; `remote+uae` 11, `remote+korea` 24, `remote+netherlands` 38 |

Source on main `ef1f1e068`:

- `server/locationSearch.ts:141-162` — `splitTrailingLocation` accepts a tail only when
  `places.search(scoped ?? tail, { exact: true, limit: 1, ...(scoped ? { kinds: ["country"] } : {}) })`
  finds a place; the gazetteer's country aliases are ISO codes only, so "uk", "uae", "korea",
  "netherlands", "great britain", "czech republic", "turkiye" and "united states of america" are
  not found, and "czech republic" falls through to the city "Republic".
- `server/jobPlaces.ts:81-90` — `COUNTRY_NAMES` and `extraNames` (D-793) hold the everyday country
  names (UK, Great Britain, Korea, Republic of Korea, UAE, Czech Republic, United States of
  America, Türkiye) plus the "The"-less name (Netherlands).
- `server/locationSearch.ts:20-43` — `countryAliases`/`countryAliasMatches` and `:46-53`
  `withCountryQualifiers` use those names for the typeahead and comma qualifiers only;
  `splitTrailingLocation` does not.
- `server/jobExplorerStore.ts:703-718` — `/jobs` applies `splitTrailingLocation` to `query.q` and
  sets `splitQuery`/`splitLocation`; `:672-688` — D-798's remote-in-place reading confirms the
  place with `splitTrailingLocation` and falls back to a title search when it is not known.
- `server/search.ts:666-680` — `/api/search` applies `splitTrailingLocation` and sets
  `locationResult`/`effectiveLocation`.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-101` — the client applies `splitQuery` and
  `splitLocation` to the query box, Location filter and URL.
- `shared/jobLocation.ts:20-27` — `ALIAS_GROUPS` already maps `uk` ↔ `united kingdom` and `uae` ↔
  `united arab emirates` for the Location filter's `locationTerms`, so the filter resolves the
  names the split does not.

No open row or pull request covers the everyday country names in the inline-place split:
`LOC-typeahead-country-names` (D-793) covers the typeahead and comma qualifiers only;
`JOBS-inline-place-query` (D-770) covers a trailing place the gazetteer already knows;
`JOBS-remote-in-place` (D-798) covers "remote in <place>" for a place `splitTrailingLocation`
already knows; `SEARCH-employment-type-query` (D-789) covers employment-type words;
`SEARCH-jobs-in-place-query` (D-795) covers "jobs in <place>" and "<place> jobs";
`LOC-typeahead` (todo) owns the same files for the gazetteer place split and the location box.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `splitTrailingLocation`, accept an exact everyday country name
  from `extraNames`/`COUNTRY_NAMES` (including the "The"-less name) as a country place, for both
  the plain tail and the `remote in <country>` scoped form — "engineer in uk" →
  `{ query: "engineer", location: "uk" }`, "engineer in uae" → `location: "uae"`, "engineer in
  korea" → `location: "korea"`, "engineer in netherlands" → `location: "netherlands"`, "engineer
  in great britain" → `location: "great britain"`, "engineer in czech republic" → `location:
  "czech republic"` (no longer the city "republic"), "engineer in turkiye" → `location: "turkiye"`,
  "engineer in united states of america" → `location: "united states of america"`, "remote in uk"
  → `{ query: "remote", location: "uk" }` (so D-798's remote-in-place reading confirms it),
  "remote in uae" → `{ query: "remote", location: "uae" }`; exact matches only (no prefix: "ukr"
  is not Ukraine); keep the D-758/D-789 word guards, the two-letter rule ("engineer uk" stays
  null, "engineer in uk" splits), the "The"-less name and every existing split unchanged.
- **`server/locationSearch.test.ts`**: red-first tests for the everyday country names (plain and
  "remote in <country>"), exact-only ("engineer in ukr" null), the two-letter rule ("engineer uk"
  null), "engineer in czech republic" not splitting "republic", and existing fixtures unchanged.
- **`server/search.test.ts`**: `/api/search` "engineer in uk" with
  `loc=India&locationDetails=1&locDefault=1` → `locationResult: { location: "uk", state:
  "matched", query: "engineer" }`, `locationTotal` 470 and UK jobs; "engineer in united kingdom"
  unchanged; "engineer in czech republic" no longer splits "republic".
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`**:
  `/api/jobs/results?q=engineer in uk` → `splitQuery: "engineer"`, `splitLocation: "uk"`, total
  470; "engineer in uae" 18; "engineer in korea" 148; "engineer in netherlands" 90; "engineer in
  great britain" 467; "engineer in czech republic" 10; "engineer in turkiye" 3; "engineer in
  united states of america" 5559; "remote in uk" → `splitWorkMode: "remote"`, `splitLocation:
  "uk"`, total 178; existing fixtures unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts`, `server/locationSearch.test.ts`,
`server/search.ts`, `server/search.test.ts`, `server/jobExplorerStore.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` with the open
`LOC-typeahead`, `JOBS-inline-place-query`, `JOBS-remote-in-place`, `SEARCH-jobs-in-place-query`,
`SEARCH-role-at-company`, `SEARCH-remote-prefix-query` and `SEARCH-company-careers-query` rows;
whoever lands second merges current `main` and keeps both changes. No schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in uk", "engineer in uae", "engineer in korea", "engineer in
  netherlands", "engineer in great britain", "engineer in czech republic", "engineer in turkiye"
  or "engineer in united states of america" on `/jobs` or `/explore` gets the same jobs and count
  the Location filter returns (470, 18, 148, 90, 467, 10, 3, 5559), with the Location filter set
  and the query box showing the role.
- **Truth:** the count and list are the same search the Location filter runs; the typed country
  name is kept as written; no place is invented.
- **First page and other inputs unchanged:** "engineer in united kingdom" (470), "engineer in
  czechia" (10), "engineer in turkey" (3), "engineer in the netherlands" (89), "engineer in us"
  (5561), "engineer uk" (null), "engineer in ukr" (null), "remote in india" (D-798), "part time"
  (D-789), "engineer jobs" (D-783) and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed gazetteer or catalog read keeps the existing error answer; no
  invented job.
- **No new cost or risk:** reuses the existing `COUNTRY_NAMES`/`extraNames` table and the existing
  Location filter; no new provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/search.test.ts`,
  `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`; affected location,
  search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20uk` answers the
  then-current UK engineer count (470 on 20 Dec 2026) with `splitQuery: "engineer"` and
  `splitLocation: "uk"`; `?q=engineer%20in%20uae` 18; `?q=engineer%20in%20korea` 148;
  `?q=engineer%20in%20netherlands` 90; `?q=engineer%20in%20great%20britain` 467;
  `?q=engineer%20in%20czech%20republic` 10; `?q=engineer%20in%20turkiye` 3;
  `?q=engineer%20in%20united%20states%20of%20america` 5559; `?q=remote%20in%20uk` answers
  `splitWorkMode: "remote"`, `splitLocation: "uk"` (178); `/jobs?q=engineer%20in%20uk` shows the
  Location filter uk and the UK count; `/api/search?q=engineer%20in%20uk&loc=India&locationDetails=1&locDefault=1&typos=1`
  answers `locationResult: { location: "uk", state: "matched", query: "engineer" }` and
  `locationTotal` 470; "engineer in united kingdom", "engineer in czechia" and "engineer in us"
  are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `ef1f1e068`, API `68af2fde3`, web `efbf0817f`):
  `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20uk` (25), `&location=India&locDefault=1`
  (0), `?q=engineer&location=uk` (470), `?q=engineer%20in%20united%20kingdom` (470),
  `?q=engineer%20in%20uae` (3), `?q=engineer&location=uae` (18), `?q=engineer%20in%20korea` (19),
  `?q=engineer&location=korea` (148), `?q=engineer%20in%20netherlands` (3),
  `?q=engineer&location=netherlands` (90), `?q=engineer%20in%20great%20britain` (0),
  `?q=engineer&location=great%20britain` (467), `?q=engineer%20in%20czech%20republic` (0,
  `splitLocation: "republic"`), `?q=engineer&location=czech%20republic` (10),
  `?q=engineer%20in%20turkiye` (0), `?q=engineer&location=turkiye` (3),
  `?q=engineer%20in%20united%20states%20of%20america` (0),
  `?q=engineer&location=united%20states%20of%20america` (5559), `?q=remote%20in%20uk` (27),
  `?workMode=remote&location=uk` (178); `/api/search?q=engineer%20in%20uk&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (0, `locationResult: { location: "India", state: "none" }`),
  `?q=engineer%20in%20united%20kingdom&...` (`locationResult: { location: "united kingdom", state:
  "matched", query: "engineer" }`, `locationTotal` 470); `/jobs?q=engineer%20in%20uk` ("25 jobs
  match this search."), `/jobs?q=engineer%20in%20united%20kingdom` ("470 jobs match this search."),
  `/jobs?q=engineer%20in%20czech%20republic` ("0 jobs match this search.").
- `server/locationSearch.ts:20-53,141-162`; `server/jobPlaces.ts:81-90`;
  `server/jobExplorerStore.ts:672-688,703-718`; `server/search.ts:666-680`;
  `client/src/pages/jobs/JobsResultsPage.tsx:84-101`; `shared/jobLocation.ts:20-27`;
  `server/data/gazetteer.json` (country aliases GB/GBR, AE/ARE, KR/KOR, NL/NLD, CZ/CZE, TR/TUR,
  US/USA).
- D-503, D-793, D-770, D-798, D-789, D-795, D-441, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-inline-country-query: todo — registered by CEO review (D-804), 2026-12-20.
