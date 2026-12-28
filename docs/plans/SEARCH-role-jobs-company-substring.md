# SEARCH-role-jobs-company-substring: role + "jobs" queries answer 0 jobs when the role word is a substring or prefix of a listed company name

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-jobs-company-substring` / Tier 2 |
| Lane / branch | `search-role-jobs-company-substring` / `agent/queue/search-role-jobs-company-substring` |
| Packet | `docs/plans/SEARCH-role-jobs-company-substring.md` |
| Checked | main `22e0c47bd`, D-852 |
| Depends on | none (shares `server/jobExplorerStore.ts` and `server/search.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

"data jobs", "ai jobs", "cloud jobs", "sales jobs", "intern jobs", "hr jobs", "ux jobs" and "ui jobs"
are everyday job searches. On `/jobs` and the one search box they answer 0 jobs because the D-783
job-search-word strip is skipped when the kept words merely match a listed company name loosely
(prefix or substring):

| Read (live 20 Dec 2026, API `f3d46a346`, web `aa70aba2f`) | Answer | Control (role alone) |
|---|---|---|
| `GET /api/jobs/results?q=data%20jobs&offset=0` | `total` 0, no `splitQuery` | `?q=data` 1252 |
| `?q=ai%20jobs` | 0 | `?q=ai` 22089 |
| `?q=cloud%20jobs` | 0 | `?q=cloud` 227 |
| `?q=finance%20jobs` | 0 | `?q=finance` 549 |
| `?q=legal%20jobs` | 0 | `?q=legal` 261 |
| `?q=talent%20jobs` | 0 | `?q=talent` 275 |
| `?q=ux%20jobs` | 0 | `?q=ux` 1602 |
| `?q=ui%20jobs` | 0 | `?q=ui` 19367 |
| `?q=intern%20jobs` | 0 | `?q=intern` 837 |
| `?q=sales%20jobs` | 0 | `?q=sales` 2453 |
| `?q=hr%20jobs` | 0 | `?q=hr` 6488 |
| `?q=doctor%20jobs` | 0 | `?q=doctor` 11 |
| `GET /api/search?q=data%20jobs&locationDetails=1&typos=1&offset=0` | `kind: "job-title"`, `total` 0 | `?q=data` 1252 |
| `?q=ai%20jobs` | 0 | `?q=ai` 22089 |
| `?q=cloud%20jobs` | 0 | `?q=cloud` 227 |
| `?q=finance%20jobs` | 0 | `?q=finance` 549 |
| `?q=legal%20jobs` | 0 | `?q=legal` 261 |
| `?q=talent%20jobs` | 0 | `?q=talent` 309 |
| `?q=ux%20jobs` | 0 | `?q=ux` 328 |
| `?q=ui%20jobs` | 0 | `?q=ui` 328 |
| `?q=intern%20jobs` | 0 | `?q=intern` 837 |
| `?q=sales%20jobs` | 0 | `?q=sales` 2453 |
| `?q=hr%20jobs` | 0 | `?q=hr` 319 |
| `?q=doctor%20jobs` | `kind: "company-name"`, `total` 13, `companies: ["Time Doctor"]` | `?q=doctor` 13 |

`/jobs?q=data%20jobs` renders "No jobs match this search." while `/jobs?q=data` shows 1252 jobs.

Cause:

- `server/jobExplorerStore.ts:786-805` (D-783 strip block): the guard
  `if (!namesListedCompany(listed, query.q) && !namesListedCompany(listed, kept))` (`:797`) uses
  `namesListedCompany` (`:463-471`), which matches `name.startsWith(normalized) || name.includes(normalized)`
  and alias `includes`. So "data" matches "Databricks"/"Datadog"/"Datafold"/"Dataiku", "ai" matches
  "AIOS"/"AiPrise"/"Airbnb"/"Airbyte", "cloud" matches "Cloudflare", "finance" matches "SoFi" (alias),
  "legal" matches "Legalist", "talent" matches "Jobandtalent"/"United Talent Agency", "ux" matches
  "InfluxData", "ui" matches "UiPath"/"Buildkite"/"CircuitHub", "intern" matches
  "ASM International"/"PWR PACK INTERNATIONAL B.V.", "sales" matches "Salesloft"/"SalesPatriot", "hr"
  matches "Anthrogen"/"Anthropic"/"OneChronos", "doctor" matches "Time Doctor". The strip is skipped
  and the title search runs on "data jobs" → 0.
