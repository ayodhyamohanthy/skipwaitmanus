# SEARCH-career-stage-level-query: "fresher engineer" answers 0 jobs and "mid level engineer" 0 (read as Mérida) while 4,973 Entry / junior engineer jobs exist — map career-stage query phrases to the level filter

| Field | Value |
|---|---|
| Task / tier | `SEARCH-career-stage-level-query` / Tier 2 |
| Lane / branch | `search-career-stage-level-query` / `agent/queue/search-career-stage-level-query` |
| Packet | `docs/plans/SEARCH-career-stage-level-query.md` |
| Checked | main `b0049627d` (live reads 2026-12-20), D-892 |
| Depends on | none |

## Why

Career-stage words are some of the most common searches an entry-level or mid-level seeker
types, and the catalog already classifies every job's level: the `/jobs` Level filter labels
level 2 "Entry / junior" and shows **4,973 engineer jobs** there (160 in India), with
**13,843 level-2 jobs** in the whole 38,443-job catalog. Yet the typed phrases answer almost
nothing because the query words are matched against titles that rarely say "fresher" or
"entry level", and "mid" is read as a place:

Live evidence, 20 Dec 2026 (main `b0049627d`, live API `47fb0d200`, web `cb156940c`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=fresher%20engineer` | 200, `total: 0`, no split |
| `GET /api/jobs/results?q=fresher` | 200, `total: 0` |
| `GET /api/jobs/results?q=fresher%20jobs` | 200, `total: 0`, `splitQuery: "fresher"` |
| `GET /api/jobs/results?q=software%20engineer%20fresher` | 200, `total: 0` |
| `GET /api/jobs/results?q=entry%20level%20engineer` | 200, `total: 1` (`entry-level` 1; `q=entry%20level` 15; `location=India` 0) |
| `GET /api/jobs/results?q=junior%20engineer` | 200, `total: 22` (`location=India` 0) |
| `GET /api/jobs/results?q=mid%20level%20engineer` | 200, `total: 0`, `splitQuery: "level engineer"`, `splitLocation: "mid"` |
| `GET /api/jobs/results?q=mid%20engineer` | 200, `total: 1`, `splitQuery: "engineer"`, `splitLocation: "mid"` |
| `GET /api/jobs/results?q=mid-level%20engineer` / `q=midlevel%20engineer` | 200, `total: 17` / `total: 0` |
| `GET /api/jobs/results?q=engineer` | 200, `total: 11,877`, level facets `{"1":233,"2":4973,"3":84,"4":109,"5":3385,"6":365,"7":2110,"8":381,"9":187,"10":50}` |
| `GET /api/jobs/results?q=engineer&level=2` | 200, `total: 4,973` (`location=India` 160) |
| `GET /api/jobs/results?q=engineer&level=4` | 200, `total: 109` |
| `GET /api/jobs/results?q=` | 200, `total: 38,443`, level facet 2 = 13,843 |
| `GET /api/search?q=fresher` | 200, `kind: "job-title"`, 0 jobs, 0 companies |
| `GET /api/search?q=fresher%20engineer` | 200, `kind: "job-title"`, 0 jobs, 0 companies |
| `GET /api/search?q=entry%20level%20engineer` | 200, `kind: "job-title"`, 1 job |
| `GET /api/search?q=junior%20engineer` | 200, `kind: "job-title"`, 20 jobs (first page) |
| `GET /api/jobs/results?q=full%20time` | 200, `total: 13,277`, `splitEmploymentType: "full_time"` (the D-812 pattern is live) |

Code facts on main `b0049627d`:

- `shared/jobsResults.ts:115,122` — `jobsResultsQuerySchema` has a `level` filter (1–10) that
  the SQL read already applies (`server/search.ts:1671` reads `catalogJobs.level`).
- `shared/jobsResults.ts:300,503,533` — `JOB_SEARCH_QUERY_WORDS`, the D-812 filler set and
  `splitEmploymentTypeQuery(query)` (bare employment-type phrase → `employmentType`, no title
  words); `:615,629` — `jobsResultsResponseSchema` carries `splitEmploymentType`.
- `server/locationSearch.ts:247` — `CAREER_STAGE_WORDS = new Set(["grad", "mid"])` (D-810) is
  applied in `barePlaceQuery` (`:272`) and `splitTrailingLocation` (`:315`) but **not** in the
  `splitLeadingLocation` guard (`:339`: `JOB_SEARCH_WORDS`, `EMPLOYMENT_TYPE_WORDS`,
  `TITLE_WORDS`, `COMMON_WORD_PLACE_ALIASES`, `SHORT_JOB_ABBREVIATION_ALIASES`), so a leading
  "mid" is read as Mérida's alias `MID` and `q=mid level engineer` answers jobs in Mérida
  instead of the typed words.
- `server/jobExplorerStore.ts:749-755` — `results()` parses the query, calls
  `splitLeadingRemoteQuery` and keeps `splitValues` (`splitQuery`, `splitWorkMode`,
  `splitLocation`, `splitPlaceOnly`, `splitEmploymentType`); `:947-955` applies D-812's
  `splitEmploymentTypeQuery(query.q)` when `exact !== "1"` and `employmentType === undefined`.
- `server/search.ts:595` — `runUniversalSearch`; `:1113-1120` the D-812 split beside the place
  split; `:1203` `titleSearch`; `:147` `rankedSearchJobs`, `:210` `rankedSearchPage`,
  `:314` `UniversalSearchDeps`, `:1566` `searchCatalogJobRows`, `:1579`
  `searchCatalogJobPage`, `:1669` `catalogJobQueryParts` with `eligibilityBase` at `:1671`
  (every read and count in `/api/search` ends in this base predicate).
- `shared/search.ts:105,123,129` — `searchResponseSchema` carries `splitWorkMode` and
  `splitEmploymentType`.
- `client/src/pages/jobs/JobsResultsPage.tsx:86-89,126-136` — reads the split fields and applies
  D-812's `splitEmploymentType` to the filter and URL once; the `/jobs` Level filter
  (`JobsResultsFilters.tsx:190,239`) already exists.
- `client/src/pages/explore/universalSearch.ts:99,172` — parses `splitEmploymentType` into
  `UniversalSearchState`; `client/src/pages/explore/UniversalSearchResults.tsx:100,115,136,154` —
  the "See all jobs" `/jobs` link, the paged list and the `SearchJobsPaged` mount carry the split
  filters; `client/src/pages/explore/SearchJobsPaged.tsx:38` accepts `workMode` and
  `employmentType` and sends them to `/api/jobs/results` on every page.

What a seeker hits: an entry-level candidate types "fresher engineer" in the one search box or
on `/jobs` and sees **no jobs** — "No jobs match this search" — while 4,973 Entry / junior
engineer roles are in the catalog (160 in India), and a mid-level candidate typing "mid level
engineer" is sent to jobs in Mérida. The catalog's own Level filter already has the right rows
under the label "Entry / junior"; the typed phrase never reaches it. No open row or pull request
covers career-stage phrases as the level filter: `SEARCH-new-grad-query` (D-810, done) only
guards the trailing-place split of `grad`/`mid`; `SEARCH-employment-type-jobs-query` (D-812,
done) maps employment-type phrases to the employment-type filter; `SEARCH-abbreviation-place-alias`
(D-876), `SEARCH-new-grad-query` (D-810), `SEARCH-common-word-place-split` (D-829),
`SEARCH-bare-place-query` (D-862), `SEARCH-place-space-qualifier` (D-856) and the other open
search rows cover other query shapes.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - add a reviewed `splitCareerStageQuery(query)` beside `splitEmploymentTypeQuery`:
    - whole-word phrases `fresher`, `freshers`, `entry level` (hyphenated `entry-level` and
      concatenated `entrylevel` folded to words the same way D-812 folds `full-time`/`fulltime`)
      and `junior` map to `level: 2` (Entry / junior);
    - `mid level` (hyphenated `mid-level`, concatenated `midlevel`) maps to `level: 4`
      (Mid-level);
    - the matched stage words are removed from the query wherever they sit ("fresher engineer",
      "software engineer fresher", "entry level software engineer", "fresher jobs", "mid level
      engineer"); the remaining words are returned as the title query in their typed order;
      when every remaining word is a job-search filler (the D-812 `EMPLOYMENT_TYPE_QUERY_FILLERS`
      set, kept as one shared set — `job`, `jobs`, `role`, `roles`, `opening`, `openings`,
      `career`, `careers`, `position`, `positions`, `vacancy`, `vacancies`, `hiring`, `work`),
      the returned query is `""` (no title predicate);
    - return `null` when the query has no stage phrase; never map bare `entry` (Data Entry
      roles), `grad`, `graduate`, `mid` alone, `senior`, `intern`, `internship` or `jr`;
  - add `splitLevel: jobLevelSchema.optional()` to `jobsResultsResponseSchema` (absent when no
    split).
- **`server/locationSearch.ts`**: add `CAREER_STAGE_WORDS` to the `splitLeadingLocation` guard
  at `:339` so a leading career-stage word is never a place ("mid level engineer",
  "mid engineer", "grad engineer" stay as typed); keep every real leading place split and the
  D-810 trailing fixtures unchanged.
- **`server/jobExplorerStore.ts`**: in `results()`, apply `splitCareerStageQuery(query.q)` right
  after `splitLeadingRemoteQuery` and before any place split, only when `query.exact !== "1"`
  and `query.level === undefined`: set `q` to the remaining words, `level` to the mapped level,
  `splitQuery` to the remaining words only when non-empty (drop any inherited `splitQuery` when
  empty) and `splitLevel` to the mapped level in `splitValues`, keeping the split work
  mode/location/place and the D-812 employment-type behavior; an explicit `level` filter or
  `exact=1` keeps the typed words and returns no `splitLevel`. Pass `splitLevel` through the
  response like `splitEmploymentType` does at `:974`.
- **`server/search.ts`**:
  - in `runUniversalSearch`, handle `splitCareerStageQuery(searchText)` beside the D-812 split
    (`:1113-1120`): set `splitLevel`, set `searchText`/`splitQuery` to the remaining words (clear
    `splitQuery` and `inline` when no words remain, keeping any place split), and treat the
    answer as a `titleSearch` (`:1203`) so a zero-job stage query never falls into company
    discovery or typo correction (skip the typo pre-read when `splitLevel !== undefined`);
  - thread the level as a trailing optional argument through `rankedSearchJobs` (`:147`),
    `rankedSearchPage` (`:210`), `UniversalSearchDeps.searchJobs`/`searchJobsPage` (`:314`),
    `searchCatalogJobRows` (`:1566`), `searchCatalogJobPage` (`:1579`), `readCatalogJobRows`,
    `readCatalogJobPage` and `catalogJobQueryParts` (`:1669`): compose
    `eq(catalogJobs.level, level)` into `eligibilityBase` (`:1671`) when a level is given so
    every read, place filter and count is bounded to that level; every branch (employmentType,
    workMode/place, default) passes the level through; the call without a level (and every
    existing caller) stays exactly as today.
- **`shared/search.ts`**: add `splitLevel: jobLevelSchema.optional()` (import `jobLevelSchema`
  from `./jobCatalog`) to `searchResponseSchema`.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: read `splitLevel = first?.splitLevel`; apply
  the Level filter (`level: splitLevel`) and `q: splitQuery ?? ""` once, keeping any split
  `workMode` and `location`; the other split effects leave the state to this effect while
  `splitLevel` is set so the address is written once (mirror the D-812 guard at `:129`).
- **`client/src/pages/explore/universalSearch.ts`**: parse `splitLevel` from the
  `/api/search` answer into `UniversalSearchState` and treat it like `splitEmploymentType` for
  the ranked title words (`rankedQuery` empty only when no split words remain).
- **`client/src/pages/explore/UniversalSearchResults.tsx`**: when `splitLevel` is set, include
  `level` in the "See all jobs" `/jobs` link (with `q` when words remain and the place) and pass
  `level={splitLevel}` to `SearchJobsPaged`; include it in the key and the paged branch so a
  full first page pages in that level.
- **`client/src/pages/explore/SearchJobsPaged.tsx`**: accept optional `level`, include it in the
  query key, reset and `fetchJobsResultsPage` call (`...(level ? { level } : {})`), keeping it
  on every page.
- **Red-first tests**:
  - `shared/jobsResults.test.ts`: `splitCareerStageQuery` — `fresher`, `freshers`, `entry level`,
    `entry-level`, `entrylevel`, `junior` → `{ query: "", level: 2 }`; `mid level`, `mid-level`,
    `midlevel` → `{ query: "", level: 4 }`; `fresher engineer` → `{ query: "engineer", level: 2 }`;
    `software engineer fresher` → `{ query: "software engineer", level: 2 }`; `entry level
    software engineer` → `{ query: "software engineer", level: 2 }`; `junior engineer` →
    `{ query: "engineer", level: 2 }`; `mid level engineer` → `{ query: "engineer", level: 4 }`;
    `fresher jobs` and `entry level jobs` → empty query, level 2; negatives: `entry clerk`,
    `data entry`, `new grad engineer`, `graduate engineer`, `senior engineer`, `intern`,
    `internship`, `mid engineer`, `engineer`; keep every existing fixture unchanged.
  - `server/locationSearch.test.ts`: a red-first D-892 block — `splitLeadingLocation` is null
    for `mid level engineer`, `mid engineer`, `grad engineer`; controls `Engineer in Bengaluru`
    and `bengaluru software engineer` still split; keep the D-810 trailing fixtures unchanged.
  - `server/jobExplorerStore.test.ts`: `q=fresher engineer` answers the same jobs as
    `q=engineer&level=2` on the fixture and returns `splitQuery: "engineer"`, `splitLevel: 2`;
    `q=entry level engineer`, `q=entry-level engineer`, `q=junior engineer` likewise;
    `q=fresher` and `q=fresher jobs` answer level-2 jobs with no title predicate and
    `splitLevel: 2`; `q=fresher engineer in india` keeps the India place split with level 2;
    `q=mid level engineer` answers the level-4 engineer jobs with `splitLevel: 4` and never
    `splitLocation: "mid"`; explicit `level=5&q=fresher engineer` keeps the explicit filter and
    searches the typed words with no `splitLevel`; `exact=1&q=fresher engineer` keeps the typed
    words; controls `q=engineer`, `q=full time` (D-812), `q=san francisco` (D-862) unchanged.
  - `server/jobExplorerRoutes.test.ts`: the strict response carries `splitLevel: 2` and
    `splitQuery: "engineer"` for a fresher engineer answer; `level=2` query input still works.
  - `server/search.test.ts`: `searchCatalogJobRows`/`searchCatalogJobPage` return only the
    requested level and count only it; `runUniversalSearch` answers `q=fresher engineer` with
    `kind: "job-title"`, `splitLevel: 2`, `splitQuery: "engineer"`, no company/typo fallback,
    the level-2 engineer jobs and `total`/`nextOffset` when `offset` is sent; `q=fresher` and
    `q=junior engineer` map to level 2; `q=mid level engineer` maps to level 4; `exact=1` and a
    place split stay as today; controls `q=engineer`, `q=full-time` unchanged.
  - `client/src/pages/explore/universalSearch.test.tsx`: `splitLevel` is parsed into state and
    handled like `splitEmploymentType`.
  - `client/src/pages/explore.test.tsx`: a split-level answer with 20 jobs shows "See all
    jobs" linking `/jobs?q=engineer&level=2` (and `/jobs?level=2` for a bare phrase), and the
    paged list opens in that level.
  - `client/src/pages/explore/SearchJobsPaged.test.tsx`: `level` prop is sent as `level=2` on
    every `/api/jobs/results` page request.
  - `client/src/pages/jobs/JobsResultsPage.test.tsx`: a `splitLevel` answer sets the Level filter
    (`level=2` in the address) with `q` split or cleared, keeps a split place; explicit typed
    level wins.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal, matching or ranking-order change;
the catalog's level classifier (`shared/jobLevel.ts`), the Level filter options, the `/jobs`
filters, the D-810/D-812 split rows and the public `/api/search` response shape for queries
without a stage phrase stay as they are. Shares `shared/jobsResults.ts`,
`shared/search.ts`, `server/locationSearch.ts`, `server/jobExplorerStore.ts`,
`server/search.ts`, `client/src/pages/jobs/JobsResultsPage.tsx`,
`client/src/pages/explore/universalSearch.ts`,
`client/src/pages/explore/UniversalSearchResults.tsx` and
`client/src/pages/explore/SearchJobsPaged.tsx` with the open search rows (D-856, D-857, D-870,
D-876, D-877 and the rows D-886/D-888 registered today) and their tests; whoever lands second
merges current `main` and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker, any device, keyboard and screen-reader users included:** typing "fresher
  engineer", "entry level engineer", "junior engineer", "mid level engineer", "fresher jobs" or
  a bare phrase in the one search box or the `/jobs` box returns the same jobs the Level filter
  shows for that phrase, with the Level filter visibly applied on `/jobs`; a phone shows the
  same count and link.
- **Truth:** the count is the same catalog count the Level filter returns (never an invented
  number); the response names the split with `splitLevel`/`splitQuery`; a phrase with no
  remaining words searches the level with no title predicate; an explicit level, `exact=1` and
  every query without a stage phrase behave exactly as before.
- **First page unchanged:** `/api/search` and `/api/jobs/results` answers without a stage phrase
  keep today's shapes, jobs and order; `splitLevel` is absent.
- **Failures stay honest:** an unavailable catalog or failed place read keeps today's error
  answers; nothing is silently dropped from the pinned level.
- **No new cost or risk:** reuses the existing Level filter column, the existing catalog
  eligibility predicate and the D-812 split pattern; no new provider, dependency, table, key or
  paid service.

## Acceptance

- Red-first tests in `shared/jobsResults.test.ts`, `server/locationSearch.test.ts`,
  `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
  `server/search.test.ts`, `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/explore.test.tsx`,
  `client/src/pages/explore/SearchJobsPaged.test.tsx` and
  `client/src/pages/jobs/JobsResultsPage.test.tsx` fail before the change and pass after;
  affected search, jobs, location and query-split suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=fresher%20engineer` answers
  `total` 4,973 with `splitLevel: 2` and `splitQuery: "engineer"`, `q=fresher` answers 13,843
  with `splitLevel: 2`, `q=mid%20level%20engineer` answers 109 with `splitLevel: 4` and no
  `splitLocation`, `q=engineer` stays 11,877 with no `splitLevel`, and
  `GET https://skipwait.me/api/search?q=fresher%20engineer&offset=0` answers
  `splitLevel: 2`, `total: 4973` and 20 jobs; a 1280 and 390 browser shows "See all jobs" to
  `/jobs?q=engineer&level=2` and the `/jobs` Level filter set to Entry / junior.
- No schema, migration, route, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `b0049627d`, API `47fb0d200`, web `cb156940c`):
  `GET https://skipwait.me/api/jobs/results?q=fresher%20engineer` (0), `q=fresher` (0),
  `q=fresher%20jobs` (0, splitQuery fresher), `q=software%20engineer%20fresher` (0),
  `q=entry%20level%20engineer` (1), `q=entry%20level` (15), `q=junior%20engineer` (22; India 0),
  `q=mid%20level%20engineer` (0, splitLocation mid), `q=mid%20engineer` (1, splitLocation mid),
  `q=mid-level%20engineer` (17), `q=midlevel%20engineer` (0), `q=engineer` (11,877, level
  facets), `q=engineer&level=2` (4,973; India 160), `q=engineer&level=4` (109), empty query
  (38,443; level 2 13,843), `q=full%20time` (13,277, splitEmploymentType full_time);
  `GET https://skipwait.me/api/search?q=fresher` (0 jobs), `q=fresher%20engineer` (0),
  `q=entry%20level%20engineer` (1), `q=junior%20engineer` (20).
