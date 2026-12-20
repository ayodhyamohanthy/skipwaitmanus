# SEARCH-employment-type-jobs-query: "full time", "part time", "hybrid jobs", "onsite jobs", "contract jobs" and "internship" answer title matches instead of the matching filters

| Field | Value |
|---|---|
| Task / tier | `SEARCH-employment-type-jobs-query` / Tier 2 |
| Lane / branch | `search-employment-type-jobs-query` / `agent/queue/search-employment-type-jobs-query` |
| Depends on | none (shares `shared/jobsResults.ts`, `server/jobExplorerStore.ts`, `server/search.ts` and `shared/search.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-783, D-789, D-796) |
| Checked | main `ef1f1e068` (live API `68af2fde3` read 2026-12-20), D-806 |

## Why

"Full time", "part time", "hybrid jobs", "onsite jobs", "contract jobs" and "internship" are among the most
common job-search phrases. The catalog already holds the matching filters — `employmentType=full_time` 13,268,
`part_time` 232, `contract` 583, `temporary` 40, `internship` 235; `workMode=hybrid` 2,321, `onsite` 31,398,
`remote` 4,709 — but the search box treats the phrase as title words, so a seeker gets the few jobs whose title
happens to say the word instead of the filtered list.

Live on 20 Dec 2026 (API `68af2fde3`; main `ef1f1e068`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=full-time&offset=0` | `total` 173 (title matches) |
| `GET /api/jobs/results?employmentType=full_time&offset=0` | `total` 13,268 |
| `GET /api/jobs/results?q=part-time&offset=0` | `total` 209 |
| `GET /api/jobs/results?employmentType=part_time&offset=0` | `total` 232 |
| `GET /api/jobs/results?q=hybrid&offset=0` | `total` 106 (mostly `workMode: onsite` titles that say Hybrid) |
| `GET /api/jobs/results?workMode=hybrid&offset=0` | `total` 2,321 |
| `GET /api/jobs/results?q=onsite&offset=0` | `total` 11 |
| `GET /api/jobs/results?q=on-site&offset=0` | `total` 172 |
| `GET /api/jobs/results?workMode=onsite&offset=0` | `total` 31,398 |
| `GET /api/jobs/results?q=contract&offset=0` | `total` 276 (first "Commercial Contracts Specialist", `full_time`) |
| `GET /api/jobs/results?employmentType=contract&offset=0` | `total` 583 |
| `GET /api/jobs/results?q=internship&offset=0` | `total` 136 |
| `GET /api/jobs/results?q=internships&offset=0` | `total` 12 |
| `GET /api/jobs/results?employmentType=internship&offset=0` | `total` 235 |
| `GET /api/jobs/results?q=temporary&offset=0` | `total` 46 |
| `GET /api/jobs/results?employmentType=temporary&offset=0` | `total` 40 |
| `GET /api/jobs/results?q=hybrid%20jobs&offset=0` | `total` 0 (live; on main D-783 strips "jobs" and answers 106) |
| `GET /api/jobs/results?q=onsite%20jobs&offset=0` | `total` 0 (live; on main 11) |
| `GET /api/jobs/results?q=contract%20jobs&offset=0` | `total` 0 (live; on main 276) |
| `GET /api/jobs/results?q=internship%20jobs&offset=0` | `total` 0 (live; on main 136) |
| `GET /api/jobs/results?q=full%20time&offset=0` | `total` 0, `splitQuery: "full"`, `splitLocation: "time"` (live; on main D-789 guards the split and answers 173) |
| `GET /api/jobs/results?q=part%20time&offset=0` | `total` 0, `splitQuery: "part"`, `splitLocation: "time"` (live; on main 209) |
| `GET /api/search?q=full%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 596, `locationResult: {"location":"time","state":"none","query":"full"}` (live) |
| `GET /api/search?q=hybrid%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=onsite%20jobs...` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=contract%20jobs...` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=internship...` | `kind: "job-title"`, `total` 136 |
| `GET /jobs?q=full%20time` (rendered) | "No jobs match this search." |
| `GET /jobs?q=part%20time`, `?q=hybrid%20jobs`, `?q=onsite%20jobs`, `?q=contract%20jobs` (rendered) | "No jobs match this search." |

Source on main `ef1f1e068`:

- `shared/jobsResults.ts:149-170` — `isRemoteJobsQuery` (D-777) and `splitLeadingRemote` (D-772) recognise only a
  leading "remote"; `:186` `stripJobSearchWord` (D-783) strips a job-search word; `:234-265`
  `splitLeadingRemoteQuery` is the `/jobs` entry point and returns only `splitQuery`/`splitWorkMode: "remote"`/
  `splitLocation`; `:347-351` the response schema has `splitQuery`, `splitWorkMode: z.literal("remote")` and
  `splitLocation` only.
- `server/jobExplorerStore.ts:667` — `results()` calls `splitLeadingRemoteQuery(parsed)` only; `:724` strips a
  job-search word.
- `server/search.ts:683,695` — `/api/search` calls `isRemoteJobsQuery(query)` and `splitLeadingRemote(searchText)`
  only; `:1257` (`catalogJobQueryParts`) has a `workMode === "remote"` branch only, and `:148,194`
  (`rankedSearchJobs`, `rankedSearchPage`) pass `workMode?: "remote"` only.
- `server/locationSearch.ts:138,154` — `EMPLOYMENT_TYPE_WORDS` (D-789) guards the trailing-place splitter only; it
  does not map the phrase to a filter.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-109` — the `/jobs` page applies
  `splitQuery`/`splitWorkMode`/`splitLocation` from the response to the filters and URL; it has no employment-type
  split.
- `client/src/pages/explore/universalSearch.ts:162` — the `/explore` client recognises a remote-jobs answer with
  `isRemoteJobsQuery(query)` directly.

No open row or pull request covers it: `SEARCH-employment-type-query` (D-789, done) guards the trailing-place
splitter so "part time"/"full time" are searched as typed; it does not map the phrase to the `employmentType`
filter. `SEARCH-remote-jobs-query` (D-777) and `SEARCH-work-from-home-query` (D-796, in progress) cover Remote
phrases only. `JOBS-1930-location-in-office` (todo) normalizes work-mode labels in the Location filter, not the
search box.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - add a pure helper (e.g. `splitEmploymentTypeQuery(query)`) that recognises a bare employment-type or work-mode
    phrase, case-insensitive, optionally followed by one job-search word (`jobs`, `roles`, `openings`, `careers`,
    `positions`, `vacancies`, `hiring`, `work`):
    - `full time`, `full-time`, `fulltime` → `employmentType: "full_time"`;
    - `part time`, `part-time`, `parttime` → `employmentType: "part_time"`;
    - `contract` (and `contract jobs`/`contract roles`) → `employmentType: "contract"`;
    - `temporary`, `temp` → `employmentType: "temporary"`;
    - `internship`, `internships` → `employmentType: "internship"`;
    - `hybrid` → `workMode: "hybrid"`;
    - `onsite`, `on-site`, `on site`, `in office`, `in-office`, `work from office` → `workMode: "onsite"`.
  - a phrase followed by role words ("hybrid cloud engineer", "contract manager", "temporary assistant") is NOT a
    filter phrase and stays a title search; an explicit `employmentType`/`workMode` the seeker chose still wins; a
    connection default `locDefault=1` does not count as a chosen place (D-514); a query with no employment-type or
    work-mode phrase is unchanged; "remote" phrases stay with D-772/D-777/D-796.
  - extend the `/api/jobs/results` response schema with `splitEmploymentType` and allow `splitWorkMode` to be
    `"remote" | "hybrid" | "onsite"` (keep `splitQuery`/`splitLocation` as today).
- **`server/jobExplorerStore.ts`**: apply the shared helper after the trailing-place split and the job-search-word
  strip (so "full time jobs in india" → `employmentType=full_time`, `location=India`, no title words), return
  `splitEmploymentType`/`splitWorkMode`, and keep every existing split unchanged.
- **`server/search.ts`**: the one search box (`/api/search`) uses the same shared helper; extend the catalog job
  read (`catalogJobQueryParts`, `searchCatalogJobRows`, `searchCatalogJobPage`, `rankedSearchJobs`,
  `rankedSearchPage`) to accept the `workMode` (`hybrid`/`onsite`) and `employmentType` filters beside the existing
  `remote` branch, and return `splitEmploymentType`/`splitWorkMode` in the response (`shared/search.ts`).
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: apply `splitEmploymentType` and `splitWorkMode`
  (`hybrid`/`onsite`) to the filters and URL like the remote split, so `/jobs?q=full-time` shows the Employment
  type filter and the 13,268 jobs.
- **`client/src/pages/explore/universalSearch.ts`** and **`client/src/pages/explore/UniversalSearchResults.tsx`**:
  recognise the employment-type/work-mode split so `/explore?q=full-time` shows the jobs and "See all jobs" links
  to `/jobs?employmentType=full_time` (or `workMode=hybrid`/`onsite`).
- **Tests (red first):** `shared/jobsResults.test.ts` (each phrase and variant; explicit filter wins; role-word
  queries unchanged; "remote" phrases unchanged), `server/jobExplorerStore.test.ts` (the `/jobs` split for the
  phrases, with `locDefault=1`), `server/search.test.ts` (the one search box answers the filtered jobs and the
  split fields), `client/src/pages/jobs/JobsResultsPage.test.tsx` (the page applies the split to the filter and
  URL), `client/src/pages/explore/universalSearch.test.tsx` (the split is recognised). Keep every existing fixture
  unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "full time", "part time", "hybrid jobs", "onsite jobs", "contract jobs", "internship" or
  "temporary" in the `/jobs` search box or the one search box gets the matching filtered jobs (13,268 / 232 /
  2,321 / 31,398 / 583 / 235 / 40), the same as choosing the filter.
- **Truth:** the results are the catalog's own `employmentType`/`workMode` filter; no job is invented and no
  non-matching job is added.
- **First page and other inputs unchanged:** a query with role words ("hybrid cloud engineer", "contract
  manager"), an explicit filter, a company or job-title query, and every "remote" phrase stay as today; every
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
  `splitEmploymentType: "full_time"`; `?q=part-time` 232; `?q=hybrid%20jobs` 2,321 with `splitWorkMode: "hybrid"`;
  `?q=onsite%20jobs` 31,398; `?q=contract%20jobs` 583; `?q=internship` 235; `?q=temporary` 40;
  `GET /api/search?q=full-time&offset=0` answers the same jobs; `/jobs?q=full-time` shows the Employment type
  filter and the full-time jobs; `/explore?q=full-time` shows the jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 2026-12-20 (API `68af2fde3`): `GET https://skipwait.me/api/jobs/results?q=full-time&offset=0` (173),
  `?q=part-time&offset=0` (209), `?q=hybrid&offset=0` (106), `?q=onsite&offset=0` (11), `?q=on-site&offset=0` (172),
  `?q=contract&offset=0` (276), `?q=internship&offset=0` (136), `?q=internships&offset=0` (12),
  `?q=temporary&offset=0` (46), `?q=full%20time&offset=0` (0, splitQuery "full", splitLocation "time"),
  `?q=part%20time&offset=0` (0, splitQuery "part", splitLocation "time"), `?q=hybrid%20jobs&offset=0` (0),
  `?q=onsite%20jobs&offset=0` (0), `?q=contract%20jobs&offset=0` (0), `?q=internship%20jobs&offset=0` (0);
  `?employmentType=full_time&offset=0` (13,268), `part_time` (232), `contract` (583), `temporary` (40), `internship`
  (235); `?workMode=hybrid&offset=0` (2,321), `onsite` (31,398), `remote` (4,709);
  `GET https://skipwait.me/api/search?q=full%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (kind job-title, 596, locationResult {location: "time", state: "none", query: "full"}), `?q=hybrid%20jobs...` (0),
  `?q=onsite%20jobs...` (0), `?q=contract%20jobs...` (0), `?q=internship...` (136); rendered `/jobs?q=full%20time`,
  `?q=part%20time`, `?q=hybrid%20jobs`, `?q=onsite%20jobs`, `?q=contract%20jobs` ("No jobs match this search.").
- Main `ef1f1e068`: `shared/jobsResults.ts:149-170,186,234-265,347-351`; `server/jobExplorerStore.ts:667,724`;
  `server/search.ts:148,194,683,695,1257`; `server/locationSearch.ts:138,154`;
  `client/src/pages/jobs/JobsResultsPage.tsx:84-109`; `client/src/pages/explore/universalSearch.ts:162`; D-503,
  D-501, D-772, D-777, D-783, D-789, D-796, D-153, D-437, D-434, D-200, D-085.
