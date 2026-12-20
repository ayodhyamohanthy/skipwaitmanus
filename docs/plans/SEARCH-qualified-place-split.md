# SEARCH-qualified-place-split: "engineer in New York, NY" and "engineer in London, UK" answer 3 and 2 jobs while the location filter has 1,019 and 269

| Field | Value |
|---|---|
| Task / tier | `SEARCH-qualified-place-split` / Tier 2 |
| Lane / branch | `search-qualified-place-split` / `agent/queue/search-qualified-place-split` |
| Depends on | none (shares `server/locationSearch.ts` with the open `LOC-typeahead-state-qualified` and `LOC-typeahead-country-short-names` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-816, D-793, D-804, D-770, D-759) |
| Checked | main `2c2736f95` (live API read 2026-12-20), D-877 |

## Why

D-503 (owner): SkipWait is a global job-search engine. Seekers type a role in a qualified place — "engineer in
New York, NY", "engineer in San Francisco, CA", "engineer in London, UK", "engineer in Austin, TX" — and the
location filter resolves those places, but the trailing-place splitter does not split them:

| Read (live 20 Dec 2026, API `1bdd8b3e7`) | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20new%20york,%20ny` | `total` 3, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=new%20york,%20ny` | `total` 1019 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20san%20francisco,%20ca` | `total` 3, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=san%20francisco,%20ca` | `total` 1790 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20london,%20uk` | `total` 2, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=london,%20uk` | `total` 269 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20austin,%20tx` | `total` 4, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=austin,%20tx` | `total` 201 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20toronto,%20on` | `total` 16, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=toronto,%20on` | `total` 233 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20sydney,%20nsw` | `total` 0, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=sydney,%20nsw` | `total` 68 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20seattle,%20wa` | `total` 8, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=seattle,%20wa` | `total` 507 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20dublin,%20ie` | `total` 57, `splitQuery: "engineer"`, `splitLocation: "dublin, ie"` (works: "ie" is a gazetteer alias) |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20london,%20united%20kingdom` | `total` 269, split works (the gazetteer's own qualifier) |

Source on main `2c2736f95`:

- `server/locationSearch.ts:216-243` — `splitTrailingLocation` checks `places.search(scoped ?? tail, { exact: true, limit: 1 })` against the gazetteer's own terms only; it never applies the everyday country names (`withCountryQualifiers`, D-793) or the state/province codes (`US_STATE_CODES`/`PROVINCE_CODES` in `server/jobPlaces.ts`, D-816), so a comma-qualified tail with an everyday country alias ("london, uk") or a state/province code ("new york, ny", "san francisco, ca", "austin, tx", "toronto, on", "sydney, nsw", "seattle, wa") is not found and the query stays a literal title search.
- `server/jobPlaces.ts` — the place resolver already resolves those qualifiers (`location=New York, NY` 1019, `location=London, UK` 269), and `LOC-typeahead-state-qualified` (D-816, todo) covers the typeahead and the resolver, not the trailing-place splitter.
- `server/jobExplorerStore.ts` and `server/search.ts` call `splitTrailingLocation` for the `/jobs` search and the one search box, so both surfaces inherit the gap.

No open row or pull request covers it: `LOC-typeahead-state-qualified` (D-816) and
`LOC-typeahead-country-short-names` (D-854) cover the typeahead and the place resolver; `SEARCH-in-the-place-query`
(D-837) covers "in the <place>"; `SEARCH-common-word-place-split` (D-829), `SEARCH-leading-place-query` (D-815),
`SEARCH-remote-in-place-query` (D-813), `SEARCH-jobs-in-place-query` (D-795) and `SEARCH-work-from-home-query`
(D-796) are other query shapes.

## What to build (`owns`)

- **`server/locationSearch.ts`**: in `splitTrailingLocation`, resolve a comma-qualified tail through the same
  qualifier rules the typeahead and the place resolver use — the everyday country names (`withCountryQualifiers`,
  D-793) and the state/province codes (`US_STATE_CODES`/`PROVINCE_CODES` from `server/jobPlaces.ts`, D-816) — so
  "engineer in New York, NY" → `{ query: "engineer", location: "new york, ny" }`, "engineer in San Francisco, CA" →
  `{ query: "engineer", location: "san francisco, ca" }`, "engineer in London, UK" → `{ query: "engineer",
  location: "london, uk" }`, "engineer in Austin, TX", "engineer in Toronto, ON", "engineer in Sydney, NSW" and
  "engineer in Seattle, WA" split the same way; keep the qualified-query precision ("Dublin, IE" stays Dublin,
  Ireland; "Dublin, US" stays Dublin, Ohio), the D-756/D-762/D-778/D-793/D-804/D-816 suggestions and every existing
  split unchanged.
- **Tests (red first):** `server/locationSearch.test.ts` (the qualified tails above split with the query without
  the place; "engineer in dublin, ie", "engineer in london, united kingdom", "Engineer in Bengaluru",
  "engineer Raleigh", "social media in india", "remote in india", "Remote roles", "part time", "new grad"
  unchanged), `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`
  (`q=engineer in new york, ny` answers the same catalog jobs as `q=engineer&location=new york, ny` with
  `splitQuery: "engineer"`, `splitLocation: "new york, ny"`; `q=engineer in london, uk` likewise),
  `server/search.test.ts` (`q=engineer in london, uk` has `locationResult: {"location":"london, uk","state":"matched"}`
  and the same jobs as `q=engineer&loc=london, uk`). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in New York, NY", "engineer in San Francisco, CA" or "engineer in London, UK" in
  the `/jobs` search box or the one search box gets the jobs in that place, the same as choosing the place in the
  Location filter.
- **Truth:** the place is the gazetteer's own match through the same qualifier rules the filter uses; no place is
  invented and no job is added.
- **First page and other inputs unchanged:** a query with no comma-qualified place, "engineer in dublin, ie",
  "engineer in london, united kingdom", "Engineer in Bengaluru", "engineer Raleigh", "social media in india",
  "remote in india", "Remote roles", "part time" and "new grad" stay as today; every filter, sort, page and facet
  unchanged.
- **Failure stays honest:** a failed gazetteer read keeps today's literal search; no invented place.
- **No new cost or risk:** reuses the existing qualifier tables and the existing splitter; no provider call,
  schema, migration, switch, dependency or environment key.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`
  and `server/search.test.ts`; affected job-explorer, search and `/jobs` suites pass; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20new%20york,%20ny` answers the
  then-current New York Engineer count (1,019 on 20 Dec 2026) with `splitQuery: "engineer"` and
  `splitLocation: "new york, ny"`; `q=engineer%20in%20london,%20uk` answers the then-current London Engineer count
  (269) with `splitQuery: "engineer"`; `/jobs?q=engineer%20in%20new%20york,%20ny` shows the same count and list;
  `q=engineer%20in%20dublin,%20ie` and a query with no comma-qualified place are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `1bdd8b3e7`): `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20new%20york,%20ny`
  (3, no split), `?q=engineer&location=new%20york,%20ny` (1019), `?q=engineer%20in%20san%20francisco,%20ca` (3),
  `?q=engineer&location=san%20francisco,%20ca` (1790), `?q=engineer%20in%20london,%20uk` (2),
  `?q=engineer&location=london,%20uk` (269), `?q=engineer%20in%20austin,%20tx` (4),
  `?q=engineer&location=austin,%20tx` (201), `?q=engineer%20in%20toronto,%20on` (16),
  `?q=engineer&location=toronto,%20on` (233), `?q=engineer%20in%20sydney,%20nsw` (0),
  `?q=engineer&location=sydney,%20nsw` (68), `?q=engineer%20in%20seattle,%20wa` (8),
  `?q=engineer&location=seattle,%20wa` (507), `?q=engineer%20in%20dublin,%20ie` (57, split works),
  `?q=engineer%20in%20london,%20united%20kingdom` (269, split works).
