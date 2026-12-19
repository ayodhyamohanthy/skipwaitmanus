# SEARCH-remote-jobs-query: "remote jobs" and "remote roles" answer 0 jobs while 4,708 remote jobs exist

| Field | Value |
|---|---|
| Task / tier | `SEARCH-remote-jobs-query` / Tier 2 |
| Lane / branch | `search-remote-jobs-query` / `agent/queue/search-remote-jobs-query` |
| Depends on | none (shares `server/search.ts` with the done D-765/D-772 rows and `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `shared/jobsResults.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` with the todo `JOBS-inline-place-query`, `JOBS-company-careers-query`, `SEARCH-remote-prefix-query` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-441, D-514, D-758, D-765, D-770, D-771, D-772) |
| Checked | main `c4fc4ce79` (live API read 2026-12-20), D-777 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "remote jobs" and "remote roles" are among the
most common job-search phrases. Live on 20 Dec 2026 (main `c4fc4ce79`, API `65f91bf0f`):

| Read | Answer |
|---|---|
| `GET /api/search?q=remote%20jobs&offset=0` | `kind: "job-title"`, `jobs: []`, `total: 0` |
| `GET /api/search?q=remote%20roles&offset=0` | `total: 0` |
| `GET /api/jobs/results?q=remote%20jobs` | `total` 0 |
| `GET /api/jobs/results?q=remote%20roles` | `total` 0 |
| `GET /api/jobs/results?workMode=remote` | `total` 4708 |
| `GET /api/search?q=remote` | `kind: "company-name"`, 20 jobs (the company Remote) |
| `GET /api/search?q=remote%20work&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=remote%20work` | `total` 1 |
| `GET /api/search?q=work%20from%20home&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=work%20from%20home` | `total` 3 |

Cause: `splitLeadingRemote` (D-772) returns null when the remaining words are only a job-search word
("remote jobs" → rest empty), so the query stays a title search; `rankJobTitleWithSynonyms` and
`titleSearchPredicate` require "remote" and "jobs" to match the title or company name, so 0 jobs. The
`/jobs` page has the `workMode=remote` filter (4,708 jobs) and the `/explore` "Remote roles" preset
opens `/jobs?workMode=remote` (D-758), but typing "remote jobs" or "remote roles" in either search box
answers 0.

Source on main `c4fc4ce79`:

- `shared/jobsResults.ts` — `splitLeadingRemote` returns null when the remaining words are empty
  (`remote jobs`, `remote roles`); `splitLeadingRemoteQuery` only splits when a role word remains.
- `server/search.ts` — the text branch searches the query as typed; `rankJobTitleWithSynonyms`
  requires every term to match the title or the company name.
- `server/jobExplorerStore.ts:152-164,197-221` — `titleSearchPredicate`/`predicates` match every word
  of `q` against title, snippet, company and locations; `workMode` is a separate filter (`:213`).
- `client/src/pages/Explore.tsx:391,592` — the one search box;
  `client/src/pages/jobs/JobsResultsFilters.tsx:237` — the Work mode filter;
  `client/src/pages/jobs/JobsResultsPage.tsx` — the page.

No open row or pull request covers this: `SEARCH-remote-prefix-query` (D-772, done) covers
"remote <role>" but leaves "remote jobs"/"remote roles" unchanged; `JOBS-inline-place-query` (D-770),
`JOBS-company-careers-query` (D-771) and `SEARCH-company-careers-query` (D-765) cover other phrases.

## What to build (`owns`)

- **`shared/jobsResults.ts`**: extend the leading-remote reading so a query that is only `remote` plus
  a job-search word (`jobs`, `roles`, `openings`, `careers`, `hiring`, `vacancies`, `positions`) — or
  `remote work` — is the Remote work mode with no title words: `splitLeadingRemote` returns
  `{ query: "", location: <typed remote> }` for those (or a separate `isRemoteJobsQuery` helper), and
  `splitLeadingRemoteQuery` returns `{ query: { ...rest, q: "", workMode: "remote" }, splitWorkMode:
  "remote" }` with `splitQuery` omitted when the remaining words are empty. `remote` alone stays the
  company Remote (whole-query match first); `Remote roles` (D-758) stays unchanged on `/explore` (the
  preset opens `/jobs?workMode=remote`).
- **`server/jobExplorerStore.ts` / `server/jobExplorerRoutes.ts`**: `q=remote jobs` / `q=remote roles`
  / `q=remote work` with no explicit work mode or place (a connection default, `locDefault=1`, does
  not count) answers the remote jobs list (`workMode=remote`, empty title search) with
  `splitWorkMode: "remote"` and no `splitQuery`; an explicit work mode or place the seeker chose wins.
- **`server/search.ts`**: `q=remote jobs` / `q=remote roles` / `q=remote work` answers the remote jobs
  list (the same jobs as `/api/jobs/results?workMode=remote`, newest first) with `kind: "job-title"`
  and `locationResult: { location: <typed remote>, state: "matched" }` (no `query` when no words
  remain). The search's job read needs a remote work-mode read: add an optional `workMode` to the
  search job read (`searchCatalogJobRows`/`searchCatalogJobPage`/`rankedSearchJobs`) that filters
  `catalogJobs.workMode = 'remote'` and lists newest first with no title predicate.
- **`client/src/pages/Explore.tsx` / `client/src/pages/explore/universalSearch.ts`**: no new UI; the
  answer's `locationResult` shows "Matching jobs in Remote" and the jobs list; the "See all jobs" link
  goes to `/jobs?workMode=remote`.
- **`client/src/pages/jobs/JobsResultsPage.tsx` / `jobsResultsClient.ts`**: when the response carries
  `splitWorkMode: "remote"` with no `splitQuery`, set the query box empty, the Work mode filter Remote
  and the URL `/jobs?workMode=remote`.
- **Red-first tests**: `shared/jobsResults.test.ts` (`remote jobs`, `remote roles`, `remote work`,
  `remote` alone, `Remote roles` unchanged); `server/search.test.ts` (the remote jobs list, `remote`
  alone stays the company Remote, explicit location wins); `server/jobExplorerStore.test.ts` /
  `server/jobExplorerRoutes.test.ts` (`q=remote jobs` → `workMode=remote`, `splitWorkMode`, no
  `splitQuery`); `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/explore.test.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx` (the remote
  jobs list and URL).
- **Live readback**: after deploy, `GET /api/search?q=remote%20jobs&offset=0` answers the remote jobs
  (same as `/api/jobs/results?workMode=remote`); `GET /api/jobs/results?q=remote%20jobs` answers
  `total` 4708; `/explore?q=remote+jobs` and `/jobs?q=remote+jobs` at 390 and 1280 show the remote jobs
  and the Remote filter.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text
change.

Owns: `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `server/search.ts`, `server/search.test.ts`,
`server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`,
`server/jobExplorerRoutes.test.ts`, `client/src/pages/Explore.tsx`,
`client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`,
`client/src/pages/explore.test.tsx`, `client/src/pages/jobs/JobsResultsPage.tsx`,
`client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/jobs/jobsResultsClient.ts`,
`design/goal-ui/captures/search-remote-jobs-query/`, `docs/plans/SEARCH-remote-jobs-query.md`,
`docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person typing "remote jobs" or "remote roles"** gets the remote jobs list, the same as
  `/jobs?workMode=remote` or the "Remote roles" preset.
- **Truth:** the jobs come from the catalog; the remote filter is the existing `workMode=remote` filter;
  no job is invented; "remote" alone stays the company Remote.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one query normalization in the search and jobs stores; no schema or switch.

## Acceptance

- `GET /api/search?q=remote%20jobs&offset=0` answers the remote jobs (the same as
  `/api/jobs/results?workMode=remote`); `GET /api/jobs/results?q=remote%20jobs` answers `total` 4708;
  `/explore?q=remote+jobs` and `/jobs?q=remote+jobs` at 390 and 1280 show the remote jobs and the
  Remote filter.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy or
  legal-text change.

## Sources

- Live reads 20 Dec 2026 on main `c4fc4ce79`, API `65f91bf0f`; `shared/jobsResults.ts`;
  `server/search.ts`; `server/jobExplorerStore.ts:152-164,197-221`; `client/src/pages/Explore.tsx:391,592`;
  `client/src/pages/jobs/JobsResultsFilters.tsx:237`; `client/src/pages/jobs/JobsResultsPage.tsx`;
  D-503, D-441, D-514, D-758, D-765, D-770, D-771, D-772, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-777 under D-200; docs-only carrier.
- SEARCH-remote-jobs-query: done — db857224b — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 2831 — 2026-12-20 — branch agent/queue/search-remote-jobs-query. `isRemoteJobsQuery`/`splitLeadingRemoteQuery` (D-777) read "remote jobs", "remote roles", "remote work" and the other bare remote-job phrases as the Remote work mode with no title words: `/api/jobs/results` answers `splitWorkMode: "remote"` with no `splitQuery`, counts/facets/pages over the existing `workMode=remote` filter, explicit work mode or place wins, `locDefault=1` still lets remote win; `/api/search` answers `kind: "job-title"` with the newest remote jobs, `locationResult: { location: "remote", state: "matched" }` (no `query`), `total`/`nextOffset` and `locationMatch`; Explore shows "Matching jobs in remote" with See all jobs → `/jobs?workMode=remote`; `/jobs` clears the words, sets Work mode Remote and URL `/jobs?workMode=remote`. Tests: 661/661 focused across 8 files; full local suite 25,763 passed/59 skipped/8 failed (3 known macOS script tests + 5 concurrent flakes passing 57/57 in isolation); `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; captures `design/goal-ui/captures/search-remote-jobs-query/` (4/4 scenarios, 0 overflow). Live readback of `/api/search?q=remote%20jobs`, `/api/jobs/results?q=remote%20jobs`, `/explore?q=remote+jobs` and `/jobs?q=remote+jobs` at 1280/390 follows the deploy.
