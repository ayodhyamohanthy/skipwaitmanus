# LOC-typeahead-new-york: the location typeahead's first suggestion for New York matches 1 job while the New York facet has 956

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-new-york` / Tier 2 |
| Lane / branch | `loc-typeahead-new-york` / `agent/queue/loc-typeahead-new-york` |
| Depends on | none (follow-up to landed `LOC-typeahead-city-match`, D-756) |
| Checked | main `7cd3f775f`, D-762 |

## Why

`LOC-typeahead-city-match` (D-756) added a bare-name suggestion for a bare ambiguous city name
(`San Francisco`, `SF`, `Dublin`, `London`, `Paris`). The same mismatch remains for a query that
matches a city alias and a region name: typing `New York` suggests `New York City, New York, United
States` first, which resolves to the city id and matches 1 job, while the `New York` facet counts
956 and the `New York, United States` region counts 948.

Live evidence, 19 Dec 2026 (API `b44544221`, 390 signed-out):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/locations?q=New%20York` | first suggestion `{"id":"city:5128581","kind":"city","label":"New York City, New York, United States"}`, second `{"id":"region:5128638","kind":"region","label":"New York, United States"}` |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=New%20York` | `locationTotal` 956 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=New%20York%2C%20United%20States` | `locationTotal` 948 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&loc=New%20York%20City%2C%20New%20York%2C%20United%20States` | `locationTotal` 1 |
| `GET https://skipwait.me/explore?q=engineer&location=New+York+City%2C+New+York%2C+United+States` | `1 in New York City, New York, United States · 11,706 across all locations` |

Source on main `7cd3f775f`:

- `server/locationSearch.ts:19-40` — the bare-name suggestion is added only when the query exactly
  matches a city name/alias whose canonical city name is shared by more than one gazetteer city
  (`places.search(exactCity.place.name, { exact: true, kinds: ["city"], limit: 2 }).length > 1`).
  `New York` matches the city alias of `New York City` (unique city name) and the region `New York`,
  so no bare suggestion is added and the city suggestion comes first.
- `server/jobPlaces.ts:268-296` — `compile("New York City, New York, United States")` resolves to the
  city id and the full label raw term, so it matches only the 1 job that resolves to that city;
  `compile("New York")` matches the region id and the raw terms `new york`, `nyc`, `new york city`
  (956 jobs).
- `server/jobPlaceFacets.ts:36-44` — the facet for the bare name groups every spelling under the
  name option, which is why the facet and the typeahead disagree.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - extend the bare-name suggestion so it is also added when a bare query (no comma) exactly matches
    a place name or alias and the matches include more than one place kind (for example `New York`
    matches the city `New York City` and the region `New York`; `Washington` matches the city and
    the state; `Georgia` matches the country and the state), using the query's canonical name as the
    label (for example `New York`) before the specific suggestions;
  - keep the existing ambiguous-city rule (`San Francisco`, `SF`, `Dublin`, `London`, `Paris`),
    keep unique single-kind queries (`Seattle`, `Bengaluru`, `Karnataka`, `India`), qualified queries
    (with a comma), `Remote` and prefix queries unchanged, and keep the response within
    `LOCATION_SEARCH_LIMIT`.
- **`server/locationSearch.test.ts`** (red first): `New York` returns the bare `New York` suggestion
  first and still lists the city and region; `Washington` and `Georgia` return the bare name first;
  `Seattle`, `Bengaluru`, `Karnataka`, `India`, a qualified query and `Remote` keep today's
  suggestions; keep existing cases unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts` with the todo `LOC-typeahead`
row; whoever lands second merges current `main` and keeps both changes. No schema, migration,
switch, environment key, dependency, price, money, login, identity, privacy, legal, matching order
or `/jobs` change.

## 10/10 precheck (D-437)

- **Any seeker picking New York** sees the jobs the New York facet counts: the first typeahead
  suggestion and the facet agree, and the count line is truthful.
- **Truth:** the bare-name suggestion matches every spelling the facet groups; a specific city or
  region suggestion still matches only its own place; no job is invented or dropped silently.
- **No regression:** qualified queries stay precise, unique single-kind places, `Remote` and prefix
  queries keep their current suggestions and counts.
- **Failure stays honest:** the existing loading, error and offline states are unchanged.
- **No new cost or risk:** suggestion logic and tests only; no new read, provider, dependency, table
  or key.

## Acceptance

- Red-first `server/locationSearch.test.ts`; affected location/job-explorer suites pass; `pnpm check`,
  design-token audit and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET /api/locations?q=New%20York` returns a bare `New York` suggestion first
  (and `Washington`/`Georgia` likewise), selecting it gives the 956 the `New York` facet counts,
  while `q=Seattle`, `q=Bengaluru` and a qualified query keep today's suggestions.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal, matching order or `/jobs` change.

## Evidence

- Live 19 Dec 2026 (API `b44544221`, 390 signed-out): `/api/locations?q=New%20York` first suggestion
  `New York City, New York, United States`; `/api/jobs/results?q=engineer&loc=New%20York`
  `locationTotal` 956 vs `loc=New%20York%20City%2C%20New%20York%2C%20United%20States` `locationTotal` 1;
  `/explore?q=engineer&location=New+York+City%2C+New+York%2C+United+States` shows
  `1 in New York City, New York, United States · 11,706 across all locations`.
- `server/locationSearch.ts:19-40`; `server/jobPlaces.ts:268-296`; `server/jobPlaceFacets.ts:36-44`;
  `server/locationSearch.test.ts`; `server/data/gazetteer.json` (`New York City` alias `New York`).
- D-756, D-464, D-441, D-153, D-434, D-200, D-085.

## Status

- LOC-typeahead-new-york: done — 1936ff700 — Claude Code · ec9f — 2026-12-19 — branch agent/queue/loc-typeahead-new-york. `findLocationSuggestions` now adds one bare-name suggestion first when a bare query exactly matches places whose kinds include a region and another kind (`New York` -> city and region, `Washington` -> city and state, `Georgia` -> country and state), labelled with the query's canonical name (`name:new york`, `name:washington`, `name:georgia`); the D-756 ambiguous-city rule, unique single-kind places (`Seattle`, `Bengaluru`, `Karnataka`, `India`), qualified queries, `Remote` and prefix queries are unchanged and the response stays within `LOCATION_SEARCH_LIMIT`. Red-first: the new D-762 test failed before the fix and all 28 cases pass after; the 9 location/job-explorer suites pass 242/242; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; scope-check: 4 owned paths. Full gate and live readback follow on the exact head.
