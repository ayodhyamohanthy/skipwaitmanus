# SEARCH-company-role-typos: a misspelled company name plus role words ("stirpe engineer", "googel engineer", "amazn manager") answers 0 jobs on /jobs and /explore

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-role-typos` / Tier 2 |
| Lane / branch | `search-company-role-typos` / `agent/queue/search-company-role-typos` |
| Depends on | none (shares `server/companySearch.ts`, `server/jobExplorerStore.ts`, `server/search.ts`, `shared/jobsResults.ts` and the `/jobs`/`/explore` pages with the open `JOBS-company-typo-query`, `SEARCH-*` and `COPY-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-498, D-503, D-773, D-786, D-790) |
| Checked | main `ff9a492fd` (live API `4834fab27`, web `6c6d5c739`, 20 Dec 2026), D-835 |

## Why

D-498 (`SEARCH-company-typos`) forgives a clear company-name typo in the one search box and D-773
(`JOBS-company-typo-query`, todo) adds the same for a bare company name on `/jobs`. Both run only when
the query names no job title, so the most natural way to search — a company name with a typo plus a
role — is still a dead end: "stirpe engineer" answers 0 jobs while "stripe engineer" answers 157.

Live reads, 20 Dec 2026 (main `ff9a492fd`, API `4834fab27`, web `6c6d5c739`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=stirpe%20engineer&offset=0` | `total` 0, no `correctedQuery` |
| `GET /api/jobs/results?q=stripe%20engineer&offset=0` | `total` 157, first "Staff Software Engineer, Transactional Databases" |
| `GET /api/jobs/results?q=stirpe%20software%20engineer&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=stripe%20software%20engineer&offset=0` | `total` 50 |
| `GET /api/jobs/results?q=googel%20engineer&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=google%20engineer&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=googel%20manager&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=google%20manager&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=amazn%20manager&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=amazon%20manager&offset=0` | `total` 4 |
| `GET /api/jobs/results?q=microsft%20manager&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=microsoft%20manager&offset=0` | `total` 2 |
| `GET /api/jobs/results?q=stirpe&offset=0` | `total` 725, `correctedQuery: "Stripe"` (D-773 works for a bare company name) |
| `GET /api/search?q=stirpe%20engineer&offset=0&typos=1` | `kind: "job-title"`, `total` 0, `didYouMean: []` |
| `GET /api/search?q=stripe%20engineer&offset=0&typos=1` | `total` 157 |
| `GET /api/search?q=stirpe&typos=1` | `correctedQuery: "Stripe"` (D-498) |
| `/jobs?q=stirpe%20engineer` | `0 jobs match this search.` and `No jobs match this search.` |
| `/explore?q=stirpe%20engineer` | `No matching companies yet` |

Source on main `ff9a492fd`:

- `server/jobExplorerStore.ts:477-500` — `correctedCompanyName`; `:799-800` — the correction runs only
  when `!queryHasJobTitleWords(query.q)`, so "stirpe engineer" is never a typo candidate.
- `server/search.ts:1014-1017` — the typo pre-read runs only when `!queryHasJobTitleWords(searchText)`.
- `server/companySearch.ts:103-140` — `searchCompaniesForgiving` matches the whole query, not the
  company words of a mixed query.
- `server/jobExplorerStore.ts:116-141` — `companyNameSearchSql` and `mixedTitleTermsSql` already read a
  mixed query's company words (the non-title words, with the D-790 connector "at" stripped).
- `shared/jobTitleTerms.ts:558-561` — `queryHasJobTitleWords`.

No open row or pull request covers the mixed query: `JOBS-company-typo-query` (D-773, todo) is a bare
misspelled company name on `/jobs` and keeps a query with a job title unchanged; `SEARCH-company-typos`
(D-498, done) is the bare company name on `/explore`; `SEARCH-company-title-query` (D-786) is
company+role without a typo; `SEARCH-role-at-company` (D-790) is the connector "at".

## What to build (`owns`)

- **`server/companySearch.ts`**: add a helper that reads a mixed query's company words (the non-title
  words, using the same `queryHasJobTitleWords`/`tokenizeJobTitleWords` reading as
  `companyNameSearchSql`, with the D-790 connector "at" stripped) and, when the literal search finds no
  jobs and the query names no listed company, tries `searchCompaniesForgiving` on the company words;
  when it returns a clear `correctedQuery` naming a listed company, return the corrected company name
  plus the role words (e.g. "stirpe engineer" → "Stripe engineer", "stirpe software engineer" →
  "Stripe software engineer", "googel engineer" → "Google engineer", "amazn manager" → "Amazon
  manager", "microsft manager" → "Microsoft manager"). A query that already names a listed company, a
  query with no role words (the D-773/D-498 bare-company path stays), a query with no clear correction
  and every existing fixture stay unchanged.
- **`server/jobExplorerStore.ts`**: when the literal search returns 0 jobs and the query has role words
  and names no listed company, try the mixed-query typo helper; when it corrects, re-run the search
  with the corrected words and return the additive `correctedQuery` (the corrected words, e.g. "Stripe
  engineer") on the response; `exact=1` skips the correction and searches the typed words exactly.
- **`server/search.ts`**: the one search box uses the same helper, so `GET /api/search?q=stirpe%20engineer&typos=1`
  answers the Stripe engineer jobs with `correctedQuery: "Stripe engineer"` and the `/explore` page
  shows the existing "Showing results for **Stripe engineer**. Search instead for “stirpe engineer”"
  line; `exact=1` (the "Search instead" link) searches the typed words exactly.
- **`shared/jobsResults.ts`**: keep the existing optional `correctedQuery` field (strict, absent when no
  correction); no new field.
- **`client/src/pages/jobs/JobsResultsPage.tsx`** and **`client/src/pages/explore/universalSearch.ts`**:
  show the existing correction line for the mixed-query `correctedQuery` and keep the "Search instead"
  link re-asking with `exact=1`; the server-rendered `/jobs` HTML shows the corrected count and list
  from the same API answer; keep every existing case unchanged.
- **Tests (red first):** `server/companySearch.test.ts` (the mixed-query helper: `stirpe engineer` →
  `Stripe engineer`, `googel engineer` → `Google engineer`, `amazn manager` → `Amazon manager`,
  `microsft manager` → `Microsoft manager`, a query that names a listed company or has no role words
  unchanged); `server/jobExplorerStore.test.ts` and `server/search.test.ts` (`stirpe engineer` → the
  Stripe engineer jobs with `correctedQuery`, `stirpe software engineer` → 50, `googel engineer` → 1,
  `amazn manager` → 4, `microsft manager` → 2; a query that already matches jobs or names a company is
  unchanged; `exact=1` returns the literal 0); `shared/jobsResults.test.ts` (strict schema accepts and
  refuses `correctedQuery`); `client/src/pages/jobs/JobsResultsPage.test.tsx` (the correction line and
  the "Search instead" link for the mixed query); `client/src/pages/explore/universalSearch.test.tsx`
  (the correction line for the mixed query). Keep every existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "stirpe engineer", "googel engineer" or "amazn manager" on `/jobs` or `/explore`
  gets the company's matching jobs with the honest "Showing results for **Stripe engineer**. Search
  instead for “stirpe engineer”" line, the same as typing the company name correctly.
- **Truth:** the correction comes from the listed-company typo index (D-498) and the catalog; no company
  or job is invented; a query that already matches jobs or names a listed company is unchanged.
- **First page and other inputs unchanged:** a bare misspelled company name keeps the D-773/D-498
  correction, a query with no role words or no clear correction is unchanged, `exact=1` searches the
  typed words exactly, and every filter, sort, page and facet stays as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** one existing typo index and the existing correction line; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/companySearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `shared/jobsResults.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected search and job-explorer suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required
  CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=stirpe%20engineer&offset=0` answers the
  then-current Stripe engineer count (157 on 20 Dec 2026) with `correctedQuery: "Stripe engineer"`;
  `?q=stirpe%20software%20engineer` 50, `?q=googel%20engineer` 1, `?q=amazn%20manager` 4,
  `?q=microsft%20manager` 2; `GET /api/search?q=stirpe%20engineer&typos=1` answers the Stripe engineer
  jobs with `correctedQuery`; `/jobs?q=stirpe%20engineer` and `/explore?q=stirpe%20engineer` show the
  correction line and the jobs; `q=stripe%20engineer` and a query with no typo are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `ff9a492fd`, API `4834fab27`, web `6c6d5c739`):
  `GET /api/jobs/results?q=stirpe%20engineer&offset=0` (0), `?q=stripe%20engineer&offset=0` (157),
  `?q=stirpe%20software%20engineer` (0), `?q=stripe%20software%20engineer` (50),
  `?q=googel%20engineer` (0), `?q=google%20engineer` (1), `?q=googel%20manager` (0),
  `?q=google%20manager` (1), `?q=amazn%20manager` (0), `?q=amazon%20manager` (4),
  `?q=microsft%20manager` (0), `?q=microsoft%20manager` (2), `?q=stirpe` (725, `correctedQuery:
  "Stripe"`); `GET /api/search?q=stirpe%20engineer&offset=0&typos=1` (0, `didYouMean: []`),
  `?q=stripe%20engineer&offset=0&typos=1` (157), `?q=stirpe&typos=1` (`correctedQuery: "Stripe"`);
  `/jobs?q=stirpe%20engineer` (`0 jobs match this search.`), `/explore?q=stirpe%20engineer` (`No
  matching companies yet`).
- `server/jobExplorerStore.ts:116-141,477-500,799-800`; `server/search.ts:1014-1017`;
  `server/companySearch.ts:103-140`; `shared/jobTitleTerms.ts:558-561`.
- D-498, D-503, D-773, D-786, D-790, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-company-role-typos: in progress — Kimi k3.1 pro · 8972 — 2026-12-20 — branch agent/queue/search-company-role-typos — `mixedQueryWords`/`correctedMixedCompanyQuery` in `server/companySearch.ts` wired into `/api/jobs/results`, `/api/search` and `/jobs`/`/explore` with red-first tests in the six named suites; unverified: post-deploy live read.
