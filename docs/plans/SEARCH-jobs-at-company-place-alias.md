# SEARCH-jobs-at-company-place-alias: "jobs at <company>" answers 0 when the company name is also a place alias

| Field | Value |
|---|---|
| Task / tier | `SEARCH-jobs-at-company-place-alias` / Tier 2 |
| Lane / branch | `search-jobs-at-company-place-alias` / `agent/queue/search-jobs-at-company-place-alias` |
| Depends on | none (shares search files with the open search rows, D-765/D-771/D-783/D-795) |
| Tracked issue | none (measured live on 20 Dec 2026; D-765, D-771, D-783, D-795) |
| Checked | main `5509850ce`, live API `4834fab27`, live web `6c6d5c739`, D-841 |

## Why

"jobs at <company>" and "careers at <company>" answer 0 jobs when the company's name is also an exact alias in the place gazetteer (`server/data/gazetteer.json`), because the trailing-place splitter reads the company name as a place before the company reading runs. Live on 20 Dec 2026 (API `4834fab27`, web `6c6d5c739`):

| Query (`GET /api/jobs/results?q=…&offset=0`) | Answer | Control (`?q=<company> jobs`) |
|---|---|---|
| `jobs at sofi` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "sofi"` | `sofi jobs` 67 |
| `careers at sofi` | `total` 0, `splitQuery: "careers at"`, `splitLocation: "sofi"` | `sofi careers` 67 |
| `jobs at act` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "act"` | `act jobs` 559 |
| `jobs at snyk` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "snyk"` | `snyk jobs` 37 |
| `jobs at vanta` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "vanta"` | `vanta jobs` 37 |
| `jobs at zeta` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "zeta"` | `zeta jobs` 32 |
| `jobs at harper` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "harper"` | `harper jobs` 41 |
| `jobs at prosper` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "prosper"` | `prosper jobs` 18 |
| `jobs at duffel` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "duffel"` | `duffel jobs` 12 |
| `jobs at junction` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "junction"` | `junction jobs` 12 |
| `jobs at wave` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "wave"` | `wave jobs` 11 |
| `jobs at arketa` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "arketa"` | `arketa jobs` 8 |
| `jobs at jiga` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "jiga"` | `jiga jobs` 7 |
| `jobs at sim` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "sim"` | `sim jobs` 128 |
| `jobs at phoenix` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "phoenix"` | `phoenix jobs` 30 |
| `jobs at vapi` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "vapi"` | `vapi jobs` 4 |
| `jobs at lob` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "lob"` | `lob jobs` 4 |
| `jobs at fam` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "fam"` | `fam jobs` 16 |
| `jobs at google` | `total` 0, `splitQuery: "jobs at"`, `splitLocation: "google"` | `google jobs` 4 |

The one search box answers the same way: `GET /api/search?q=jobs%20at%20sofi&locationDetails=1&typos=1&offset=0` → `kind: "job-title"`, `total` 0, `locationResult: { location: "sofi", state: "none", query: "jobs at" }` while `?q=sofi%20jobs` → `kind: "company-name"`, `total` 95, `companies: ["sofi"]`, 20 jobs; `?q=jobs%20at%20vanta` → 0 with `locationResult: { location: "vanta", state: "none", query: "jobs at" }` while `?q=vanta%20jobs` → `kind: "company-name"`, `total` 37; `?q=jobs%20at%20zeta` → 0 while `?q=zeta%20jobs` → `kind: "company-name"`, `total` 32; `?q=jobs%20at%20google` → 0 with `locationResult: { location: "google", state: "none", query: "jobs at" }`. Rendered `/jobs?q=jobs%20at%20sofi` shows "0 jobs match this search. No jobs match this search." while `/jobs?q=sofi%20jobs` shows 67 jobs.

Cause: `server/data/gazetteer.json` holds exact aliases for these company names (Google → Topeka US, SoFi → Sofia BG, Act → Waco US, Phoenix → Phoenix US, Wave → Wavre BE, Vanta → Vantaa FI, Snyk → Sneek NL, Zeta → Zeta ME, Harper → Harper LR / Costa Mesa US, Prosper → Prosper US, Duffel → Duffel BE, Junction → Junction City US / West Chicago US, Arketa → Arcata US, Jiga → Djidja BJ, Sim → Sim RU, Vapi → Vapi IN, Lob → Lop CN / Los Andes CL, Fam → Farmington US). `splitTrailingLocation` (`server/locationSearch.ts:216`) finds the trailing company name as a place and returns `{ query: "jobs at", location: "sofi" }`; `server/search.ts:754-776` applies that split before the D-765 company strip (`:888-925`), which then reads the post-split `searchText` ("jobs at") and finds no company; `server/jobExplorerStore.ts:719-755` applies `placeCandidate` before `resolveCompanySearchWordQuery` (`:437-461`, called at `:530` inside `readJobResults`), so the company strip also sees only "jobs at". The reverse order ("sofi jobs", "sofi careers") works because the trailing word is a job-search word, not a place.

## What to build (`owns`)

- **`server/search.ts`** (+ `server/search.test.ts`): when a trailing-place split is found and the split query names no company, try `stripCompanySearchWord` on the original query; if the stripped words name a listed company (and no stripped word is part of its name), answer as that company (`kind: "company-name"`, its jobs first) instead of the place split. Keep "jobs in phoenix" (the `in` form) as the Phoenix place, "phoenix jobs" as today, and "jobs at stripe" / "stripe careers" unchanged.
- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): the same check before applying `placeCandidate` — when `stripCompanySearchWord(query.q)` names a listed company, skip the place split and let `resolveCompanySearchWordQuery` search the company's jobs first (companyFirst), newest first. Keep D-795 place-only ("bengaluru jobs"), D-770/D-815 place splits and D-783 job-search-word strips unchanged.
- **`server/companySearch.ts`** (+ `server/companySearch.test.ts`): if the shared helper needs it, accept a leading `<company-search word> at <company>` pair for every word in `COMPANY_SEARCH_WORDS` ("openings at", "hiring at", "vacancies at", "positions at"), not only "jobs at"/"careers at"; a word that is part of a company's own name is never stripped.
- **`server/locationSearch.ts`** (+ `server/locationSearch.test.ts`): no change to the gazetteer or the place splitter's place rules; any company-name guard lives in the callers so "jobs in phoenix" stays a place.
- Red-first tests in `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/companySearch.test.ts`: "jobs at sofi", "careers at sofi", "jobs at snyk", "jobs at vanta", "jobs at zeta", "jobs at google" answer the company (its jobs first, count matching `<company> jobs`); "jobs in phoenix" stays the Phoenix place; "jobs at stripe", "stripe careers", "sofi jobs", "remote jobs", "jobs in bengaluru" and "engineer in bengaluru" keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/search.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `server/locationSearch.ts` and `server/companySearch.ts` with the open search rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "jobs at sofi", "careers at snyk" or "jobs at google" gets the company's jobs (or the company result with its honest count) instead of "0 jobs match this search".
- **Truth:** the count equals `<company> jobs`; no invented job or place; "jobs in phoenix" still means the city.
- **Unchanged:** "sofi jobs" (67), "jobs at stripe" (725), "stripe careers" (725), "jobs in phoenix" (256), "phoenix jobs" (30), "jobs in bengaluru", "remote jobs" and the Location box suggestions keep their answers.
- **Reversible and free:** query normalization only; no new field, route or dependency.

## Acceptance

- Red-first server tests; affected search, job-explorer and company-search suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs%20at%20sofi&offset=0` answers `total` 67 with SoFi's jobs first (matching `?q=sofi%20jobs`); `?q=careers%20at%20sofi&offset=0` answers 67; `?q=jobs%20at%20snyk&offset=0` answers 37; `?q=jobs%20at%20vanta&offset=0` answers 37; `?q=jobs%20at%20zeta&offset=0` answers 32; `GET https://skipwait.me/api/search?q=jobs%20at%20sofi&locationDetails=1&typos=1&offset=0` answers `kind: "company-name"`, `companies: ["sofi"]`, `total` 95; `?q=jobs%20at%20google&...` answers `kind: "company-name"`, `companies: ["google"]`; rendered `/jobs?q=jobs%20at%20sofi` shows the 67 jobs; `?q=jobs%20in%20phoenix` still answers the Phoenix place (256).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `6c6d5c739`): `GET https://skipwait.me/api/jobs/results` with `q=jobs%20at%20<company>` and `q=<company>%20jobs` for sofi, act, snyk, vanta, zeta, harper, prosper, duffel, junction, wave, arketa, jiga, sim, phoenix, vapi, lob, fam, google; `q=careers%20at%20sofi`, `q=openings%20at%20sofi`, `q=hiring%20at%20sofi`, `q=jobs%20in%20phoenix`, `q=phoenix%20jobs`; `GET https://skipwait.me/api/search` with `q=jobs%20at%20sofi`, `q=sofi%20jobs`, `q=jobs%20at%20vanta`, `q=vanta%20jobs`, `q=jobs%20at%20zeta`, `q=zeta%20jobs`, `q=jobs%20at%20google`; `/jobs?q=jobs%20at%20sofi` and `/jobs?q=sofi%20jobs` rendered HTML.
- `server/locationSearch.ts` (`splitTrailingLocation`); `server/search.ts` (`:754-776`, `:888-925`); `server/jobExplorerStore.ts` (`:437-461`, `:530`, `:719-755`); `server/companySearch.ts` (`stripCompanySearchWord`); `server/data/gazetteer.json`.
- D-765, D-771, D-783, D-795, D-770, D-815, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-jobs-at-company-place-alias: done — ceb606a3b — DeepSeek V4.1 Flash 1214 · 219a — 2026-12-20 — branch agent/queue/search-jobs-at-company-place-alias, [PR #3911](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3911). `stripCompanySearchWord` accepts every `COMPANY_SEARCH_WORDS` word before `at`; `server/search.ts` and `server/jobExplorerStore.ts` try the company-search-word reading before the trailing-place split when the stripped words name a listed company, so "jobs at sofi", "careers at sofi", "jobs at snyk", "jobs at vanta", "jobs at zeta" and "jobs at google" answer the company and its jobs first while "jobs in phoenix" stays the place and "jobs at stripe", "stripe careers", "sofi jobs", "remote jobs", "jobs in bengaluru" and "engineer in bengaluru" are unchanged. Red-first tests in `server/companySearch.test.ts`, `server/search.test.ts`, `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts`; focused 5 files / 905 tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 26,795 passed with only the 3 known macOS script flakes and 3 parallel flakes passing 57/57 alone; live readback pending the merge and deploys.
- SEARCH-jobs-at-company-place-alias: todo — registered by CEO review (D-843), 2026-12-20.
