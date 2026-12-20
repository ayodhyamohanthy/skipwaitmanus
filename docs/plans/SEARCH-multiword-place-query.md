# SEARCH-multiword-place-query: a city or country typed alone in the search box answers a shorter place ("san francisco" 66 in francisco while San Francisco has 4,666)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-multiword-place-query` / Tier 2 |
| Lane / branch | `search-multiword-place-query` / `agent/queue/search-multiword-place-query` |
| Depends on | none (shares the place-only reading and response fields with `SEARCH-jobs-in-place-query`, D-795) |
| Tracked issue | none (measured live on 20 Dec 2026; D-770, D-795, D-762, D-441) |
| Checked | main `307cb63f25` (live web `efbf0817f`, live API `68af2fde3`, 2026-12-20), D-857 |

## Why

Typing a multi-word city or country name alone into `/jobs` or the one search box on `/explore` breaks the phrase. The trailing-place splitter takes the last word as a shorter place (the gazetteer has a place called York, Francisco, Angeles, Kong, Delhi, Jersey, Carolina, Vegas, Zealand, Africa and Lanka) and searches the leftover word ("new", "san", "los", "hong", "sri"...), so the page shows a fraction of the place's jobs with the wrong place in the Location filter and the URL.

Live on 20 Dec 2026 (web `efbf0817f`, API `68af2fde3`, 38,318-job catalog):

| Read (`GET /api/jobs/results?q=…&offset=0`) | Answer | `?location=…&offset=0` |
|---|---|---|
| `q=san%20francisco` | `total` 66, `splitQuery: "san"`, `splitLocation: "francisco"`, first "Head of FP&A & Strategic Finance" | `location=San%20Francisco` 4,666 |
| `q=new%20york` | `total` 89, `splitQuery: "new"`, `splitLocation: "york"`, first "Product Data Scientist - New York" | `location=New%20York` 3,423 |
| `q=los%20angeles` | `total` 7, `splitQuery: "los"`, `splitLocation: "angeles"` | 144 |
| `q=hong%20kong` | `total` 7, `splitQuery: "hong"`, `splitLocation: "kong"` | 187 |
| `q=new%20delhi` | `total` 2, `splitQuery: "new"`, `splitLocation: "delhi"` | 15 |
| `q=new%20jersey` | `total` 4, `splitQuery: "new"`, `splitLocation: "jersey"` | 110 |
| `q=north%20carolina` | `total` 0, `splitQuery: "north"`, `splitLocation: "carolina"` | 116 |
| `q=salt%20lake%20city` | `total` 4, `splitQuery: "salt"`, `splitLocation: "lake city"` | 18 |
| `q=las%20vegas` | `total` 1, `splitQuery: "las"`, `splitLocation: "vegas"` | 5 |
| `q=new%20zealand` | `total` 2, `splitQuery: "new"`, `splitLocation: "zealand"` | 36 |
| `q=south%20africa` | `total` 2, `splitQuery: "south"`, `splitLocation: "africa"` | 35 |
| `q=sri%20lanka` | `total` 0, `splitQuery: "sri"`, `splitLocation: "lanka"` | 2 |
| `q=united%20states` | `total` 8 (no split) | 15,848 |
| `q=united%20kingdom` | `total` 22 (no split) | 1,400 |
| `q=new%20york%20city` | `total` 12 (no split) | 3,423 |
| `q=saudi%20arabia` | `total` 9 (no split) | 147 |
| `q=mexico%20city` | `total` 22 (no split) | 199 |
| `q=buenos%20aires` | `total` 22 (no split) | 84 |
| `q=tel%20aviv` | `total` 4 (no split) | 190 |
| `q=kuala%20lumpur` | `total` 4 (no split) | 62 |
| `q=cape%20town` | `total` 4 (no split) | 10 |
| `q=sao%20paulo` | `total` 32 (no split) | 287 |
| `q=engineer%20new%20york` (control) | `total` 1,020, `splitQuery: "engineer"`, `splitLocation: "new york"` | — |

One search box and rendered pages, live signed out:

