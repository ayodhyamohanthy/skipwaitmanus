# LOC-typeahead-country-short-names: "USA" suggests Concord, "America" suggests Americana and "Britain" suggests nothing

| Field | Value |
|---|---|
| Task / tier | `LOC-typeahead-country-short-names` / Tier 2 |
| Lane / branch | `loc-typeahead-country-short-names` / `agent/queue/loc-typeahead-country-short-names` |
| Depends on | none (shares `server/locationSearch.ts` and `server/jobPlaces.ts` with the open `LOC-*` rows, D-793) |
| Tracked issue | none (measured live on 20 Dec 2026; D-793, D-756, D-464) |
| Checked | main `48cd1d1cb`, live API `f3d46a346`, live web `6aa70aba2`, D-852 |

## Why

The location box takes any city, region or country, and the job filter resolves the everyday country names job boards write (`COUNTRY_NAMES` in `server/jobPlaces.ts:81-84`). The D-793 row added `UK`, `UAE`, `Korea`, `Great Britain`, `Czech Republic`, `United States of America` and `Türkiye`, but the everyday short names people actually type — `USA`, `America`, `Britain`, `U.S.`, `U.S.A.`, `U.K.` — still suggest the wrong place or nothing. Live on 20 Dec 2026 (API `f3d46a346`, web `6aa70aba2`):

| Read | Answer |
|---|---|
| `GET /api/locations?q=USA` | `Concord` [city], `United States` [country], `Remote in United States` [remote], `Concord, North Carolina, United States` [city] |
| `GET /api/locations?q=America` | `Americana, São Paulo, Brazil` [city], `American Samoa` [country], `Remote in American Samoa` [remote], `American Fork, Utah, United States` [city] |
| `GET /api/locations?q=Britain` | no suggestions |
| `GET /api/locations?q=U.S.` | `Wuxi, Jiangsu, China` [city], `Fushun, Liaoning, China` [city], `U.S. Virgin Islands` [country] |
| `GET /api/locations?q=U.S.A.` | no suggestions |
| `GET /api/locations?q=U.K.` | no suggestions |
| `GET /api/locations?q=US` | `United States` [country], `Remote in United States` [remote] (works) |
| `GET /api/locations?q=UK` | `United Kingdom` [country], `Remote in United Kingdom` [remote] (works) |
| `GET /api/locations?q=Great%20Britain` | `United Kingdom` [country] (works) |
| `GET /api/locations?q=United%20States%20of%20America` | `United States` [country] (works) |
| `GET /api/jobs/results?q=engineer&location=usa` | `total` 5548 (same as `location=United%20States` 5548) |
| `GET /api/jobs/results?q=engineer&location=Concord` | `total` 0 |
| `GET /api/jobs/results?q=engineer&location=america` | `total` 27 (raw text matches on `North America`) |
| `GET /api/jobs/results?q=engineer&location=britain` | `total` 1 (raw text match on `Great Britain`) |
| `GET /api/jobs/results?q=engineer&location=Great%20Britain` | `total` 467 |
| `GET /api/jobs/results?q=engineer&location=UK` | `total` 470 (same as `location=United%20Kingdom` 470) |

A seeker who types "USA" and taps the first suggestion gets `Concord` (0 engineer jobs) instead of `United States` (5,548); "America" gets `Americana, São Paulo, Brazil` (27 jobs) instead of `United States`; "Britain" gets nothing while the filter resolves `Great Britain` to 470 jobs.

Cause:

- `server/data/gazetteer.json` holds `USA` as an exact alias of `United States` **and** of `Concord` (US), `Usa River` (TZ) and `Yokkaichi` (JP); `America`, `Britain`, `U.S.`, `U.S.A.` and `U.K.` are not in the gazetteer at all.
- `server/locationSearch.ts:192-196` (D-756): `exactCity` takes the first exact city match (`Concord` for `USA`) and, because several cities are named Concord, adds a bare `Concord` suggestion first — before the exact country `United States`. The bare-name rule was written for a city whose own name is the query (`San Francisco`, `SF`), not for a coincidental alias of a city.
- `server/jobPlaces.ts:81-84` `COUNTRY_NAMES` has `US: ["United States of America"]` and `GB: ["UK", "Great Britain"]` only, and `shared/jobLocation.ts:20-32` `ALIAS_GROUPS` has `["united states", "usa", "us"]` and `["united kingdom", "uk"]` only, so `location=america` and `location=britain` fall back to raw text matching (`North America` 27, `Great Britain` 1).
- `shared/jobLocation.ts:15-17` `foldLocation` turns punctuation into spaces (`U.S.` → `u s`), so the dotted forms need their own folded terms.

