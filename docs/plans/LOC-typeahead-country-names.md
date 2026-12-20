# LOC-typeahead-country-names: the location typeahead suggests Ukraine for "UK" and nothing for "UAE", "Korea", "Czech Republic", "Great Britain" or "United States of America"

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-country-names` / Tier 2 |
| Lane / branch | `loc-typeahead-country-names` / `agent/queue/loc-typeahead-country-names` |
| Depends on | none (shares `server/locationSearch.ts` with the todo `LOC-*` rows, D-793) |
| Tracked issue | none (measured live on 20 Dec 2026; D-464, D-756, D-762, D-778) |
| Checked | main `922309ef6` (live API read 2026-12-20), D-793 |

## Why

D-464/D-441: the location box takes any city, region or country. The job filter already resolves
the everyday country names job boards write (`COUNTRY_NAMES` in `server/jobPlaces.ts:79-82`: GB
"UK"/"Great Britain", KR "Korea"/"Republic of Korea", AE "UAE", CZ "Czech Republic", US "United
States of America", TR "Türkiye"), but the typeahead (`GET /api/locations?q=`) reads the gazetteer
index directly and does not know them.

Live on 20 Dec 2026 (main `922309ef6`, API `d9f819dee`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/locations?q=UK` | `Ukraine` [country], `Remote in Ukraine` [remote], `Wuhan` [city], `Wuhu` [city] — no United Kingdom |
| `GET https://skipwait.me/api/locations?q=UAE` | no suggestions |
| `GET https://skipwait.me/api/locations?q=Korea` | no suggestions |
| `GET https://skipwait.me/api/locations?q=Great%20Britain` | no suggestions |
| `GET https://skipwait.me/api/locations?q=Czech%20Republic` | no suggestions |
| `GET https://skipwait.me/api/locations?q=United%20States%20of%20America` | no suggestions |
| `GET https://skipwait.me/api/locations?q=T%C3%BCrkiye` | no suggestions |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=UK` | `total` 474 (same as `location=United%20Kingdom` 474) |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=UAE` | `total` 18 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=Korea` | `total` 148 (same as `South%20Korea` 148) |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=Great%20Britain` | `total` 471 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=Czech%20Republic` | `total` 10 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=United%20States%20of%20America` | `total` 5559 |

Source on main `922309ef6`:

- `server/locationSearch.ts:15-75` — `findLocationSuggestions` calls `places.search(query)` on the
  gazetteer index; the index's terms are `name`, `asciiName` and `aliases` (`server/gazetteer.ts:85`
  `termsOf`), and the bundled `server/data/gazetteer.json` holds only the GeoNames ISO aliases for
  these countries (`GB`: `["GB","GBR"]`, `KR`: `["KOR","KR"]`, `AE`: `["AE","ARE"]`, `CZ`:
  `["CZ","CZE"]`, `US`: `["US","USA"]`, `TR`: `["TR","TUR"]`).
- `server/jobPlaces.ts:79-90` — `COUNTRY_NAMES` and `extraNames` add the everyday names for the job
  place resolver only (`createJobPlaceResolver`), so the filter resolves "UK" to United Kingdom (474)
  while the typeahead suggests Ukraine (13 jobs).
- `server/gazetteer.ts:120-134` — `search` ranks exact terms first, then prefix matches by
  population, so "UK" matches "Ukraine" by prefix and never "United Kingdom".

No open row or pull request covers this: `LOC-typeahead-shared-name` (D-778) is a bare name matching
a region and another place of the same canonical name; `LOC-typeahead-new-york` (D-762) is a city
alias that also names a region; `LOC-typeahead-city-match` (D-756) is a city label matching few
jobs; `JOBS-1930-location-*` rows are raw job-location labels.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `findLocationSuggestions`, also match the everyday country names
  the job place resolver already knows (`COUNTRY_NAMES` in `server/jobPlaces.ts`), so `q=UK`
  suggests `United Kingdom` [country] and `Remote in United Kingdom` [remote] (before Ukraine), and
  `q=UAE`, `q=Korea`, `q=Great Britain`, `q=Czech Republic`, `q=United States of America`,
  `q=Türkiye` suggest their country and Remote-in-country; keep the existing exact/prefix ranking,
  the D-756/D-762/D-778 bare-name rules, `Remote` and every existing suggestion unchanged; a query
  that names no country alias is unchanged. Share the one alias table (export it from
  `server/jobPlaces.ts` or move it to a shared module) instead of copying it.