- `GET /api/search?q=new%20york&locationDetails=1&offset=0` answers `kind: "company-name"`, `total` 3963, `locationTotal` 3422, `locationResult: {"location":"york","state":"matched","query":"new"}`, company `Brand New Day`, first "New Markets Lead"; `?q=new%20york&loc=India&locationDetails=1&locDefault=1&offset=0` the same; `?q=new%20york&loc=New%20York&locationDetails=1&offset=0` answers `locationResult: {"location":"New%20York","state":"matched"}` (no `query`), `locationTotal` 3420, `total` 3431, `companies: []`.
- `GET /api/search?q=san%20francisco&loc=India&locationDetails=1&locDefault=1&offset=0` answers `kind: "company-name"`, `total` 5478, `locationTotal` 4625, `locationResult: {"location":"francisco","state":"matched","query":"san"}`, companies Sanity, Artisan, Asana, Rechtsanwaltskanzlei Prinz.
- Rendered at 1280 and 390: `/jobs?q=new%20york` becomes `/jobs?q=new&location=york` and shows `89 jobs match this search.` and `Sign in to save “new” in york.`; `/jobs?q=san%20francisco` becomes `/jobs?q=san&location=francisco` and shows `66 jobs match this search.`; `/explore?q=new%20york` shows `Matching jobs in york` and the company `Brand New Day`.

Cause on main `307cb63f25`:

- `server/locationSearch.ts:70,73,76-95` — `splitTrailingLocation` starts at `size = tokens.length - 1` (so the whole phrase is never tried), skips an empty remainder (`if (!rest.length ...) continue`), and accepts the shortest exact alias first ("york" for "new york", "francisco" for "san francisco"); `TITLE_WORDS` and `JOB_SEARCH_WORDS` guard only the tail. The comment says "never strip the complete query".
- `server/jobExplorerStore.ts:495-502,669-689` — `typedSplitPlace` searches tails only, and `/jobs` applies `placeCandidate.query` as `q` and `placeCandidate.location` as the Location filter, returning `splitQuery` + `splitLocation`.
- `server/search.ts:449-454,664-680,752-775,867-875` — `typedPlace` searches tails only; `runUniversalSearch` splits the trailing place, searches the leftover word, lets the D-783 `stripJobSearchWord` path run, and returns `locationResult` with the split query.
- `shared/jobsResults.ts:210-214,316-320` and `shared/search.ts:117,95-123` — `splitQuery` and `locationResult.query` are `min(1)`, and no field marks a place-only split (D-795 registers `splitPlaceOnly`).
- `client/src/pages/jobs/JobsResultsPage.tsx:85-100` — the page mirrors `splitQuery`/`splitLocation` into the box and URL. `client/src/pages/explore/universalSearch.ts:162` and `UniversalSearchResults.tsx:82-131` read `rankedQuery` from `splitQuery ?? locationResult?.query` and build the "See all jobs" link from it.

No open row or pull request covers a whole multi-word place name typed alone: `SEARCH-jobs-in-place-query` (D-795, todo) covers "jobs in <place>" and "<place> jobs"; `JOBS-remote-in-place` (D-793) covers "remote in <place>"; `JOBS-inline-place-query` (D-770) covers "Engineer in Bengaluru"; `SEARCH-employment-type-query` (D-789) guards employment-type words; `LOC-typeahead-new-york`/`-shared-name`/`-country-names` (D-762/D-778/D-793) are the Location box suggestions; `SEARCH-company-typos` (D-498) is a misspelled company name.

## What to build (`owns`)