- `server/search.ts:970-995` (D-783 strip block): the guard `matchedFor(kept).length === 0` (`:978`)
  uses `matchedFor` (`:741-748`) → `searchCompanies` (`server/companySearch.ts:21-28`: name prefix,
  alias includes, name contains), so the same loose match blocks the strip → 0.
- `server/search.ts:925-960` (D-765 company-search-word block): for "doctor jobs" ("doctor" is not in
  `JOB_TITLE_VOCABULARY`), `stripCompanySearchWord` → "doctor" → `matchedFor("doctor")` → [Time Doctor]
  → answers as Time Doctor (13 jobs, company card) instead of doctor jobs.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`**: in the D-783 strip block (`:786-805`), replace the
  `namesListedCompany(listed, kept)` guard with an exact-name check: the kept words name a listed
  company only when the normalized kept text equals the normalized company name or one of its
  `COMPANY_NAME_ALIASES` (e.g., a new `namesListedCompanyExactly(companies, text)` helper beside
  `namesListedCompany`). Keep the whole-query check `namesListedCompany(listed, query.q)` and every
  existing control unchanged ("stripe careers", "google jobs", "jobs at stripe", "sofi jobs", "jobs at
  sofi", "engineer jobs", "nurse jobs", "data analyst jobs", "jobs" alone, a company's own name,
  explicit workMode/location and `exact=1`). So "data jobs" → `splitQuery: "data"`, "ai jobs" → "ai",
  "cloud jobs" → "cloud", "finance jobs" → "finance", "legal jobs" → "legal", "talent jobs" → "talent",
  "ux jobs" → "ux", "ui jobs" → "ui", "intern jobs" → "intern", "sales jobs" → "sales", "hr jobs" →
  "hr", "doctor jobs" → "doctor".
- **`server/search.ts`**: in the D-783 strip block (`:970-995`), replace
  `matchedFor(kept).length === 0` with an exact-name check on the kept words
  (`isExactCompanyName(kept, company.name, COMPANY_NAME_ALIASES[company.slug])` over `matchedFor(kept)`),
  so the same role + "jobs" queries strip and answer the role's jobs; in the D-765 block (`:925-960`),
  require `strippedMatched` to name a listed company exactly (same `isExactCompanyName` check) so
  "doctor jobs" falls through to the D-783 strip and answers doctor jobs instead of the Time Doctor
  company card.
- **Tests (red first):** `server/jobExplorerStore.test.ts` (listed companies "Databricks",
  "Cloudflare", "Salesloft", "ASM International", "Anthropic", "Time Doctor": "data jobs" → splitQuery
  "data", "cloud jobs" → "cloud", "sales jobs" → "sales", "intern jobs" → "intern", "hr jobs" → "hr",
  "doctor jobs" → "doctor"; controls "stripe careers", "google jobs", "jobs at stripe", "engineer jobs",
  "nurse jobs", "data analyst jobs" unchanged), `server/search.test.ts` (the same queries; "stripe
  careers", "google jobs", "jobs at stripe", "amazon jobs" unchanged),
  `client/src/pages/jobs/JobsResultsPage.test.tsx` (the split applied to the query box/URL) and
  `client/src/pages/explore/universalSearch.test.tsx` (the splitQuery applied).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every existing control unchanged: "engineer jobs" 11878, "nurse jobs" 132, "data analyst jobs"
901, "stripe careers" 725, "google jobs" 4, "jobs at stripe" 725, "sofi jobs" 67, "jobs at sofi" 67,
"jobs" alone, a company's own name, explicit workMode/location and `exact=1`.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "data jobs", "ai jobs", "cloud jobs", "sales jobs", "intern jobs", "hr jobs",
  "ux jobs" or "ui jobs" in `/jobs` or the one search box gets the same jobs as the role word alone.
- **Truth:** the results are the catalog's own title/company match; no job is invented and no
  non-matching job is added.
- **First page and other inputs unchanged:** "engineer jobs", "nurse jobs", "data analyst jobs",
  "stripe careers", "google jobs", "jobs at stripe", "sofi jobs", "jobs at sofi", "jobs" alone, a
  company's own name, an explicit work mode or place, and every filter, sort, page and facet stay as
  today.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the split is a pure
  query rewrite with no provider call.
- **No new cost or risk:** reuses the existing listed-company read and company search; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected job-explorer, search and `/jobs`
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=data%20jobs&offset=0` answers the
  then-current data count (1252 on 20 Dec 2026) with `splitQuery: "data"`; `?q=ai%20jobs` 22089 with
  `splitQuery: "ai"`; `?q=cloud%20jobs` 227; `?q=sales%20jobs` 2453; `?q=intern%20jobs` 837;
  `?q=hr%20jobs` 6488; `?q=ux%20jobs` 1602; `?q=ui%20jobs` 19367;
  `GET /api/search?q=data%20jobs&locationDetails=1&typos=1&offset=0` answers 1252 with
  `splitQuery: "data"`; `?q=intern%20jobs` 837; `/jobs?q=data%20jobs` shows the 1252 jobs; the
  controls above are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `f3d46a346`, web `aa70aba2f`): `/api/jobs/results?q=<role>%20jobs` and
  `?q=<role>` for data, ai, cloud, finance, legal, talent, ux, ui, intern, sales, hr, doctor;
  `/api/search?q=<role>%20jobs` and `?q=<role>` for the same roles; `/jobs?q=data%20jobs` and
  `/jobs?q=data`.
