# SEARCH-in-company-query: "jobs in stripe" answers 5 jobs and "engineer in stripe" 4 while "jobs at stripe" answers 725 and "engineer at stripe" 157

| Field | Value |
|---|---|
| Task / tier | `SEARCH-in-company-query` / Tier 2 |
| Lane / branch | `search-in-company-query` / `agent/queue/search-in-company-query` |
| Packet | `docs/plans/SEARCH-in-company-query.md` |
| Checked | main `8b767eec3` at merge (evidence read at `d6cb39af9`; live API `47fb0d200`, web `cb156940c`, read 2026-12-20 16:55 IST), D-896 |
| Depends on | none (shares the search files with the merged `SEARCH-company-work-phrases`, D-870, `SEARCH-abbreviation-place-alias`, D-876, and `SEARCH-role-company-place-alias`, D-868) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "jobs in stripe", "jobs in
microsoft", "jobs in amazon", "jobs in openai", "jobs in google", "jobs in sofi" and
"engineer in stripe" are everyday company searches. The "in" connector is read as a place
marker: when the words after it are not a place, the query is left as text or split as a
place alias. The result is a small, arbitrary subset of the company's jobs, or none in the
one search box:

| Query | `/api/jobs/results` | `/api/search` (one box) | Same company, `at` form |
|---|---|---|---|
| `jobs in stripe` | `total` 5, `splitQuery: "in stripe"`, `splitLocation: null` | `kind: "job-title"`, `total` 0 | 725, `kind: "company-name"` |
| `jobs in microsoft` | 6, `splitQuery: "in microsoft"` | 7, `kind: "company-name"` | 7 |
| `jobs in amazon` | 1, `splitQuery: "in amazon"` | 5, `kind: "company-name"` | 5 |
| `jobs in openai` | 26, `splitQuery: "in openai"` | 1, `kind: "job-title"` | 906 |
| `jobs in google` | 1, `splitLocation: "google"` | 1, `locationResult: { location: "google", state: "matched" }` | 4 |
| `jobs in sofi` | 1, `splitLocation: "sofi"` | 1, `locationResult: { location: "sofi", state: "matched" }` | 67 (one box 95) |
| `engineer in stripe` | 4, no split | `kind: "job-title"`, 0 | 157 |

The first page of `jobs in stripe` is five Stripe jobs whose own titles contain "Stripe",
not Stripe's 725 jobs; the six `jobs in microsoft` matches are HelloFresh, AXI Holding and
Kyivstar text matches, not Microsoft jobs. The one search box answers 0 for the same
"jobs in stripe" query that `/jobs` answers 5 for. The `jobs in google` and `jobs in sofi`
forms are split as the place aliases Google and SoFi rather than read as the companies,
although the same names after "at" already read as companies (D-843). `engineer in stripe`
is not a place split at all, so it falls to a text title search (4 jobs) instead of the
157 jobs beside "engineer at stripe".

Live on 20 Dec 2026 16:55 IST (main `d6cb39af9`, API `47fb0d200`, web `cb156940c`):

- `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20stripe&offset=0` → `total` 5,
  `splitQuery: "in stripe"`, `splitLocation: null`; `?q=jobs%20at%20stripe` → 725;
  `?q=stripe%20jobs` → 725.
- `?q=jobs%20in%20microsoft` → 6; `?q=jobs%20at%20microsoft` → 7; `?q=jobs%20in%20amazon`
  → 1; `?q=jobs%20at%20amazon` → 5; `?q=jobs%20in%20openai` → 26; `?q=jobs%20at%20openai`
  → 906.
- `?q=jobs%20in%20google` → 1, `splitLocation: "google"`; `?q=jobs%20at%20google` → 4;
  `?q=jobs%20in%20sofi` → 1, `splitLocation: "sofi"`; `?q=jobs%20at%20sofi` → 67.
- `?q=engineer%20in%20stripe` → 4; `?q=engineer%20at%20stripe` → 157.
- `GET /api/search?q=jobs%20in%20stripe&locationDetails=1&typos=1&offset=0` →
  `kind: "job-title"`, `total` 0; `?q=jobs%20at%20stripe` → `kind: "company-name"`, 725;
  `?q=jobs%20in%20openai` → 1; `?q=jobs%20in%20google` → 1 with `locationResult: google`;
  `?q=jobs%20in%20sofi` → 1 with `locationResult: sofi`;
  `?q=engineer%20in%20stripe` → 0, `kind: "job-title"`; `?q=engineer%20at%20stripe` → 157.
