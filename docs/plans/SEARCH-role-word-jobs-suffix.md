# SEARCH-role-word-jobs-suffix: "sales jobs", "data jobs", "hr jobs", "finance jobs", "legal jobs" and "intern jobs" answer 0 jobs because a prefix or substring company match blocks the job-search-word strip (D-852)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-word-jobs-suffix` / Tier 2 |
| Lane / branch | `search-role-word-jobs-suffix` / `agent/queue/search-role-word-jobs-suffix` |
| Checked | main `22e0c47bd`, D-852 |

## Why

Live 20 Dec 2026 (API `f3d46a346`, web `aa70aba2f`), signed out, no location given:

| Query | `/api/search` | `/api/jobs/results` | Same word alone on `/api/jobs/results` |
|---|---|---|---|
| `sales jobs` | `kind: "job-title"`, `jobs: []`, `companies: []` | `total: 0`, `jobs: []`, no `splitQuery` | `sales` → `total: 2453` |
| `data jobs` | `kind: "job-title"`, `jobs: []` | `total: 0` | `data` → `total: 1252` |
| `hr jobs` | `kind: "job-title"`, `jobs: []` | `total: 0` | `hr` → `total: 6488` |
| `finance jobs` | `kind: "job-title"`, `jobs: []` | `total: 0` | `finance` → `total: 549` |
| `legal jobs` | `kind: "job-title"`, `jobs: []` | `total: 0` | `legal` → `total: 261` |
| `intern jobs` | `kind: "job-title"`, `jobs: []` | `total: 0` | `intern` → `total: 837` |

The same words with `roles`, `openings`, `positions` or `vacancies` answer 0 too (`sales roles`,
`sales openings`, `sales positions`, `sales vacancies`); `sales job`, `sales careers`, `sales work`
and `sales hiring` answer 1 stray title that happens to contain both words. Multi-word role
queries work (`marketing jobs` 20, `engineer jobs` 20, `sales manager jobs` 20, `sales engineer
jobs` 20), so the gap is the single-word role plus a job-search word.

Cause — the D-783 strip is blocked by a company prefix or substring match:

- `server/search.ts:975-999`: after the whole query matches nothing, the D-783 block strips the
  job-search word only when `matchedFor(kept).length === 0` (`:978`). `matchedFor` is
  `searchCompanies` (`server/companySearch.ts:25-42`), whose `rank` returns 0 for a name prefix, 1
  for an alias contains and 2 for a name contains. `matchedFor("sales")` returns Salesloft and
  SalesPatriot (prefix); `data` returns Databricks, Datadog, Datafold, Dataiku, Dataleap (prefix);
  `legal` returns Legalist (prefix); `intern` returns IBM, ASM International, PWR PACK
  INTERNATIONAL B.V. (contains); `hr` returns Anthrogen, Anthropic, OneChronos (contains);
  `finance` returns SoFi (alias contains). So the strip is skipped and `searchText` stays
  `"sales jobs"`, which matches no title.
- `server/jobExplorerStore.ts:808-815`: the same strip is skipped when
  `namesListedCompany(listed, kept)` is true (`:814`); `namesListedCompany` (`:469-477`) returns
  true when `name.startsWith(normalized) || name.includes(normalized)` or an alias includes it —
  the same prefix/contains matches above.

The D-783 packet says "A word that is part of a company's own name is never stripped." A prefix
match like `sales` → `Salesloft` or a substring match like `hr` → `Anthropic` is not the company's
own name; the guard was meant to keep exact company queries such as `stripe careers` and
`google jobs` company-first, and it is too broad.

## What to build (`owns`)

