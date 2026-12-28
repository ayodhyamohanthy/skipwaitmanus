# SEARCH-company-work-phrases: "jobs for stripe", "work at stripe" and "stripe job openings" answer 0 jobs while "jobs at stripe" and "stripe jobs" answer 725

| Field | Value |
|---|---|
| Task / tier | `SEARCH-company-work-phrases` / Tier 2 |
| Lane / branch | `search-company-work-phrases` / `agent/queue/search-company-work-phrases` |
| Packet | `docs/plans/SEARCH-company-work-phrases.md` |
| Checked | main `150afa3f5`, live API `1bdd8b3e7`, D-870 |
| Depends on | none (shares the search files with the open `SEARCH-role-company-place-alias`, D-843) |

## Why

D-765 (`SEARCH-company-careers-query`) and D-843 (`SEARCH-jobs-at-company-place-alias`) make a
company name plus a company-search word answer that company's jobs: "stripe careers", "stripe jobs",
"jobs at stripe", "careers at stripe", "jobs at sofi". Three everyday ways to ask the same thing
still answer 0 jobs or the wrong jobs:

| Read (`GET https://skipwait.me/api/jobs/results?q=…&offset=0`) | Answer | Control |
|---|---|---|
| `jobs for stripe` | `total` 0 | `jobs at stripe` 725, `stripe jobs` 725 |
| `jobs for google` | `total` 1, `splitQuery: "for"`, `splitLocation: "google"` | `google jobs` 4 |
| `jobs for sofi` | `total` 0, `splitQuery: "for"`, `splitLocation: "sofi"` | `sofi jobs` 67 |
| `work at stripe` | `total` 0 | `jobs at stripe` 725 |
| `work at google` | `total` 0, `splitQuery: "work at"`, `splitLocation: "google"` | `google jobs` 4 |
| `work at sofi` | `total` 0, `splitQuery: "work at"`, `splitLocation: "sofi"` | `sofi jobs` 67 |
| `working at stripe` | `total` 0 | `jobs at stripe` 725 |
| `stripe job` | `total` 0 | `stripe jobs` 725 |
| `stripe job openings` | `total` 0 | `stripe jobs` 725 |
| `google job` | `total` 0 | `google jobs` 4 |
| `google job openings` | `total` 0 | `google jobs` 4 |

The one search box answers the same way: `GET /api/search?q=jobs%20for%20stripe&offset=0` →
`kind: "job-title"`, `total` 0; `?q=jobs%20for%20google` → `kind: "company-name"`, `total` 672,
`splitQuery: "for"`, `locationResult: { location: "google", state: "none", query: "for" }`;
`?q=work%20at%20stripe` → `total` 0; `?q=work%20at%20google` → `kind: "company-name"`, `total` 35,
`splitQuery: "workato"`, `locationResult: { location: "google", state: "none", query: "Workato" }`;
`?q=stripe%20job` → 0; `?q=stripe%20job%20openings` → 0; `?q=google%20job%20openings` → 0.

Cause:

- `server/companySearch.ts:41` — `COMPANY_SEARCH_WORDS` has "jobs" but not the singular "job", so
  "stripe job" and "stripe job openings" leave "job" in the kept words and name no company.
- `server/companySearch.ts:48-64` — `stripCompanySearchWord` accepts only a leading "jobs at" or
  "careers at" pair (D-765/D-843); "jobs for", "work at" and "working at" are not recognised, so
  "jobs for stripe" and "work at stripe" keep "for"/"work at" and name no company.
- `server/jobExplorerStore.ts:764-771` — the D-843 pre-check before the trailing-place split only
  matches a leading `<COMPANY_SEARCH_WORDS> at` pair, so "jobs for google" and "work at google" are
  split into query "for"/"work at" + location "google" before the company reading runs.
- `server/search.ts:776-796` — the D-843 guard calls `stripCompanySearchWord(query)`, so it inherits
  the same missing phrases; the D-765 block (`:912`) does too.

No open row or pull request covers these phrases: `SEARCH-company-careers-query` (D-765) and
`JOBS-company-careers-query` (D-771) are "careers"/"jobs" beside a company name; `SEARCH-role-jobs-query`
(D-783) is a role plus "jobs"/"roles" (it already handles "jobs for software engineer"); D-843 is
"jobs at"/"careers at" when the company name is also a place alias; `SEARCH-role-company-place-alias`
(D-868) is a role word beside a company place alias.

## What to build (`owns`)

- **`server/companySearch.ts`** (+ `server/companySearch.test.ts`):
  - add the singular "job" to `COMPANY_SEARCH_WORDS` so "stripe job", "stripe job openings" and
    "google job openings" strip to the company name;
  - accept the leading pairs "jobs for", "work at" and "working at" beside the existing
    `<COMPANY_SEARCH_WORDS> at` pair in `stripCompanySearchWord` ("jobs for stripe" → "stripe",
    "work at stripe" → "stripe", "working at stripe" → "stripe"); export a small
    `hasLeadingCompanySearchPhrase(query)` helper so the callers share one definition;
  - a word that is part of a company's own name is never stripped; "jobs", "careers", "work",
    "working" and "jobs for" alone stay unchanged.
