# SEARCH-bare-career-stage-query: "fresher", "entry level", "junior" and "mid level" answer 0 jobs in the one search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-bare-career-stage-query` / Tier 2 |
| Lane / branch | `search-bare-career-stage-query` / `agent/queue/search-bare-career-stage-query` |
| Packet | `docs/plans/SEARCH-bare-career-stage-query.md` |
| Checked | main `b69ed26f7`, D-1018 |
| Depends on | none |

## Why

D-892 mapped career-stage phrases ("fresher", "entry level", "junior", "mid level") to the
job-level filter and kept the remaining words as the title search. A phrase with remaining
words works ("fresher engineer" answers 20 jobs, total 4,975), but a **bare** career-stage
phrase answers 0 jobs in the one search box while `/jobs` answers the level's full list:

- Live 21 Dec 2026 (API `9fa53de78`):
  - `GET /api/search?q=fresher&offset=0` → `jobs: []`, `total: 0`, `splitLevel: 2`,
    no `splitQuery`; `GET /api/jobs/results?q=fresher&offset=0` → `total: 13842`,
    `splitLevel: 2`.
  - `q=entry%20level` → 0 / 0 vs 13,842; `q=junior` → 0 / 0 vs 13,842;
    `q=mid%20level` → 0 / 0 vs 2,069.
  - `q=fresher%20engineer` → 20 jobs, total 4,975 on both APIs (the non-empty kept words
    work).
- Code on main `b69ed26f7`:
  - `server/search.ts:1290-1300` sets `splitLevel` and `searchText = stage.query`; for a
    bare phrase `stage.query` is `""`.
  - `rankedSearchJobs` (`server/search.ts:147-205`) and `rankedSearchPage`
    (`:220-315`) reach the general path with `query = ""` and call
    `searchCatalogJobs(candidates, "", ...)`; `rankJobTitle(..., "")` returns `undefined`
    for every row (`:132-141`), so the answer is 0 jobs.
  - `catalogJobQueryParts` (`:1856-1920`) also reaches `buildTitleQueryMatch(db, "", ...)`
    and `searchRankSql("")` returns `SQL NULL` (`:1704`), so `readCatalogJobPage`'s
    `where` includes `rank IS NOT NULL` and the SQL page and count are 0 too.
  - The D-892 tests stub `searchJobs` to return rows and never assert `result.jobs` for
    the bare phrase (`server/search.test.ts:4739-4754`), and the paged test only checks
    `splitLevel`/`splitQuery`/`total` (`:4756-4766`), so the bug slipped through.
- `/explore` (`client/src/pages/explore/UniversalSearchResults.tsx:107,119-133,143`):
  with 0 jobs the component returns only the alert; the `seeAll` link and the paged list
  both require `jobs.length >= SEARCH_JOB_LIMIT` (20), so a seeker who types "fresher" or
  "entry level" sees no jobs and no link to `/jobs?level=2` — a dead end (D-153).

## What to build (`owns`)

- **`server/search.ts`**:
  - In `catalogJobQueryParts`, add a filter-only branch for `level !== undefined &&
    !query.trim()` (no title predicate, newest first, place-first when a location is
    given), returning the same shape as the employment-type branch (`queryMatch: sql`1 = 1``,
    `placeFilter`, `order: newestFirst`, `remote: false`, `employment: true`).
  - In `rankedSearchJobs` and `rankedSearchPage`, when `level !== undefined &&
    !query.trim()`, skip the `searchCatalogJobs` title filter and return the level-filtered
    rows (with `locationMatch` and `localTotal` when a location is given) instead of
    filtering them to 0.
  - Keep every other query path unchanged: `fresher engineer` keeps `splitQuery: "engineer"`
    and `splitLevel: 2`; explicit `level` filters, `exact=1`, work-mode and employment-type
    reads, company searches, typo correction and the D-892 split stay as they are.
- **`server/search.test.ts`** (red first):
  - The bare career-stage cases (`fresher`, `freshers`, `entry level`, `junior`,
    `mid level`, `fresher jobs`, `entry level jobs`) assert `result.jobs` holds the
    returned rows (not `[]`), and the paged case asserts the page's jobs are returned.
  - A `searchCatalogJobPage("", 20, 0, undefined, [], undefined, undefined, 2)` case (the
    existing fake-DB pattern at `:4798-4826`) proves the where clause carries the level
    predicate and no `rank IS NOT NULL` predicate, and the count is the level total.
  - A location case proves the bare phrase ranks the place first and reports `localTotal`.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1346-SEARCH-bare-career-stage-query.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route, switch, environment key, dependency, price, money, login
method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing "fresher", "entry level", "junior" or
  "mid level" in the one search box lists that level's jobs (with the place first when a
  place is given), and the "See all" link opens `/jobs?level=<n>`.
- **Truth:** the one search box and `/jobs` answer the same level total for the same
  phrase; the level is named in the split fields, never invented.
- **Known states unchanged:** phrases with kept words ("fresher engineer"), explicit level
  filters, work-mode/employment-type reads, company searches and typo correction keep
  today's answers.
- **No new cost or risk:** one filter-only read path and its tests; no money, data or
  privacy change.

## Acceptance

- Red-first `server/search.test.ts`; affected search, job-explorer and explore suites
  pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, `GET /api/search?q=fresher&offset=0` answers 20 jobs with `total: 13842`
  and `splitLevel: 2`; `q=entry%20level` and `q=junior` the same; `q=mid%20level` answers
  `total: 2069` and `splitLevel: 4`; `q=fresher%20engineer` still answers 20 jobs,
  `total: 4975`, `splitQuery: "engineer"`, `splitLevel: 2`.
- No schema, migration, switch, environment key, dependency, price, money, login method,
  identity, privacy, legal or ranking-order change.

## Sources

- Live 21 Dec 2026 (API `9fa53de78`): `GET /api/search?q=fresher|entry%20level|junior|mid%20level|fresher%20engineer&offset=0`
  and `GET /api/jobs/results?q=...&offset=0`.
- Code read 21 Dec 2026 (main `b69ed26f7`): `server/search.ts:132-141,147-205,220-315,1290-1300,1704,1856-1920`;
  `server/search.test.ts:4739-4766,4798-4826`;
  `client/src/pages/explore/UniversalSearchResults.tsx:107,119-133,143`;
  `server/jobExplorerStore.ts:1177-1190`.
- D-892, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-bare-career-stage-query: done — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-21 — branch agent/queue/search-bare-career-stage-query. Built: `server/search.ts` adds the filter-only bare-level branch in `catalogJobQueryParts` (`level !== undefined && !query.trim()`: `queryMatch` is `1 = 1`, `placeFilter`, `order: newestFirst`, `remote: false`, `employment: true`) and the matching `rankedSearchJobs`/`rankedSearchPage` branches (no `searchCatalogJobs` title filter; place-first with `locationMatch` and `localTotal` when a location is given). Red-first `server/search.test.ts`: the seven D-892 bare career-stage cases now assert `result.jobs` holds the returned rows; new D-1018 tests cover the paged bare phrase, the place-first bare phrase with `localTotal`, the paged place `locationTotal`, and `searchCatalogJobPage("", 20, 0, undefined, [], undefined, undefined, 2)` (level predicate in the where/count, no `rank IS NOT NULL`, count 13842). Affected suites: `server/search.test.ts` 610/610, plus job-explorer, `shared/jobsResults`, explore and employer-billing prefetch suites 2076/2076 on the branch merged with latest main; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. No schema, migration, route, switch, environment key, dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.
