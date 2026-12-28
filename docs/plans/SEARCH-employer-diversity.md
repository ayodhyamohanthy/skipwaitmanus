# SEARCH-employer-diversity: one employer fills a title search's page

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · L1.** [D-1270](../decisions/D-1270.md) · `agent/queue/search-employer-diversity` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker in India types the most common search, "software engineer", into the landing box. The `/explore` results page shows 46 Cisco jobs in a row before a single other employer, and `/api/search`'s first 20 answers are all Cisco. It reads like a single-employer feed, not a job search, while 33 other employers with matching roles sit on later pages. The outcome the search was built to give (`docs/plans/P0-search-followups.md:8`, "exact titles first, several companies") is not met.

## Evidence (25 Dec 2026, main `601324e6e`, live web and API `106c9c04778a0868060539a795d0da6ec95fa9d5`)

Public reads, `loc=India` (the country default an India visitor gets), 25 Dec 2026:

- **The request `/explore?q=software+engineer` makes** is `GET /api/jobs/results?q=software+engineer&loc=India&sort=relevant&offset=0` (observed in the browser at 390×844; `client/src/pages/explore/SearchJobsPaged.tsx:83`, `client/src/pages/explore/universalSearch.ts:43`). It returns 50 jobs: **46 Cisco**, then Cloudflare, TransPerfect, Graviton Research Capital and one more — 5 employers. Offset 50: 31 Cisco of 50. Offset 100: 19 Cisco. The first 250 rows carry 113 Cisco.
- **`/api/search?q=software+engineer&loc=India&offset=0`**: 20 jobs, **20 Cisco** (1 employer); `total` 4,259, `locationTotal` 388. The plain read (no `offset`) returns the same 20.
- Same day, other title queries are mixed: "data analyst" 11 employers of 20, "product manager" 15, "frontend developer" 10, "devops engineer" 12. The defect appears when one employer holds a large batch of exact-title matches: "software engineer" has 108+ Cisco exact titles in the catalogue.
- **The newest sort is not dominated**: `GET /api/jobs/results?q=software+engineer&loc=India&offset=0` (no `sort=relevant`, what `/jobs` shows) returns 50 jobs from 14 employers (21 Cisco).

Code read on main:

- `server/jobExplorerStore.ts:193` `pageOrderBy`: `sort=relevant` (from `:200`) orders SQL by `(LOWER(j.title) = ?) DESC` (exact title), prefix, contains, phrase, MATCH score, then newest — with no per-employer cap or interleave.
- `server/search.ts:132` `searchCatalogJobs` sorts by `rankJobTitle` (rank 0 = normalized title equals the query, `shared/jobTitleTerms.ts:520`), then `publishedAt` DESC, id DESC and slices. `searchRankSql` (`:1790`), `readCatalogJobRows` (`:2054`) and `readCatalogJobPage` (`:2060`) encode the same order in SQL for the bounded candidate read and the paged reads.
- `docs/plans/P0-search-followups.md:8` states the expected result for "software engineer": "exact titles first, several companies". `server/search.ts:1861-1865` records that ordering the bounded read fixed "software engineer answered with one company's jobs" before; the concentration returns through exact-title-first ordering with no diversity rule.

