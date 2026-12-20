# SEARCH-remote-work-query: "remote work data analyst" answers 0 jobs and "remote work engineer" 3 (vs 10 and 1,413) because "work" stays in the title search

| Field | Value |
|---|---|
| Task / tier | `SEARCH-remote-work-query` / Tier 2 |
| Lane / branch | `search-remote-work-query` / `agent/queue/search-remote-work-query` |
| Depends on | none (shares `shared/jobsResults.ts`, `server/jobExplorerStore.ts`, `server/search.ts` and the `/jobs` and `/explore` clients with open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-796, D-811, D-783, D-770) |
| Checked | main `af7d8104d` (live API read 2026-12-20, API `68af2fde3`), D-830 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "remote work" is an everyday way to say the Remote
work mode: "remote work" alone answers 4,709 remote jobs, "remote engineer" 1,413 and "remote data
analyst" 10. Adding the word "work" before a role ("remote work engineer", "remote work data analyst") or
the job word "jobs" ("remote work jobs") breaks the reading, because only the bare two-word phrase "remote
work" is recognised and the leading-"remote" reader strips only one word from its prefix list (which has
no "work"):

| Read (live 20 Dec 2026, API `68af2fde3`) | Answer |
|---|---|
| `GET /api/jobs/results?q=remote%20work%20engineer&offset=0` | `total` 3, `splitQuery: "work engineer"`, `splitWorkMode: "remote"` |
| `GET /api/jobs/results?q=remote%20work%20data%20analyst&offset=0` | `total` 0, `splitQuery: "work data analyst"`, `splitWorkMode: "remote"` |
| `GET /api/jobs/results?q=remote%20work%20software%20engineer&offset=0` | `total` 2, `splitQuery: "work software engineer"`, `splitWorkMode: "remote"` |
| `GET /api/jobs/results?q=remote%20work%20jobs&offset=0` | `total` 23, `splitQuery: "work jobs"`, `splitWorkMode: "remote"` |
| `GET /api/jobs/results?q=work%20remote%20engineer&offset=0` | `total` 0, no split |
| `GET /api/jobs/results?q=remote%20work&offset=0` | `total` 4709 (works) |
| `GET /api/jobs/results?q=remote%20engineer&offset=0` | `total` 1413 (control) |
| `GET /api/jobs/results?q=remote%20data%20analyst&offset=0` | `total` 10 (control) |
| `GET /api/jobs/results?q=remote%20software%20engineer&offset=0` | `total` 475 (control) |
| `GET /api/jobs/results?q=remote%20jobs&offset=0` | `total` 4709 (control) |
| `GET /api/jobs/results?workMode=remote&q=engineer&offset=0` | `total` 1413 (control) |
| `GET /api/jobs/results?workMode=remote&q=data%20analyst&offset=0` | `total` 10 (control) |
| `GET /api/search?q=remote%20work%20engineer&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 39, `locationResult: {"location":"remote","state":"matched","query":"work engineer"}` |
| `GET /api/search?q=remote%20work%20data%20analyst&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 0, `locationResult: {"location":"remote","state":"none","query":"work data analyst"}` |
| `GET /api/search?q=remote%20work%20software%20engineer&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 13, `locationResult: {"location":"remote","state":"matched","query":"work software engineer"}` |
| `GET /api/search?q=remote%20work%20jobs&locationDetails=1&offset=0` | `kind: "company-name"`, `total` 206, companies Workato / Workhuman / Cato Networks, jobs "Workforce Management – Real Time Analyst" and "Workday Finance Specialist", `locationResult: {"location":"remote","state":"matched","query":"work"}` |
| `GET /api/search?q=remote%20data%20analyst&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 103, `locationResult: {"location":"remote","state":"matched","query":"data analyst"}` (control) |
| `GET /api/search?q=remote%20jobs&locationDetails=1&offset=0` | `total` 4709, `locationResult: {"location":"remote","state":"matched"}` (control) |
| `GET /api/locations?q=remote%20work%20jobs` | `suggestions: []` ("remote work" alone suggests Remote) |

Source on main `af7d8104d`:

- `shared/jobsResults.ts:143` — `REMOTE_PREFIX_WORDS` lists `jobs, roles, openings, careers, hiring,
  vacancies, positions` but not `work`; `:146` `REMOTE_JOBS_WORDS` adds `work` only for the bare two-token
  phrase; `:149-171` `readRemoteWorkPhrase` knows only "work from home", "work from anywhere" and "wfh".
