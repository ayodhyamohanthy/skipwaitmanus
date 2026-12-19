# SEARCH-company-title-query: "openai engineer" and "coinbase engineer" answer 0 jobs in the one search box while /jobs answers 407 and 85

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-title-query` / Tier 2 |
| Lane / branch | `search-company-title-query` / `agent/queue/search-company-title-query` |
| Depends on | none (shares the search files with the todo `SEARCH-*` rows, D-786) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-500, D-783, D-785) |
| Checked | main `6fe811bbc` (live API read 2026-12-20), D-786 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "openai engineer", "coinbase engineer" and
"stripe engineer" are among the most natural ways a seeker types a company and a role in the one
search box (`/explore` and the landing). The universal search answers 0 jobs for the first two and 4
for the third, while `/jobs` answers 407, 85 and 157 for the same words.

Live on 20 Dec 2026 (main `6fe811bbc`, API `d9f819dee`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=openai%20engineer&offset=0` | `kind: "job-title"`, `jobs: []`, `total: 0` |
| `GET https://skipwait.me/api/search?q=coinbase%20engineer&offset=0` | `kind: "job-title"`, `jobs: []`, `total: 0` |
| `GET https://skipwait.me/api/search?q=stripe%20engineer&offset=0` | `kind: "job-title"`, 4 jobs |
| `GET https://skipwait.me/api/search?q=microsoft%20engineer&offset=0` | `kind: "job-title"`, `jobs: []`, `total: 0` |
| `GET https://skipwait.me/api/search?q=google%20engineer&offset=0` | `kind: "job-title"`, 1 job |
| `GET https://skipwait.me/api/search?q=openai&offset=0` | `kind: "company-name"`, 20 jobs, `total` 908 |
| `GET https://skipwait.me/api/search?q=engineer&offset=0` | `kind: "job-title"`, 20 jobs, `total` 11,876 |
| `GET https://skipwait.me/api/search?q=coinbase&offset=0` | `kind: "company-name"`, 20 jobs, `total` 221 |
| `GET https://skipwait.me/api/search?q=stripe&offset=0` | `kind: "company-name"`, 20 jobs, `total` 725 |
| `GET https://skipwait.me/api/jobs/results?q=openai%20engineer&offset=0` | `total` 407 |
| `GET https://skipwait.me/api/jobs/results?q=coinbase%20engineer&offset=0` | `total` 85 |
| `GET https://skipwait.me/api/jobs/results?q=stripe%20engineer&offset=0` | `total` 157 |
| Signed-out `/explore?q=openai%20engineer` (1280) | `No matching companies yet`, no jobs |

Source on main `6fe811bbc`:

- `server/search.ts:1111-1138` — the fulltext branch of `catalogJobQueryParts`: `titleMatch` is
  `MATCH(catalogJobs.title) AGAINST (booleanQuery)` (`:1114,1126`); the company-name fallback is
  `titleTermsSql(query, NULL, companiesTable.name)` (`:1130-1132`), which requires **every** term
  group to match the company name (the plans are ANDed in `titleTermsSql`, `:836-846`). For
  "openai engineer" no company name says "engineer" and no title says "openai", so `companyIds` is
  empty and the query matches nothing.
- `server/search.ts:1140-1164` — the LIKE branch (used when a query holds a word the fulltext index
  drops, e.g. "pm" or "ai") uses `titleTermsSql(query, title, companyName)`, which matches each term
  group against the title **or** the company name, so the same query works there.
- `server/jobTitleFulltext.ts:77-90` — `buildTitleFulltext("openai engineer")` returns
  `mode: "fulltext"` with `booleanQuery` `+openai* +engineer*` (both tokens are indexed), so the
  fulltext branch is taken.
- `server/search.ts:772-773` — `titleSearch = queryHasJobTitleWords(searchText)` is true for
  "openai engineer", so `kind` is `job-title` and the company discovery is skipped.
- `server/jobExplorerStore.ts` — `/api/jobs/results` matches each term group against title or
  company name (`mixedTitleTermsSql` / `predicates`), so it answers 407 / 85 / 157 for the same words.

No open row or pull request covers this: `SEARCH-role-at-company` (D-785) is the connector "at"
("engineer at stripe"); `SEARCH-role-jobs-query` (D-783) is a trailing "jobs"/"roles" word;
`SEARCH-company-careers-query` (D-765) and `JOBS-company-careers-query` (D-771) are "careers"/"jobs"
after a company; `SEARCH-remote-prefix-query` (D-772) is a leading "remote"; `JOBS-inline-place-query`
(D-770) is a trailing place; `SEARCH-company-typos` (D-498) is a misspelled company name;
`SEARCH-tech-skill-queries` (D-775) is technical skill tokens.