## What to build (`owns`)

- **`server/jobPlaces.ts`** (+ `server/jobPlaces.test.ts`): add the everyday short names to `COUNTRY_NAMES` — `US: ["United States of America", "USA", "America", "U.S.", "U.S.A."]`, `GB: ["UK", "Great Britain", "Britain", "U.K."]` — so the job filter resolves `location=america` to `United States` (5548) and `location=britain` to `United Kingdom` (470) instead of raw text (27 / 1); `USA`, `US`, `UK` and `Great Britain` keep their counts.
- **`server/locationSearch.ts`** (+ `server/locationSearch.test.ts`): the D-756 bare-ambiguous-city suggestion must not be added first when the exact city match is only an alias of the query and an exact country match exists (`USA` → `United States` [country] first, `Remote in United States`, then `Concord`); keep `SF` (alias of San Francisco, no country match), `San Francisco`, `New York` (D-762), `Ontario` (D-778) and every existing suggestion unchanged.
- **`shared/jobLocation.ts`** (+ `shared/jobLocation.test.ts`): add `america` to the `united states` alias group and `britain` to the `united kingdom` group so `locationTerms` and the one-box split agree with the filter.
- Red-first tests in `server/locationSearch.test.ts`, `server/jobPlaces.test.ts` and `shared/jobLocation.test.ts`: `USA`, `America`, `Britain`, `U.S.`, `U.S.A.`, `U.K.` suggest their country and `Remote in <country>` first; `location=america` answers 5548 and `location=britain` answers 470; `US`, `UK`, `Great Britain`, `United States of America`, `SF`, `San Francisco`, `New York`, `Ontario`, `India`, `Remote` keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/locationSearch.ts` and `server/jobPlaces.ts` with the open `LOC-*` and search rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "USA", "America", "Britain", "U.S." or "U.K." in the location box gets the country they mean first, and the same filter the job results already apply.
- **Truth:** the suggestions come from the bundled gazetteer and the shared country alias table; no place is invented; a query with no country alias is unchanged.
- **Unchanged:** `US`, `UK`, `Great Britain`, `United States of America`, `SF`, `San Francisco`, `New York`, `Ontario`, `India`, `Remote` and the D-756/D-762/D-778 bare-name rules keep their answers.
- **Reversible and free:** one shared alias table and one ranking guard; no new provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobPlaces.test.ts` and `shared/jobLocation.test.ts`; affected location, place and search suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/locations?q=USA` suggests `United States` [country] first (with `Remote in United States`), `?q=America`, `?q=Britain`, `?q=U.S.`, `?q=U.S.A.` and `?q=U.K.` suggest their country; `GET https://skipwait.me/api/jobs/results?q=engineer&location=america` answers `total` 5548 and `location=britain` answers `total` 470; `?q=SF`, `?q=San%20Francisco`, `?q=New%20York`, `?q=Ontario`, `?q=India`, `?q=Remote` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `f3d46a346`, web `6aa70aba2`): `GET https://skipwait.me/api/locations` with `q=USA`, `q=America`, `q=Britain`, `q=U.S.`, `q=U.S.A.`, `q=U.K.`, `q=US`, `q=UK`, `q=Great%20Britain`, `q=United%20States%20of%20America`, `q=SF`, `q=San%20Francisco`, `q=New%20York`, `q=Ontario`, `q=India`, `q=Remote`; `GET https://skipwait.me/api/jobs/results?q=engineer` with `location=usa`, `location=United%20States`, `location=Concord`, `location=america`, `location=britain`, `location=Great%20Britain`, `location=UK`, `location=United%20Kingdom`.
- `server/locationSearch.ts:49,116,137,179,192`; `server/jobPlaces.ts:81-104`; `shared/jobLocation.ts:15-37`; `server/data/gazetteer.json` (`USA` aliases of United States, Concord, Usa River, Yokkaichi).
- D-793, D-756, D-762, D-778, D-464, D-441, D-153, D-437, D-434, D-200, D-085.

## Status

- LOC-typeahead-country-short-names: in progress — new-provider-18/deepseekv4.1-flash-1214 · 7cac — 2026-12-20 — branch agent/queue/loc-typeahead-country-short-names — short country names in `COUNTRY_NAMES`/`ALIAS_GROUPS` and the USA ranking guard in `server/jobPlaces.ts`, `server/locationSearch.ts` and `shared/jobLocation.ts` with red-first tests in the three named suites; unverified: post-deploy live read.