- `shared/jobsResults.ts:237-246` — `isRemoteJobsQuery` returns a place only for the 2-token
  "remote <word>" or a phrase with no remaining words, so "remote work jobs" is not a bare Remote query.
- `shared/jobsResults.ts:255-265` — `splitLeadingRemote` strips only one `REMOTE_PREFIX_WORDS` word, so
  "remote work engineer" returns `query: "work engineer"`, which `splitLeadingRemoteQuery` (`:371-425`) sets
  as the title search with `workMode: "remote"`.
- `server/jobExplorerStore.ts:674` — `/jobs` uses `splitLeadingRemoteQuery`; the D-783 job-search word strip
  then turns "remote work jobs" into "work".
- `server/search.ts:800,812,933` — `/api/search` uses `isRemoteJobsQuery` and `splitLeadingRemote`, then
  `stripJobSearchWord`, so "remote work jobs" searches "work" as a company name and "remote work data
  analyst" searches "work data analyst".
- `server/locationSearch.ts:164` — the typeahead suggests Remote for `isRemoteJobsQuery(query)`, so "remote
  work jobs" gets no suggestion while "work from home jobs" does.
- `client/src/pages/jobs/JobsResultsPage.tsx:86-110` and `client/src/pages/explore/universalSearch.ts:172`
  already apply `splitQuery`/`splitWorkMode`/`locationResult` from the answer; once the shared helpers
  return the right split, no page change is expected.

No open row or pull request covers it: `SEARCH-remote-prefix-query` (D-772) is a leading "remote" with the
rest as title words; `SEARCH-remote-jobs-query` (D-777) is the bare "remote jobs"/"remote work";
`SEARCH-work-from-home-query` (D-796) is "work from home"/"wfh"/"work from anywhere";
`SEARCH-work-mode-phrases` (D-811) is hybrid/onsite; `SEARCH-remote-in-place-query` (D-813) and
`JOBS-remote-in-place` (D-798) are remote plus a place.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - treat a leading "remote work" (and "work remote") followed by role words as the Remote work mode with
    those role words as the title search: "remote work engineer" → `q: "engineer"`, `workMode: "remote"`;
    "remote work data analyst" → `q: "data analyst"`; "remote work software engineer" → `q: "software
    engineer"`; "work remote engineer" → the same;
  - treat a bare "remote work" plus a job-search word ("remote work jobs", "remote work roles") as the
    Remote work mode with no title words (`splitWorkMode: "remote"`, no `splitQuery`), like "remote jobs"
    (D-777) and "work from home jobs" (D-796);
  - keep an explicit `workMode` or place the seeker chose winning (a `locDefault=1` connection default does
    not count, D-514); keep "remote work" alone (4,709), "remote", "remote engineer", "remote data
    analyst", "remote jobs", "remote roles", "work from home", "wfh", "work from anywhere" and the D-798
    place form unchanged;
  - the D-798 place reading follows the work-mode prefix: "remote work in india" and "remote work jobs in
    india" are the Remote work mode in India.
- **`server/jobExplorerStore.ts`**, **`server/search.ts`**: use the shared helper (no second phrase list), so
  `/api/jobs/results` and `/api/search` answer the role-word forms with the role words searched in the
  Remote work mode and the bare "remote work jobs" form as the Remote work mode list (4,709; no company
  matches for "Workato"/"Workday"); the `splitQuery`/`splitWorkMode`/`locationResult` shapes stay as today's
  remote split.
- **`server/locationSearch.ts`**: the typeahead suggests Remote for "remote work jobs" and "work remote
  jobs" through the same shared helper (no new suggestion kind).
- **Tests (red first):** `shared/jobsResults.test.ts` (`splitLeadingRemoteQuery`/`isRemoteJobsQuery`/
  `splitLeadingRemote` for "remote work engineer", "remote work data analyst", "remote work software
  engineer", "remote work jobs", "remote work roles", "work remote engineer", "remote work in india",
  explicit workMode/location winning, and the unchanged controls); `server/jobExplorerStore.test.ts` and
  `server/search.test.ts` (the live queries above, strict responses); `server/locationSearch.test.ts`
  ("remote work jobs" suggests Remote); `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx` (the split applied to the Work mode filter, query box
  and URL; keep every existing fixture unchanged).

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "remote work engineer", "remote work data analyst", "remote work software
  engineer", "work remote engineer" or "remote work jobs" in `/jobs` or the one search box gets the Remote
  work mode list (4,709 remote jobs) or the role's remote jobs, the same as choosing Remote and typing the
  role.
