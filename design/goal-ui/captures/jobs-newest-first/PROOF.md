# JOBS-newest-first proof (D-611)

**Session:** ZCode · 7a9f · **Branch:** `agent/queue/jobs-newest-first` · **Date:** Dec 19 2026
**Task:** Job lists default to newest first, keep "Most relevant" as a URL option, show each job's posting age from the board's own date in the visitor's language (none when no board date is stated), keep a named company's own jobs first in search, and document the default in `client/public/llms.txt`.

## What changed

- **`shared/jobsResults.ts`**: added `jobsResultsPostingAge(publishedAt, now, locale)` using `Intl.RelativeTimeFormat` (`numeric: "auto"`, device locale by default): `today` under 24 h, `yesterday`, `N days ago`, `N weeks ago` from 7 days, months from 30 days, years from 365 days; future dates clamp to `today`; null/empty/unparseable dates return `null`. `jobsResultsSortSchema` stays `["newest", "relevant"]`.
- **`client/src/pages/jobs/JobsResultsFacts.tsx`**: `JobsResultsDate` renders `Posted <time>age</time>` for a board date and nothing (`null`) when the board date is absent or unreadable. Both the result row (`JobsResultsList`) and the selected detail (`JobsResultsDetail`) share this component. The old "Posting date unavailable" sentence is gone.
- **`server/jobExplorerStore.ts`**: a query with no job-title vocabulary word (`queryHasJobTitleWords` false) may name a company. `companyNameSearchSql` returns `LOWER(c.name) LIKE 'prefix%'` (or `LOWER(TRIM(c.name)) = 'q'` for queries under 3 characters), added to the `q` predicate and placed first in `pageOrderBy` for both newest (default) and relevant sorts. A mixed company + title query ("Stripe frontend engineer") reads the non-role words against the company name (D-500 term reading) so the company's own matching roles are found and ranked first. Title FULLTEXT/LIKE search for role-only queries, relevance ranking, disjunctive facet queries and the 60 s facet cache are otherwise unchanged.
- **`client/public/llms.txt`**: documents `newest` as the default sort for `/api/jobs/results`, `/jobs` and MCP `search_referrals`, `relevant` as the "Most relevant" option, and the `/jobs` posting-age display with no age when no board date is stated.

## Automated checks (this branch, Dec 19 2026)

| Check | Result |
| --- | --- |
| Red-first focused tests | **6 failed** before implementation: `jobsResultsPostingAge` missing, UI posting-age assertions absent, company ordering/predicate missing |
| `shared/jobsResults.test.ts` | **99/99** passed |
| `server/jobExplorerStore.test.ts` | **62/62** passed |
| `client/src/pages/jobs/JobsResultsPage.test.tsx` | **18/18** passed |
| All jobs suites (`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `client/src/pages/jobs/*`, `shared/jobsResults.test.ts`) | **313/313** passed (10 files) |
| `e2e/jobs-results.e2e.ts` on local MySQL 8.0.46 | **1/1** passed (14.1 s; re-run **1/1** after the mixed-query change, 1.4 min under heavy local load) |
| `node scripts/design-token-audit.mjs` | pass (696 files, 256 approved tokens) |
| `bash scripts/lint-deploy-migrations.sh` | pass |
| `node scripts/check-deploy-triggers.mjs` | pass |
| `pnpm check` / `pnpm build` | pass |
| Full local `pnpm vitest run` | **24,161 passed, 59 skipped**, 5 failures: 3 known macOS process tests (`branchHygiene`, `syncClone`, `syncTidy`) and 2 load-sensitive server files (`groupPlanDelegationRoutes.test.ts`, `server/_core/passkeyLogin.test.ts`) that pass **73/73** alone |
| `node scripts/scope-check.mjs JOBS-newest-first` | clean (all owned paths; full-edit session) |

## Real-server browser proof (1280 and 390)

`design/goal-ui/captures/jobs-newest-first/capture.mjs` ran the built `dist/index.js` server against the real local MySQL `skipwait` database with fictional `.example` fixture companies/jobs and cleaned them up afterwards. No real provider, account, payment or person was reached.

- **API:** `/api/jobs/results` with no `sort` returns board-date descending (null dates last); `?q=<fictional company>` returns the company's four own jobs first (newest order inside) before another company's newer title match; `?q=<company>&sort=relevant` keeps the company's own jobs first; a mixed `?q=<company> Frontend Engineer` finds the named company's own matching role. Evidence in `results.json`.
- **Browser (1280×900 and 390×844):** default `/jobs` shows Sort = **Newest**, `Posted today` / `Posted 2 days ago` rows, and board-date order; company search shows `Posted 2 days ago`, `Posted 3 weeks ago`, and no age at all for the undated job; selecting **Most relevant** writes `sort=relevant` to the URL and keeps the same company-first results. Zero page errors, zero horizontal overflow, **0 axe WCAG 2.2 AA violations** across the four captures.
- **Captures:** `newest-1280.png`, `newest-390.png`, `company-1280.png`, `company-390.png`; machine-readable results in `results.json`.

## Gauge, Human and Agent

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 — default newest order answers "what's fresh?" before typing; each row's `Posted 2 days ago` gives an immediate win; dates come only from the board (or none) with no estimate, and company searches lead with the company's own jobs; fresh top rows and a sort that stays in the shareable URL give a reason to return. Evidence: `client/src/pages/jobs/JobsResultsPage.test.tsx`, `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `e2e/jobs-results.e2e.ts`, captured at both widths in `results.json` and the PNGs.

Human: a seeker opening `/jobs` wants to know which roles are fresh without sorting or guessing and fears stale or invented dates; a seeker searching a company wants that company's own roles first, not roles that merely mention its name. Defaulting to newest lowers effort (Fogg Behavior Model, B = MAP) and relative posting age makes freshness immediate and honest (uncertainty reduction, Hirsh, Mar & Peterson 2012); the "hunt" for genuinely fresh jobs is the real value, never manufactured urgency (Eyal 2014, cited in `docs/PSYCHOLOGY.md`). Dates are the board's own (D-452 (8)); a job with no board date is silently not dated. A seeker would thank us: oldest jobs are not hidden, nothing is called new that the board did not date, and "Most relevant" remains one click away.

Agent: read 2 · act 2 = 4/4 — `llms.txt` documents the public read endpoint and MCP `search_referrals` default (`newest`) and `relevant` option (read 2); `/api/jobs/results` exposes the same sort/filter/query surface and machine-readable `publishedAt`, and the MCP tool description already names `newest` default (act 2); controls (`Sort`, `Job results`, `Details for …`) carry accessible names and the live browser proof uses real roles/labels. No sign-in, private data or new auth path is added.

## Not yet claimed here

- Required CI on the exact PR merge result, protected merge and exact-SHA live verification are recorded in the PR and picker report.
