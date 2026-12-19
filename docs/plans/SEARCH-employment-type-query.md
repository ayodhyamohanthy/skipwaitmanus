# SEARCH-employment-type-query: "part time" and "full time" split "time" as a place (Time, Norway) and answer 0 jobs on /jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-employment-type-query` / Tier 2 |
| Lane / branch | `search-employment-type-query` / `agent/queue/search-employment-type-query` |
| Depends on | none (shares `server/locationSearch.ts` with the open search rows, D-789) |
| Tracked issue | none (measured live on 20 Dec 2026; D-758, D-770, D-772, D-783) |
| Checked | main `fd1106c06` (live web/API read 2026-12-20, `11510de60`), D-789 |

## Why

"part time" and "full time" are among the most common job-search phrases. On the live site they are split into a trailing place "time" because the gazetteer holds a city named Time (Norway); "part" is an exact alias of Perth (AU) and "day" an exact alias of Dayton (US). `splitTrailingLocation` (`server/locationSearch.ts:76-95`) guards only `JOB_SEARCH_WORDS` (roles, jobs, openings, careers, hiring, vacancies, positions, D-758) and `TITLE_WORDS`, so it splits these employment-type words as places.

Live on 20 Dec 2026 (web and API `11510de60`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=part%20time&offset=0` | `total` 0, `splitQuery: "part"`, `splitLocation: "time"` |
| `GET /api/jobs/results?q=full%20time&offset=0` | `total` 0, `splitQuery: "full"`, `splitLocation: "time"` |
| `GET /api/jobs/results?q=part-time&offset=0` | `total` 209, first "Part Time - Advanced Practice Provider(Washington County)" |
| `GET /api/jobs/results?q=full-time&offset=0` | `total` 173, first "Full Time Nurse Practitioner or Physician Assistant (Norman/Moore, OK)" |
| `GET /api/jobs/results?q=engineer%20part&offset=0` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "part"` |
| `GET /api/jobs/results?q=engineer%20day&offset=0` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "day"` |
| `GET /api/jobs/results?q=software%20engineer%20full%20time&offset=0` | `total` 0, `splitQuery: "software engineer full"`, `splitLocation: "time"` |
| `GET /api/jobs/results?q=engineer%20part%20time&offset=0` | `total` 0, `splitQuery: "engineer part"`, `splitLocation: "time"` |
| `GET /api/jobs/results?q=part%20time%20remote&offset=0` | `total` 147, `splitQuery: "part time"`, `splitLocation: "remote"` |
| `GET /api/jobs/results?q=full%20time%20remote&offset=0` | `total` 119, `splitQuery: "full time"`, `splitLocation: "remote"` |
| `GET /api/search?q=part%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `total` 1273, `locationResult: {"location":"time","state":"none","query":"part"}`, first "Partner SE @ LaunchDarkly" |
| `GET /api/search?q=full%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `total` 596, `locationResult: {"location":"time","state":"none","query":"full"}`, first "Full Stack Engineer @ Mednet" |
| `GET /api/search?q=part-time&offset=0&locationDetails=1` | `total` 209, first "Part Time - Advanced Practice Provider(Washington County)" |
| `GET /api/search?q=full-time&offset=0&locationDetails=1` | `total` 173 |

Rendered live (signed out, 20 Dec 2026):

- `/jobs?q=part%20time` rewrites to `/jobs?q=part&location=time` and shows every facet 0 and "No jobs match this search."; `/jobs?q=part-time` lists the Part Time jobs.
- `/jobs?q=full%20time` shows "No jobs match this search."; `/jobs?q=full-time` lists the Full Time jobs.
- `/explore?q=part%20time` shows `Sign in to save “part” in time.`, `0 in time · 1,273 across all locations`, `No matching jobs in time right now. Here are jobs in other locations.` and lists "Partner SE" first.
- `/explore?q=full%20time` shows the same shape with "full" in time and 596 jobs.

Source on main `fd1106c06`:

- `server/locationSearch.ts:70-95` — `TITLE_WORDS` (`:70`), `JOB_SEARCH_WORDS` (`:73`), `splitTrailingLocation` (`:76-95`); the guard at `:89` checks only `JOB_SEARCH_WORDS`.
- `server/data/gazetteer.json` — city Time (NO) name "Time"; Perth (AU) alias "part"; Dayton (US) alias "day".
- `server/jobExplorerStore.ts:660-680` — `/jobs` splits a trailing place when `locDefault=1` and applies it as the location filter, so "time" matches nothing.
- `server/search.ts:637-660` — `/explore` splits the trailing place, searches "part"/"full" with location "time", and falls back to all locations with `state: "none"`, returning 1,273/596 wrong jobs.
- `server/locationSearch.test.ts` — the D-758 block pins the job-search-word guard.

No open row or pull request covers this: `SEARCH-try-chips` (D-758) added the `JOB_SEARCH_WORDS` guard for roles/jobs/openings/careers/hiring/vacancies/positions; `SEARCH-role-jobs-query` (D-783, in progress) strips job-search words from role queries; `SEARCH-remote-jobs-query` (D-777, in progress) answers "remote jobs"/"remote roles"/"remote work" as the Remote work mode; `SEARCH-role-at-company` (PR #3759) and `SEARCH-company-title-query` (PR #3761) cover "role at company" and company+role; `SEARCH-location-total` (D-788) adds `locationTotal` to `/api/search`. None guards employment-type words in the trailing-place split.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add a reviewed `EMPLOYMENT_TYPE_WORDS` set with the common employment-type words that are exact gazetteer aliases: `time` (Time, NO), `part` (Perth alias), `day` (Dayton alias);
  - in `splitTrailingLocation`, skip a trailing place whose words are in `EMPLOYMENT_TYPE_WORDS` beside the existing `JOB_SEARCH_WORDS` guard (`:89`), so "part time", "full time", "engineer part", "engineer day", "software engineer full time" and "engineer part time" are never split; keep real place splits ("Engineer in Bengaluru", "engineer Raleigh", "engineer in Raleigh", "part time in India" → place India, "part time remote" → place Remote), the D-758 guard and every D-756/D-762/D-778 suggestion unchanged.
- **`server/locationSearch.test.ts`** (red first): a D-789 block pinning `splitTrailingLocation` null for "part time", "full time", "engineer part", "engineer day", "software engineer full time", "engineer part time"; controls "part time in india" → `{query: "part time", location: "india"}`, "part time remote" → `{query: "part time", location: "remote"}`, "Engineer in Bengaluru" → `{query: "Engineer", location: "bengaluru"}`, "engineer Raleigh" → `{query: "engineer", location: "raleigh"}`, "Remote roles" → null; keep every existing fixture unchanged.
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`** (red first): `q=part time` answers `total` 209 (same as `part-time`) with no `splitQuery`/`splitLocation`; `q=full time` answers `total` 173; `q=engineer part` and `q=engineer day` answer the same as `engineer` with no split; `q=part time in india` still splits the place India; `q=part time remote` still splits Remote; keep every existing fixture unchanged.
- **`server/search.test.ts`** (red first): `q=part time` answers `total` 209 with no `locationResult.query` split; `q=full time` answers `total` 173; `q=part time in india` still splits India; keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts` and `server/locationSearch.test.ts` with the open `SEARCH-try-chips` (D-758), `SEARCH-role-jobs-query` (D-783), `SEARCH-remote-jobs-query` (D-777) and `LOC-typeahead` rows, and `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` with the open search rows; whoever lands second merges current `main` and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "part time", "full time", "software engineer full time" or "engineer part time" gets the real part-time/full-time jobs on `/jobs` and `/explore` (209/173 instead of 0 or 1,273/596 wrong jobs), with the query shown as typed and no nonsense place "time".
- **Truth:** the results are the same jobs the hyphenated "part-time"/"full-time" query already returns; no invented count or job.
- **Real places still split:** "Engineer in Bengaluru", "engineer Raleigh", "part time in India" and "part time remote" keep working; the Location box and its suggestions are unchanged.
- **Failure stays honest:** an unavailable catalog keeps its existing state; no new query, provider, dependency, table, key or paid service.
- **Reversible:** a pure guard in the shared splitter with no data or schema change.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=part%20time&offset=0` answers `total` 209 with no `splitQuery`/`splitLocation`; `?q=full%20time&offset=0` answers `total` 173; `?q=engineer%20part&offset=0` and `?q=engineer%20day&offset=0` answer the same as `engineer`; `GET /api/search?q=part%20time&offset=0&locationDetails=1` answers `total` 209 with no `locationResult.query`; `/jobs?q=part%20time` lists the Part Time jobs and `/explore?q=part%20time` shows the real count.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (web/API `11510de60`): `GET https://skipwait.me/api/jobs/results?q=part%20time&offset=0` (total 0, splitQuery "part", splitLocation "time"), `?q=full%20time&offset=0` (total 0, splitQuery "full", splitLocation "time"), `?q=part-time&offset=0` (total 209), `?q=full-time&offset=0` (total 173), `?q=engineer%20part&offset=0` (total 0, splitLocation "part"), `?q=engineer%20day&offset=0` (total 0, splitLocation "day"), `?q=software%20engineer%20full%20time&offset=0` (total 0, splitLocation "time"), `?q=engineer%20part%20time&offset=0` (total 0, splitLocation "time"), `?q=part%20time%20remote&offset=0` (total 147), `?q=full%20time%20remote&offset=0` (total 119); `GET https://skipwait.me/api/search?q=part%20time&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` (total 1273, locationResult {location: "time", state: "none", query: "part"}), `?q=full%20time...` (total 596, locationResult {location: "time", state: "none", query: "full"}), `?q=part-time&offset=0&locationDetails=1` (total 209), `?q=full-time&offset=0&locationDetails=1` (total 173); rendered `/jobs?q=part%20time` (rewrites to `?q=part&location=time`, "No jobs match this search."), `/jobs?q=full%20time`, `/jobs?q=part-time` (lists Part Time jobs), `/explore?q=part%20time` ("0 in time · 1,273 across all locations", "No matching jobs in time right now").
- `server/locationSearch.ts:70-95`; `server/data/gazetteer.json` (Time NO, Perth alias part, Dayton alias day); `server/jobExplorerStore.ts:660-680`; `server/search.ts:637-660`; `server/locationSearch.test.ts`.
- D-758, D-770, D-772, D-783, D-777, D-788, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-employment-type-query: done — 5bf6d1db0 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 9ddb — 2026-12-20 — branch agent/queue/search-employment-type-query. Fix: `EMPLOYMENT_TYPE_WORDS` (`time`, `part`, `day`) added to the trailing-place guard in `server/locationSearch.ts` (D-789); "part time", "full time", "engineer part", "engineer day", "software engineer full time" and "engineer part time" stay whole, while real places still split. Red first: 17 failing in the four test files; after fix focused 4 files 445 passed. Gate: `pnpm check` OK, token audit OK, migration lint OK, deploy triggers OK, full vitest 25,897 passed (the 6 failures are pre-existing environmental `scripts/sync*`/`branchHygiene` that fail identically on clean origin/main; the 3 flaky route tests pass in isolation), `pnpm build` OK. Live check pending deploy.