- **Truth:** the Remote work mode and the role words are the catalog's own filter and title match; no job is
  invented and no company named "Work" is matched for a remote-work phrase.
- **First page and other inputs unchanged:** a query with no remote-work phrase, "remote work" alone,
  "remote data analyst", "remote jobs", "remote roles", "work from home", "wfh", an explicit work mode or
  place, a company or job-title query, and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the split is a pure query
  rewrite.
- **No new cost or risk:** reuses the existing Remote work-mode reads and shared helper; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `server/locationSearch.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected job-explorer, search and `/jobs` suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=remote%20work%20data%20analyst` answers the
  then-current remote data analyst count (10 on 20 Dec 2026) with `splitQuery: "data analyst"` and
  `splitWorkMode: "remote"`; `?q=remote%20work%20engineer` the then-current remote engineer count (1,413);
  `?q=remote%20work%20jobs` the then-current remote count (4,709) with no `splitQuery`;
  `GET https://skipwait.me/api/search?q=remote%20work%20data%20analyst` answers `locationResult` with
  `location: "remote"` and `query: "data analyst"`; `/jobs?q=remote%20work%20engineer` shows the Work mode
  filter Remote and the query box `engineer`; `q=remote%20work`, `q=remote%20data%20analyst`, `q=remote%20jobs`
  and `q=work%20from%20home` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `68af2fde3`): `/api/jobs/results?q=remote%20work%20engineer` (3),
  `?q=remote%20work%20data%20analyst` (0), `?q=remote%20work%20software%20engineer` (2),
  `?q=remote%20work%20jobs` (23), `?q=work%20remote%20engineer` (0), `?q=remote%20work` (4709),
  `?q=remote%20engineer` (1413), `?q=remote%20data%20analyst` (10), `?q=remote%20software%20engineer` (475),
  `?q=remote%20jobs` (4709), `?workMode=remote&q=engineer` (1413), `?workMode=remote&q=data%20analyst` (10);
  `/api/search?q=remote%20work%20engineer` (39, query "work engineer"), `?q=remote%20work%20data%20analyst`
  (0), `?q=remote%20work%20software%20engineer` (13), `?q=remote%20work%20jobs` (company-name, 206, query
  "work"), `?q=remote%20data%20analyst` (103, query "data analyst"), `?q=remote%20jobs` (4709);
  `/api/locations?q=remote%20work%20jobs` (no suggestions).
- `shared/jobsResults.ts:143-171,237-265,371-425`; `server/jobExplorerStore.ts:674`; `server/search.ts:800,812,933`;
  `server/locationSearch.ts:164`; `client/src/pages/jobs/JobsResultsPage.tsx:86-110`;
  `client/src/pages/explore/universalSearch.ts:172`.
- D-503, D-772, D-777, D-796, D-811, D-783, D-770, D-514, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-remote-work-query: done — 451aca741 — new-provider-18/deepseekv4.1-flash-1214 · bb18 — 2026-12-20 — branch agent/queue/search-remote-work-query — shared `splitRemoteWorkPrefix` reads a leading "remote work"/"work remote" as the Remote work mode: "remote work engineer" -> q "engineer" (splitQuery "engineer", splitWorkMode "remote"), "remote work data analyst" -> "data analyst", "remote work software engineer" -> "software engineer", "work remote engineer" -> "engineer"; "remote work jobs"/"remote work roles"/"work remote jobs" -> bare Remote (no splitQuery); "remote work in india"/"remote work jobs in india"/"work remote in india" -> Remote in India; `isRemoteJobsQuery`/`isBareRemotePhrase`/`splitLeadingRemote` updated, `/api/search` `remoteInPlaceQuery` reads the "work remote" prefix, the typeahead suggests Remote through the same helper; red-first tests in shared/jobsResults.test.ts, server/jobExplorerStore.test.ts, server/search.test.ts, server/locationSearch.test.ts, client/src/pages/jobs/JobsResultsPage.test.tsx, client/src/pages/explore/universalSearch.test.tsx; focused 1143/1143 pass; pnpm check, token audit, migration lint, deploy triggers and build pass; full vitest 26,605 passed with 7 unrelated flakes (4 known macOS script tests + 3 parallel-load server tests passing alone); required CI and live readback pending.
