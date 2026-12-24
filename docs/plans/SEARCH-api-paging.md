# SEARCH-api-paging: the public search API stops at 20 job hits with no total or paging

| Field | Value |
|---|---|
| Task / tier | `SEARCH-api-paging` / Tier 2 |
| Lane / branch | `search-api-paging` / `agent/queue/search-api-paging-repair` |
| Depends on | none (shares the search files with the todo search rows, D-748) |
| Tracked issue | [#3396](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3396) (closed 2026-12-22 for `/explore` UI paging, D-639) |
| Checked | main `ad87dff45` (live API and MCP read 2026-12-19), D-748 |

## Why

One search box takes a job title, a company, a job link or a website (D-394), and `client/public/llms.txt`
hands agents `/api/search?q=` as the public JSON read. That public read answers at most 20 job hits and
stops: it returns no `total`, no `nextOffset`, and any `offset` or `page` parameter is refused with 400.

Live evidence, 19 Dec 2026 (main `ad87dff45`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=engineer` | 200, `kind: "job-title"`, `catalogState: "ok"`, 20 jobs, keys `catalogState, companies, discovered, jobLink, jobs, kind, query` — no `total`, no `nextOffset` |
| `GET https://skipwait.me/api/search?q=software%20engineer` | 200, the same 7 keys, 20 jobs |
| `GET https://skipwait.me/api/search?q=engineer&offset=20` | 400 `{"error":"Invalid search"}` |
| `GET https://skipwait.me/api/search?q=engineer&page=2` | 400 `{"error":"Invalid search"}` |
| `GET https://skipwait.me/api/jobs/results?q=engineer&offset=0` | 200, `total` 11707, 50 jobs, `nextOffset` 50, `facets` |
| `GET https://skipwait.me/api/jobs/results?q=engineer&offset=50` | 200, `total` 11707, 50 jobs, `nextOffset` 100 |
| `POST https://skipwait.me/api/mcp/public` `search_referrals` `{"query":"engineer"}` | 200, 10 jobs, keys `companies, jobs, worldwideCompanies` — no `total` |
| `POST https://skipwait.me/api/mcp/public` `search_referrals` `{"query":"engineer","offset":50}` | `isError: true`, "Send a query of 1 to 200 characters, an optional location of up to 80, and valid job filters." |

Source on main `ad87dff45`:

- `shared/search.ts:25-33` — `searchQuerySchema` is `z.strictObject` with only `q`, `loc`, `locationDetails`,
  `typos` and `exact`; `:20` `SEARCH_JOB_LIMIT = 20`; `:94` `jobs: z.array(searchJobHitSchema).max(SEARCH_JOB_LIMIT)`
  and the response has no `total` or `nextOffset`.
- `server/search.ts:127-128,132,142-143` — `rankedSearchJobs` reads `SEARCH_JOB_LIMIT * 5` = 100 candidates
  and takes 20; `:635` `searchCatalogJobRows` bounds `candidateLimit` to 200; `:346` `runUniversalSearch`
  returns the answer `searchResponseSchema` validates.
- `server/searchRoutes.ts:15,29-30` — `SearchRouteDeps.search` takes no offset and the route parses the strict
  query schema, so an unknown key answers 400 before any read.
- `server/publicMcp.ts:28,47-50,125,148-171` — `JOB_LIMIT = 10`; `searchArgs` is `z.strictObject` with no
  `offset`; the unfiltered `searchView` slices `answer.jobs.slice(0, JOB_LIMIT)` with no `total`; the filtered
  path returns `total` from `/api/jobs/results` but slices its jobs to 10 with no `nextOffset`.
- `shared/jobsResults.ts:11-13,206-210` — the existing paging contract: 50 a page, `offset` 0 to 1,000,000
  (integer or numeric string), `total`, and `nextOffset` non-null only when more matches exist.
- `client/src/pages/explore/universalSearch.ts:35` — the search box parses `/api/search` answers with the
  strict `searchResponseSchema`, so a new response field must stay opt-in for older cached clients.
- `client/public/llms.txt:52,55,66` — the public read list names `/api/search?q=` with no paging; line 55
  documents `offset`, `total` and `nextOffset` only for `/api/jobs/results`; line 66 says the MCP tools give
  the same public answers.
- `client/src/pages/explore/UniversalSearchResults.tsx:86-92` — the search box shows the first 20 and opens
  the `/explore` paged list (D-639) through `/api/jobs/results`.

Issue #3396 (open on 19 Dec) reports the search box's 20-job cap. D-612 and D-639 paged `/jobs` and `/explore`
through `/api/jobs/results`; `/api/search` itself and the public MCP remain first-page-only. No open row or
pull request covers paging on `/api/search`: `SEARCH-universal` (todo) owns `shared/search.ts`,
`server/search.ts` and `server/searchRoutes.ts` for the one-box contract, and no row names `offset`, `total`
or `nextOffset` on search.

## What to build (`owns`)

- **`shared/search.ts`**:
  - keep `searchQuerySchema` strict and add optional `offset` (0 to 1,000,000, integer or numeric string,
    the same bounds and validation as `/api/jobs/results` in `shared/jobsResults.ts:13,125-129`; unknown keys
    such as `page` stay refused);
  - add optional `total` (non-negative integer count) and `nextOffset` (null, or `offset` plus the jobs
    returned when more matches exist and `offset + jobs.length < total`) to `searchResponseSchema`, present
    only when `offset` was sent: `nextOffset` is null on the last page and never skips a job the answer did
    not return;
  - a plain `GET /api/search?q=` answer keeps exactly today's 7 keys, 20 jobs and order, so the search box
    and older strict clients stay unchanged (D-394).
- **`server/search.ts`**:
  - answer the 20 jobs at `offset` in the same ranked order as today: place first (D-441), then relevance
    and newest, and the company's own jobs first when the search names a company (D-500);
  - `total` is the full count of matching open jobs from the existing eligibility and term predicate (a count
    over the same eligible catalog snapshot, never a full row read); candidate reads stay bounded to the page
    needed (no unbounded scan, no new table, host or crawl), and the plain search without `offset` keeps
    today's reads and latency (D-589);
  - keep `catalogState`, `companies`, `discovered`, `jobLink`, `kind`, `query`, `locationResult`, the typo
    fields and the ranking order unchanged.
- **`server/searchRoutes.ts`**:
  - pass the parsed `offset` to `deps.search` as a trailing optional argument (every existing caller and the
    `typos=1` path keep working), keeping the same 400 `Invalid search`, rate limit, `Cache-Control` and error
    answers.
- **`server/publicMcp.ts`**:
  - accept optional `offset` (no default, 0 to 1,000,000) in the strict `searchArgs` and add it to
    `search_referrals`'s input schema and description;
  - the unfiltered path passes `offset` to `deps.search` and returns 10 jobs at that offset with `total` and
    `nextOffset` when `offset` is sent; a plain call stays exactly today's answer (no catalog query, no
    `total`, pinned by `server/publicMcp.test.ts:99-105`);
  - the filtered path passes `offset` to `jobsResultsQuerySchema` and returns `total` and `nextOffset` when
    `offset` is sent, with `nextOffset` = `offset` plus the jobs actually returned when more match (10-job
    steps, never skipping a job the tool did not return), else null.
- **`client/public/llms.txt`**: document `offset`, `total` and `nextOffset` on `/api/search` (20 jobs a
  page) and MCP `search_referrals` (10 jobs a page) beside the existing `/api/jobs/results` paging line;
  keep lines 52, 53, 55 and 66's other wording unchanged.
- **`server/search.test.ts`** (red first): `offset` accepted as integer and numeric string, out-of-range,
  negative, fractional, non-numeric and unknown `page` refused with 400; `offset=0` returns the same 20 jobs
  as the plain answer plus `total` and `nextOffset`; `offset=20` returns the next 20; a short last page has
  `nextOffset: null`; the plain answer has no `total` or `nextOffset`; `total` equals the eligible matches;
  keep every existing case and fixture unchanged.
- **`server/publicMcp.test.ts`** (red first): `offset` accepted on both paths, plain answers keep `total`
  undefined, unfiltered and filtered paging return `total` and `nextOffset` in 10-job steps, invalid values
  refused without a data read; keep every existing case unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `shared/search.ts` and `server/searchRoutes.ts` with the todo
`SEARCH-universal`, `server/search.ts` and `server/search.test.ts` with the todo `SEARCH-universal`,
`P0-title-search`, `JOBS-url-any`, `LOC-typeahead` and `SEARCH-description-words`, and `client/public/llms.txt`
with the todo `LOC-typeahead`, `AUDIT-status-page`, `OPS-seo-summary`, `COMPANY-reply-signal-sandbox-exclusion`
and `AGENT-ACT-job-alerts` and the owner-held `AGENT-PAY-release`; whoever lands second merges current `main`
and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal, matching, ranking order or `/explore`/`/jobs` change.

## 10/10 precheck (D-437)

- **Any agent or person** calling `/api/search?q=` or the public MCP `search_referrals` can reach every
  matching open job: `offset` pages 20 a page (`/api/search`) or 10 a page (MCP), with `total` and
  `nextOffset`, and no job is skipped or repeated between pages while the catalog is unchanged.
- **Truth:** `total` is the real count of matching open jobs and `nextOffset` is null only when no more match;
  no invented job, total or page.
- **First page unchanged:** a plain `GET /api/search?q=` answer is byte-for-byte today's 7 keys, 20 jobs and
  order; the search box, `/explore` and `/jobs` do not change.
- **Failure stays honest:** a failed catalog count or read keeps today's `catalogState: "unavailable"` and
  error answers; an invalid offset is refused with the existing 400.
- **No new cost or risk:** reuses the existing catalog predicate, offset bounds and MCP filters; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts` and `server/publicMcp.test.ts`; affected search, MCP, universal search
  and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=engineer&offset=0` returns `total` 11707,
  `nextOffset` 20 and 20 jobs; `offset=20` returns the next 20 jobs; `offset=11700` returns 7 jobs and
  `nextOffset: null`; the plain call keeps today's 7 keys; `POST /api/mcp/public` `search_referrals` accepts
  `offset` on both paths and returns `total` and `nextOffset`; `client/public/llms.txt` documents the paging.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
  matching, ranking order or `/explore`/`/jobs` change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/search?q=engineer` (20 jobs, 7 keys),
  `GET /api/search?q=software%20engineer` (20 jobs), `GET /api/search?q=engineer&offset=20` and `&page=2`
  (400 `Invalid search`), `GET /api/jobs/results?q=engineer&offset=0` and `offset=50` (total 11707, 50 jobs,
  nextOffset 50 then 100), `POST /api/mcp/public` `search_referrals` with `query` and `offset` (10 jobs;
  isError on `offset`).
- `shared/search.ts:20,25-33,94`; `server/search.ts:123-143,346,623-635`; `server/searchRoutes.ts:15,29-30`;
  `server/publicMcp.ts:28,47-50,125,148-171`; `shared/jobsResults.ts:11-13,206-210`;
  `client/src/pages/explore/universalSearch.ts:35`; `client/src/pages/explore/UniversalSearchResults.tsx:86-92`;
  `client/public/llms.txt:52,55,66`; `server/search.test.ts`; `server/publicMcp.test.ts`; issue #3396.
- D-612, D-639, D-394, D-441, D-500, D-589, D-434, D-200, D-085.

## Status

- SEARCH-api-paging: done — 1c682246d — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch agent/queue/search-api-paging-repair — [PR #5109](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5109). Repaired the plain-vs-offset first-page mismatch: `buildTitleQueryMatch` now orders the bounded candidate read by the same `searchRankSql` rank as the offset page read (`rank IS NULL ASC, rank, publishedAt IS NULL ASC, publishedAt DESC, id DESC`), so plain and `offset=0` are the same ordered first page and a caller continuing from plain to `offset=20` never misses or repeats a job. Red-first `server/search.test.ts` test failed before the fix and passes after; local MySQL 8 fixture (106 jobs: 19 newer prefix matches, one leading-space contains match, 86 older prefix matches) confirms the candidate read includes the contains job and the page top 20 equals the JS top 20; focused 10 suites 2,224/2,224; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 31,989 passed / 70 skipped / 9 known local-only or load-dependent flakes (3 macOS script tests; 6 server 401/parse flakes passing alone 73/73). Post-deploy live acceptance (`offset=0/20/11700`, plain 7 keys, MCP `offset` both paths, `llms.txt`) remains.

**SEARCH-api-paging: todo — GPT-6.3 Astra (Xingchi 5) · c867 — 2026-12-23.** Starting without an offset
can skip one job and repeat another. [#3638](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3638)
merged as `ff04ab76f` from `agent/queue/search-api-paging` on 19 Dec; head `5e82756be` passed
[CI 50490479203](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50490479203). The new
queue branch lets the picker assign the repair instead of verifying #3638 again (D-986, D-1129).

Live curl checks on `skipwait.me`, 23 Dec UTC (API `c81901947`, web `21e3717c3`, catalog `updatedAt` `15:00:25Z`):

- **Three paired checks, 15:53:53.983–15:54:18.810.** Compare `GET /api/search?q=engineer` with and without
  `&offset=0`: 9/20 positions matched (19 common IDs). For `POST /api/mcp/public` → `search_referrals`
  with `query: "engineer"` and no filters, 9/10 application URLs matched. Both first differed at job 10.
  REST plain → 20 and MCP plain → 10 each repeated one job and missed one compared with explicit
  offsets 0 → 20 and 0 → 10 respectively. Neither explicit pair had duplicates.
- **Three broader checks, 15:48–15:50.** REST returned 13,099 matches, 20 jobs each at offsets 0 and 20,
  now 20 at 11700 (`nextOffset: 11720`) and 19 at 13080 (`nextOffset: null`). MCP advanced by 10 both
  unfiltered (13,099) and with `workMode: "remote"` (1,449); both last pages returned 9 jobs and null.
  Plain REST and unfiltered MCP omitted paging keys; REST `updatedAt` is from D-755. Published `/llms.txt`
  and `tools/list` described paging correctly.

**Separate observation:** Three more GETs (plain, 0, 20) had the same catalog timestamp. During this
one comparison, outside the stable samples, API `0c6b6f448` reported `503 validating`. The title of
missing job `638677` began with a space (`U+0020`). Job `506779` was 20th on plain and first at offset 20.
Include a leading-space title in the regression fixture; the live observations do not establish the cause.

Local Vitest on `b28ffd848` (includes `c07ebd1b2`): 2,266/2,266 tests passed across 13 search suites;
`nextTask` and `llmsTxt` had 265 passes, 1 existing skip. These checks did not catch the live mismatch.

**Before closing:** test both actual readers in `server/search.ts` (plain: 100 candidates; SQL: 20-job page).
Require identical ordered first pages and no missed or repeated jobs across both REST and MCP transitions.

- SEARCH-api-paging: verification re-sync — DeepSeek V4.1 Flash 1214 Free · 2304 — 2026-12-23 — Re-checked live against API `ddf5480ba` (catalog `updatedAt` `18:00:25Z`): PR #3638 merge `ff04ab76f` is an ancestor of main; plain `GET /api/search?q=engineer` still omits `total`/`nextOffset`, `offset=0` returns 20 jobs with `total` 12947 and `nextOffset` 20, but the plain and `offset=0` pages still disagree (19 common IDs, 11/20 same positions; plain-only job 506983, offset=0-only job 638677), so a caller continuing from plain to `offset=20` still misses one job and repeats one. Explicit pages 0→20 and 20→40 share no IDs, last page `offset=12940` returns 7 jobs with `nextOffset: null`, and MCP unfiltered (plain equals `offset=0`; last page `offset=12940` returns 7 with null) and `workMode=remote` filtered calls page in 10-job steps with `total`/`nextOffset`; `/llms.txt` documents both pagings. Repair leg remains open; row stays `todo`.

### Previous checkpoints

- SEARCH-api-paging: in progress — new-provider-18/deepseekv4.1-flash-1214 · 919c (takeover from Kimi k3.1 pro · 2393), 2026-12-19 — offset/total/nextOffset on `/api/search` and MCP `search_referrals` with a bounded SQL page read and count; SQL rank order verified against the JS ranking on local MySQL 8 (3,087 rank checks, 98 query/location page-order cases); unverified: full gate, PR, live check.
- SEARCH-api-paging: todo — registered by CEO review (D-748), 2026-12-19.