- **`server/locationSearch.ts`** and **`server/locationSearch.test.ts`**: before the tail loop in `splitTrailingLocation`, when the whole phrase has two or more tokens, contains no `TITLE_WORDS` or `JOB_SEARCH_WORDS` token, and exactly matches a gazetteer place (`places.search(phrase, { exact: true, limit: 1 })`), return `{ query: "", location: <folded whole place> }` ("new york", "san francisco", "los angeles", "hong kong", "new delhi", "salt lake city", "las vegas", "new jersey", "north carolina", "sri lanka", "new zealand", "south africa", "united states", "new york city"); never for one token ("Austin", "London", "remote" stay null as today); keep "engineer new york" → `{ query: "engineer", location: "new york" }`, "software engineer in austin", "designer São Paulo", "Remote roles" null, "product manager" null and every existing fixture unchanged.
- **`server/jobExplorerStore.ts`** and **`server/jobExplorerRoutes.ts`**: update `typedSplitPlace` (`:495-502`) to return the typed whole phrase when it folds to the place; in `results()`, when `placeCandidate.query === ""`, search with `q: ""` and the Location filter set to that place (the same read as `?location=San%20Francisco`, returning its total and jobs), returning the additive `splitPlaceOnly: true` and `splitLocation` (typed place) with no `splitQuery`; keep the whole-company-name check (`:681-689`) and the chosen-location/loc skip unchanged. Reuse the `splitPlaceOnly` field and place-only read registered by `SEARCH-jobs-in-place-query` (D-795) where it has landed; if it has not landed, add the same additive field and read as D-795 describes (same name, same meaning) so the two rows merge cleanly.
- **`server/search.ts`** and **`shared/search.ts`**: when `split.query === ""`, set `searchText = ""`, `effectiveLocation = typedPlace(query, split.location)`, and read the place's jobs with no title words (the place-only read D-795 defines; skip the inline-company strip, typo correction and worldwide discovery when no words remain); update `typedPlace` (`:449-454`) for the typed whole phrase; return `kind: "job-title"`, `total` = the place's count (same as `?location=New%20York`), the place's jobs, `locationResult: { location, state: "matched" }` with no `query` (schema `min(1)` unchanged), and the additive `splitPlaceOnly: true`; keep `engineer new york` and every non-text answer unchanged.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: treat `splitPlaceOnly` as clearing the query box and applying the Location filter once (`/jobs?location=San+Francisco`), guarded against re-render loops; keep the existing `splitQuery`/`splitLocation`/`splitWorkMode` handling unchanged.
- **`client/src/pages/explore/universalSearch.ts`** and **`UniversalSearchResults.tsx`**: when `splitPlaceOnly` is true, `rankedQuery` is empty, the page lists the place's jobs under "Matching jobs in <place>", the alert offer is hidden, the paged inline list is not rendered with the literal phrase, and the "See all jobs" link goes to `/jobs?location=<place>`; keep the D-759/D-777/D-783 `rankedQuery` handling unchanged.
- **Red-first tests**: `server/locationSearch.test.ts` (every whole multi-word place above, single tokens null, "engineer new york" unchanged, "Remote roles" and "product manager" null), `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (`q=new york` answers the `location=New%20York` total with `splitPlaceOnly` and `splitLocation`, same for `san francisco`, `los angeles`, `hong kong`, `united states`, `new york city`; `q=engineer new york` stays 1,020 with `splitQuery: "engineer"`), `server/search.test.ts` (`q=new york` answers `kind: "job-title"`, `total` = the New York count, `locationResult.location` "new york" without `query`, `splitPlaceOnly: true`; same for `san francisco`; `q=engineer new york` unchanged), `client/src/pages/jobs/JobsResultsPage.test.tsx` (clears the box and applies the place once, no loop), `client/src/pages/explore/universalSearch.test.tsx` (`splitPlaceOnly` hides the alert and links `/jobs?location=...`); keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `server/search.ts`, `shared/jobsResults.ts`, `shared/search.ts`, `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/explore/universalSearch.ts` and `client/src/pages/explore/UniversalSearchResults.tsx` with `SEARCH-jobs-in-place-query` (D-795) and the open search rows (`JOBS-remote-in-place`, `SEARCH-remote-jobs-query`, `SEARCH-employment-type-query`, `JOBS-inline-place-query`, `SEARCH-company-title-query`); whoever lands second merges current `main` and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "san francisco", "new york", "los angeles", "hong kong", "new delhi", "united states", "united kingdom", "new york city" or another multi-word place into the search box gets the real jobs in that place (4,666 / 3,423 / 144 / 187 / 15 / 15,848 / 1,400 / 3,423 at registration) instead of 66 / 89 / 7 / 7 / 2 / 8 / 22 / 12, with the Location filter and the URL showing that place and the query box cleared.
- **Truth:** the results are exactly the jobs the Location box (`?location=<place>`) returns for that place; no invented count or job; no leftover "new" / "san" in the Location filter or the saved-search line.
- **Controls unchanged:** single-word queries ("london", "austin", "remote", "roles"), "engineer new york" (1,020), "jobs in bengaluru" (D-795), "part time" (D-789), "engineer jobs" (D-783), company-name searches and a listed company whose name is the whole query keep their answers and their place-first ranking.
- **Failure stays honest:** an unavailable catalog keeps its existing state; an unknown word never invents a place; no new query, provider, dependency, table, key or paid service.
- **Reversible:** a query normalization and additive response fields with no data or schema change.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx`; affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=new%20york&offset=0` answers the `location=New%20York` total (3,423 at registration) with `splitPlaceOnly: true`, `splitLocation` "new york" and no `splitQuery`; `?q=san%20francisco&offset=0` answers 4,666; `?q=los%20angeles` 144; `?q=hong%20kong` 187; `?q=united%20states` 15,848; `?q=new%20york%20city` 3,423; `?q=engineer%20new%20york&offset=0` stays 1,020 with `splitQuery: "engineer"`, `splitLocation: "new york"`; `GET /api/search?q=new%20york&locationDetails=1&offset=0` answers `kind: "job-title"`, `total` 3,423, `locationResult.location` "new york" without `query`, `splitPlaceOnly: true`; `/jobs?q=new%20york` lists the New York jobs with the Location filter New York and `/explore?q=new%20york` shows "Matching jobs in new york" with the real count and a "See all jobs" link to `/jobs?location=...`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (web `efbf0817f`, API `68af2fde3`): `GET https://skipwait.me/api/jobs/results?q=…&offset=0` for `san francisco` (66, split "san"/"francisco"), `new york` (89, "new"/"york"), `los angeles` (7, "los"/"angeles"), `hong kong` (7, "hong"/"kong"), `new delhi` (2 vs 15), `new jersey` (4 vs 110), `north carolina` (0 vs 116), `salt lake city` (4 vs 18), `las vegas` (1 vs 5), `new zealand` (2 vs 36), `south africa` (2 vs 35), `sri lanka` (0 vs 2), `united states` (8 vs 15,848), `united kingdom` (22 vs 1,400), `new york city` (12 vs 3,423), `saudi arabia` (9 vs 147), `mexico city` (22 vs 199), `buenos aires` (22 vs 84), `tel aviv` (4 vs 190), `kuala lumpur` (4 vs 62), `cape town` (4 vs 10), `sao paulo` (32 vs 287), with the matching `?location=…&offset=0` control for each; `?q=new%20york&location=India&locDefault=1&offset=0` (89, split "new"/"york"); `?q=engineer%20new%20york&offset=0` (1,020, "engineer"/"new york"); `?q=new%20york%20city&offset=0` (12, no split); `GET https://skipwait.me/api/search?q=new%20york&locationDetails=1&offset=0` (kind company-name, total 3963, locationTotal 3422, locationResult {"location":"york","state":"matched","query":"new"}, company Brand New Day, first "New Markets Lead"), `?q=new%20york&loc=New%20York&locationDetails=1&offset=0` (locationResult {"location":"New%20York","state":"matched"}, locationTotal 3420, total 3431, companies []), `?q=san%20francisco&loc=India&locationDetails=1&locDefault=1&offset=0` (kind company-name, total 5478, locationTotal 4625, locationResult {"location":"francisco","state":"matched","query":"san"}, companies Sanity, Artisan, Asana, Rechtsanwaltskanzlei Prinz); rendered signed-out 1280 and 390 `/jobs?q=new%20york`, `/jobs?q=san%20francisco`, `/explore?q=new%20york`.
- `server/locationSearch.ts:70,73,76-95`; `server/jobExplorerStore.ts:495-502,669-689`; `server/search.ts:449-454,664-680,752-775,867-875`; `shared/jobsResults.ts:210-214,316-320`; `shared/search.ts:95-123`; `client/src/pages/jobs/JobsResultsPage.tsx:85-100`; `client/src/pages/explore/universalSearch.ts:162`; `client/src/pages/explore/UniversalSearchResults.tsx:82-131`.
- D-795, D-793, D-789, D-770, D-762, D-756, D-441, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-multiword-place-query: todo — registered by CEO review (D-857), 2026-12-20.
