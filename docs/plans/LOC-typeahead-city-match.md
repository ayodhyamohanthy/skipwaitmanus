# LOC-typeahead-city-match: selecting a city from the location typeahead matches almost no jobs

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-city-match` / Tier 2 |
| Lane / branch | `loc-typeahead-city-match` / `agent/queue/loc-typeahead-city-match` |
| Depends on | none (follow-up to `LOC-typeahead` / `LOC-job-places`, D-464) |
| Checked | main `930b4afae`, D-756 |

## Why

The location box on `/explore` and `/jobs` suggests gazetteer places labelled `City, Region, Country`
(`GET /api/locations?q=San%20Francisco` → `San Francisco, California, United States`). Selecting that
suggestion sets `location=San Francisco, California, United States`, but the job matcher then returns
almost no jobs: the query resolves to the specific city id, while a job whose stored location text is
just `San Francisco` resolves to no place id because the city name is ambiguous across countries, and
the multi-part query's only raw term is the full joined label.

Live evidence, 19 Dec 2026 (API `8e6aab03b`, 390 signed-out):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/locations?q=San%20Francisco` | first suggestion `{"id":"city:5391959","kind":"city","label":"San Francisco, California, United States"}` |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=San%20Francisco` | `locationTotal` 1745 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=San%20Francisco%2C%20California%2C%20United%20States` | `locationTotal` 2 |
| `GET https://skipwait.me/explore?q=engineer&location=San+Francisco%2C+California%2C+United+States` | `2 in San Francisco, California, United States · 11,703 across all locations` |
| `loc=London` vs `loc=London, England, United Kingdom` | `locationTotal` 481 vs 274 |
| `loc=Paris` vs `loc=Paris, France` | `locationTotal` 124 vs 70 |
| `loc=Toronto` vs `loc=Toronto, Ontario, Canada` | `locationTotal` 233 vs 230 |
| `loc=New York` vs `loc=New York, United States` | `locationTotal` 955 vs 945 |
| `loc=Seattle` vs `loc=Seattle, Washington, United States` | `locationTotal` 507 vs 507 (unique city name) |

Source on main `930b4afae`:

- `server/jobPlaces.ts:203-245` — `narrowedOnce`/`sourceIdsOnce`: a bare ambiguous city name
  (`San Francisco`) matches several cities in different countries, so the common ids are empty and
  `resolve(["San Francisco"])` returns no `placeIds`.
- `server/jobPlaces.ts:268-296` — `compile` sets `placeIds` to the specific city id for a qualified
  query and `rawTerms` to the full folded joined string (`san francisco california united states`)
  when the query has more than one part; `matcher` then matches only jobs whose resolved place ids
  include the city id or whose stored text contains that full string.
- `server/jobPlaceFilter.ts:17-40` — the `/api/jobs/results` location filter uses that matcher.
- `server/locationRoutes.ts:18` — `/api/locations` returns the full `City, Region, Country` label the
  location box inserts into `location`.

So a seeker who picks San Francisco from the location box sees 2 jobs instead of 1,745; the facet
`San Francisco` (1,745) and the typeahead suggestion disagree.

## What to build (`owns`)

The matcher stays precise: a qualified query such as `Dublin, IE` must keep matching only jobs that
resolve to that place (the existing `server/discoveredCompanyJobs.test.ts` contract). The bug is on
the suggestion side: the location box offers only the qualified `City, Region, Country` label for an
ambiguous city name, while the facet groups all spellings under the bare name.

- **`server/locationSearch.ts`**:
  - when a bare query (no comma) exactly matches a city name or alias whose canonical city name is
    shared by more than one gazetteer city (for example `San Francisco`, `SF`, `Dublin`, `London`,
    `Paris`), prepend one bare-name suggestion `{ id: "name:<folded name>", kind: "city", label: "<canonical name>" }`
    (for example `San Francisco`) before the specific city suggestions, so selecting it matches every
    spelling the facet counts;
  - keep the specific city suggestions after it, keep qualified queries (with a comma), unique city
    names (`Seattle`, `Bengaluru`), regions, countries, `Remote` and prefix queries unchanged, and
    keep the response within `LOCATION_SEARCH_LIMIT`.
- **`server/locationSearch.test.ts`** (red first): a bare ambiguous city query (`San Francisco`, `SF`,
  `Dublin`) returns the bare-name suggestion first and still lists the specific cities; a unique city
  (`Seattle`), a qualified query (`San Francisco, California, United States`) and `Remote` keep
  today's suggestions; keep existing cases unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts` with the todo `LOC-typeahead`
row; whoever lands second merges current `main` and keeps both changes. No schema, migration,
switch, environment key, dependency, price, money, login, identity, privacy, legal, matching order
or `/jobs` change.

## 10/10 precheck (D-437)

- **Any seeker picking a city** sees the jobs that city's facet already counts: the first typeahead
  suggestion and the facet agree, and the count line is truthful.
- **Truth:** a job explicitly in another country's same-named city is never counted for the chosen
  city; the bare-name suggestion matches every spelling the facet groups; no job is invented or
  dropped silently.
- **No regression:** qualified queries stay precise, unique city names, regions, countries,
  `Remote`, prefix queries and the `/jobs` filter keep their current suggestions and counts.
- **Failure stays honest:** the existing loading, error and offline states are unchanged.
- **No new cost or risk:** one extra in-memory gazetteer lookup and tests only; no new read,
  provider, dependency, table or key.

## Acceptance

- Red-first `server/locationSearch.test.ts`; affected location/job-explorer suites pass; `pnpm check`,
  design-token audit and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET /api/locations?q=San%20Francisco` returns a bare `San Francisco` suggestion
  first (and `SF` returns the same), selecting it gives the 1,745 the `San Francisco` facet counts,
  while `GET /api/locations?q=Seattle` and a qualified query keep today's suggestions.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching order or `/jobs` change.

## Evidence

- Live 19 Dec 2026 (API `8e6aab03b`, 390 signed-out): `/api/locations?q=San%20Francisco` first
  suggestion `San Francisco, California, United States`; `/api/jobs/results?q=engineer&loc=San%20Francisco`
  `locationTotal` 1745 vs `loc=San%20Francisco%2C%20California%2C%20United%20States` `locationTotal` 2;
  `/explore?q=engineer&location=San+Francisco%2C+California%2C+United+States` shows
  `2 in San Francisco, California, United States · 11,703 across all locations`; London 481 vs 274,
  Paris 124 vs 70, Toronto 233 vs 230, New York 955 vs 945, Seattle 507 vs 507.
- `server/locationSearch.ts:19-33`; `server/locationRoutes.ts:18`; `server/jobPlaces.ts:268-296`;
  `server/discoveredCompanyJobs.test.ts:397-410` (qualified-query contract); `server/locationSearch.test.ts`.
- D-464, D-441, D-153, D-434, D-200, D-085.

## Status

- LOC-typeahead-city-match: in progress — DeepSeek V4.1 Flash 1214 · 62ca — 2026-12-19 — branch agent/queue/loc-typeahead-city-match
- LOC-typeahead-city-match: todo — registered by CEO review (D-756), 2026-12-19; owns widened to the
  typeahead suggestion side after the matcher approach conflicted with the existing qualified-query
  contract in `server/discoveredCompanyJobs.test.ts`.
