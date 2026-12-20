# SEARCH-role-company-place-alias: "sofi engineer" and "engineer at sofi" answer 0 jobs because the company name is also a place alias

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-company-place-alias` / Tier 2 |
| Lane / branch | `search-role-company-place-alias` / `agent/queue/search-role-company-place-alias` |
| Depends on | none (follows D-843 `SEARCH-jobs-at-company-place-alias`; shares `server/search.ts` and `server/jobExplorerStore.ts` with the open search rows) |
| Tracked issue | none (measured live on 20 Dec 2026; D-843, D-790, D-815, D-770, D-765) |
| Checked | main `5989e243c`, live API `f3d46a346`, live web `6aa70aba2`, D-864 |

## Why

D-843 fixed "jobs at <company>" and "careers at <company>" when the company name is also a place alias (SoFi → Sofia, Snyk → Sneek, Vanta → Vantaa, Zeta → Zeta, Google → Topeka, Act → Waco, …). The same place reading still wins for a role word beside the company — "<company> <role>", "<role> <company>", "<role> at <company>" and "<role> in <company>" — so those queries answer 0 jobs on `/jobs` and the wrong list on the one search box. Live on 20 Dec 2026 (API `f3d46a346`, web `6aa70aba2`):

| Query (`GET /api/jobs/results?q=…&offset=0`) | Answer | Control |
|---|---|---|
| `sofi engineer` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "sofi"` | `stripe engineer` 157 |
| `engineer sofi` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "sofi"` | `engineer stripe` 157 |
| `sofi software engineer` | `total` 0, `splitQuery: "software engineer"`, `splitLocation: "sofi"` | `stripe software engineer` 50 |
| `software engineer sofi` | `total` 0, `splitQuery: "software engineer"`, `splitLocation: "sofi"` | `software engineer stripe` 50 |
| `engineer at sofi` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "sofi"` | `engineer at stripe` 157 |
| `software engineer at sofi` | `total` 0, `splitQuery: "software engineer at"`, `splitLocation: "sofi"` | `engineer at openai` 407 |
| `engineer at snyk` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "snyk"` | `snyk jobs` 37 |
| `engineer at vanta` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "vanta"` | `vanta jobs` 37 |
| `engineer at zeta` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "zeta"` | `zeta jobs` 32 |
| `engineer at google` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "google"` | `google jobs` 4 |
| `engineer at act` | `total` 0, `splitQuery: "engineer at"`, `splitLocation: "act"` | `act jobs` 559 |
| `engineer in sofi` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "sofi"` | `engineer in phoenix` 112 (the city) |
| `engineer in snyk` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "snyk"` | `jobs in phoenix` 252 |
| `engineer in vanta` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "vanta"` | `sofi jobs` 67 |
| `engineer in google` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "google"` | `jobs at sofi` 67 (D-843) |

