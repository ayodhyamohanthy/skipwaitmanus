# SEARCH-employment-type-jobs-query: "full time", "part time", "contract jobs", "temporary" and "internship" answer title matches instead of the matching employment-type filters

| Field | Value |
|---|---|
| Task / tier | `SEARCH-employment-type-jobs-query` / Tier 2 |
| Lane / branch | `search-employment-type-jobs-query` / `agent/queue/search-employment-type-jobs-query` |
| Depends on | none (shares `shared/jobsResults.ts`, `shared/search.ts`, `server/jobExplorerStore.ts`, `server/search.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` and the `/explore` client files with the open `SEARCH-work-mode-phrases` (D-811) and `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-783, D-789, D-796, D-811) |
| Checked | main `178396a41` (live API `68af2fde3` read 2026-12-20), D-812 |

## Why

"Full time", "part time", "contract jobs", "temporary" and "internship" are among the most common
job-search phrases. The catalog already holds the matching employment-type filters — `employmentType=full_time`
13,268, `part_time` 232, `contract` 583, `temporary` 40, `internship` 235 — but the search box treats the
phrase as title words, so a seeker gets the few jobs whose title happens to say the word instead of the
filtered list.

Live on 20 Dec 2026 (API `68af2fde3`; main `178396a41`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=full-time&offset=0` | `total` 173 (title matches) |
| `GET /api/jobs/results?employmentType=full_time&offset=0` | `total` 13,268 |
| `GET /api/jobs/results?q=part-time&offset=0` | `total` 209 |
| `GET /api/jobs/results?employmentType=part_time&offset=0` | `total` 232 |
| `GET /api/jobs/results?q=contract&offset=0` | `total` 276 (first "Commercial Contracts Specialist", `full_time`) |
| `GET /api/jobs/results?employmentType=contract&offset=0` | `total` 583 |
| `GET /api/jobs/results?q=internship&offset=0` | `total` 136 |
| `GET /api/jobs/results?q=internships&offset=0` | `total` 12 |
| `GET /api/jobs/results?employmentType=internship&offset=0` | `total` 235 |
| `GET /api/jobs/results?q=temporary&offset=0` | `total` 46 |
| `GET /api/jobs/results?employmentType=temporary&offset=0` | `total` 40 |
| `GET /api/jobs/results?q=full%20time&offset=0` | `total` 0, `splitQuery: "full"`, `splitLocation: "time"` (live; on main D-789 guards the split and answers 173) |
| `GET /api/jobs/results?q=part%20time&offset=0` | `total` 0, `splitQuery: "part"`, `splitLocation: "time"` (live; on main 209) |
| `GET /api/jobs/results?q=contract%20jobs&offset=0` | `total` 0 (live; on main D-783 strips "jobs" and answers 276) |
| `GET /api/jobs/results?q=internship%20jobs&offset=0` | `total` 0 (live; on main 136) |
| `GET /api/search?q=full%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 596, `locationResult: {"location":"time","state":"none","query":"full"}` (live) |
| `GET /api/search?q=contract%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=internship&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 136 |
| `GET /jobs?q=full%20time` (rendered) | "No jobs match this search." |
| `GET /jobs?q=part%20time`, `?q=contract%20jobs` (rendered) | "No jobs match this search." |

Source on main `178396a41`:

- `shared/jobsResults.ts:177-205` — `isRemoteJobsQuery` (D-777) and `splitLeadingRemote` (D-772) recognise only
  remote phrases and a leading "remote"; `:221` `stripJobSearchWord` (D-783) strips a job-search word; `:311`
  `splitLeadingRemoteQuery` is the `/jobs` entry point and returns only `splitQuery`/`splitWorkMode: "remote"`/
  `splitLocation`; `:424-428` the response schema has `splitQuery`, `splitWorkMode: z.literal("remote")` and
  `splitLocation` only.
- `server/jobExplorerStore.ts:668` — `results()` calls `splitLeadingRemoteQuery(parsed)` only; `:742` strips a
  job-search word.
- `server/search.ts:684,696` — `/api/search` calls `isRemoteJobsQuery(query)` and `splitLeadingRemote(searchText)`
  only; `:1289` (`catalogJobQueryParts`) has a `workMode === "remote"` branch only and no employment-type filter,
  and `:149,195` (`rankedSearchJobs`, `rankedSearchPage`) pass `workMode?: "remote" | "place"` only.
- `server/locationSearch.ts:140,156` — `EMPLOYMENT_TYPE_WORDS` (D-789) guards the trailing-place splitter only; it
  does not map the phrase to a filter.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-109` — the `/jobs` page applies
  `splitQuery`/`splitWorkMode`/`splitLocation` from the response to the filters and URL; it has no employment-type
  split.
- `client/src/pages/explore/universalSearch.ts:164` — the `/explore` client recognises a remote-jobs answer with
  `isRemoteJobsQuery(query)` directly.

No open row or pull request covers the employment-type phrases: `SEARCH-employment-type-query` (D-789, done)
guards the trailing-place splitter so "part time"/"full time" are searched as typed; it does not map the phrase to
the `employmentType` filter. `SEARCH-work-mode-phrases` (D-811) covers hybrid/onsite work-mode phrases only.
`SEARCH-remote-jobs-query` (D-777) and `SEARCH-work-from-home-query` (D-796) cover Remote phrases only.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - add a pure helper (e.g. `splitEmploymentTypeQuery(query)`) that recognises a bare employment-type phrase,
    case-insensitive, optionally followed by one job-search word (`jobs`, `roles`, `openings`, `careers`,
    `positions`, `vacancies`, `hiring`, `work`):
    - `full time`, `full-time`, `fulltime` → `employmentType: "full_time"`;
    - `part time`, `part-time`, `parttime` → `employmentType: "part_time"`;
    - `contract` (and `contract jobs`/`contract roles`) → `employmentType: "contract"`;
    - `temporary`, `temp` → `employmentType: "temporary"`;
    - `internship`, `internships` → `employmentType: "internship"`.
  - a phrase followed by role words ("contract manager", "temporary assistant", "internship coordinator") is NOT a
    filter phrase and stays a title search; an explicit `employmentType` the seeker chose still wins; a connection
    default `locDefault=1` does not count as a chosen place (D-514); a query with no employment-type phrase is
    unchanged; work-mode phrases stay with D-811 (`SEARCH-work-mode-phrases`) and "remote" phrases with
    D-772/D-777/D-796.
  - extend the `/api/jobs/results` response schema with `splitEmploymentType` (keep `splitQuery`/`splitWorkMode`/
    `splitLocation` as today).
- **`server/jobExplorerStore.ts`**: apply the shared helper after the trailing-place split and the job-search-word
  strip (so "full time jobs in india" → `employmentType=full_time`, `location=India`, no title words), return
  `splitEmploymentType`, and keep every existing split unchanged.
- **`server/search.ts`**: the one search box (`/api/search`) uses the same shared helper; extend the catalog job
  read (`catalogJobQueryParts`, `searchCatalogJobRows`, `searchCatalogJobPage`, `rankedSearchJobs`,
  `rankedSearchPage`) to accept the `employmentType` filter, and return `splitEmploymentType` in the response
  (`shared/search.ts`).
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: apply `splitEmploymentType` to the filters and URL like the
  work-mode split, so `/jobs?q=full-time` shows the Employment type filter and the 13,268 jobs.
- **`client/src/pages/explore/universalSearch.ts`**, **`client/src/pages/explore/UniversalSearchResults.tsx`** and
  **`client/src/pages/explore/SearchJobsPaged.tsx`**: recognise the employment-type split so `/explore?q=full-time`
  shows the jobs and "See all jobs" links to `/jobs?employmentType=full_time`, and page 2 keeps the filter.
- **Tests (red first):** `shared/jobsResults.test.ts` (each phrase and variant; explicit filter wins; role-word
  queries unchanged; work-mode and "remote" phrases unchanged), `server/jobExplorerStore.test.ts` (the `/jobs`
  split for the phrases, with `locDefault=1`), `server/search.test.ts` (the one search box answers the filtered
  jobs and the split field), `client/src/pages/jobs/JobsResultsPage.test.tsx` (the page applies the split to the
  filter and URL), `client/src/pages/explore/universalSearch.test.tsx` (the split is recognised). Keep every
  existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "full time", "part time", "contract jobs", "temporary" or "internship" in the `/jobs`
  search box or the one search box gets the matching filtered jobs (13,268 / 232 / 583 / 40 / 235), the same as
  choosing the Employment type filter.
- **Truth:** the results are the catalog's own `employmentType` filter; no job is invented and no non-matching job
  is added.
- **First page and other inputs unchanged:** a query with role words ("contract manager", "temporary assistant"),
  an explicit filter, a company or job-title query, and every work-mode or "remote" phrase stay as today; every
  filter, sort, page and facet unchanged.
- **Failure stays honest:** a failed read keeps today's error answer; the phrase split is a pure query rewrite with
  no provider call.
- **No new cost or risk:** reuses the existing filter reads and the shared helper; no new provider, dependency,
  table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx`;
  affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=full-time&offset=0` answers `total` 13,268 with
  `splitEmploymentType: "full_time"`; `?q=part-time` 232; `?q=contract%20jobs` 583; `?q=internship` 235;
  `?q=temporary` 40; `GET /api/search?q=full-time&offset=0` answers the same jobs; `/jobs?q=full-time` shows the
  Employment type filter and the full-time jobs; `/explore?q=full-time` shows the jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 2026-12-20 (API `68af2fde3`): `GET https://skipwait.me/api/jobs/results?q=full-time&offset=0` (173),
  `?q=part-time&offset=0` (209), `?q=contract&offset=0` (276), `?q=internship&offset=0` (136),
  `?q=internships&offset=0` (12), `?q=temporary&offset=0` (46), `?q=full%20time&offset=0` (0, splitQuery "full",
  splitLocation "time"), `?q=part%20time&offset=0` (0, splitQuery "part", splitLocation "time"),
  `?q=contract%20jobs&offset=0` (0), `?q=internship%20jobs&offset=0` (0); `?employmentType=full_time&offset=0`
  (13,268), `part_time` (232), `contract` (583), `temporary` (40), `internship` (235);
  `GET https://skipwait.me/api/search?q=full%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (kind job-title, 596, locationResult {location: "time", state: "none", query: "full"}), `?q=contract%20jobs...`
  (0), `?q=internship...` (136); rendered `/jobs?q=full%20time`, `?q=part%20time`, `?q=contract%20jobs` ("No jobs
  match this search.").
- Main `178396a41`: `shared/jobsResults.ts:177-205,221,311,424-428`; `server/jobExplorerStore.ts:668,742`;
  `server/search.ts:149,195,684,696,1289`; `server/locationSearch.ts:140,156`;
  `client/src/pages/jobs/JobsResultsPage.tsx:84-109`; `client/src/pages/explore/universalSearch.ts:164`; D-503,
  D-501, D-772, D-777, D-783, D-789, D-796, D-811, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-employment-type-jobs-query: done — bf4c5585f — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8aed — 2026-12-20 — branch agent/queue/search-employment-type-jobs-query. Bare employment-type phrases ("full time", "full-time", "fulltime", "part time", "part-time", "parttime", "contract [jobs|roles]", "temporary", "temp", "internship[s]" [jobs]) set the employmentType filter with no title words through `splitEmploymentTypeQuery` and the additive `splitEmploymentType` field on `/api/jobs/results`, `/api/search`, `/jobs` and `/explore`; explicit filters, role-word queries and exact=1 stay unchanged. Red first: 81 D-812 assertions failing before the fix; focused 9 files 1082 passed. Gate: `pnpm check`, token audit, migration lint, deploy-trigger check OK; full vitest 26,378 passed (3 pre-existing env `scripts/sync*`/`branchHygiene` failures also on clean main, 4 isolation-passing flakes); `pnpm build` OK. Live check pending deploy.
