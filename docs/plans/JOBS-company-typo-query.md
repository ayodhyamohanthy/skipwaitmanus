# JOBS-company-typo-query: the /jobs search box answers 0 jobs for a misspelled company name ("stirpe", "googel") while /explore corrects it

| Field | Value |
|---|---|
| Task / tier | `JOBS-company-typo-query` / Tier 2 |
| Lane / branch | `jobs-company-typo-query` / `agent/queue/jobs-company-typo-query` |
| Depends on | none (shares the job-explorer files with the todo `JOBS-*` rows; reuses the D-498 helper, D-773) |
| Tracked issue | none (measured live on 20 Dec 2026; D-498, D-503) |
| Checked | main `e83b049ec` (live API read 2026-12-20), D-773 |

## Why

D-498 (`SEARCH-company-typos`) forgives a clear company-name typo in the `/explore` one search box:
`GET /api/search?q=stirpe&typos=1` answers `correctedQuery: "Stripe"`, the Stripe company and its 725
jobs, and `/explore?q=stirpe` shows "Showing results for **Stripe**. Search instead for “stirpe”".
`/jobs` uses a different query path (`server/jobExplorerStore.ts`) with no typo help, so the same
misspelled company name is a dead end on the full job-search page.

Live on 20 Dec 2026 (main `e83b049ec`, API `d0dddbc7e`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=stirpe` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=stripe` | `total` 725 |
| `GET https://skipwait.me/api/jobs/results?q=googel` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=google` | `total` 4 |
| `GET https://skipwait.me/api/jobs/results?q=amazn` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=amazon` | `total` 5 |
| `GET https://skipwait.me/api/jobs/results?q=microsft` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=microsoft` | `total` 7 |
| `GET https://skipwait.me/jobs?q=stirpe` | `0 jobs match this search` and `No jobs match this search.` |
| `GET https://skipwait.me/api/search?q=stirpe&typos=1` | `kind: "company-name"`, `companies: [stripe]`, `correctedQuery: "Stripe"`, 20 jobs, `total` 725 |

Source on main `e83b049ec`:

- `server/jobExplorerStore.ts:111-122` — `companyNameSearchSql` matches the whole trimmed query against
  `c.name` (`LOWER(c.name) LIKE '%stirpe%'`), so "stirpe" names no company.
- `server/jobExplorerStore.ts:152-164,197-221` — `titleSearchPredicate` / `predicates` match the query's
  words against title, snippet, company and locations; "stirpe" matches none, so 0 jobs.
- `server/companySearch.ts:103` — `searchCompaniesForgiving` exists (D-498) and is used only by
  `server/search.ts:720` for `/api/search`.
- `client/src/pages/Explore.tsx:674` and `client/src/pages/explore/SearchCorrection.tsx:32-34` — the
  `/explore` correction line ("Showing results for **Stripe**. Search instead for “stirpe”").
- `client/src/pages/jobs/JobsResultsPage.tsx:149` — the `/jobs` empty state says `No jobs match this
  search.` with no correction; `client/src/pages/jobs/JobsResultsFilters.tsx:249-251` submits `q` as
  typed.

No open row or pull request covers this: `SEARCH-company-typos` (done, D-498) is the `/explore` one
search box; `JOBS-inline-place-query` (D-770, todo), `JOBS-company-careers-query` (D-771, todo) and
`SEARCH-remote-prefix-query` (D-772, todo) are other query normalizations on `/jobs`; no row covers a
misspelled company name on `/jobs`.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`** and **`server/jobExplorerRoutes.ts`**:
  - when `q` names no company and no job title and the literal search returns 0 jobs, try
    `searchCompaniesForgiving` (`server/companySearch.ts:103`) over the listed companies; when it
    returns a clear `correctedQuery` naming a company, search that company's name (the existing
    `companyNameSearchSql` path) and return `correctedQuery` (optional additive field on
    `jobsResultsResponseSchema`, absent when no correction) so the page shows the corrected company's
    jobs;
  - a query that already names a company or a job title, a query with no clear correction, and a
    query with results stay unchanged; the `exact=1` request (the "Search instead" link) skips the
    correction and searches the typed words exactly, like `/api/search`'s `exact=1` (D-498).
- **`shared/jobsResults.ts`**: optional `correctedQuery` on `jobsResultsResponseSchema` (strict,
  absent when no correction).
- **`client/src/pages/jobs/JobsResultsPage.tsx`** and **`jobsResultsClient.ts`**:
  - when the response carries `correctedQuery`, show the same line as `/explore` ("Showing results for
    **<Company>**. Search instead for “<typed>”") above the count, and the "Search instead" link
    re-asks with the typed words and `exact=1` so the correction is never silent;
  - the server-rendered `/jobs` HTML (`shared/jobsListPageHtml.ts`) shows the corrected count and list
    from the same API answer; keep every existing case unchanged.
- **Tests (red first):** `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`
  (`stirpe` → Stripe's jobs with `correctedQuery: "Stripe"`, `googel` → Google, `amazn` → Amazon,
  `microsft` → Microsoft; a query that already matches a company or a title is unchanged; a query with
  no clear correction is unchanged; `exact=1` returns the literal 0); `shared/jobsResults.test.ts`
  (strict schema accepts and refuses `correctedQuery`); `client/src/pages/jobs/JobsResultsPage.test.tsx`
  (the correction line and the "Search instead" link).

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing a misspelled company name in the `/jobs` search box sees the company's jobs
  with a clear "Showing results for <Company>" line and a one-tap "Search instead" undo, the same as
  `/explore`.
- **Truth:** the company comes from the catalog's listed companies; no company is invented; a query
  with no clear correction is unchanged.
- **First page and other inputs unchanged:** a query that names a company or a job title, and every
  filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** reuses the D-498 helper and the `/explore` copy; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
  `shared/jobsResults.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx`; affected
  job-explorer, search and `/jobs` suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=stirpe` answers Stripe's jobs with
  `correctedQuery: "Stripe"`; `/jobs?q=stirpe` shows "Showing results for **Stripe**" and the jobs;
  `q=stripe`, `q=software%20engineer` and a query with no clear correction are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/jobs/results?q=stirpe` (0), `?q=stripe` (725),
  `?q=googel` (0), `?q=google` (4), `?q=amazn` (0), `?q=amazon` (5), `?q=microsft` (0),
  `?q=microsoft` (7); `GET https://skipwait.me/jobs?q=stirpe` (0 jobs, `No jobs match this search.`);
  `GET https://skipwait.me/api/search?q=stirpe&typos=1` (correctedQuery Stripe, 20 jobs, total 725).
- `server/jobExplorerStore.ts:111-122,152-164,197-221`; `server/companySearch.ts:103`;
  `server/search.ts:720`; `client/src/pages/Explore.tsx:674`;
  `client/src/pages/explore/SearchCorrection.tsx:32-34`;
  `client/src/pages/jobs/JobsResultsPage.tsx:149`;
  `client/src/pages/jobs/JobsResultsFilters.tsx:249-251`.
- D-498, D-503, D-770, D-771, D-772, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-company-typo-query: done — a3e01b184 — DeepSeek V4.1 Flash 1214 · 39d5 — 2026-12-20 — branch agent/queue/jobs-company-typo-query. `/api/jobs/results` forgives a clear company-name typo when the literal search finds no jobs and the query names no company or job title: the listed companies are read in the same snapshot and the D-498 typo index (`buildCompanyTypoIndex` + `normalizeCompanyName` + `COMPANY_NAME_ALIASES`) returns `correctedQuery` and the corrected company's jobs; `exact=1` skips the correction; `/jobs` shows the `/explore` correction line and a "Search instead" link that re-asks the typed words with `exact=1`, and a new query clears `exact`. Red-first tests in `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx`; focused 4 files / 256 tests and related 7 files / 100 tests pass; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and scope-check (12 owned paths) pass; full vitest 25,645 passed / 7 failed (3 known macOS script flakes; 4 parallel flakes passing 106/106 alone). Live readback pending the merge and deploys.
- JOBS-company-typo-query: todo — registered by CEO review (D-773), 2026-12-20.