- Controls that must keep their answers: `?q=jobs%20in%20phoenix` → 252,
  `splitLocation: "phoenix"`; `?q=jobs%20in%20bengaluru` → 908;
  `?q=jobs%20in%20london` → 1588; `?q=engineer%20in%20phoenix` → 112,
  `splitQuery: "engineer"`, `splitLocation: "phoenix"`. The one search box keeps
  `jobs in phoenix` at 252 with `locationResult: phoenix` and `engineer in phoenix` at
  11878 with `locationResult: { location: "phoenix", state: "matched", query: "engineer" }`.
- Controls that must keep their answers after the rewrite: `jobs at stripe` 725,
  `stripe jobs` 725, `engineer at stripe` 157, `jobs at google` 4, `jobs at sofi` 67,
  `jobs in bengaluru` 908, `jobs in london` 1588, `engineer in phoenix` 112.

Cause: `server/companySearch.ts:45,52-64` `stripCompanySearchWord` accepts only a leading
`<COMPANY_SEARCH_WORDS> at` pair (`server/companySearch.ts:57`); for "jobs in stripe" it
strips "jobs" and leaves "in stripe", so no company is read. The D-843 guard
(`server/search.ts:855-878`) only runs when a place split exists and reads the same helper;
"jobs in stripe" has no split and "engineer in stripe" has a role word, so it is not
handled. The D-765 block (`server/search.ts:1017`) uses the same helper and is limited to
queries with no job-title word. The D-868 helper (`server/search.ts:531`,
`server/jobExplorerStore.ts:561`) needs a place split and a job-title word, so it covers
`engineer in sofi` but not the job-search-word form or a company that is not in the
gazetteer. On `/jobs`, `resolveCompanySearchWordQuery` (`server/jobExplorerStore.ts:437-461`)
strips "jobs" and looks for a listed company in "in stripe", finds none, and the page falls
to the text search; the D-843 pre-check (`:851`) also accepts only the `at` pair.

Since the evidence read, main added D-862 (a bare place takes the whole-query path in
`server/search.ts` and `server/jobExplorerStore.ts`) and D-877 (a comma-qualified trailing
place splits in `server/locationSearch.ts`). Neither reads a trailing `in <listed company>`
as the company. On `/api/search` the new rewrite runs before the bare-place and place-split
reads. On `/jobs` the splitter runs before the database snapshot, so the rewrite drops a split
matching the rewritten tail; both paths see the company first.

No open row or pull request covers this: `SEARCH-company-careers-query` (D-765) and
`JOBS-company-careers-query` (D-771) are "careers"/"jobs" beside a company name;
`SEARCH-role-jobs-query` (D-783) is a role plus "jobs"/"roles"; `SEARCH-company-work-phrases`
(D-870, merged) adds "jobs for", "work at", "working at" and singular "job" but its packet
keeps "jobs in phoenix" as the place and adds no "in" pair; `SEARCH-role-company-place-alias`
(D-868, merged) is a role word beside a company place alias; `SEARCH-abbreviation-place-alias`
(D-876, merged) is two-letter job-title abbreviations read as places.

## What to build (`owns`)

- **`server/companySearch.ts`** (+ `server/companySearch.test.ts`): add a small shared
  query-normalization helper, `inCompanyAtQuery` (name is a suggestion), that recognises a
  trailing `<head> in <tail>` where `<head>` holds a `COMPANY_SEARCH_WORDS` word or a
  job-title word (`queryHasJobTitleWords`) and returns the same query with that `in` changed
  to `at`. The helper is pure about the words; the caller supplies the listed-company and
  place checks. It must not treat a tail that is a partial or prefix company match as a
  company (the D-852 exact-name rule), and it must not rewrite a head that only says "work",
  "working", "remote" or "jobs" with no listed company after it. "jobs in stripe" →
  "jobs at stripe"; "engineer in stripe" → "engineer at stripe"; "jobs in google" →
  "jobs at google"; "jobs in sofi" → "jobs at sofi"; "jobs in phoenix" and
  "engineer in phoenix" stay unchanged.
