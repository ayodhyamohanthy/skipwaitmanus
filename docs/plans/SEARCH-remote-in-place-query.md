# SEARCH-remote-in-place-query: "remote in india" and "remote jobs in india" answer the wrong jobs or 0 in the one search box while the Remote work mode in India has 205

| Field | Value |
|---|---|
| Task / tier | `SEARCH-remote-in-place-query` / Tier 2 |
| Lane / branch | `search-remote-in-place-query` / `agent/queue/search-remote-in-place-query` |
| Packet | `docs/plans/SEARCH-remote-in-place-query.md` |
| Checked | main `6de6f114c`, D-813 |
| Depends on | none (shares the search files with the open `JOBS-remote-in-place`, D-798) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "remote in india", "remote in bengaluru" and
"remote jobs in india" are common ways a seeker asks for remote work in a place. D-798
(`JOBS-remote-in-place`) fixes the `/jobs` page for these phrases; the one search box (`/api/search`,
`/explore`) has the same gap and no row covers it.

Live on 20 Dec 2026 (main `6de6f114c`, API `68af2fde3`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/search?q=remote%20in%20india&locationDetails=1&offset=0` | `kind: "company-name"`, `total` 1505, `discovered: ["Remote"]`, `locationResult: { location: "india", state: "matched", query: "remote" }` |
| `GET https://skipwait.me/api/search?q=remote%20in%20bengaluru&locationDetails=1&offset=0` | `kind: "company-name"`, `total` 1505 (not the 11 remote Bengaluru jobs) |
| `GET https://skipwait.me/api/search?q=remote%20jobs%20in%20india&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 0, `locationResult: { location: "india", state: "none", query: "remote jobs" }` |
| `GET https://skipwait.me/api/search?q=remote%20engineer%20in%20india&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 11878 (all engineer jobs, remote first) |
| `GET https://skipwait.me/api/search?q=remote%20in%20india&loc=India&locationDetails=1&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/search?q=remote%20in%20india&loc=Remote&locationDetails=1&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=India` | `total` 205 |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=Bengaluru` | `total` 11 |
| `GET https://skipwait.me/api/search?q=remote%20jobs&offset=0` | 20 jobs, `total` 4710, `locationResult: { location: "remote", state: "matched" }` (D-777 works) |
| `GET https://skipwait.me/api/search?q=remote%20data%20analyst&locationDetails=1&offset=0` | `locationResult: { location: "remote", state: "matched", query: "data analyst" }` (D-772 works) |

Source on main `6de6f114c`:

- `server/search.ts:670` — `splitTrailingLocation(query)` runs first, so "remote in india" splits to
  query "remote" and location "india"; `:684` `isRemoteJobsQuery("remote in india")` is null (not a
  bare remote-jobs phrase); `:696` `splitLeadingRemote("remote")` is null (needs at least two tokens),
  so the leading "remote" is never read as the Remote work mode when a place follows.
- `server/search.ts:149,195` — `rankedSearchJobs` / `rankedSearchPage` support `workMode: "remote"`
  (D-777) and `"place"` (D-795) but not remote + place together.
- `shared/jobsResults.ts:178-205` — `splitLeadingRemote` returns the rest as the query ("in india")
  with location "remote"; the one search box never combines it with a place.
- `shared/search.ts:101-153` — `searchResponseSchema` has `splitQuery` and `splitPlaceOnly` but no
  `splitWorkMode` / `splitLocation`.
- `client/src/pages/explore/universalSearch.ts:164` and `UniversalSearchResults.tsx:91-117` — the
  one-box state and the "See all jobs" link have no remote-in-place reading.

No open row or pull request covers the one search box for "remote in <place>": `JOBS-remote-in-place`
(D-798) owns `/jobs` only (`shared/jobsResults.ts`, `server/jobExplorerStore.ts`,
`client/src/pages/jobs/JobsResultsPage.tsx`); `SEARCH-remote-prefix-query` (D-772) is a leading
"remote" with the rest as title words; `SEARCH-remote-jobs-query` (D-777) is bare "remote jobs" /
"remote roles" / "remote work"; `SEARCH-jobs-in-place-query` (D-795) is place-only job queries;
`LOC-typeahead` (D-464) is the location typeahead and inline place split.

## What to build (`owns`)

- **`server/search.ts`**:
  - when the query starts with "remote" (optionally followed by a job-search word such as "jobs" or
    "roles") and the remaining words are "in <place>" or a trailing place, read the Remote work mode
    in that place: `workMode: "remote"` plus the location filter (the same catalog read as D-777 /
    D-795), returning `kind: "job-title"`, the place's remote jobs, `total` = the remote-in-place
    count (India 205, Bengaluru 11, United States 2214, London 74), `locationResult: { location:
    <place>, state: "matched" }`, and additive `splitWorkMode: "remote"` and `splitLocation: <place>`
    (no `splitQuery`);
  - an explicit `loc` or `workMode` the seeker chose still wins; "remote data analyst" (D-772),
    "remote jobs" (D-777), "engineer in bengaluru" (D-770), "jobs in bengaluru" (D-795) and every
    existing fixture stay unchanged.
- **`shared/search.ts`**: optional `splitWorkMode: z.literal("remote")` and `splitLocation` (trimmed,
  1–160 chars) on `searchResponseSchema` (strict, absent when no split); keep the existing
  `splitQuery` / `splitPlaceOnly` refinements.
- **`client/src/pages/explore/universalSearch.ts`** and **`UniversalSearchResults.tsx`**: carry
  `splitWorkMode` / `splitLocation` into the one-box state; when present, the "See all jobs" link
  goes to `/jobs?workMode=remote&location=<place>`, the paged list uses the place, and the alert
  offer is hidden (a remote-in-place query is not a saved title alert).
- **Tests (red first):** `server/search.test.ts` (the live queries above, `locationResult`, `total`,
  `splitWorkMode`/`splitLocation`, explicit `loc` winning, unchanged controls), `shared/search.test.ts`
  (strict schema accepts and refuses `splitWorkMode`/`splitLocation`), and
  `client/src/pages/explore/universalSearch.test.tsx` (the "See all jobs" link and the hidden alert
  offer).
- **`design/goal-ui/captures/search-remote-in-place-query/`**: 1280/390 captures of `/explore?q=remote%20in%20india`
  with synthetic fixtures, plus `PROOF.md`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/search.ts`, `shared/search.ts`, `client/src/pages/explore/universalSearch.ts` and
`UniversalSearchResults.tsx` with the open `JOBS-remote-in-place`, `SEARCH-employment-type-jobs-query`,
`SEARCH-work-mode-phrases`, `SEARCH-company-title-query` and `LOC-typeahead` rows; whoever lands
second merges current main and keeps both changes. No schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any visitor** typing "remote in india", "remote in bengaluru", "remote jobs in india" or
  "remote engineer in india" in the one box sees the remote jobs in that place, with the place named
  and the "See all jobs" link opening `/jobs?workMode=remote&location=<place>`.
- **Truth:** the jobs are the catalog's own `workMode = 'remote'` jobs in that place; no invented
  job or count; an explicit place or work mode the seeker chose still wins.
- **First page and other inputs unchanged:** "remote data analyst" (D-772), "remote jobs" (D-777),
  "engineer in bengaluru" (D-770), "jobs in bengaluru" (D-795), company-name, job-link and job-title
  answers stay as today.
- **Failure stays honest:** a failed catalog read keeps `catalogState: "unavailable"` and the
  existing error answers; an invalid query keeps its 400.
- **No new cost or risk:** reuses the existing remote work-mode and place reads; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts`, `shared/search.test.ts` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected search and explore suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=remote%20in%20india&locationDetails=1&offset=0`
  answers the 205 remote India jobs with `locationResult: { location: "india", state: "matched" }`
  and `splitWorkMode: "remote"` / `splitLocation: "india"`; `/explore?q=remote%20in%20india` shows
  them and the "See all jobs" link opens `/jobs?workMode=remote&location=india`; `q=remote jobs`,
  `q=remote data analyst`, `q=engineer in bengaluru` and `q=jobs in bengaluru` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `6de6f114c`, API `68af2fde3`): `GET /api/search?q=remote%20in%20india`,
  `?q=remote%20in%20bengaluru`, `?q=remote%20jobs%20in%20india`, `?q=remote%20engineer%20in%20india`,
  `?loc=India`, `?loc=Remote`, `?q=remote%20jobs`, `?q=remote%20data%20analyst`;
  `GET /api/jobs/results?workMode=remote&location=India` (205), `&location=Bengaluru` (11),
  `&location=United%20States` (2214), `&location=London` (74).
- `server/search.ts:149,195,670,684,696,709,716`; `shared/jobsResults.ts:178-205`;
  `shared/search.ts:101-153`; `client/src/pages/explore/universalSearch.ts:164`;
  `client/src/pages/explore/UniversalSearchResults.tsx:91-117`; `docs/plans/JOBS-remote-in-place.md`.
- D-503, D-798, D-772, D-777, D-770, D-795, D-464, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-remote-in-place-query: done — 3c4ddec3e — new-provider-18/deepseekv4.1-flash-1214 · c8dc — 2026-12-20 — branch agent/queue/search-remote-in-place-query. A leading "remote" (optionally with a job-search word) plus "in <place>" or a trailing place now reads the Remote work mode in that place in the one search box: `server/search.ts` returns `kind: "job-title"`, the place's remote jobs (`workMode: "remote"` + the place filter), `locationResult: { location: <place>, state: "matched" }` and additive `splitWorkMode: "remote"` / `splitLocation: <place>`; role words ("remote engineer in india") stay the title search; an explicit location wins and the connection default does not; `shared/search.ts` adds the optional strict fields; the explore client carries them, hides the alert offer and links "See all jobs" to `/jobs?workMode=remote&location=<place>` (with `q` when role words remain). Red-first tests: `server/search.test.ts` 17 new (269 pass), `shared/search.test.ts` 5 new, `client/src/pages/explore/universalSearch.test.tsx` 3 new (66 pass); captures 1280/390 in `design/goal-ui/captures/search-remote-in-place-query/` (4 scenarios passed, no overflow, no unmocked calls); `pnpm check`, design-token audit, migration lint, deploy triggers, queue canonical and `pnpm build` pass; full vitest 26,236 passed / 70 skipped with 6 unrelated failures (3 pre-existing macOS script tests failing on main too, 3 parallel-load tests passing alone on re-run). Live readback after deploy pending.