- Main `b0049627d`: `shared/jobsResults.ts:115,122,300,503,533,615,629`; `shared/search.ts:105,123,129`;
  `server/locationSearch.ts:247,272,284,315,329,339`; `server/jobExplorerStore.ts:745,749,753,947-955,974`;
  `server/search.ts:147,210,314,595,1113-1120,1203,1566,1579,1669,1671`;
  `client/src/pages/jobs/JobsResultsPage.tsx:86-89,126-136`;
  `client/src/pages/explore/universalSearch.ts:99,172`;
  `client/src/pages/explore/UniversalSearchResults.tsx:100,115,136,154`;
  `client/src/pages/explore/SearchJobsPaged.tsx:38`.
- D-503, D-810, D-812, D-758, D-783, D-795, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-career-stage-level-query: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 4caa — 2026-12-20 — branch agent/queue/search-career-stage-level-query — built: splitCareerStageQuery and splitLevel on /api/jobs/results, /api/search, /jobs and /explore plus the leading-place career-stage guard; 103 D-892 tests red first then green, 9 affected files 1,991/1,991, pnpm check, design-token audit, migration lint, deploy triggers and build OK; full vitest 27,672 passed / 70 skipped with 9 pre-existing failures (3 macOS script env, 6 parallel-load flakes passing alone); PR pending