- **`server/search.ts`** (+ `server/search.test.ts`): after the company corpus is loaded,
  before `const whole = matchedFor(query)` and before the trailing/leading place split,
  call the helper when the tail names a listed company:
  - when the head has a `COMPANY_SEARCH_WORDS` word (`jobs`, `careers`, `openings`, `hiring`,
    `vacancies`, `positions`), rewrite unless the tail is a real place; a tail that is not
    known to the gazetteer or is only a place alias (`!isKnownPlaceName(tail)` or
    `isPlaceAliasOnly(tail)`) is the company, so "jobs in google" and "jobs in sofi" join
    "jobs in stripe", "jobs in microsoft", "jobs in amazon" and "jobs in openai";
  - when the head has only job-title words, rewrite only when the tail is not known to the
    gazetteer at all (`!isKnownPlaceName(tail)`); this fixes "engineer in stripe" and leaves
    D-868's role+place-alias cases ("engineer in sofi", "engineer in google") unchanged;
  - the explicit location box, remote work mode, filters, sort, offset and page stay as they
    are; no rewrite when the tail is a real place (`phoenix`, `bengaluru`, `london`).
  The existing `at` readers (D-868, D-843, D-765, the mixed company+role path) then answer
  the company; keep every D-765/D-771/D-783/D-795/D-815/D-843/D-868/D-870 control.
- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): apply the same
  rewrite when the snapshot opens, before the D-843/D-845 flow and `resolveCompanySearchWordQuery`
  (`server/jobExplorerStore.ts:605`), using the listed-company lookup already used here
  (D-868's `companyPlaceAliasWins` query at `:561`) and the existing `isKnownPlaceName` /
  `isPlaceAliasOnly` predicates. The pre-snapshot splitter already ran on the raw words, so
  the rewrite drops a place split whose location matches the rewritten tail; "jobs in google"
  and "jobs in sofi" then reach the company readers instead of the place aliases.
  `resolveCompanySearchWordQuery` and the mixed company+role path see the `at` form. Keep the
  D-843 pre-check (`:851`) and `resolveCompanySearchWordQuery` (`:437-461`) consistent; do
  not regress D-770/D-815 place splits, D-783 job-search-word strips, D-795 place-only or
  D-868's role+place-alias tests.
- **`server/jobExplorerRoutes.test.ts`**: the new forms pass through the strict route
  response with the counts and first page matching the `at` form.
- Red-first tests in `server/companySearch.test.ts`, `server/search.test.ts`,
  `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`: "jobs in stripe",
  "jobs in microsoft", "jobs in amazon", "jobs in openai", "jobs in google", "jobs in sofi"
  and "engineer in stripe" answer the company (the first page matches `<company> jobs` or
  `engineer at <company>`); "jobs in phoenix", "jobs in bengaluru", "jobs in london",
  "engineer in phoenix" and D-868's "engineer in sofi" keep their answers; "jobs at stripe"
  (725), "stripe jobs" (725), "engineer at stripe" (157), "jobs at google" (4) and
  "jobs at sofi" (67) stay. `jobs in stripe` has no `splitQuery: "in stripe"` and no
  `splitLocation`.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/companySearch.ts`, `server/search.ts`, `server/jobExplorerStore.ts` and the
search tests with the merged `SEARCH-company-work-phrases` (D-870),
`SEARCH-abbreviation-place-alias` (D-876) and `SEARCH-role-company-place-alias` (D-868);
whoever lands second merges current `main` and keeps both changes. No schema, migration,
switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "jobs in stripe" or "engineer in stripe" gets
  Stripe's jobs (725 / 157) instead of 5 / 4; the one search box answers `kind:
  "company-name"` 725 / 157 instead of 0. "jobs in google", "jobs in sofi", "jobs in
  microsoft", "jobs in amazon" and "jobs in openai" get the company's jobs instead of a
  place or text subset.
- **Truth:** the count equals the `jobs at <company>` / `engineer at <company>` count; the
  jobs are the company's jobs, not title matches; no invented job, place or count.
- **First page and other inputs unchanged:** "jobs at stripe" (725), "stripe jobs" (725),
  "engineer at stripe" (157), "jobs at google" (4), "jobs at sofi" (67), "jobs in phoenix"
  (252), "jobs in bengaluru" (908), "jobs in london" (1588), "engineer in phoenix" (112),
  D-868's "engineer in sofi" and every filter, sort, page, facet, explicit location and
  remote-mode query stay as today. "work in stripe" and "remote in stripe" are not claimed
  here.
- **Failure stays honest:** a failed gazetteer or company read keeps the existing error
  answer; no invented job.
- **No new cost or risk:** reuses the existing company match and gazetteer checks; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/companySearch.test.ts`, `server/search.test.ts`,
  `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`; affected
  company-search, search and job-explorer suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20stripe&offset=0`
  answers the then-current Stripe count (725 on 20 Dec 2026) with no `splitQuery: "in stripe"`
  and no `splitLocation`; `?q=jobs%20in%20microsoft&offset=0` 7; `?q=jobs%20in%20amazon&offset=0`
  5; `?q=jobs%20in%20openai&offset=0` 906; `?q=jobs%20in%20google&offset=0` 4;
  `?q=jobs%20in%20sofi&offset=0` 67; `?q=engineer%20in%20stripe&offset=0` 157; the first
  page matches `?q=jobs%20at%20stripe` and `?q=engineer%20at%20stripe`; `GET
  /api/search?q=jobs%20in%20stripe&locationDetails=1&offset=0` answers `kind:
  "company-name"`, its jobs first, 725; `?q=engineer%20in%20stripe` 157; `?q=jobs%20in%20phoenix`
  still 252 with the Phoenix place; `?q=jobs%20in%20bengaluru` 908; `?q=jobs%20in%20london`
  1588; `?q=engineer%20in%20phoenix` 112; "engineer in sofi" keeps D-868's answer.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 16:55 IST (main `d6cb39af9`, API `47fb0d200`, web `cb156940c`):
  `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20stripe&offset=0` (5, "in stripe"),
  `?q=jobs%20at%20stripe` (725), `?q=stripe%20jobs` (725), `?q=jobs%20in%20microsoft` (6,
  "in microsoft"), `?q=jobs%20at%20microsoft` (7), `?q=jobs%20in%20amazon` (1, "in amazon"),
  `?q=jobs%20at%20amazon` (5), `?q=jobs%20in%20openai` (26, "in openai"),
  `?q=jobs%20at%20openai` (906), `?q=jobs%20in%20google` (1, split "google"),
  `?q=jobs%20at%20google` (4), `?q=jobs%20in%20sofi` (1, split "sofi"),
  `?q=jobs%20at%20sofi` (67), `?q=engineer%20in%20stripe` (4),
  `?q=engineer%20at%20stripe` (157), `?q=jobs%20in%20phoenix` (252, split "phoenix"),
  `?q=jobs%20in%20bengaluru` (908), `?q=jobs%20in%20london` (1588),
  `?q=engineer%20in%20phoenix` (112, split "engineer"/"phoenix");
  `GET https://skipwait.me/api/search?q=jobs%20in%20stripe&locationDetails=1&typos=1&offset=0`
  (job-title 0), `?q=jobs%20at%20stripe` (company-name 725), `?q=jobs%20in%20microsoft`
  (company-name 7), `?q=jobs%20in%20amazon` (company-name 5), `?q=jobs%20in%20openai`
  (job-title 1), `?q=jobs%20in%20google` (job-title 1, locationResult google),
  `?q=jobs%20in%20sofi` (job-title 1, locationResult sofi), `?q=engineer%20in%20stripe`
  (job-title 0), `?q=engineer%20at%20stripe` (157), `?q=jobs%20in%20phoenix` (252,
  locationResult phoenix), `?q=jobs%20in%20bengaluru` (908), `?q=jobs%20in%20london` (1588),
  `?q=engineer%20in%20phoenix` (11878, locationResult phoenix, query engineer).
- `server/companySearch.ts:45,52-64`; `server/search.ts:531,855-878,1017`;
  `server/jobExplorerStore.ts:437-461,561,605,851`; D-870, D-868, D-843, D-765, D-771, D-783,
  D-795, D-815, D-829, D-790, D-770, D-876, D-862, D-877, D-503, D-153, D-437, D-434, D-200,
  D-085, D-896.

## Status

- 20 Dec 2026: done — 276892c7f — DeepSeek V4.1 Flash · 6bea — branch agent/queue/search-in-company-query. `server/companySearch.ts` adds shared `inCompanyAtQuery`; `server/search.ts` rewrites before the bare-place and place-split reads; `server/jobExplorerStore.ts` runs it when the snapshot opens and drops a matching pre-snapshot split. New tests in `server/companySearch.test.ts`, `server/search.test.ts`, `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`; red-first on base `68b702292`, those 32 D-896 tests fail 27 (the 5 no-change guards pass), and the four suites pass 1181/1181 after merging `main` at `63d82eb96` in `2b3e2c4b1`. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Full local vitest on the implementation reported 27,704 passed / 70 skipped / 4 failed: the three known macOS-host git/path tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`) and `server/_core/workosAuth.test.ts`, which passes 64/64 alone. Required PR CI is the suite of record; live readback follows deploy.
