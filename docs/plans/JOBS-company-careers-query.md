# JOBS-company-careers-query: the /jobs search box answers 0 jobs for "stripe careers" or "google jobs" while "stripe" finds 725

| Field | Value |
|---|---|
| Task / tier | `JOBS-company-careers-query` / Tier 2 |
| Lane / branch | `jobs-company-careers-query` / `agent/queue/jobs-company-careers-query` |
| Depends on | none (shares the job-explorer files with the todo `JOBS-*` rows; reuses the D-765 company-search-word list when it lands, D-771) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-765, D-770) |
| Checked | main `106450a5e` (live API read 2026-12-20), D-771 |

## Why

D-503 (owner): SkipWait is a global job-search engine, and `/jobs` is its full search page. A seeker
types the most common way to look up a company's jobs — the company name plus "careers" or "jobs" — and
`/jobs` answers 0 jobs. D-765 (`SEARCH-company-careers-query`, in progress) fixes the same dead end in
the `/explore` one search box (`/api/search`); `/jobs` uses a different query path
(`server/jobExplorerStore.ts`) and still answers 0.

Live on 20 Dec 2026 (main `106450a5e`, API `65f91bf0f`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=stripe%20careers` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=stripe%20jobs` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=google%20careers` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=amazon%20jobs` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=microsoft%20careers` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=openai%20careers` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=stripe` | `total` 725 |
| `GET https://skipwait.me/api/jobs/results?q=openai` | `total` 909 |
| `GET https://skipwait.me/jobs?q=stripe%20careers` | `0 jobs match this search` and `No jobs match this search.` |

Source on main `106450a5e`:

- `server/jobExplorerStore.ts:111-122` — `companyNameSearchSql` matches the whole trimmed query against
  `c.name` (`LOWER(c.name) LIKE '%stripe careers%'`), so "stripe careers" names no company.
- `server/jobExplorerStore.ts:152-164,197-221` — `titleSearchPredicate` / `predicates` match the whole
  query's words against the title, snippet, company and locations; "careers" matches none, so 0 jobs.
- `server/locationSearch.ts:61` — `JOB_SEARCH_WORDS` (`roles`, `jobs`, `openings`, `careers`, `hiring`,
  `vacancies`, `positions`) exists for the D-758 split guard; `splitTrailingLocation` never strips a
  company-search word for company matching.
- `client/src/pages/jobs/JobsResultsFilters.tsx:249-251` — the search form submits `q: query` as typed;
  `client/src/pages/jobs/JobsResultsPage.tsx:149` — the empty state says `No jobs match this search.`
  with `Try fewer filters, a broader title, or another location.`

No open row or pull request covers this: `SEARCH-company-careers-query` (D-765, in progress) owns
`server/search.ts`, `server/companySearch.ts` and `client/src/pages/Explore.tsx` for `/explore`;
`JOBS-inline-place-query` (D-770, todo) is the inline-place split on `/jobs`; `JOBS-filters-*` and
`JOBS-numbered-pages` are done.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`**:
  - when the whole `q` names no company and no job title, try the query with a company-search word
    removed — a trailing `careers`, `jobs`, `openings`, `hiring`, `vacancies`, `positions` (the same
    `JOB_SEARCH_WORDS` list from D-758/D-765) or a leading `jobs at` / `careers at` — and when the
    remaining words name a company (`companyNameSearchSql`), search those words so the company's own
    jobs lead (`companyFirst`), newest first;
  - keep the whole-query match first; never strip when the whole query already names a company or a job
    title; never strip a word that is part of a company's own name; keep "Remote roles" (D-758), the
    inline-place split (D-770) and every filter, sort, page and facet unchanged;
  - reuse the D-765 helper (`stripCompanySearchWord` in `server/companySearch.ts`) if it has landed;
    otherwise keep the word list local and note it for the merge.
- **`client/src/pages/jobs/JobsResultsPage.tsx`** (only if the empty-state copy needs it): keep the
  honest `No jobs match this search.` line; no new copy for a query that now finds the company.
- **Tests (red first):** `server/jobExplorerStore.test.ts` — `stripe careers`, `stripe jobs`,
  `jobs at stripe`, `careers at stripe`, `google careers`, `amazon jobs` find the company's jobs; a
  company whose own name contains "jobs"/"careers" still matches whole; a title query that happens to
  contain "jobs" (e.g. "jobs") is unchanged; a query with no company match is unchanged;
  `server/jobExplorerRoutes.test.ts` — the route passes the query through and the strict response is
  unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "stripe careers", "stripe jobs" or "google careers" in the `/jobs` search box
  gets that company's open jobs, the same as typing the company name alone.
- **Truth:** the company comes from the catalog's listed companies; no company is invented; a query
  that names no company is unchanged.
- **First page and other inputs unchanged:** a query with no company-search word, a company whose own
  name contains the word, and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** reuses the existing company-name predicate and the D-765 word list; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`; affected
  job-explorer, search and `/jobs` suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=stripe%20careers` answers `total` 725
  (or the then-current Stripe count) with Stripe's jobs first; `/jobs?q=stripe%20careers` shows the
  same count and list; `q=stripe`, `q=software%20engineer` and a query with no company match are
  unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/jobs/results?q=stripe%20careers` (0),
  `?q=stripe%20jobs` (0), `?q=google%20careers` (0), `?q=amazon%20jobs` (0),
  `?q=microsoft%20careers` (0), `?q=openai%20careers` (0), `?q=stripe` (725), `?q=openai` (909);
  `GET https://skipwait.me/jobs?q=stripe%20careers` (0 jobs, `No jobs match this search.`).
- `server/jobExplorerStore.ts:111-122,152-164,197-221`; `server/locationSearch.ts:61`;
  `client/src/pages/jobs/JobsResultsFilters.tsx:249-251`;
  `client/src/pages/jobs/JobsResultsPage.tsx:149`; `docs/plans/SEARCH-company-careers-query.md`.
- D-503, D-765, D-770, D-758, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-company-careers-query: done — 6b0cc5475 — DeepSeek V4.1 Flash 1214 · 1411 — 2026-12-20 — branch agent/queue/jobs-company-careers-query — `server/jobExplorerStore.ts` resolves a company-search word ("stripe careers", "stripe jobs", "jobs at stripe", "careers at stripe", "google careers", "amazon jobs") before the catalog reads: when the whole `q` names no listed company and no job title, `stripCompanySearchWord` (D-765) removes the word and the stripped words are searched when they name a listed company (`companyFirst`, newest first); the whole-query match wins, a word in a company's own name is never stripped, and a query with no company-search word, a job-title query, "Remote roles" (D-758), filters, sort, page and facets are unchanged. Red-first: 16 new store tests failed on the pre-fix source and pass after; focused jobExplorerStore/jobExplorerRoutes 138/138, related search/companySearch/jobsResults/JobsResultsPage 326/326; `pnpm check`, token audit, migration lint, deploy triggers, decision-id check, scope-check (7 owned paths) and `pnpm build` pass; full local vitest 25,569 passed / 59 skipped / 7 failures (3 known macOS script-harness tests + 4 load flakes that pass in isolation). Unverified until deploy: live `GET /api/jobs/results?q=stripe%20careers` answers the then-current Stripe count with Stripe's jobs first and `/jobs?q=stripe%20careers` shows the same count and list.