## What to build (`owns`)

- **`server/search.ts`**: in the fulltext branch of `catalogJobQueryParts` (`:1111-1138`), let a term
  group be satisfied by the company name while the remaining groups match the title — the same
  reading the LIKE branch already uses (`titleTermsSql(query, title, companyName)`). Concretely: for
  each term group that matches a listed company's name (whole word), add a match
  `inArray(catalogJobs.companyId, idsForThatGroup) AND title matches the other groups`; keep
  `titleMatch` (the fulltext MATCH), keep the existing all-terms-in-company-name branch, keep the
  location branch when the query has no job-title word, and keep the LIKE branch unchanged. The query
  must stay bounded (company ids are read from the small directory table; no full-table REGEXP scan).
- **`server/search.test.ts`**: red-first tests for the live queries above — "openai engineer" returns
  the OpenAI engineer jobs (the same count as `/api/jobs/results`), "coinbase engineer" 85, "stripe
  engineer" 157, "microsoft engineer" and "google engineer" their jobs; unchanged: "openai"
  (company-name, 908), "engineer" (job-title, 11,876), "stripe" (company-name, 725), "engineer at
  stripe" (D-785), "engineer jobs" (D-783), "remote data analyst" (D-772), "engineer in bengaluru"
  (D-770), "stripe careers" (D-765), "C++ developer" (D-775), "stirpe" (D-498), a query with no
  company name, and the ranking order (company-named jobs first).
- **`docs/plans/SEARCH-company-title-query.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "openai engineer" or "coinbase engineer" in the one search box (`/explore` or
  the landing) sees the company's matching jobs, the same as `/jobs` shows for the same words.
- **Truth:** the company and jobs come from the catalog; no company or job is invented; a query with
  no company name is unchanged.
- **First page and other inputs unchanged:** a company-only query ("openai"), a title-only query
  ("engineer"), every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** one term-group reading in the existing fulltext branch; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts`; affected search and job-explorer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=openai%20engineer&offset=0` answers the
  OpenAI engineer jobs (the then-current count, 407 on 20 Dec 2026), `?q=coinbase%20engineer` 85 and
  `?q=stripe%20engineer` 157; `/explore?q=openai%20engineer` shows them; `q=openai` and `q=engineer`
  are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/search?q=openai%20engineer&offset=0` (0),
  `?q=coinbase%20engineer` (0), `?q=stripe%20engineer` (4), `?q=microsoft%20engineer` (0),
  `?q=google%20engineer` (1), `?q=openai` (908), `?q=engineer` (11,876), `?q=coinbase` (221),
  `?q=stripe` (725); `GET https://skipwait.me/api/jobs/results?q=openai%20engineer` (407),
  `?q=coinbase%20engineer` (85), `?q=stripe%20engineer` (157); signed-out `/explore?q=openai%20engineer`
  (1280) renders `No matching companies yet`.
- `server/search.ts:836-846,1111-1138,1140-1164,772-773`; `server/jobTitleFulltext.ts:77-90`;
  `server/jobExplorerStore.ts` (`mixedTitleTermsSql`, `predicates`).
- D-503, D-500, D-783, D-785, D-765, D-771, D-770, D-772, D-498, D-775, D-153, D-437, D-434, D-200,
  D-085.

## Status

- SEARCH-company-title-query: done — 643e353f9 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 55f2 — 2026-12-20 — branch agent/queue/search-company-title-query. The full-text branch of `catalogJobQueryParts` now adds a bounded mixed term-group match (`mixedCompanyTermGroups` / `mixedCompanyTermMatchSql`): one term group matches a listed company's name as whole words while the other groups of that reading match the title through the LIKE branch's own `titleTermsSql` patterns; company ids are read from the directory table (limit 200) and matched with `companyId IN (...)`, so no REGEXP scan runs over `catalogJobs`. `titleMatch`, the all-company branch, the location branch and the LIKE branch are unchanged. Red-first tests in `server/search.test.ts` (6 new tests; 200 pass) plus real MySQL 8 verification of `openai engineer`, `coinbase engineer`, `stripe engineer`, `microsoft engineer`, `google engineer`, `stripe frontend engineer`, `openai` and `software engineer` on seeded fixtures; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest 25,878 passed / 70 skipped with 7 known/unrelated macOS-path and parallel-load flakes (all pass alone except the 3 script tests that fail on `main` too). Live readback pending the merge and deploys.