The one search box answers the same way: `GET /api/search?q=sofi%20engineer&locationDetails=1&typos=1&offset=0` → `kind: "job-title"`, `total` 11878, `locationResult: { location: "sofi", state: "none", query: "engineer" }` (every engineer job, not SoFi's) while `?q=stripe%20engineer` → `total` 157 with no `locationResult`; `?q=engineer%20at%20sofi` → `total` 14, `locationResult: { location: "sofi", state: "none", query: "engineer at" }` while `?q=engineer%20at%20stripe` → `total` 157; `?q=engineer%20at%20snyk`, `?q=engineer%20at%20vanta`, `?q=engineer%20at%20zeta`, `?q=engineer%20at%20act` and `?q=engineer%20at%20google` all answer `total` 14 with the same `engineer at` query; `?q=engineer%20in%20sofi` answers `total` 11878 with `locationResult: { location: "sofi", state: "none", query: "engineer" }`.

Cause: `splitTrailingLocation` (`server/locationSearch.ts:232`) and `splitLeadingLocation` (`:270`) read the company name as a place because `server/data/gazetteer.json` holds exact aliases for these company names (SoFi → Sofia, Snyk → Sneek, Vanta → Vantaa, Zeta → Zeta, Google → Topeka, Act → Waco, Wave → Wavre, Harper → Harper, Prosper → Prosper, Duffel → Duffel, Junction → Junction City, Arketa → Arcata, Jiga → Djidja, Sim → Sim, Phoenix → Phoenix, Vapi → Vapi, Lob → Lop, Fam → Farmington). `server/search.ts:754-776` and `server/jobExplorerStore.ts:719-755` apply that split before the mixed company+title reading (`companyNameSearchSql`, D-790/D-611), and the D-843 guard (`server/search.ts:778-796`, `server/jobExplorerStore.ts:810-818`) only covers a company-search word plus "at" (`jobs at sofi`), not a role word beside the company. The mixed reading already works when the company name is not a place alias (`stripe engineer` 157, `engineer at stripe` 157).

## What to build (`owns`)

- **`server/search.ts`** (+ `server/search.test.ts`): when a trailing or leading place split yields a location that names a listed company (normalised company name equals the split location) and the split location is not the place's own name (it is only a gazetteer alias, so `sofi` is SoFi, not Sofia), prefer the company reading — the same mixed company+title path that `stripe engineer` and `engineer at stripe` already use — for a role word beside the company (`sofi engineer`, `engineer sofi`, `sofi software engineer`, `software engineer sofi`), the "at" connector (`engineer at sofi`, `software engineer at sofi`) and the "in" form (`engineer in sofi`). Keep `engineer in phoenix` (the city's own name) as the Phoenix place, `jobs in phoenix` as the place, `phoenix jobs` as today, `jobs at sofi` (D-843) and `stripe engineer` / `engineer at stripe` unchanged.
- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): the same guard before applying `placeCandidate` (trailing or leading) so `q=sofi engineer`, `q=engineer sofi`, `q=sofi software engineer`, `q=software engineer sofi`, `q=engineer at sofi`, `q=software engineer at sofi` and `q=engineer in sofi` answer SoFi's matching jobs (companyFirst, newest first) with no `splitLocation`; keep D-795 place-only, D-770/D-815 place splits, D-783 job-search-word strips and D-843 unchanged.
- **`server/locationSearch.ts`** (+ `server/locationSearch.test.ts`): no change to the gazetteer or the place splitter's place rules; the company-name guard lives in the callers so `engineer in phoenix` stays a place.
- Red-first tests in `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/locationSearch.test.ts`: `sofi engineer`, `engineer sofi`, `sofi software engineer`, `software engineer sofi`, `engineer at sofi`, `software engineer at sofi`, `engineer in sofi`, `engineer at snyk`, `engineer at vanta`, `engineer at zeta`, `engineer at google` answer the company reading (matching `<company> <role>` / `<company> jobs` counts); `engineer in phoenix`, `jobs in phoenix`, `phoenix jobs`, `jobs at sofi`, `stripe engineer`, `engineer at stripe`, `remote jobs` and `jobs in bengaluru` keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/search.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts` and `server/locationSearch.ts` with the open search rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "sofi engineer", "engineer at sofi" or "software engineer at sofi" gets SoFi's matching jobs instead of "0 jobs match this search" or every engineer job.
- **Truth:** the result equals the company's matching jobs (`<company> <role>`), no invented job or place; "engineer in phoenix" still means the city.
- **Unchanged:** `stripe engineer` (157), `engineer at stripe` (157), `engineer in phoenix` (112), `jobs in phoenix` (252), `phoenix jobs` (30), `jobs at sofi` (67), `sofi jobs` (67), `remote jobs` and the Location box suggestions keep their answers.
- **Reversible and free:** query normalization only; no new field, route or dependency.

## Acceptance

- Red-first server tests; affected search, job-explorer and location suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=sofi%20engineer&offset=0` answers SoFi's matching jobs with no `splitLocation`; `?q=engineer%20at%20sofi&offset=0`, `?q=software%20engineer%20at%20sofi&offset=0` and `?q=engineer%20in%20sofi&offset=0` answer the same; `?q=engineer%20at%20snyk&offset=0` answers Snyk's matching jobs; `GET https://skipwait.me/api/search?q=sofi%20engineer&locationDetails=1&typos=1&offset=0` answers SoFi's matching jobs with no `locationResult`; `?q=engineer%20in%20phoenix` still answers the Phoenix place (112).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `f3d46a346`, web `6aa70aba2`): `GET https://skipwait.me/api/jobs/results` with `q=sofi%20engineer`, `q=engineer%20sofi`, `q=sofi%20software%20engineer`, `q=software%20engineer%20sofi`, `q=engineer%20at%20sofi`, `q=software%20engineer%20at%20sofi`, `q=engineer%20at%20snyk`, `q=engineer%20at%20vanta`, `q=engineer%20at%20zeta`, `q=engineer%20at%20google`, `q=engineer%20at%20act`, `q=engineer%20in%20sofi`, `q=engineer%20in%20snyk`, `q=engineer%20in%20vanta`, `q=engineer%20in%20google`, `q=stripe%20engineer`, `q=engineer%20stripe`, `q=stripe%20software%20engineer`, `q=engineer%20at%20stripe`, `q=engineer%20at%20openai`, `q=engineer%20in%20phoenix`, `q=jobs%20in%20phoenix`, `q=sofi%20jobs`, `q=jobs%20at%20sofi`; `GET https://skipwait.me/api/search` with `q=sofi%20engineer`, `q=engineer%20at%20sofi`, `q=sofi%20software%20engineer`, `q=engineer%20in%20sofi`, `q=engineer%20at%20snyk`, `q=engineer%20at%20vanta`, `q=engineer%20at%20zeta`, `q=engineer%20at%20act`, `q=engineer%20at%20google`, `q=stripe%20engineer`, `q=engineer%20at%20stripe`, `q=engineer%20in%20phoenix`.
- `server/locationSearch.ts:232,270`; `server/search.ts:754-796`; `server/jobExplorerStore.ts:719-755,810-818`; `server/companySearch.ts`; `server/data/gazetteer.json`.
- D-843, D-790, D-815, D-770, D-765, D-783, D-795, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-role-company-place-alias: done — a2efb07a2 — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-20 — branch agent/queue/search-role-company-place-alias — role + company queries read the listed company when the split place is only a gazetteer alias (`sofi engineer`, `engineer at sofi`, `engineer in sofi`, `engineer at snyk/vanta/zeta/google`); `engineer in phoenix` stays the city; red-first tests in `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/locationSearch.test.ts`; 6 focused files/1391 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` clean; required CI, landing and live readback follow.