- `server/locationSearch.ts:216-243`; `server/jobPlaces.ts` (`US_STATE_CODES`, `PROVINCE_CODES`, `COUNTRY_NAMES`);
  `server/jobExplorerStore.ts`; `server/search.ts`.
- D-503, D-816, D-793, D-804, D-770, D-759, D-837, D-829, D-815, D-813, D-795, D-796, D-153, D-437, D-434, D-200,
  D-085.

## Status

- SEARCH-qualified-place-split: done — duplicate of D-850 (SEARCH-place-postal-qualifier, PR #3965, merge 649503406) — new-provider-19/deepseekv4.1-flash-1214 · a289 — 2026-12-20 — branch agent/queue/search-qualified-place-split. The comma-qualified place split already landed on main in `server/locationSearch.ts` `commaQualifiedPlace` (`withCountryQualifiers`/`withRegionQualifiers`), so "engineer in New York, NY", "engineer in San Francisco, CA", "engineer in London, UK", "engineer in Austin, TX", "engineer in Toronto, ON" and "engineer in Sydney, NSW" split to query "engineer" + the typed place; tests in `server/locationSearch.test.ts` (187 pass), `server/jobExplorerStore.test.ts` (332 pass) and `server/search.test.ts` (414 pass) cover it. No code change needed; live API `47fb0d200` predates D-850, so the live symptom clears on the next deploy.
- 20 Dec 2026: registered by CEO review D-877 under D-200; docs-only carrier.
