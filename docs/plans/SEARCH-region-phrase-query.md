# SEARCH-region-phrase-query: "engineer in north america" answers 5 jobs and "software engineer in north america" 0 while the Location filter has 24 and 9 because the splitter reads "america" as the US alias and leaves "in north" in the query

| Field | Value |
|---|---|
| Task / tier | `SEARCH-region-phrase-query` / Tier 2 |
| Lane / branch | `search-region-phrase-query` / `agent/queue/search-region-phrase-query` |
| Packet | `docs/plans/SEARCH-region-phrase-query.md` |
| Checked | main `649503406` (live API `1bdd8b3e7`, read 2026-12-20), D-958 |
| Depends on | none (shares `server/locationSearch.ts` and its tests with the open search rows) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "engineer in north america", "engineer in
south america", "engineer in central america", "engineer in middle east" and "software engineer in
north america" are ordinary ways a seeker asks for a role in a region. The Location filter resolves
these region phrases by the raw location text employers write ("North America", "South America",
"Middle East"), but the inline-place splitter takes only the trailing word: "america" is now an
everyday country alias of the United States (`COUNTRY_NAMES` US: "America", D-804/D-856), "east"
is the region East (CM/IS), and "asia" is the city Asia (PH). It splits that word as the location
and leaves "in north" / "in south" / "in middle" / "in central" in the title query, so the search
answers a handful of text matches or 0 instead of the region's jobs.

Live on 20 Dec 2026 (main `649503406`, API `1bdd8b3e7`):

| Query (`/api/jobs/results`) | Answer | Location filter (`q=engineer&location=`) |
|---|---|---|
| `q=engineer in north america` | `total` 5, `splitQuery: "engineer in north"`, `splitLocation: "america"` | `location=north america` → 24 |
| `q=software engineer in north america` | `total` 0, `splitQuery: "software engineer in north"`, `splitLocation: "america"` | `q=software engineer&location=north america` → 9 |
| `q=engineer in south america` | `total` 5, `splitQuery: "engineer in south"`, `splitLocation: "america"` | `location=south america` → 2 |
| `q=engineer in central america` | `total` 6, `splitQuery: "engineer in central"`, `splitLocation: "america"` | `location=central america` → 2 |
| `q=engineer in middle east` | `total` 1, `splitQuery: "engineer in middle"`, `splitLocation: "east"` | `location=middle east` → 2 |
| `q=engineer in latin america` | `total` 1, `splitQuery: "engineer in latin"`, `splitLocation: "america"` | `location=latin america` → 1 |
| `q=engineer in south asia` | `total` 0, `splitQuery: "engineer in south"`, `splitLocation: "asia"` | `location=south asia` → 0 |
| `q=engineer in east asia` | `total` 0, `splitQuery: "engineer in east"`, `splitLocation: "asia"` | `location=east asia` → 0 |
| `q=engineer in north africa` | `total` 0, `splitQuery: "engineer in north"`, `splitLocation: "africa"` | `location=north africa` → 0 |
| `q=engineer in southeast asia` | `total` 0, `splitQuery: "engineer in southeast"`, `splitLocation: "asia"` | `location=southeast asia` → 0 |

`GET https://skipwait.me/api/search?q=engineer%20in%20north%20america&locationDetails=1&typos=1&offset=0`
answers `kind: "job-title"`, `total` 0, `locationResult: {"location":"america","state":"none","query":"engineer in north"}`,
while `?q=engineer&loc=North%20America&locationDetails=1&typos=1&offset=0` answers
`locationResult: {"location":"North America","state":"matched"}`, `locationTotal` 24. The same
holds for "engineer in south america" (0 vs 24), "engineer in middle east" (0 vs 24) and
"engineer in southeast asia" (0 vs 24) with `loc=North America` as the control.

Rendered signed-out, `/jobs?q=engineer%20in%20north%20america` shows "5 jobs match this search."
and `/jobs?q=software%20engineer%20in%20north%20america` shows "0 jobs match this search. No jobs
match this search."

Source on main `649503406`:

- `server/locationSearch.ts` — `splitTrailingLocation` (`:228-262`) tries the longest tail first;
  for "engineer in north america" the 2-word tail "north america" is not a gazetteer place or
  country alias, so the loop falls to the 1-word tail "america", which `isCountryAlias` accepts
  (`server/jobPlaces.ts:82-85`, US includes "America"), leaving "in north" in the query; "east"
  and "asia" are exact gazetteer names (`server/data/gazetteer.json`).
