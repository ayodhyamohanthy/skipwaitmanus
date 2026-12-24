# SEARCH-jobs-in-place-query: "jobs in Bengaluru" and "Bengaluru jobs" answer 0 jobs while 908 exist

| Field | Value |
|---|---|
| Task / tier | `SEARCH-jobs-in-place-query` / Tier 2 |
| Lane / branch | `search-jobs-in-place-query` / `agent/queue/search-jobs-in-place-query` |
| Depends on | none (shares the search files with the open search rows, D-795) |
| Tracked issue | none (measured live on 20 Dec 2026; D-783, D-770, D-777, D-793) |
| Checked | main `fa3515d13` (live web/API read 2026-12-20, `922309ef6`), D-795 |

## Why

"jobs in <place>" and "<place> jobs" are among the most common job-search phrases. On the live site they answer 0 jobs: the inline-place split leaves the job-search word "jobs" as the title query, and the title predicate requires "jobs" to match a title, snippet, company or location, so nothing matches. The same happens for "openings in <place>", "vacancies in <place>", "careers in <place>", "roles in <place>" and "hiring in <place>".

Live on 20 Dec 2026 (web and API `922309ef6`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "bengaluru"` |
| `GET /api/jobs/results?location=Bengaluru&offset=0` | `total` 908 |
| `GET /api/jobs/results?q=jobs%20in%20india&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "india"` |
| `GET /api/jobs/results?location=India&offset=0` | `total` 2984 |
| `GET /api/jobs/results?q=jobs%20in%20london&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "london"` |
| `GET /api/jobs/results?location=London&offset=0` | `total` 1589 |
| `GET /api/jobs/results?q=jobs%20in%20new%20york&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "new york"` |
| `GET /api/jobs/results?location=New%20York&offset=0` | `total` 3423 |
| `GET /api/jobs/results?q=jobs%20in%20usa&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "usa"` |
| `GET /api/jobs/results?location=United%20States&offset=0` | `total` 15848 |
| `GET /api/jobs/results?q=jobs%20in%20remote&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "jobs"`, `splitLocation: "remote"` |
| `GET /api/jobs/results?workMode=remote&offset=0` | `total` 4713 |
| `GET /api/jobs/results?q=bengaluru%20jobs&location=India&locDefault=1&offset=0` | `total` 0 (no split) |
| `GET /api/jobs/results?q=india%20jobs&location=India&locDefault=1&offset=0` | `total` 0 (no split) |
| `GET /api/jobs/results?q=london%20jobs&location=India&locDefault=1&offset=0` | `total` 0 (no split) |
| `GET /api/jobs/results?q=openings%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "openings"`, `splitLocation: "bengaluru"` |
| `GET /api/jobs/results?q=vacancies%20in%20london&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "vacancies"`, `splitLocation: "london"` |
| `GET /api/jobs/results?q=careers%20in%20india&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "careers"`, `splitLocation: "india"` |
| `GET /api/jobs/results?q=roles%20in%20remote&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "roles"`, `splitLocation: "remote"` |
| `GET /api/search?q=jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 0, `locationResult: {"location":"bengaluru","state":"none","query":"jobs"}` |
| `GET /api/search?q=bengaluru%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `total` 0, `locationResult: {"location":"India","state":"none"}` |
| `GET /api/search?q=jobs%20in%20india&...` | `total` 0, `locationResult: {"location":"india","state":"none","query":"jobs"}` |
| `GET /api/search?q=jobs%20in%20london&...` | `total` 0, `locationResult: {"location":"london","state":"none","query":"jobs"}` |
| `GET /api/search?q=jobs%20in%20new%20york&...` | `total` 0, `locationResult: {"location":"new york","state":"none","query":"jobs"}` |
| `GET /api/search?q=jobs%20in%20usa&...` | `total` 0, `locationResult: {"location":"usa","state":"none","query":"jobs"}` |
| `GET /api/search?q=jobs%20in%20remote&...` | `total` 0, `locationResult: {"location":"remote","state":"none","query":"jobs"}` |
| `GET /api/search?q=openings%20in%20bengaluru&...` | `total` 8, `locationResult: {"location":"bengaluru","state":"none","query":"openings"}`, first "Future Openings - Business Development Representative" |
| `GET /api/search?q=careers%20in%20india&...` | `kind: "company-name"`, `total` 20, `locationResult: {"location":"india","state":"none","query":"careers"}` |
| `GET /api/search?q=roles%20in%20remote&...` | `total` 4, `locationResult: {"location":"remote","state":"none","query":"roles"}`, first "Solutions Architect ... New Roles" |
| `GET /api/search?q=new%20york%20jobs&...` | `kind: "company-name"`, `total` 3963, `locationResult: {"location":"york","state":"matched","query":"new"}`, first "New Markets Lead" |

Rendered live (signed out, 20 Dec 2026):

- `/jobs?q=jobs%20in%20bengaluru` shows "No jobs match this search."; `/jobs?q=bengaluru%20jobs` shows the same.
- `/explore?q=jobs%20in%20bengaluru` shows "No matching jobs in bengaluru right now" with 0 jobs.

Source on main `fa3515d13` (D-783 merged):

- `server/locationSearch.ts:73,76-95` — `splitTrailingLocation` splits the trailing place ("bengaluru") and leaves "jobs" as the query; `JOB_SEARCH_WORDS` (`:73`) only guards the split, it does not turn a place-only query into a place search.
- `server/jobExplorerStore.ts:660-710` — `/jobs` applies the split place as the location filter and searches the remaining word "jobs" through `titleSearchPredicate`, which requires every word to match a title, snippet, company or location → 0; D-783's `stripJobSearchWord("jobs")` returns null (no remaining word), so the place-only query stays 0.
- `server/search.ts:660-780` — `/explore` splits the trailing place, searches "jobs" with the place, and falls back to all locations with `state: "none"` → 0; D-783's strip also leaves "jobs" alone.
- `shared/jobsResults.ts:175-205` — `JOB_SEARCH_QUERY_WORDS` and `stripJobSearchWord` (D-783) return null when no word remains ("jobs" alone stays as today); `:316` and `shared/search.ts:117` make `splitQuery` `min(1)`, and no field says "the whole query was a job-search word plus a place".
- `server/search.ts:131-145` — `searchCatalogJobs` ranks with `rankJobTitle`, which returns undefined for an empty query (`shared/jobTitleTerms.ts:453-454`), so the place-only read needs the same catalog read as the remote work-mode path (`server/search.ts:184-205`).
- `client/src/pages/jobs/JobsResultsPage.tsx:85-100` — the page mirrors `splitQuery`/`splitLocation` into the box and URL; `client/src/pages/explore/universalSearch.ts:162` reads `rankedQuery` from `data.splitQuery ?? data.locationResult?.query`.

No open row or pull request covers a place-only job query: `SEARCH-role-jobs-query` (D-783, merged) strips a job-search word from a role query and leaves a query with no remaining role word ("jobs" alone) as today; `JOBS-remote-in-place` (D-793, PR #3779) covers "remote in <place>"; `SEARCH-remote-jobs-query` (D-777) covers "remote jobs"/"remote roles"/"remote work"; `SEARCH-employment-type-query` (D-789, in progress) guards employment-type words from the trailing-place split; `JOBS-inline-place-query` (D-770) covers "Engineer in Bengaluru"; `SEARCH-company-careers-query`/`JOBS-company-careers-query` (D-765/D-771) cover a company name plus "careers"/"jobs". None answers "jobs in <place>" or "<place> jobs".

## What to build (`owns`)

- **`shared/jobsResults.ts`** (beside `JOB_SEARCH_QUERY_WORDS`/`stripJobSearchWord`): add a reviewed `placeOnlyJobQuery(query, place)` reading — when the query is only job-search words (`JOB_SEARCH_QUERY_WORDS`) plus a place, in either order ("jobs in <place>", "jobs <place>", "<place> jobs", "<place> openings", "<place> vacancies", "<place> careers", "<place> roles", "<place> hiring"), return `{ place, remote: place === "remote" }`; keep "jobs" alone, a role word plus a place ("engineer in bengaluru"), and a company name plus a job word ("stripe careers") unchanged.
- **`server/jobExplorerStore.ts`** and **`server/jobExplorerRoutes.ts`**: in `results()`, when the inline-place split leaves only job-search words (or the leading-place form matches), search with `q` empty and the location filter set to the place (or `workMode=remote` for remote), returning the place's jobs and total (Bengaluru 908, India 2984, London 1589, New York 3423, United States 15848, Remote 4713) with an additive `splitPlaceOnly: true` flag and `splitLocation` (no `splitQuery`); keep `splitQuery`/`splitLocation` for role and inline-place queries unchanged.
- **`server/search.ts`** and **`shared/search.ts`**: in `runUniversalSearch`, when the query is only job-search words plus a place, read the place's jobs with no title words (the same catalog read as the remote work-mode path, `rankedSearchPage` with a place-only read), return `kind: "job-title"`, `total` = the place's count, the jobs there, `locationResult: { location: <place>, state: "matched" }` (no `query`), and additive `splitPlaceOnly: true`; keep the plain `q` search, the D-441 ranking for role queries and every non-text answer unchanged.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: treat `splitPlaceOnly` as clearing the query box and applying the Location filter (or Work mode Remote) once, with the URL `?location=Bengaluru` (or `?workMode=remote`), guarded against re-render loops; keep the existing `splitQuery`/`splitLocation` handling unchanged.
- **`client/src/pages/explore/universalSearch.ts`** and **`UniversalSearchResults.tsx`**: when `splitPlaceOnly` is true, `rankedQuery` is empty, the page lists the place's jobs, the alert offer is hidden (no nonsense "jobs" alert), and the "See all jobs" link goes to `/jobs?location=<place>` (or `/jobs?workMode=remote`); keep the D-759/D-783 `rankedQuery` handling unchanged.
- **Red-first tests**: `shared/jobsResults.test.ts` (place-only detection for both orders and job-search words, "jobs" alone null, "engineer in bengaluru" null, "stripe careers" null), `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (`q=jobs in bengaluru` answers `total` 908 with `splitPlaceOnly` and `splitLocation` "bengaluru", `q=bengaluru jobs` 908, `q=jobs in india` 2984, `q=jobs in london` 1589, `q=jobs in new york` 3423, `q=jobs in usa` 15848, `q=jobs in remote` 4713 with `splitWorkMode: "remote"`, `q=openings in bengaluru` 908, `q=vacancies in london` 1589, `q=careers in india` 2984, `q=roles in remote` 4713, `q=jobs` stays 0, `q=engineer in bengaluru` stays 333, `q=stripe careers` stays company-first), `server/search.test.ts` (`q=jobs in bengaluru` answers `total` 908 with `locationResult.location` "bengaluru" and `splitPlaceOnly`, `q=bengaluru jobs` 908, `q=jobs in india` 2984, `q=jobs in remote` 4713, `q=new york jobs` 3423, `q=jobs` stays 0, `q=engineer in bengaluru` unchanged), `client/src/pages/jobs/JobsResultsPage.test.tsx` (clears the box and applies the place once, no loop), `client/src/pages/explore/universalSearch.test.tsx` (`splitPlaceOnly` hides the alert and links `/jobs?location=...`); keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `shared/jobsResults.ts`, `shared/search.ts`, `server/search.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/pages/explore/universalSearch.ts` with the open `JOBS-remote-in-place` (D-793), `SEARCH-remote-jobs-query` (D-777), `SEARCH-employment-type-query` (D-789), `JOBS-inline-place-query` (D-770) and `SEARCH-company-title-query` rows; whoever lands second merges current `main` and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "jobs in Bengaluru", "Bengaluru jobs", "jobs in India", "jobs in London", "jobs in New York", "jobs in USA", "jobs in remote", "openings in Bengaluru", "vacancies in London", "careers in India" or "roles in remote" gets the real jobs in that place (908, 2984, 1589, 3423, 15848, 4713) instead of 0, with the Location filter (or Work mode Remote) shown and the query box cleared.
- **Truth:** the results are exactly the jobs the Location box (or Work mode filter) returns for that place; no invented count or job.
- **Role and company queries unchanged:** "engineer in bengaluru" (333), "stripe careers" (company-first), "engineer jobs" (D-783), "remote jobs" (D-777), "part time" (D-789), "jobs" alone (0) and the Location box suggestions keep their answers.
- **Failure stays honest:** an unavailable catalog keeps its existing state; no new query, provider, dependency, table, key or paid service.
- **Reversible:** a query normalization and additive response flag with no data or schema change.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx`; affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` answers `total` 908 with `splitPlaceOnly: true` and `splitLocation: "bengaluru"`; `?q=bengaluru%20jobs&...` answers 908; `?q=jobs%20in%20india&...` 2984; `?q=jobs%20in%20london&...` 1589; `?q=jobs%20in%20new%20york&...` 3423; `?q=jobs%20in%20usa&...` 15848; `?q=jobs%20in%20remote&...` 4713 with `splitWorkMode: "remote"`; `GET /api/search?q=jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` answers `total` 908 with `locationResult.location` "bengaluru" and `splitPlaceOnly: true`; `/jobs?q=jobs%20in%20bengaluru` lists the Bengaluru jobs and `/explore?q=jobs%20in%20bengaluru` shows the real count.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (web/API `922309ef6`): `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` (total 0, splitQuery "jobs", splitLocation "bengaluru"), `?location=Bengaluru&offset=0` (total 908), `?q=jobs%20in%20india...` (0, splitLocation "india"), `?location=India&offset=0` (2984), `?q=jobs%20in%20london...` (0, splitLocation "london"), `?location=London&offset=0` (1589), `?q=jobs%20in%20new%20york...` (0, splitLocation "new york"), `?location=New%20York&offset=0` (3423), `?q=jobs%20in%20usa...` (0, splitLocation "usa"), `?location=United%20States&offset=0` (15848), `?q=jobs%20in%20remote...` (0, splitLocation "remote"), `?workMode=remote&offset=0` (4713), `?q=bengaluru%20jobs...` (0), `?q=india%20jobs...` (0), `?q=london%20jobs...` (0), `?q=openings%20in%20bengaluru...` (0), `?q=vacancies%20in%20london...` (0), `?q=careers%20in%20india...` (0), `?q=roles%20in%20remote...` (0); `GET https://skipwait.me/api/search?q=jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` (total 0, locationResult {location: "bengaluru", state: "none", query: "jobs"}), `?q=bengaluru%20jobs...` (0), `?q=jobs%20in%20india...` (0), `?q=jobs%20in%20london...` (0), `?q=jobs%20in%20new%20york...` (0), `?q=jobs%20in%20usa...` (0), `?q=jobs%20in%20remote...` (0), `?q=openings%20in%20bengaluru...` (8, first "Future Openings - Business Development Representative"), `?q=careers%20in%20india...` (20, kind company-name), `?q=roles%20in%20remote...` (4, first "Solutions Architect ... New Roles"), `?q=new%20york%20jobs...` (3963, locationResult {location: "york", state: "matched", query: "new"}); rendered `/jobs?q=jobs%20in%20bengaluru` and `/jobs?q=bengaluru%20jobs` ("No jobs match this search.").
- `server/locationSearch.ts:73,76-95`; `server/jobExplorerStore.ts:660-710`; `server/search.ts:131-145,184-205,660-780`; `shared/jobTitleTerms.ts:446-454`; `shared/jobsResults.ts:175-205,316`; `shared/search.ts:117`; `client/src/pages/jobs/JobsResultsPage.tsx:85-100`; `client/src/pages/explore/universalSearch.ts:162`; `client/src/pages/explore/UniversalSearchResults.tsx:81-128`.
- D-783, D-770, D-777, D-789, D-793, D-765, D-771, D-759, D-441, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-jobs-in-place-query: done — 9bd2853d0 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 099c — 2026-12-20 — branch agent/queue/search-jobs-in-place-query — place-only job queries ("jobs in Bengaluru", "Bengaluru jobs", "openings in Bengaluru", "jobs in remote") answer that place's jobs through `/api/jobs/results`, `/api/search` and the `/jobs` and search page UI with `splitPlaceOnly`; red-first pins in six test files pass (726 affected tests), typecheck/build/quick gates green; live readback pending after deploy.
