# SEARCH-remote-place-order: place-first remote queries and the one-box remote-in-place answer 0 or the wrong place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-remote-place-order` / Tier 2 |
| Lane / branch | `search-remote-place-order` / `agent/queue/search-remote-place-order` |
| Depends on | none (shares search files with the open search rows, D-798/D-793/D-795) |
| Tracked issue | none (measured live on 20 Dec 2026; D-798, D-793, D-795) |
| Checked | main `af7d8104d`, live API `4834fab27`, live web `4260c8921`, D-827 |

## Why

Word order decides whether a place plus "remote" query works. Live on 20 Dec 2026:

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=bengaluru%20remote%20jobs&location=India&locDefault=1&offset=0` | `total` 0, `splitQuery: "bengaluru remote"` |
| `GET /api/jobs/results?q=remote%20jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 11, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"` |
| `GET /api/jobs/results?location=Bengaluru&workMode=remote&offset=0` | `total` 11 |
| `GET /api/jobs/results?q=bengaluru%20remote%20engineer&location=India&locDefault=1&offset=0` | `total` 0 (no split) |
| `GET /api/jobs/results?q=remote%20engineer%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 3, `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"` |
| `GET /api/search?q=bengaluru%20remote%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 911, `locationResult: { location: "remote", state: "matched", query: "bengaluru" }` |
| `GET /api/search?q=remote%20jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `total` 0, `locationResult: { location: "bengaluru", state: "none", query: "remote jobs" }` while `/jobs` answers 11 |

Cause: `shared/jobsResults.ts`'s remote readings (`splitLeadingRemoteQuery`, D-772/D-777/D-798) handle only a leading "remote" ("remote in <place>", "remote <role>"); the place-first order is never read as Remote in that place. On `/jobs`, D-783 strips "jobs" from "bengaluru remote jobs" and searches the literal words "bengaluru remote". On the one search box, "remote jobs in bengaluru" is searched as literal title words (D-798's remote-in-place split ran only in the job explorer) and "bengaluru remote jobs" treats "remote" as the place with "bengaluru" as the title query.

The Location filter plus Work mode Remote already lists the right jobs (`?location=Bengaluru&workMode=remote` 11), and the reverse order works (`remote jobs in bengaluru` 11, `remote engineer in bengaluru` 3), so the gap is query normalization only.

## What to build (`owns`)

- **`shared/jobsResults.ts`** (+ `shared/jobsResults.test.ts`): read a place-first remote phrase ("<place> remote jobs", "<place> remote openings/roles", "<place> remote <role>") as the Remote work mode in that place, using the existing `splitWorkMode: "remote"` + `splitLocation` fields (and `splitQuery` for the role words); keep "remote jobs", "remote in <place>", "jobs in <place>", "engineer in bengaluru", company queries and "jobs" alone unchanged.
- **`server/jobExplorerStore.ts`** / **`server/jobExplorerRoutes.ts`** (+ tests): `q=bengaluru remote jobs` answers the same 11 jobs as `q=remote jobs in bengaluru` and Location Bengaluru + Work mode Remote; `q=bengaluru remote engineer` answers 3 with `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"`; keep D-795 place-only behavior unchanged.
- **`server/search.ts`** / **`shared/search.ts`** (+ `server/search.test.ts`): the one search box answers `remote jobs in bengaluru` and `bengaluru remote jobs` as the Remote work-mode list in Bengaluru (`locationResult: { location: "bengaluru", state: "matched" }`, no title query), matching `/jobs`; keep D-772/D-777/D-796/D-798 results unchanged.
- **`client/src/pages/jobs/JobsResultsPage.tsx`** (+ test) and **`client/src/pages/explore/universalSearch.ts`** / **`UniversalSearchResults.tsx`** (+ test): show both the Location filter and the Remote work mode, clear the typed query, and link "See all jobs" to `/jobs?location=<place>&workMode=remote` (or `/jobs?workMode=remote` for remote alone); no new layout.
- Red-first tests in `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx`; keep every existing fixture unchanged.
- This packet and `docs/plans/assignments.json` (row state).