1. **`server/search.ts`**: in the D-783 strip block (`:975-999`), replace
   `matchedFor(kept).length === 0` with a check that the kept words do not exactly name a listed
   company — an exact normalized name or alias match (for example
   `searchCompanies(snapshot.companies, kept).some(c => normalizeCompanyName(c.name) === normalizeCompanyName(kept) || (COMPANY_NAME_ALIASES[c.slug] ?? []).some(a => normalizeCompanyName(a) === normalizeCompanyName(kept)))`),
   not any prefix/contains match. `sales jobs` then strips to `sales` and answers the sales jobs
   with `splitQuery: "sales"`; `stripe careers` and `google jobs` stay company-first (the D-765
   company strip runs before this block and the exact-name guard still holds); `Remote roles` and
   `remote jobs` stay unchanged; `exact=1` still skips the strip.
2. **`server/jobExplorerStore.ts`**: in the D-783 strip block (`:808-815`), replace
   `namesListedCompany(listed, kept)` with an exact-name/alias check (a new
   `namesListedCompanyExactly` beside `namesListedCompany` at `:469-477`), so `sales jobs`,
   `data jobs`, `hr jobs`, `finance jobs`, `legal jobs` and `intern jobs` strip to the role word
   and answer the same total as the role word alone; `stripe careers` and `google jobs` stay
   company-first; `exact=1` still skips; the inline-place split (`engineer jobs in india`) still
   composes.
3. **Red-first tests**: `server/search.test.ts` (`sales jobs` answers the sales jobs with total and
   `splitQuery: "sales"`; `data jobs`, `hr jobs`, `finance jobs`, `legal jobs`, `intern jobs`;
   `sales roles`; `stripe careers` stays company; `google jobs` stays company; `Remote roles`
   unchanged; `engineer jobs` unchanged; `sales manager jobs` unchanged; `exact=1` skips);
   `server/jobExplorerStore.test.ts` (the same queries with totals and `splitQuery`, `exact=1`
   skips, `location=India` count, `stripe careers` company-first untouched, filters/sort/facets
   applied to the kept words); `server/jobExplorerRoutes.test.ts` (additive `splitQuery` in the
   strict response); `client/src/pages/jobs/JobsResultsPage.test.tsx` (mirrors `splitQuery` into
   the URL and box once, no loop); `client/src/pages/explore/universalSearch.test.tsx`
   (`rankedQuery` from `splitQuery`; alert and `See all` use it).
4. **Live readback after deploy**: `GET /api/jobs/results?q=sales%20jobs` answers the then-current
   `q=sales` count (2,453 today) and the same top rows with `splitQuery: "sales"`;
   `GET /api/search?q=sales%20jobs&offset=0` answers `kind: "job-title"`, `total` equal to
   `q=sales`, `splitQuery: "sales"`; the same for `data jobs`, `hr jobs`, `finance jobs`,
   `legal jobs` and `intern jobs`; `q=stripe%20careers` and `q=google%20jobs` stay company-first;
   signed out at 1280 and 390 `/jobs?q=sales%20jobs` shows the sales jobs with the box and URL at
   `q=sales`, and `/explore?q=sales%20jobs` lists jobs with the alert saving `sales`.

Owns: `server/search.ts`, `server/search.test.ts`, `server/jobExplorerStore.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
`client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx`,
`docs/plans/SEARCH-role-word-jobs-suffix.md`, `docs/plans/assignments.json`.

Shares `server/search.ts` and `server/jobExplorerStore.ts` with the open
`SEARCH-jobs-word-place-query`, `SEARCH-company-role-typos` and `SEARCH-role-at-company` rows;
whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing a role the way people say it ("sales jobs",
  "data jobs", "hr jobs", "finance jobs", "legal jobs", "intern jobs") finds the role's jobs in the
  one search box and on `/jobs` instead of 0 or a stray title.
- **Trust:** the box and URL show the words actually searched (`sales`), and the alert saves the
  words that answer jobs.
- **No regression:** exact company queries (`stripe careers`, `google jobs`), `Remote roles`,
  multi-word role queries and `exact=1` keep their current answers.

## Status

- Registered by CEO review D-852 (20 Dec 2026): Tier 2, todo, no dependency.