**No row or open pull request covers it:** the board (1,562 rows) and 97 open pull requests checked 25 Dec 2026 show no per-employer cap, interleave or result-diversity row. `JOBS-filters-company-sort`, `P0-search-company-jobs`, `JOBS-newest-first`, `SEARCH-company-first-jobs`, `SEARCH-universal` and `PERF-explore-one-search` cover other search behaviour.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`** — the `sort=relevant` ordering (`pageOrderBy`) and the read that feeds it: spread results across employers so one employer holds at most **20% of a page** (`SEARCH_EMPLOYER_PAGE_CAP`: 10 of 50, 4 of 20 in `/api/search`). Exact-title matches stay first in kind and inside each employer's own order; another employer's best match comes before any employer's overflow.
- **`server/search.ts`** — the same rule for `searchCatalogJobs` and the SQL ranked candidate/page reads (`searchRankSql`, `readCatalogJobRows`, `readCatalogJobPage`), or one shared pure ordering helper used by both. The plain answer and `offset=0` stay identical; `total` and `locationTotal` are unchanged; every matching job remains reachable exactly once across pages; a named company's own jobs and jobs in the chosen location stay first.
- **`server/jobExplorerStore.test.ts`**, **`server/search.test.ts`** — red-first tests: (a) a fixture where one employer owns 20 consecutive exact-title rows on a 20-result page gives page 1 at most 4 of that employer and at least 5 employers, the first row is still the exact-title match, and paging to the end returns every row exactly once; (b) the same for the 50-row relevant order (at most 10 of one employer); (c) a diverse result keeps its order; (d) a named-company search still lists that company's own jobs first; (e) the existing exact/prefix/contains/phrase ordering tests stay green.
- **`docs/plans/SEARCH-employer-diversity.md`**, **`docs/plans/tasks/1475-SEARCH-employer-diversity.json`**, **`docs/plans/assignments.json`** — row state only.

Design notes (recommended, not prescriptive):

- A pure, deterministic ordering helper that interleaves employers (for example round-robin by company: every employer's best ranked job first, then every employer's second best, …) is deterministic and keeps SQL `LIMIT/OFFSET` paging stable. A per-page cap with rank-ordered fill is also acceptable if every job still appears exactly once across pages.
- Keep reads bounded: do not load the whole matching set per request for deep pages; prefer a SQL window/ranking expression or a bounded scan, and record the `/api/search` p95 before and after on the same query (`JOBS-search-scale` §4.4, ≤ 300 ms budget).
- Apply the same cap to `/api/search` (20 per page) and `/api/jobs/results?sort=relevant` (50 per page); `/jobs`'s default newest sort is unchanged.

Not in scope: changing which jobs match, the rank tiers, the location-first or company-first rules, the response schema or any UI copy; no new data source, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-fairness change (D-006/D-040: relevance only, never a paid rank).

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/search.test.ts server/jobExplorerStore.test.ts`, `pnpm build` and the required CI on the exact head pass (D-082).
- Live readback after release: `GET /api/jobs/results?q=software+engineer&loc=India&sort=relevant&offset=0` has at most 10 Cisco jobs of 50 (was 46) and several employers at the top; `GET /api/search?q=software+engineer&loc=India&offset=0` has at most 4 Cisco jobs of 20 (was 20) and at least 5 employers; `total` (4,259) and `locationTotal` (388) are unchanged on the day; paging from offset 0 to the end returns each matching job exactly once; `/explore?q=software+engineer` at 390 and 1280 shows the mixed page.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or match-set change.

## Sources

- Live reads 25 Dec 2026 (web and API `106c9c04778a0868060539a795d0da6ec95fa9d5`): `/api/jobs/results?q=software+engineer&loc=India&sort=relevant&offset=0|50|100|150|200`, `/api/search?q=software+engineer&loc=India&offset=0`, `/api/jobs/results?q=software+engineer&loc=India&offset=0`; browser read of `/explore?q=software+engineer` at 390×844.
- `server/jobExplorerStore.ts:193-211`; `server/search.ts:132-141, 147-225, 1790-1875, 2054-2112`; `shared/jobTitleTerms.ts:520-590`; `docs/plans/P0-search-followups.md:8, 27, 51`.
- D-500, D-503, D-441, D-006, D-040, D-437, D-153, D-434, D-200, D-085.

## Status

- SEARCH-employer-diversity: built on `agent/queue/search-employer-diversity` (`e9a5c2808`, 26 Dec 2026, session `new-provider-18/deepseekv4.1-flash-1214 · 71ba`) — employer round-robin in `server/jobExplorerStore.ts` (`SEARCH_EMPLOYER_PAGE_CAP`, `interleaveEmployers`, relevant page ORDER BY) and `server/search.ts` (`searchCatalogJobs`, candidate/page SQL order, page read returned in order); red-first tests in both suites; `pnpm check`, focused 1322 tests, token audit, migration lint, deploy triggers and `pnpm build` pass; local MySQL 8.0.46 6-employer fixture: `/jobs/results` page 1 of 50 had 6 employers and at most 9 from one (was 50), `/api/search` page 1 of 20 had 6 employers and at most 4 from one, plain == offset=0, paging returned every row once, named-company own jobs first. Unverified: live readback and `/api/search` p95 before/after on production after release.