- **`server/locationSearch.test.ts`**: red-first tests for `UK`, `UAE`, `Korea`, `Great Britain`,
  `Czech Republic`, `United States of America`, `Türkiye` (country suggestion first, Remote in
  country present) and unchanged: `Ontario` (D-778), `New York` (D-762), `San Francisco` (D-756),
  `India`, `Remote`, `London`, `Bengaluru`, a query with no country alias.
- **`docs/plans/LOC-typeahead-country-names.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "UK" or "UAE" in the location box gets the country they mean first, and the
  same filter the job results already apply.
- **Truth:** the suggestions come from the bundled gazetteer; no place is invented; a query with no
  country alias is unchanged.
- **First page and other inputs unchanged:** every existing suggestion, the D-756/D-762/D-778
  bare-name rules, `Remote`, and the job filter stay as today.
- **Failure stays honest:** a failed gazetteer read keeps the existing error answer.
- **No new cost or risk:** one shared alias table already in the codebase; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`; affected location and search suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/locations?q=UK` suggests `United Kingdom`
  [country] first (with `Remote in United Kingdom`), `?q=UAE`, `?q=Korea`, `?q=Great%20Britain`,
  `?q=Czech%20Republic`, `?q=United%20States%20of%20America` and `?q=T%C3%BCrkiye` suggest their
  country; `?q=Ontario`, `?q=New%20York`, `?q=San%20Francisco`, `?q=India`, `?q=Remote` are
  unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/locations?q=UK`, `q=UAE`, `q=Korea`,
  `q=Great%20Britain`, `q=Czech%20Republic`, `q=United%20States%20of%20America`, `q=T%C3%BCrkiye`,
  `q=Ontario`, `q=New%20York`, `q=San%20Francisco`, `q=India`, `q=Remote`;
  `GET https://skipwait.me/api/jobs/results?q=engineer&location=UK` (474),
  `location=United%20Kingdom` (474), `location=Ukraine` (13), `location=UAE` (18),
  `location=Korea` (148), `location=South%20Korea` (148), `location=Great%20Britain` (471),
  `location=Czech%20Republic` (10), `location=United%20States%20of%20America` (5559).
- `server/locationSearch.ts:15-75`; `server/jobPlaces.ts:79-90`; `server/gazetteer.ts:85,89,120-134`;
  `server/data/gazetteer.json` (GB/KR/AE/CZ/US/TR aliases).
- D-464, D-756, D-762, D-778, D-441, D-153, D-437, D-434, D-200, D-085.

## Status

- LOC-typeahead-country-names: done — 001255a0b — new-provider-19/deepseekv4.1-flash-1214 · 8d4c — 2026-12-20 — branch agent/queue/loc-typeahead-country-names. `server/jobPlaces.ts` exports the shared `COUNTRY_NAMES` table and `extraNames` (everyday country names plus the "The"-less name); `server/locationSearch.ts` merges the everyday country names into the gazetteer ranking (exact first, then prefix by population, deduped by place id, cached per index), so `q=UK` suggests `United Kingdom` [country] and `Remote in United Kingdom` [remote] before Ukraine, `q=UAE`, `q=Korea`, `q=Great%20Britain`, `q=Czech%20Republic`, `q=United%20States%20of%20America` and `q=T%C3%BCrkiye` suggest their country and Remote-in-country, `Remote in UK` resolves to `Remote in United Kingdom`, and a comma qualifier written as an everyday name (`London, UK`, `Seoul, Korea`) reads as the country's gazetteer name; the D-756/D-762/D-778 bare-name rules, `Remote` and every existing suggestion are unchanged. Red-first `server/locationSearch.test.ts` 31/31; related location/place/search suites 514/514; `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; required CI green on the exact head (PR #3787). Live readback after deploy remains.