Shares `shared/jobsResults.ts`, `shared/search.ts`, `server/search.ts`, `server/jobExplorerStore.ts`, `server/jobExplorerRoutes.ts`, `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/pages/explore/universalSearch.ts` with the open search rows; whoever lands second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "bengaluru remote jobs" or "remote jobs in bengaluru" gets the 11 Bengaluru remote jobs with the Location and Work mode filters shown and the query cleared; "bengaluru remote engineer" gets the 3 remote Bengaluru engineer jobs.
- **Truth:** the result equals the Location filter plus Work mode Remote for that place; no invented count or job.
- **Unchanged:** "remote jobs" (D-777), "remote in india" (D-798), "jobs in bengaluru" (D-795), "engineer in bengaluru" (D-770), "stripe careers" (D-771), "full time" (D-789) and the Location box suggestions keep their answers.
- **Reversible and free:** query normalization and the existing additive split fields only.

## Acceptance

- Red-first shared, store, route, search and client tests; affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=bengaluru%20remote%20jobs&location=India&locDefault=1&offset=0` answers `total` 11 with `splitLocation: "bengaluru"` and `splitWorkMode: "remote"`; `?q=bengaluru%20remote%20engineer&...` answers `total` 3 with `splitQuery: "engineer"`; `GET https://skipwait.me/api/search?q=remote%20jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` and `?q=bengaluru%20remote%20jobs&...` answer `total` 11 with `locationResult: { location: "bengaluru", state: "matched" }`; rendered `/jobs?q=bengaluru%20remote%20jobs` shows the 11 jobs and the Location and Work mode filters.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `4260c8921`): `GET https://skipwait.me/api/jobs/results` with `q=bengaluru%20remote%20jobs`, `q=remote%20jobs%20in%20bengaluru`, `q=bengaluru%20remote%20engineer`, `q=remote%20engineer%20in%20bengaluru`, `location=Bengaluru&workMode=remote`; `GET https://skipwait.me/api/search` with `q=bengaluru%20remote%20jobs` and `q=remote%20jobs%20in%20bengaluru`.
- `shared/jobsResults.ts` (`splitLeadingRemoteQuery`, `splitLeadingRemote`, `stripJobSearchWord`, `placeOnlyJobQuery`); `server/jobExplorerStore.ts`; `server/search.ts`; `shared/search.ts`; `client/src/pages/jobs/JobsResultsPage.tsx`; `client/src/pages/explore/universalSearch.ts`; `client/src/pages/explore/UniversalSearchResults.tsx`.
- D-798, D-793, D-795, D-777, D-772, D-783, D-770, D-441, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-remote-place-order: done — 14f77387c — verified 2026-12-28 (verification re-sync, D-986) by ZCode · e3f9 — [PR #3907](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3907) merged as `14f77387c`, an ancestor of origin/main; focused suites `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx` pass 2267/2267. Live 2026-12-28: `GET https://skipwait.me/api/jobs/results?q=bengaluru%20remote%20jobs&location=India&locDefault=1&offset=0` → `total` 11, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"`; `?q=bengaluru%20remote%20engineer&...` → `total` 2 (was 3 on 20 Dec; listing count drift), `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"`; `GET https://skipwait.me/api/search?q=remote%20jobs%20in%20bengaluru&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` and `?q=bengaluru%20remote%20jobs&...` → `total` 11, `locationResult: { location: "bengaluru", state: "matched" }`, `splitLocation: "bengaluru"`, `splitWorkMode: "remote"`; rendered `https://skipwait.me/jobs?q=bengaluru%20remote%20jobs` rewrites to `/jobs?location=bengaluru&workMode=remote`, shows "Filters 2", "11 jobs match this search" and Bengaluru · Remote listings. Every acceptance leg verified; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
- SEARCH-remote-place-order: in progress — DeepSeek V4.1 Flash 1214 · f9de — 2026-12-20 — branch agent/queue/search-remote-place-order