- `server/jobExplorerStore.ts` — `/jobs` applies `splitTrailingLocation` to `query.q` and sets
  `splitQuery`/`splitLocation`.
- `server/search.ts` — `/api/search` applies `splitTrailingLocation` and sets
  `locationResult`/`effectiveLocation`.
- `server/jobPlaces.ts` — the Location filter resolves an unresolved region phrase by its raw
  text terms ("North America", "South America", "Middle East"), which is why
  `location=north america` answers 24.

No open row or pull request covers region phrases in the inline split: `SEARCH-common-word-place-split`
(D-829, done) guards single common words; `LOC-inline-country-alias` (D-804, done) adds everyday
country names; `SEARCH-in-the-place-query` (D-837, done) handles "in the"; `SEARCH-place-postal-qualifier`
(D-850/D-856, done) handles "San Francisco, CA" and "London UK"; `SEARCH-leading-place-query`
(D-815, done) handles a leading place; `JOBS-1930-location-apac-uganda` (open) covers the Location
filter's bare region codes, not the inline split.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add a reviewed `REGION_PHRASES` set with the multi-word region names the Location filter
    resolves by raw text: `north america`, `south america`, `central america`, `latin america`,
    `middle east`, `southeast asia`, `south asia`, `east asia`, `central asia`, `north africa`,
    `sub-saharan africa`, `eastern europe`, `western europe`, `northern europe`, `southern europe`,
    `asia pacific`;
  - in `splitTrailingLocation`, accept a tail whose folded words are in `REGION_PHRASES` as the
    place (the same way `isCountryAlias` accepts an everyday country name), so "engineer in north
    america" → `{ query: "engineer", location: "north america" }`, "software engineer in north
    america" → `{ query: "software engineer", location: "north america" }`, "engineer in south
    america" → `location: "south america"`, "engineer in central america" → `location: "central
    america"`, "engineer in middle east" → `location: "middle east"`, "engineer in latin america"
    → `location: "latin america"`, "engineer in south asia" → `location: "south asia"`, "engineer
    in east asia" → `location: "east asia"`, "engineer in north africa" → `location: "north
    africa"`, "engineer in southeast asia" → `location: "southeast asia"`; keep the D-758/D-789/
    D-810/D-829 guards, the two-letter rule, "in the" (D-837), the comma/postal qualifiers (D-850/
    D-856), the leading-place split (D-815) and every existing split unchanged.
