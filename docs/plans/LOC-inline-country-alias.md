# LOC-inline-country-alias: the search box's inline place splitter does not know everyday country names (D-804)

| Field | Value |
|---|---|
| Task / tier | `LOC-inline-country-alias` / Tier 2 |
| Lane / branch | `loc-inline-country-alias` / `agent/queue/loc-inline-country-alias` |
| Packet | `docs/plans/LOC-inline-country-alias.md` |
| Checked | main `346e8d469`, D-804 |
| Depends on | none (shares `server/locationSearch.ts` and `server/locationSearch.test.ts` with the open `LOC-typeahead-country-names` row; whoever lands second merges current main and keeps both changes) |

## Why

D-441/D-464/D-770: a place typed at the end of the search box ("engineer in bengaluru",
"engineer in india") splits from the words and becomes the location filter. The splitter
(`splitTrailingLocation` in `server/locationSearch.ts`) asks the gazetteer index for an exact
match, and the bundled gazetteer holds only the GeoNames ISO aliases for countries (`GB`:
`["GB","GBR"]`, `KR`: `["KOR","KR"]`, `AE`: `["AE","ARE"]`, `CZ`: `["CZ","CZE"]`, `US`:
`["US","USA"]`). The everyday country names the job place resolver already knows
(`COUNTRY_NAMES` in `server/jobPlaces.ts:79-82`: GB "UK"/"Great Britain", KR "Korea"/"Republic
of Korea", AE "UAE", CZ "Czech Republic", US "United States of America") are not in the
gazetteer, so the inline splitter misses them while the Location filter resolves them.

Live 20 Dec 2026 (API `68af2fde3`, main `346e8d469`):

| Search box query (`/api/jobs/results`) | Answer | Location filter (`q=engineer&location=`) |
|---|---|---|
| `q=engineer in uk` | `total` 25, no split | `location=UK` → 470 (same as `United Kingdom` 470) |
| `q=engineer in uae` | `total` 3, no split | `location=UAE` → 18 |
| `q=engineer in korea` | `total` 19, no split | `location=Korea` → 148 |
| `q=engineer in great britain` | `total` 0, no split | `location=Great Britain` → 467 |
| `q=engineer in czech republic` | `total` 0, `splitQuery` "engineer in czech", `splitLocation` "republic" | `location=Czech Republic` → 10 |
| `q=engineer in united states of america` | `total` 0, no split | `location=United States of America` → 5560 |
| `q=engineer in united kingdom` | `total` 470, split "engineer" + "united kingdom" | `location=United Kingdom` → 470 |

`GET /api/search?q=engineer%20in%20uk` (and `uae`, `korea`, `great britain`, `czech republic`,
`united states of america`) answers `kind: "job-title"`, `jobs: []`, `total: 0`, no
`locationResult`, while `q=engineer%20in%20united%20kingdom` answers 20 jobs.

Source on main `346e8d469`:

- `server/locationSearch.ts:76-100` — `splitTrailingLocation` calls `places.search(scoped ?? tail,
  { exact: true, limit: 1 })` on the gazetteer index; "uk" matches "Ukraine" only by prefix, not
  exact, and "republic" matches a place named Republic, so "czech republic" splits off
  "republic".
- `server/jobPlaces.ts:79-90` — `COUNTRY_NAMES` and `extraNames` hold the everyday country names
  for the job place resolver only.
- `server/search.ts:637-645` and `server/jobExplorerStore.ts` — both searches call
  `splitTrailingLocation`.

No open row or pull request covers this: `LOC-typeahead-country-names` (D-793) is the
`/api/locations` typeahead (`findLocationSuggestions`), not the inline splitter;
`JOBS-inline-place-query` (D-770) is the split itself; `SEARCH-remote-prefix-query` (D-772) and
`SEARCH-remote-jobs-query` (D-777) are remote phrases; `LOC-typeahead-*` rows are the typeahead.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `splitTrailingLocation`, also accept the everyday country
  names the job place resolver already knows (`COUNTRY_NAMES` in `server/jobPlaces.ts`, shared
  from one table — export it or move it to a shared module, never copy it), so a trailing "uk",
  "uae", "korea", "great britain", "czech republic", "united states of america" (and the other
  `COUNTRY_NAMES` aliases) splits as the country and the words before it search the role:
  "engineer in uk" → query "engineer", location "uk" (470); "engineer in czech republic" →
  query "engineer", location "czech republic" (10), never "republic"; keep the exact/prefix
  gazetteer matches, the D-770 inline-place split, the D-772/D-777 remote phrases, the
  D-758 job-search-word guard and the `location.length <= 2 && !afterIn` guard unchanged.
- **Red-first tests**: `server/locationSearch.test.ts` for `engineer in uk`, `engineer in uae`,
  `engineer in korea`, `engineer in great britain`, `engineer in czech republic`, `engineer in
  united states of america` and unchanged `engineer in united kingdom`, `engineer in bengaluru`,
  `engineer in india`, `engineer in london`, `engineer in new york`, `engineer in remote`,
  `remote roles`, `engineer in czech` (no country alias); `server/search.test.ts` and
  `server/jobExplorerStore.test.ts` for the same queries on both searches.
- **This packet**: Status line, evidence.

No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change: the server answer for a query that already splits is
unchanged; only the trailing country alias now splits.

## 10/10 precheck (D-437)

- **A seeker typing "engineer in uk" or "engineer in uae"** gets the same jobs the Location
  filter gives, instead of 25 or 3 stray title matches.
- **Truth:** the split uses the same country names the filter already resolves; no place is
  invented; a query with no country alias is unchanged.
- **No regression:** the D-770 inline-place split, D-772/D-777 remote phrases, D-758
  job-search-word guard and the exact/prefix gazetteer matches stay as today.
- **Failure stays honest:** an unknown place still does not split.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/search.test.ts` and
  `server/jobExplorerStore.test.ts`; affected suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, `GET /api/jobs/results?q=engineer%20in%20uk` answers `total` 470 with
  `splitQuery: "engineer"`, `splitLocation: "uk"`; `uae` 18, `korea` 148, `great britain` 467,
  `czech republic` 10, `united states of america` 5560; `/api/search?q=engineer%20in%20uk`
  answers 20 jobs with the location result; `engineer in united kingdom` stays 470.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `68af2fde3`, main `346e8d469`): `GET /api/jobs/results?q=engineer%20in%20uk|uae|korea|great%20britain|czech%20republic|united%20states%20of%20america|united%20kingdom`; `GET /api/jobs/results?q=engineer&location=UK|UAE|Korea|Great%20Britain|Czech%20Republic|United%20States%20of%20America|United%20Kingdom`; `GET /api/search?q=engineer%20in%20uk|...&offset=0`.
- `server/locationSearch.ts:76-100`; `server/jobPlaces.ts:79-90`; `server/search.ts:637-645`; `server/jobExplorerStore.ts`.
- D-441, D-464, D-770, D-772, D-777, D-793, D-153, D-437, D-434, D-200, D-085.

## Status

- LOC-inline-country-alias: done — eecee3738 — new-provider-19/deepseekv4.1-flash-1214 · 800d — 2026-12-20 — branch agent/queue/loc-inline-country-alias. `server/locationSearch.ts` `splitTrailingLocation` now accepts an exact everyday country name from the shared `extraNames`/`COUNTRY_NAMES` table (`isCountryAlias`), so `engineer in uk` → query "engineer", location "uk"; `uae`, `korea`, `great britain`, `czech republic` (never "republic"), `united states of america` (a four-word tail allowed only when it is a country alias), `türkiye` and `engineer remote in uk` split the same way; the exact/prefix gazetteer matches, the D-770 inline-place split, the D-772/D-777 remote phrases, the D-758 job-search-word guard, the D-789 employment-type guard and the `location.length <= 2 && !afterIn` guard are unchanged; `engineer in czech` (no full alias) stays unsplit. Red-first `server/locationSearch.test.ts`, `server/search.test.ts` and `server/jobExplorerStore.test.ts` (21 failed before, 497/497 after); related location/place suites 168/168; `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; required CI green on the exact head. Live readback after deploy remains.
- 20 Dec 2026: registered by CEO review D-804 (new-provider-19/deepseekv4.1-flash-1214 · 2680)
  under D-441, D-464, D-770, D-772, D-777, D-793, D-153, D-437, D-434, D-200, D-085; docs-only
  carrier, no build yet.
