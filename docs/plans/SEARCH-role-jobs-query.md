# SEARCH-role-jobs-query: a role plus "jobs" or "roles" finds the role's jobs in the one search box and on /jobs (D-783)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-jobs-query` / Tier 2 |
| Lane / branch | `search-role-jobs-query` / `agent/queue/search-role-jobs-query` |
| Checked | main `83ca3b8e6`, D-783 |

## Why

Live 20 Dec 2026 (web `c4fc4ce79`, API `8accee1ff`, 38,318-job catalog), signed out, no location given:

- `GET https://skipwait.me/api/jobs/results?q=engineer%20jobs&offset=0` answers `total: 0`, `jobs: []` and every facet empty, while `q=engineer` answers `total` 11,869 from the same catalog.
- Same for the most common role phrases: `software engineer jobs` 0 vs `software engineer` 3,643; `data analyst jobs` 0 vs `data analyst` 103; `developer jobs` 0 vs `developer` 11,869; `designer jobs` 0 vs `designer` 821; `nurse jobs` 0 vs `nurse` 132; `marketing jobs` 0 vs `marketing` 919; `sales jobs` 0 vs `sales` 2,450; `engineer roles` 0, `engineer positions` 0, `engineer vacancies` 0.
- With the `/jobs` connection default (D-514): `q=engineer%20jobs&location=India` answers `total` 0 while `q=engineer&location=India` answers 545.
- Singular job-search words fail the same way: `engineer job` answers 20, top `[Job-33126] Senior Mainframe I .Net Developer, Brazil` @CI&T (the word "job" in the posting, not the role); `engineer role` 0; `engineer career` 32; `engineer opening` 1; `engineer position` 1; `engineer careers` only 5.
- `GET https://skipwait.me/api/search?q=engineer%20jobs&offset=0` answers `kind: "job-title"`, `jobs: []`, `total: 0`, `catalogState: "ok"`, `companies: []`, `discovered: []` and no split fields; `q=software%20engineer%20jobs&offset=0` answers `total` 0 while `q=software%20engineer` answers 3,643.
- Live signed-out 1280 and 390: `/jobs?q=engineer%20jobs` renders `0 jobs match this search.` and `No jobs match this search. Try fewer filters, a broader title, or another location.` (showing the India default line). `/explore?q=engineer%20jobs` renders `No matching companies yet` / `Try a wider search.` and the alert offer `Sign in to save “engineer jobs” in India.` — an alert saved on a phrase that answers nothing.
- `q=jobs` alone also answers 0 on both endpoints; this row leaves a query with no remaining role word unchanged (see "What to build" 1).

Cause:

- `shared/jobTitleTerms.ts:81-96,451-454`: `queryHasJobTitleWords("engineer jobs")` is true, so the query is a job-title search.
- `server/jobExplorerStore.ts:155-164,200-224`: `titleSearchPredicate` and `predicates` require every word of `q` to match the title, snippet, company name or locations — `jobs` matches none of them. `results()` (`:598-625`) applies only `splitLeadingRemoteQuery` (D-772) before `readJobResults`; `readJobResults` returns `splitQuery` only for that remote split (`:577`).
- `server/search.ts:445-799`: `runUniversalSearch` applies the inline-place split (D-759/D-441) and leading-remote split (`:639`, D-772), then the company-search-word strip (`:650-680`, D-765) — which is skipped when the query has a job-title word — and reads `searchText` as typed; a job-title match requires every term, so `jobs` filters out every job.
- Three copies of the same job-search words exist, none used for a role query: `shared/jobsResults.ts:137-153` (`REMOTE_PREFIX_WORDS`), `server/companySearch.ts:41` (`COMPANY_SEARCH_WORDS`), `server/locationSearch.ts:61` (`JOB_SEARCH_WORDS`).
- `shared/search.ts:101-138`: the search response has no field for the words a split actually searched except `locationResult.query` (D-759) when a place was split, so the one box reads `rankedQuery` only from `data.locationResult?.query` (`client/src/pages/explore/universalSearch.ts:159`).
- `client/src/pages/jobs/JobsResultsPage.tsx:84-91`: the page applies a server `splitQuery` only when `splitWorkMode === "remote"`; no other split reaches the box or URL.

## What to build (`owns`)