- **`server/locationSearch.test.ts`** (red first): a D-958 block pinning the region phrases above
  to `{ query: "engineer", location: "<phrase>" }`; controls "engineer in america" →
  `{ query: "engineer", location: "america" }` (US), "engineer in europe" stays unsplit,
  "Engineer in Bengaluru", "engineer Raleigh", "social media", "part time", "new grad"; keep every
  existing fixture unchanged.
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`** (red first):
  `q=engineer in north america` answers the same catalog jobs as `q=engineer&location=north
  america` and returns `splitQuery: "engineer"`, `splitLocation: "north america"`; `q=software
  engineer in north america` likewise; `q=engineer in middle east` and `q=engineer in south
  america` likewise; keep every existing fixture unchanged.
- **`server/search.test.ts`** (red first): `q=engineer in north america` has no
  `locationResult.query: "engineer in north"` / `location: "america"` split and answers
  `locationResult: { location: "north america", state: "matched", query: "engineer" }` with the
  catalog's North America jobs on the fixture; `q=engineer in middle east` likewise; keep every
  existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
`server/jobExplorerRoutes.test.ts` and `server/search.test.ts` with the open search rows; whoever
lands second merges current `main` and keeps both changes. No schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in north america", "software engineer in north america",
  "engineer in south america", "engineer in central america", "engineer in middle east" or
  "engineer in latin america" on `/jobs` or `/explore` gets the same jobs and count the Location
  filter returns (24, 9, 2, 2, 2, 1), with the Location filter set and the query box showing the
  role.
- **Truth:** the count and list are the same search the Location filter runs; the typed region
  phrase is kept as written; no place is invented.
- **First page and other inputs unchanged:** "engineer in america" (US), "engineer in europe",
  "Engineer in Bengaluru", "engineer Raleigh", "social media", "part time", "new grad",
  "San Francisco, CA", "London UK" and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed gazetteer or catalog read keeps the existing error answer; no
  invented job.
- **No new cost or risk:** reuses the existing Location filter's raw-text resolution; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected location, search and
  job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20north%20america`
  answers the then-current count (24 on 20 Dec 2026) with `splitQuery: "engineer"` and
  `splitLocation: "north america"`; `?q=software%20engineer%20in%20north%20america` 9;
  `?q=engineer%20in%20south%20america` 2; `?q=engineer%20in%20central%20america` 2;
  `?q=engineer%20in%20middle%20east` 2; `?q=engineer%20in%20latin%20america` 1;
  `/jobs?q=engineer%20in%20north%20america` lists the North America jobs;
  `/api/search?q=engineer%20in%20north%20america&locationDetails=1&typos=1` answers
  `locationResult: { location: "north america", state: "matched", query: "engineer" }`;
  "engineer in america", "engineer in europe" and "Engineer in Bengaluru" are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `649503406`, API `1bdd8b3e7`):
  `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20north%20america` (5, split
  "engineer in north"/"america"), `?q=engineer&location=north%20america` (24);
  `?q=software%20engineer%20in%20north%20america` (0), `?q=software%20engineer&location=north%20america`
  (9); `?q=engineer%20in%20south%20america` (5) vs `location=south%20america` (2);
  `?q=engineer%20in%20central%20america` (6) vs `location=central%20america` (2);
  `?q=engineer%20in%20middle%20east` (1) vs `location=middle%20east` (2);
  `?q=engineer%20in%20latin%20america` (1) vs `location=latin%20america` (1);
  `?q=engineer%20in%20south%20asia` (0) vs `location=south%20asia` (0);
  `?q=engineer%20in%20east%20asia` (0) vs `location=east%20asia` (0);
  `?q=engineer%20in%20north%20africa` (0) vs `location=north%20africa` (0);
  `?q=engineer%20in%20southeast%20asia` (0) vs `location=southeast%20asia` (0);
  `?q=engineer%20in%20america` (5526, split "engineer"/"america"); `?q=engineer%20in%20europe`
  (8, no split); `GET https://skipwait.me/api/search?q=engineer%20in%20north%20america&locationDetails=1&typos=1&offset=0`
  (0, `locationResult: {location: "america", state: "none", query: "engineer in north"}`),
  `?q=engineer&loc=North%20America&locationDetails=1&typos=1&offset=0` (`locationResult:
  {location: "North America", state: "matched"}`, `locationTotal` 24); `/jobs?q=engineer%20in%20north%20america`
  ("5 jobs match this search."), `/jobs?q=software%20engineer%20in%20north%20america` ("0 jobs
  match this search.").
- `server/locationSearch.ts` (`splitTrailingLocation`, `isCountryAlias`); `server/jobPlaces.ts:82-85`;
  `server/data/gazetteer.json`; `server/jobExplorerStore.ts`; `server/search.ts`.
- D-503, D-804, D-815, D-829, D-837, D-850, D-856, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-region-phrase-query: in progress — new-provider-19/deepseekv4.1-flash-1214 · d9f0 — 2026-12-21 — branch agent/queue/search-region-phrase-query.
- Evidence (new-provider-19/deepseekv4.1-flash-1214 · d9f0, 21 Dec 2026): `REGION_PHRASES` in `server/locationSearch.ts` (north america, south america, central america, latin america, middle east, southeast asia, south asia, east asia, central asia, north africa, sub saharan africa, eastern europe, western europe, northern europe, southern europe, asia pacific) accepted as the whole trailing place in `splitTrailingLocation`; red-first `server/locationSearch.test.ts` (D-958 block, 17 phrases + 7 controls), `server/jobExplorerStore.test.ts` (6 queries answer the same catalog jobs as the Location filter with splitQuery/splitLocation), `server/jobExplorerRoutes.test.ts` (4 queries match the explicit location route) and `server/search.test.ts` (north america and middle east answer `locationResult: { location, state: "matched", query: "engineer" }`); affected suites 1780/1780 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest 28,705 passed with the 3 known macOS script flakes and 2 server-route load flakes that pass alone; required CI, merge and the live readback follow the deploy.