- **`server/search.ts`** (+ `server/search.test.ts`): the D-843 guard and the D-765 block already call
  `stripCompanySearchWord`, so the new phrases answer the company (`kind: "company-name"`, its jobs
  first) once the helper is extended; keep "jobs in phoenix" as the place, "jobs for software
  engineer" as the role search (D-783), and "jobs at stripe", "stripe careers", "sofi jobs", "remote
  jobs", "jobs in bengaluru" and "engineer in bengaluru" unchanged.
- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): use
  `hasLeadingCompanySearchPhrase(query.q)` in the D-843 pre-check before the trailing-place split so
  "jobs for google", "work at google", "jobs for sofi" and "work at sofi" skip the place split and
  let `resolveCompanySearchWordQuery` search the company's jobs first; "stripe job", "stripe job
  openings", "jobs for stripe" and "work at stripe" work through `resolveCompanySearchWordQuery`;
  keep D-795 place-only, D-770/D-815 place splits and D-783 job-search-word strips unchanged.
- **`server/jobExplorerRoutes.test.ts`**: the new phrases pass through unchanged with the strict
  response.
- Red-first tests in `server/companySearch.test.ts`, `server/search.test.ts`,
  `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`: "jobs for stripe",
  "jobs for google", "jobs for sofi", "work at stripe", "work at google", "working at stripe",
  "stripe job", "stripe job openings", "google job openings" answer the company (its jobs first,
  count matching `<company> jobs`); "jobs in phoenix" stays the Phoenix place; "jobs for software
  engineer", "jobs at stripe", "stripe careers", "sofi jobs", "remote jobs", "jobs in bengaluru" and
  "engineer in bengaluru" keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/companySearch.ts`, `server/search.ts`, `server/jobExplorerStore.ts` and
`server/jobExplorerRoutes.test.ts` with the open `SEARCH-role-company-place-alias` and search rows;
whoever lands second merges current main and keeps both changes. No schema, migration, switch,
environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "jobs for stripe", "work at stripe", "working at stripe"
  or "stripe job openings" gets Stripe's jobs instead of "0 jobs match this search".
- **Truth:** the count equals `<company> jobs`; no invented job or place; "jobs in phoenix" still
  means the city; "jobs for software engineer" still means the role.
- **Unchanged:** "jobs at stripe" (725), "stripe careers" (725), "sofi jobs" (67), "jobs in phoenix"
  (252), "jobs for software engineer" (3644), "remote jobs" (4706), "jobs in bengaluru" (911) and
  "engineer in bengaluru" (334) keep their answers.
- **Reversible and free:** query normalization only; no new field, route or dependency.

## Acceptance

- Red-first server tests; affected company-search, search and job-explorer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs%20for%20stripe&offset=0`
  answers `total` 725 with Stripe's jobs first; `?q=work%20at%20stripe&offset=0` 725;
  `?q=working%20at%20stripe&offset=0` 725; `?q=stripe%20job%20openings&offset=0` 725;
  `?q=jobs%20for%20google&offset=0` 4; `?q=work%20at%20google&offset=0` 4;
  `?q=jobs%20for%20sofi&offset=0` 67; `GET /api/search?q=jobs%20for%20stripe&offset=0` answers
  `kind: "company-name"`, `companies: ["stripe"]`, `total` 725; `?q=work%20at%20stripe` the same;
  `?q=stripe%20job%20openings` the same; `?q=jobs%20in%20phoenix` still answers the Phoenix place;
  `?q=jobs%20for%20software%20engineer` still answers the role search.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `1bdd8b3e7`): `GET /api/jobs/results` with `q=jobs%20for%20stripe`,
  `q=jobs%20for%20google`, `q=jobs%20for%20sofi`, `q=work%20at%20stripe`, `q=work%20at%20google`,
  `q=work%20at%20sofi`, `q=working%20at%20stripe`, `q=stripe%20job`, `q=stripe%20job%20openings`,
  `q=google%20job`, `q=google%20job%20openings`, `q=jobs%20at%20stripe`, `q=stripe%20jobs`,
  `q=google%20jobs`, `q=sofi%20jobs`; `GET /api/search` with `q=jobs%20for%20stripe`,
  `q=jobs%20for%20google`, `q=work%20at%20stripe`, `q=work%20at%20google`, `q=stripe%20job`,
  `q=stripe%20job%20openings`, `q=google%20job%20openings`.
- `server/companySearch.ts:41,48-64`; `server/search.ts:776-796,912`; `server/jobExplorerStore.ts:437-461,764-771`.
- D-765, D-771, D-783, D-843, D-868, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: done — ab8702910 — DeepSeek V4.1 Flash · 9bb0 — branch agent/queue/search-company-work-phrases. `server/companySearch.ts` now includes singular `job` in `COMPANY_SEARCH_WORDS`, accepts leading `jobs for`, `work at` and `working at` beside `<word> at`, and exports `hasLeadingCompanySearchPhrase`; `server/search.ts` and `server/jobExplorerStore.ts` use it (the D-843 pre-check runs it before the trailing place split). Red-first tests in the four server suites failed 48 with 833 passed before the change; the four suites pass 976/976 on rerun after merging current main (`1fdf18d67`). `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the final merged tree. The full local vitest at `c2c24c9b7` (before the later main merges) reported 27,159 passed / 70 skipped / 4 failed: three macOS-host git hook/path tests (`scripts/branchHygiene.test.ts`, `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts`) and `server/jobFunctionRoutes.test.ts`, which passes 18/18 isolated. Required PR CI is the suite of record; live readback follows deploy.
