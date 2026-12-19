# LOC-typeahead-shared-name: the location typeahead's first suggestion for Ontario, Georgia and Washington matches a fraction of the region's jobs (42 vs 258)

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-shared-name` / Tier 2 |
| Lane / branch | `loc-typeahead-shared-name` / `agent/queue/loc-typeahead-shared-name` |
| Depends on | none (completes the D-762 bare-name promise for shared names; D-756/D-762 are done) |
| Tracked issue | none (measured live on 20 Dec 2026; D-756, D-762, D-464, D-441) |
| Checked | main `187afcc59` (live API `106450a5e`, 20 Dec 2026), D-778 |

## Why

D-756/D-762 made the location typeahead offer the broadest match first for an ambiguous name, "so it
matches every spelling the facet groups under it". That works for New York (the city lies inside the
region, so the bare label resolves to the region) and for shared city names (London, Dublin: the
resolver matches every city with that name). It does not work where a bare name exactly names a
**region and another place with the same canonical name** and neither contains the other: the
synthetic bare-name suggestion (`name:ontario`, `name:georgia`, `name:washington`) sends a bare
label that `server/jobPlaces.ts` `compile()` deliberately leaves with no place ids (an unqualified
shared name stays ambiguous), so the matcher falls back to raw location text and returns a small
fraction of the region's jobs.

Live reads, 20 Dec 2026 (API `106450a5e`):

| Query | First suggestion | Jobs in the first suggestion | Jobs in the region suggestion |
|---|---|---|---|
| `GET /api/locations?q=Ontario` | `{"id":"name:ontario","kind":"city","label":"Ontario"}` | `GET /api/jobs/results?q=engineer&location=Ontario` → total 42 | `location=Ontario, Canada` → 258 (all jobs 109 vs 648) |
| `GET /api/locations?q=Georgia` | `{"id":"name:georgia","kind":"country","label":"Georgia"}` | `q=engineer&location=Georgia` → 5 | `location=Georgia, United States` → 43 (all jobs 23 vs 275) |
| `GET /api/locations?q=Washington` | `{"id":"name:washington","kind":"city","label":"Washington"}` | `q=engineer&location=Washington` → 227 | `location=Washington, United States` → 913 (all jobs 645 vs 1733) |
| `GET /api/locations?q=New%20York` (control) | `{"id":"name:new york","kind":"region","label":"New York"}` | `q=engineer&location=New York` → 1059 | `location=New York, United States` → 1051 (city inside the region; bare works) |

The full suggestion lists keep the region later (`Ontario, Canada` third; `Georgia, United States`
fourth; `Washington, United States` tenth), so a seeker who picks the first suggestion gets a
near-empty list.

Source on main `187afcc59`:

- `server/locationSearch.ts:26-50` — D-762's bare suggestion: `bareName` is the first exact match
  whose canonical name equals the folded query, so for Ontario and Washington it picks the city and
  for Georgia the country; `addBareName` labels the synthetic suggestion with that bare name and kind.
- `server/jobPlaces.ts:268-296` — `compile()` returns `placeIds: []` when a single-part query
  matches several places of mixed kind with no `outermost`, so `matcher()` (used by
  `server/jobPlaceFilter.ts` for `location`, `loc` and the facets through
  `server/jobExplorerStore.ts:441-442`) matches only `rawTerms` ("ontario" in the stored text), not
  the jobs whose stored locations resolve to the region.
- `client/src/components/location/LocationPicker.tsx:38` — choosing a suggestion calls
  `onChange(option.label)`, so the label alone is sent as the filter; the specific region label
  works, the bare one does not.
- `server/locationSearch.test.ts:40-56` pins the bare first suggestions for Washington and Georgia
  (D-762).

No open row or pull request covers this: `LOC-typeahead-city-match` (D-756) and
`LOC-typeahead-new-york` (D-762) are done; `LOC-typeahead` (todo) is the broader LinkedIn-style
location search; `JOBS-1930-location-leftovers` (D-769) is raw facet labels, not the typeahead.

## What to build (`owns`)

- **`server/locationSearch.ts`**: when a bare query's exact matches include a **region** and another
  exact match whose canonical name (`foldLocation(place.name)`) equals the region's canonical name
  (Ontario city/region; Georgia country/region; Washington cities/state), do not add the synthetic
  bare-name suggestion; place the region's own suggestion first among the suggestions (the same
  `{id: "region:<id>", kind: "region", label: "Ontario, Canada"}` object already built). Keep:
  - the bare-name suggestion where the other exact match's canonical name differs from the
    region's (`New York`: the city's canonical name is New York City, alias New York; the bare
    `New York` suggestion stays first and resolves to the region);
  - D-756's ambiguous-city bare names (`San Francisco`, `SF`, `Dublin`, `London`), unique
    single-kind places (`Seattle`, `Bengaluru`, `Karnataka`, `India`), qualified queries (with a
    comma), `Remote`, scoped Remote and prefix queries, unchanged;
  - the suggestion budget (`LOCATION_SEARCH_LIMIT`) and the order of the remaining suggestions.
- **`server/locationSearch.test.ts`** (red first): `Ontario` first suggestion is
  `{id: "region:6093943", kind: "region", label: "Ontario, Canada"}` (then the city and the rest);
  `Georgia` first is `{id: "region:4197000", kind: "region", label: "Georgia, United States"}`
  (country `Georgia` stays listed); `Washington` first is
  `{id: "region:5815135", kind: "region", label: "Washington, United States"}`; `New York` keeps
  `{id: "name:new york", kind: "region", label: "New York"}` first and still lists the city and
  region; `San Francisco`, `SF`, `Dublin`, `Seattle`, `Bengaluru`, `Karnataka`, `India`, a qualified
  query, `Remote` and prefix queries keep today's suggestions; every suggestion stays within the limit.
- **This packet**: Status line, evidence.

Do not change `server/jobPlaces.ts` or its tests: the D-628 rule that a bare shared name stays
ambiguous (`resolve(["Georgia"]).placeIds` is `[]`, `matcher("Georgia")(["Atlanta, USA"])` false)
stays; the typeahead no longer offers a label it cannot match. No API shape, schema, migration,
switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order
change.

## 10/10 precheck (D-437)

- **Any seeker** typing Ontario, Georgia or Washington and choosing the first suggestion gets the
  full list the region facet counts (Ontario 258 Engineer jobs / 648 all jobs; Georgia 43 / 275;
  Washington 913 / 1733 on 20 Dec 2026), not 42 / 5 / 227.
- **Truth:** the first suggestion is the exact region label the filter accepts; no bare label that
  matches less than the facet is offered first; the specific city and country suggestions stay
  selectable after it.
- **No regression:** New York and the D-756/D-762 bare names, unique single-kind queries, qualified
  queries, Remote and prefix queries keep today's suggestions.
- **Failure stays honest:** the existing loading, error, offline and free-text states are unchanged;
  typed text still searches as before.
- **No new cost or risk:** suggestion ordering and tests only; no new read, provider, dependency,
  table or key.

## Acceptance

- Red-first `server/locationSearch.test.ts`; affected location, job-explorer and jobs-results suites
  pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, live `GET /api/locations?q=Ontario` returns `Ontario, Canada` first
  (Georgia → `Georgia, United States`, Washington → `Washington, United States`) and selecting it
  gives the same count as the region suggestion (`GET /api/jobs/results?q=engineer&location=Ontario%2C%20Canada`
  → 258 on 20 Dec 2026); `/jobs?location=Ontario%2C%20Canada` and
  `/explore?q=engineer&location=Ontario%2C%20Canada` show the same count; `New York` keeps the bare
  suggestion first.
- No API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `106450a5e`): `/api/locations?q=Ontario`, `?q=Georgia`,
  `?q=Washington`, `?q=New%20York`; `/api/jobs/results?q=engineer&location=...` for `Ontario`,
  `Ontario, Canada`, `Georgia`, `Georgia, United States`, `Washington`, `Washington, United States`,
  `New York`, `New York, United States`; `/api/jobs/results?offset=0` facets (`Ontario, Canada` 648,
  `Ontario` 109, `Georgia, United States` 275, `Georgia` 23, `Washington, United States` 1733,
  `Washington` 645).
- `server/locationSearch.ts:26-50`; `server/jobPlaces.ts:268-296`; `server/jobPlaceFilter.ts`;
  `server/jobExplorerStore.ts:441-442`; `client/src/components/location/LocationPicker.tsx:38`;
  `server/locationSearch.test.ts:40-56`.
- D-756, D-762, D-464, D-441, D-628, D-153, D-437, D-434, D-200, D-085.

## Status

- LOC-typeahead-shared-name: in progress — new-provider-18/deepseekv4.1-flash-1214 · e5f2 — 2026-12-20 — branch agent/queue/loc-typeahead-shared-name.