1. **One shared reviewed job-search word list and stripper** in `shared/jobsResults.ts` (beside `splitLeadingRemote`): `JOB_SEARCH_QUERY_WORDS` = `job`, `jobs`, `role`, `roles`, `opening`, `openings`, `position`, `positions`, `vacancy`, `vacancies`, `hiring`, `career`, `careers`, and `stripJobSearchWord(query): { query: string; words: readonly string[] } | null` — trim, require at least two tokens, drop a leading `jobs at` / `careers at` / `jobs for` pair and every whole word from the set; return `null` when no word was removed or no word remains (`jobs`, `careers` alone stay as today). A word that is part of a company's own name is never stripped.
2. **`/api/search` (one search box)** in `server/search.ts`: after the existing inline-place and leading-remote splits and the D-765 company strip, when the whole query names no directory company (`matched.length === 0`) and stripping a job-search word leaves non-empty words that do not name a listed company, search the kept words with the same effective location and carry `splitQuery: <kept words>` in the response. The kept words then pass through the existing inline-place reading, so `engineer jobs in india` → `engineer in india` → `engineer` + India. Add the additive optional `splitQuery` field to `searchResponseSchema` (`shared/search.ts:101-138`) and keep `locationResult.query` as the searched words when a place is split (D-759). The exact typed-words search (`typos=0`, D-773 "Search instead") skips the strip. Company-word queries (`stripe careers`, `google jobs`, `jobs at stripe`, D-765/D-771), `Remote roles` / `remote jobs` / `remote data analyst` (D-758/D-772/D-777), inline places (D-759/D-770), tech skills (D-775), typos (D-773), job links (D-763/D-768) and the whole-query company match stay unchanged.
3. **`/api/jobs/results` and the `/jobs` page**: in `server/jobExplorerStore.ts` `results()` (`:598`), after `splitLeadingRemoteQuery`, apply the same strip to a role query when the whole `q` names no listed company and the kept words do not either (read listed company names the way `correctedCompanyName` at `:421-439` does), skip when `exact === "1"`, and return the kept results with the existing additive `splitQuery` field and no `splitWorkMode` (`shared/jobsResults.ts:256` already accepts it; update its comment to name this split). When the inline-place split (D-770, PR #3712) is present, the kept words go through it. In `client/src/pages/jobs/JobsResultsPage.tsx:84-91`, keep the remote split exactly as today and add the job-word split: a set `splitQuery` without `splitWorkMode` replaces `q` in the filters and URL once (`nav.filter({ ...nav.filters, q: splitQuery }, true, nav.page)` guarded by `nav.filters.q === splitQuery`), so the box shows the role words, pagination and the `SaveSearchAlertButton` use `q=engineer`, and no re-render loops.
4. **The one search box result state**: `client/src/pages/explore/universalSearch.ts:159` sets `rankedQuery: data.splitQuery ?? data.locationResult?.query`. `UniversalSearchResults.tsx:89-127` already uses `rankedQuery` for the paged list, the `See all jobs` link and the alert offer, so `engineer jobs` answers the engineer jobs, links `/jobs?q=engineer` and offers to save `engineer`.
5. **Red-first tests**: `shared/jobsResults.test.ts` (word list, leading `jobs at`/`jobs for`, `jobs` alone stays `null`, kept words, empty/malformed input); `server/search.test.ts` (`engineer jobs` answers the engineer jobs with total and `splitQuery`, `software engineer jobs`, `nurse jobs`, `stripe careers` stays company, `Remote roles` unchanged, `Engineer in Bengaluru` unchanged, `engineer jobs in india`); `server/jobExplorerStore.test.ts` (the same queries, `exact=1` skips, `location=India` count, `stripe careers` company-first untouched, filters/sort/facets applied to the kept words); `server/jobExplorerRoutes.test.ts` (additive `splitQuery` in the strict response); `client/src/pages/jobs/JobsResultsPage.test.tsx` (mirrors `splitQuery` into the URL and box once, no loop; remote split unchanged); `client/src/pages/explore/universalSearch.test.tsx` (`rankedQuery` from `splitQuery`; alert and `See all` use it).
6. **Live readback after deploy**: `GET /api/jobs/results?q=engineer%20jobs` answers the then-current `q=engineer` count (11,869 today) and the same top rows; `GET /api/jobs/results?q=engineer%20jobs&location=India` matches `q=engineer&location=India` (545 today); `GET /api/search?q=engineer%20jobs&offset=0` answers `kind: "job-title"`, `total` equal to `q=engineer`, `splitQuery: "engineer"`; signed out at 1280 and 390 `/jobs?q=engineer%20jobs` shows the engineer jobs with the box and URL at `q=engineer`, and `/explore?q=engineer%20jobs` lists jobs (no `No matching companies yet`) with the alert saving `engineer`.

Owns: `shared/jobsResults.ts`, `shared/jobsResults.test.ts`, `shared/search.ts`, `server/search.ts`, `server/search.test.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.ts`, `server/jobExplorerRoutes.test.ts`, `client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore.test.tsx`, `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `design/goal-ui/captures/search-role-jobs-query/`, `docs/plans/SEARCH-role-jobs-query.md`, `docs/plans/assignments.json`.

Shares `shared/jobsResults.ts`, `server/search.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/pages/explore/universalSearch.ts` with the open `JOBS-inline-place-query`, `JOBS-company-careers-query`, `SEARCH-remote-jobs-query` and `SEARCH-tech-skill-queries` rows; whoever lands second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing a role the way people say it ("engineer jobs", "data analyst jobs", "nurse jobs") finds the role's jobs in the one search box and on `/jobs` instead of 0 or 20 stray "Job-###" titles.
- **Truth:** the kept words answer exactly what the role words alone answer; no invented jobs, counts or urgency; the alert and `See all jobs` link carry the words actually searched.
- **Every state:** loading, zero results (a role with no jobs), error and offline unchanged; location default, filters, sort, paging and facets apply to the kept words.
- **Reversible:** one shared query normalization; nothing stored or sent; reverting removes it.

## Acceptance

- `q=engineer jobs`, `software engineer jobs`, `data analyst jobs`, `nurse jobs`, `developer jobs`, `designer jobs`, `marketing jobs`, `sales jobs` and the singular/role/positions/opening variants answer the role's jobs on `/api/search` and `/api/jobs/results` with the same totals and rows as the role words alone, and carry `splitQuery` with the kept words.
- `jobs` alone, company-word queries (`stripe careers`, `google jobs`, `jobs at stripe`), `Remote roles` / `remote jobs` / `remote data analyst`, inline places, tech skills, typos and job links keep their current answers; `exact=1` skips the strip.
- `/jobs` mirrors `splitQuery` into the box/URL once with no loop; `/explore` results, `See all jobs` link and alert use the kept words.
- Focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, deploy-trigger check and `pnpm build` pass; 1280/390 captures in `design/goal-ui/captures/search-role-jobs-query/` and the live readback are recorded on the row.
- No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Live reads 20 Dec 2026 on web `c4fc4ce79`, API `8accee1ff`: `GET /api/jobs/results?q=engineer%20jobs`, `q=engineer`, `q=software%20engineer%20jobs`, `q=software%20engineer`, `q=data%20analyst%20jobs`, `q=data%20analyst`, `q=developer%20jobs`, `q=developer`, `q=designer%20jobs`, `q=designer`, `q=nurse%20jobs`, `q=nurse`, `q=marketing%20jobs`, `q=marketing`, `q=sales%20jobs`, `q=sales`, `q=engineer%20job`, `q=engineer%20roles`, `q=engineer%20careers`, `q=engineer%20positions`, `q=engineer%20vacancies`, `q=engineer%20jobs&location=India`, `q=engineer&location=India`, `q=jobs`; `GET /api/search?q=engineer%20jobs&offset=0`, `q=software%20engineer%20jobs&offset=0`, `q=jobs&offset=0`; signed-out `/jobs?q=engineer%20jobs` and `/explore?q=engineer%20jobs` at 1280 and 390.
- Code on main `83ca3b8e6`: `shared/jobsResults.ts:137-175,256`; `shared/search.ts:101-138`; `server/search.ts:445-799`; `server/jobExplorerStore.ts:155-225,421-439,443-625`; `server/companySearch.ts:41-64`; `server/locationSearch.ts:59-78`; `client/src/pages/explore/universalSearch.ts:159`; `client/src/pages/explore/UniversalSearchResults.tsx:89-127`; `client/src/pages/jobs/JobsResultsPage.tsx:84-91`.
- Decisions: D-503, D-360, D-441, D-514, D-758, D-759, D-765, D-770, D-771, D-772, D-773, D-775, D-777, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-783 under D-200; docs-only carrier.
- 20 Dec 2026: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 4145 — 2026-12-20 — branch agent/queue/search-role-jobs-query
