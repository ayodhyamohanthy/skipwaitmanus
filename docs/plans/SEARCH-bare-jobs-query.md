# SEARCH-bare-jobs-query: a bare "jobs" or "vacancies" query answers 0 jobs while the catalog has 38,443

| Field | Value |
|---|---|
| Task / tier | `SEARCH-bare-jobs-query` / Tier 2 |
| Lane / branch | `search-bare-jobs-query` / `agent/queue/search-bare-jobs-query` |
| Depends on | none (shares `shared/jobsResults.ts`, `server/jobExplorerStore.ts`, `server/search.ts` and `client/src/pages/jobs/JobsResultsPage.tsx` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-783, D-795, D-772, D-777, D-796, D-811, D-812) |
| Checked | main `a063d1696` (live API `5535f48ba` read 2026-12-20), D-955 |

## Why

A seeker who types the plainest job-search word — "jobs" or "vacancies" — gets nothing, while the catalog
holds 38,443 open jobs. "openings", "positions", "roles" and "hiring" answer only the handful of jobs whose
title happens to contain the word.

Live on 20 Dec 2026 (API `5535f48ba`; main `a063d1696`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=jobs&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=vacancies&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=openings&offset=0` | `total` 8 (title matches) |
| `GET /api/jobs/results?q=positions&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=roles&offset=0` | `total` 4 |
| `GET /api/jobs/results?q=hiring&offset=0` | `total` 12 |
| `GET /api/jobs/results?offset=0` | `total` 38,443 |
| `GET /api/jobs/results?location=India&offset=0` | `total` 2,984 |
| `GET /api/jobs/results?workMode=remote&offset=0` | `total` 4,706 |
| `GET /api/search?q=jobs&offset=0` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=vacancies&offset=0` | `kind: "job-title"`, `total` 0 |
| `GET /api/search?q=openings&offset=0` | `kind: "job-title"`, `total` 8 |
| `GET /jobs?q=jobs` (rendered) | "No jobs match this search." |
| `GET /jobs?q=vacancies` (rendered) | "No jobs match this search." |

Source on main `a063d1696`:

- `shared/jobsResults.ts:300-303` — `JOB_SEARCH_QUERY_WORDS` (`job`, `jobs`, `role`, `roles`, `opening`,
  `openings`, `position`, `positions`, `vacancy`, `vacancies`, `hiring`, `career`, `careers`).
- `shared/jobsResults.ts:332-346` — `stripJobSearchWord` returns null when `tokens.length < 2` or
  `kept.length === 0`, so a bare "jobs" stays a title search (D-783).
- `server/jobExplorerStore.ts:838` — `/api/jobs/results` calls `stripJobSearchWord(query.q)` only; `:822,853`
  `placeOnlyJobQuery` handles a place-only query, not a bare job word.
- `server/search.ts:979` — `/api/search` calls `stripJobSearchWord(searchText)` only.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-109` — the `/jobs` page applies
  `splitQuery`/`splitWorkMode`/`splitLocation`; a bare job word returns no split.

No open row or pull request covers it: `SEARCH-role-jobs-query` (D-783) strips a job-search word beside a role;
`SEARCH-jobs-in-place-query` (D-795) answers a place-only query; `SEARCH-remote-jobs-query` (D-777),
`SEARCH-work-mode-phrases` (D-811) and `SEARCH-employment-type-jobs-query` (D-812) cover remote, work-mode and
employment-type phrases; `SEARCH-company-careers-query` (D-765) and `JOBS-company-careers-query` (D-771) cover a
company plus careers/jobs.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - add a pure helper (e.g. `isBareJobSearchQuery(query)`) that recognises a query made only of job-search words
    (`jobs`, `vacancies`, `openings`, `positions`, `roles`, `hiring`, `careers`, `job`, `role`, `opening`,
    `position`, `vacancy`, `career`) — one word or a short phrase ("jobs", "job openings", "open positions", "job
    vacancies") — and returns the typed words; null for every other query.
  - keep `stripJobSearchWord` unchanged for role queries; a bare job word is not a title search.
- **`server/jobExplorerStore.ts`**: when the query is a bare job-search phrase and no company of that name exists,
  answer the unfiltered jobs list (the same read as an empty `q`, keeping the chosen `location`, `workMode`,
  `employmentType`, `level`, `function`, `posted`, `postedSalary`, `referrer`, `industry`, `company` and `sort`
  filters), with no `splitLocation`; an explicit filter or place the seeker chose still applies; a company whose
  own name is the query ("Jobs" / "Careers") stays whole.
- **`server/search.ts`**: the one search box (`/api/search`) answers the same jobs list for a bare job-search
  phrase (`kind: "job-title"`, the jobs, `total`, `nextOffset` when `offset` is sent), keeping the chosen `loc`
  and `locationDetails`.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: the `/jobs` page shows the jobs list and clears the query
  box/URL to the unfiltered list (or keeps the typed words with the full list) without a dead end; the alert
  offer and paging keep working.
- **Tests (red first):** `shared/jobsResults.test.ts` (bare job words and short phrases recognised; role queries
  unchanged; company names unchanged), `server/jobExplorerStore.test.ts` (`q=jobs` and `q=vacancies` answer the
  unfiltered total; `q=jobs&location=India` keeps India; `q=jobs&workMode=remote` keeps Remote; `q=engineer
  jobs` unchanged), `server/search.test.ts` (the one search box answers the jobs list for `q=jobs`),
  `client/src/pages/jobs/JobsResultsPage.test.tsx` (the page shows the list for `q=jobs`). Keep every existing
  fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "jobs", "vacancies", "openings", "positions", "roles", "hiring" or "job openings" in the
  `/jobs` search box or the one search box gets the open jobs list (38,443; 2,984 in India; 4,706 remote), the
  same as an empty search.
- **Truth:** the results are the catalog's own open jobs; no job is invented and no non-matching job is added.
- **First page and other inputs unchanged:** a role query ("engineer jobs"), a company query ("stripe careers"),
  a place query ("jobs in bengaluru"), a work-mode/employment-type phrase and a company named "Jobs" or
  "Careers" stay as today; every filter, sort, page and facet unchanged.
- **Failure stays honest:** a failed read keeps today's error answer; the bare-word split is a pure query rewrite
  with no provider call.
- **No new cost or risk:** reuses the existing unfiltered jobs read; no new provider, dependency, table, key or
  paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts` and
  `client/src/pages/jobs/JobsResultsPage.test.tsx`; affected search and job-explorer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs&offset=0` answers `total` 38,443 (or the
  current catalog total); `?q=vacancies` the same; `?q=jobs&location=India` 2,984; `?q=jobs&workMode=remote`
  4,706; `GET /api/search?q=jobs&offset=0` answers the jobs; `/jobs?q=jobs` lists the jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 2026-12-20 (API `5535f48ba`): `GET https://skipwait.me/api/jobs/results?q=jobs&offset=0` (0),
  `?q=vacancies&offset=0` (0), `?q=openings&offset=0` (8), `?q=positions&offset=0` (1), `?q=roles&offset=0` (4),
  `?q=hiring&offset=0` (12), `?offset=0` (38,443), `?location=India&offset=0` (2,984),
  `?workMode=remote&offset=0` (4,706); `GET https://skipwait.me/api/search?q=jobs&offset=0` (kind job-title, 0),
  `?q=vacancies&offset=0` (0), `?q=openings&offset=0` (8); rendered `/jobs?q=jobs` and `/jobs?q=vacancies` ("No
  jobs match this search.").
- Main `a063d1696`: `shared/jobsResults.ts:300-303,332-346`; `server/jobExplorerStore.ts:822,838,853`;
  `server/search.ts:979`; `client/src/pages/jobs/JobsResultsPage.tsx:84-109`; D-503, D-783, D-795, D-772, D-777,
  D-796, D-811, D-812, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-bare-jobs-query: done — bfef2d363 — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/search-bare-jobs-query. Added `isBareJobSearchQuery` in `shared/jobsResults.ts` (jobs, vacancies, openings, positions, roles, hiring, careers, job openings, open positions, job vacancies; optional leading open; null otherwise) and `splitBareJobQuery` on the jobs-results and search responses; `server/jobExplorerStore.ts` answers a bare job-search phrase with no listed company of that exact name as the same read as an empty `q` keeping every filter (`splitBareJobQuery: true`; a company named Jobs/Careers stays whole; `exact=1` keeps the typed words); `server/search.ts` answers the unfiltered jobs list as `job-title` keeping `loc`/`locationDetails` and `total`/`nextOffset`; `JobsResultsPage.tsx` clears the query box/URL to the unfiltered list once keeping the page and filters; red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` (1,701 tests pass); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,677 passed with only the 3 known macOS script failures, 2 parallel-env flakes that pass alone (`privateReferralRoutes.requestInboxLink` 16, `seekerAgentDeveloperApps` 33) and the pre-existing `server/deployTipOnly.test.ts` 4 failures on main (workflow lacks the `REQUIRED_CHECKS` script the test expects; unrelated). PR #4213 open; landing held while live release `1bec87b3` has red lights 4 and 7 (D-212).