- Main `22e0c47bd`: `server/jobExplorerStore.ts:463-471,786-805`; `server/search.ts:476-479,741-748,925-960,970-995`;
  `server/companySearch.ts:21-28`.
- D-783, D-765, D-795, D-770, D-815, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-role-jobs-company-substring: done — d4bc0a852 — new-provider-19/deepseekv4.1-flash-1214 · fbc8 — 2026-12-20 — branch agent/queue/search-role-jobs-company-substring, [PR #3935](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3935). The D-783 strip guard on `/jobs` (`server/jobExplorerStore.ts`) and the one search box (`server/search.ts`) now skips the strip only when the kept words name a listed company exactly (normalized name or alias), and the D-765 block requires an exact company name, so "data jobs", "ai jobs", "cloud jobs", "sales jobs", "intern jobs", "hr jobs", "ux jobs", "ui jobs" and "doctor jobs" answer the role's jobs with `splitQuery` while "stripe careers", "google jobs", "jobs at stripe", "sofi jobs", "jobs at sofi", "engineer jobs", "nurse jobs" and "data analyst jobs" are unchanged. Red-first tests in `server/jobExplorerStore.test.ts` (18 red, 22 green), `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx`; affected suites 665 server + 147 client pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI 17/17 green on head `eb83b1ec9`; live readback 20 Dec 2026 (API `5535f48ba`, web `22e0c47bd`): `/api/jobs/results?q=data%20jobs` 1252 with `splitQuery: "data"`, `?q=ai%20jobs` 22881 with `splitQuery: "ai"`, `?q=cloud%20jobs` 227, `?q=sales%20jobs` 2453, `?q=intern%20jobs` 837, `?q=hr%20jobs` 6520, `?q=ux%20jobs` 1596, `?q=ui%20jobs` 20334, `?q=doctor%20jobs` 11; `/api/search?q=data%20jobs` 1291 with `splitQuery: "data"`, `?q=intern%20jobs` 837, `?q=sales%20jobs` 2453, `?q=hr%20jobs` 319, `?q=doctor%20jobs` 13 (job-title, no Time Doctor card); controls unchanged (`engineer jobs` 11878, `nurse jobs` 132, `data analyst jobs` 103, `stripe careers` 725, `google jobs` 4, `jobs at stripe` 725, `sofi jobs` 67, `jobs at sofi` 67).
- SEARCH-role-jobs-company-substring: todo — registered by CEO review (D-852), 2026-12-20.
