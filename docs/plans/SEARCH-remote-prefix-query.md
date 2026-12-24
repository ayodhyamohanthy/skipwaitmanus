# SEARCH-remote-prefix-query: "remote data analyst" in the one search box answers 0 jobs while 10 remote data analyst jobs exist

| Field | Value |
|---|---|
| Task / tier | `SEARCH-remote-prefix-query` / Tier 2 |
| Lane / branch | `search-remote-prefix-query` / `agent/queue/search-remote-prefix-query` |
| Depends on | none (shares `server/search.ts` with the done D-765 row and `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `shared/jobsResults.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` with the todo `JOBS-inline-place-query` and `JOBS-company-careers-query` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-441, D-514, D-758, D-759, D-765, D-770, D-771) |
| Checked | main `3d23f29a9` (live API read 2026-12-20), D-772 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "remote <role>" is one of the most common ways a
seeker searches for a job. The one search box on `/explore` (`/api/search`) treats a leading "remote" as
a required title word instead of the place Remote, so "remote data analyst" answers 0 jobs while 10
remote data analyst jobs exist; "remote software engineer" answers 11 jobs (only titles containing
"Remote") instead of the 475 remote software engineer jobs first. The trailing form "data analyst remote"
already works through `splitTrailingLocation` (D-441), and the place field set to Remote works
(`q=data analyst&loc=Remote` → 20 jobs). The `/jobs` page (`/api/jobs/results`) has the same
leading-remote gap: `q=remote data analyst` answers `total` 0 while `q=data analyst&workMode=remote`
answers `total` 10.

Live on 20 Dec 2026 (main `3d23f29a9`, API `65f91bf0f`):

| Read | Answer |
|---|---|
| `GET /api/search?q=remote%20data%20analyst&offset=0` | `kind: "job-title"`, `jobs: []`, `total: 0`, `nextOffset: null` |
| `GET /api/search?q=data%20analyst&loc=Remote&locationDetails=1` | 20 jobs, `locationResult: { location: "Remote", state: "matched" }` |
| `GET /api/jobs/results?q=data%20analyst&workMode=remote` | `total` 10 |
| `GET /api/search?q=remote%20software%20engineer&offset=0` | `total` 11 (only titles containing "Remote") |
| `GET /api/jobs/results?q=software%20engineer&workMode=remote` | `total` 475 |
| `GET /api/search?q=remote%20jobs%20data%20analyst&offset=0` | `total` 0 |
| `GET /api/search?q=remote%20data%20analyst&loc=India&locationDetails=1&locDefault=1` | 0 jobs, `locationResult: { location: "India", state: "none" }` |
| `GET /api/jobs/results?q=remote%20data%20analyst` | `total` 0 |
| `GET /api/search?q=data%20analyst&offset=0` | `total` 103 |

Source on main `3d23f29a9`:

- `server/search.ts:620-660` — the text branch calls `splitTrailingLocation(query)` (trailing places only)
  and then `matchedFor`/`rankedSearchJobs` with the query as typed; a leading "remote" stays in
  `searchText` and `rankJobTitleWithSynonyms` requires every term to match the title or the company name,
  so "remote" matches only titles/companies containing it.
- `server/locationSearch.ts:64-69` — `splitTrailingLocation` splits only a trailing place; `remote` is a
  valid place (`location === "remote"`).
- `server/jobExplorerStore.ts:152-164,197-221` — `titleSearchPredicate`/`predicates` match every word of
  `q` against title, snippet, company and locations; "remote" matches only rows whose text contains it.
- `server/jobExplorerRoutes.ts:35` — parses `q` as sent; `shared/jobsResults.ts:274` — `workMode` is a
  separate filter.
- `client/src/pages/Explore.tsx:391,592` — the one search box placeholder "Job title, company or job link";
  `client/src/pages/explore/universalSearch.ts:136` — `noMatch` when no company, job or link.
- `client/src/pages/jobs/JobsResultsFilters.tsx:237` — the Work mode filter;
  `client/src/pages/jobs/JobsResultsPage.tsx:54-67` — the D-514 default location.

No open row or pull request covers this: `SEARCH-company-careers-query` (D-765, done) strips a
company-search word for company matching; `JOBS-inline-place-query` (D-770, todo) splits a trailing
inline place on `/jobs`; `JOBS-company-careers-query` (D-771, todo) strips a company-search word on
`/jobs`; none treats a leading "remote" as the place/work mode.

## What to build (`owns`)

- **`server/search.ts`** (text branch): when the query starts with the word `remote` (case-insensitive)
  followed by more words, and the request has no explicit location or the location is only the
  connection default (`locationDefault`, D-514/BUG-2671), treat `remote` as the place and search the
  remaining words with `effectiveLocation = "remote"` — the same answer as the trailing form
  (`data analyst remote`): remote jobs first, then the rest, with
  `locationResult: { location: <typed "remote">, state: "matched"|"none", query: <remaining words> }`
  when `locationDetails=1`. Strip a following job-search word (`jobs`, `roles`, `openings`, `careers`,
  `hiring`, `vacancies`, `positions`, the D-758 list) from the remaining words: "remote jobs data
  analyst" → "data analyst" with location "remote". An explicit location the seeker chose still wins
  (D-463); a company whose own name starts with "Remote" (e.g., the company Remote) still matches whole;
  a query with no leading "remote" is unchanged; "Remote roles" (D-758) stays unchanged. Keep the
  whole-query match first.
- **`server/jobExplorerStore.ts` / `server/jobExplorerRoutes.ts` / `shared/jobsResults.ts`**: when `q`
  starts with `remote` (case-insensitive) followed by more words and the request has no explicit
  `workMode` and no explicit `location`/`loc` (or only the connection default, `locDefault=1`), strip the
  leading `remote` (and a following job-search word) from the title search and apply the remote work-mode
  filter (`workMode=remote`) — the same answer as `q=data analyst&workMode=remote`. Return the split words
  and the remote filter in optional additive response fields (`splitQuery`, `splitWorkMode`; absent when
  no split) so the client shows the Work mode filter and the URL `?q=data+analyst&workMode=remote`; an
  explicit `workMode` or `location` the seeker chose wins; a query with no leading "remote" is unchanged.
- **`client/src/pages/Explore.tsx` / `client/src/pages/explore/universalSearch.ts`**: show the split place
  ("Matching jobs in Remote") and the split words ("See all jobs for “data analyst”") from the existing
  `locationResult` fields; no new UI.
- **`client/src/pages/jobs/JobsResultsPage.tsx` / `client/src/pages/jobs/jobsResultsClient.ts`**: send
  `locDefault=1` when the location is only the connection default (the same marker `/api/search` uses,
  D-514/BUG-2671); when the response carries a split, set the query box to the split words, the Work mode
  filter to Remote and the URL to `?q=data+analyst&workMode=remote`.
- **Red-first tests**: `server/search.test.ts` — `remote data analyst`, `remote software engineer`,
  `remote jobs data analyst`, `remote roles data analyst`, `Remote data analyst` (case), with an explicit
  location (unchanged), a company named "Remote" (whole match), `Remote roles` unchanged, a query with no
  leading remote unchanged; `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
  `shared/jobsResults.test.ts` — the same for `/api/jobs/results`; `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/explore.test.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx` — the split display
  and URL.
- **Live readback**: after deploy, `GET /api/search?q=remote%20data%20analyst&offset=0` answers the remote
  data analyst jobs first with `locationResult.query: "data analyst"`; `GET /api/jobs/results?q=remote%20data%20analyst`
  answers `total` 10; `/explore?q=remote+data+analyst` at 390 and 1280 shows the jobs and "Matching jobs in
  Remote"; `/jobs?q=remote+data+analyst` shows the Work mode filter Remote and 10 jobs.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text
change.

Owns: `server/search.ts`, `server/search.test.ts`, `server/jobExplorerStore.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`, `server/jobExplorerRoutes.test.ts`,
`shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `client/src/pages/Explore.tsx`,
`client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`,
`client/src/pages/explore.test.tsx`, `client/src/pages/jobs/JobsResultsPage.tsx`,
`client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/jobs/jobsResultsClient.ts`,
`docs/plans/SEARCH-remote-prefix-query.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person typing "remote data analyst" or "remote software engineer"** gets the remote jobs first, the
  same as typing "data analyst remote" or setting the place to Remote.
- **Truth:** the jobs come from the catalog; the remote filter is the existing `workMode=remote` filter;
  no job is invented; a query with no leading "remote" is unchanged.
- **Money and privacy:** no price, credit, plan, consent, login or identity change.
- **Reversible:** one query normalization in the text search path and the jobs store; no schema or switch.

## Acceptance

- `GET /api/search?q=remote%20data%20analyst&offset=0` answers the remote data analyst jobs first (the same
  as `q=data%20analyst&loc=Remote`), with `locationResult.query: "data analyst"`;
  `GET /api/jobs/results?q=remote%20data%20analyst` answers `total` 10;
  `/explore?q=remote+data+analyst` and `/jobs?q=remote+data+analyst` at 390 and 1280 show the jobs and the
  Remote filter.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy or
  legal-text change.

## Sources

- Live reads 20 Dec 2026 on main `3d23f29a9`, API `65f91bf0f`; `server/search.ts:620-660`;
  `server/locationSearch.ts:64-69`; `server/jobExplorerStore.ts:152-164,197-221`;
  `server/jobExplorerRoutes.ts:35`; `shared/jobsResults.ts:274`; `client/src/pages/Explore.tsx:391,592`;
  `client/src/pages/explore/universalSearch.ts:136`; `client/src/pages/jobs/JobsResultsFilters.tsx:237`;
  `client/src/pages/jobs/JobsResultsPage.tsx:54-67`; D-503, D-441, D-514, D-758, D-759, D-765, D-770,
  D-771, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-772 under D-200; docs-only carrier.
- 20 Dec 2026: in progress — new-provider-18/deepseekv4.1-flash-1214 · e5f2 — 2026-12-20 — branch agent/queue/search-remote-prefix-query. Owns widened to add `design/goal-ui/captures/search-remote-prefix-query/` (the 1280/390 captures the ruling names); no other runtime change.
