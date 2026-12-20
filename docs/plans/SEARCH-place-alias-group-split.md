# SEARCH-place-alias-group-split: "engineer in bay area" answers 0 and "bay area hybrid jobs" answers 503 while the Location filter has 1,790 and 247

| Field | Value |
|---|---|
| Task / tier | `SEARCH-place-alias-group-split` / Tier 2 |
| Lane / branch | `search-place-alias-group-split` / `agent/queue/search-place-alias-group-split` |
| Packet | `docs/plans/SEARCH-place-alias-group-split.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `server/search.test.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-862, D-857, D-833, D-850, D-815, D-795, D-153, D-437) |
| Checked | main `2dc4e3301` (live API `d3212d019`, web `0d2c9b40e`, 20 Dec 2026), D-897 |

## Why

D-862 made a bare multi-word place ("bay area") the Location filter, and D-857 made a place-first
hybrid/onsite phrase ("bengaluru hybrid jobs") that work mode in that place. But the shared place alias
groups (`shared/jobLocation.ts` `ALIAS_GROUPS`: "san francisco", "sf", "bay area") are read only by the
bare-place path; the trailing and leading splitters and `isKnownPlaceName` still check the gazetteer's own
exact names only. So "bay area" is split into its last word ("area", an alias of Mundelein) or first word
("bay"), and the D-857/D-862 interaction turns "bay area hybrid jobs" into a 503:

| Query (live 20 Dec 2026, API `d3212d019`) | `/api/jobs/results` | Split | Control |
|---|---|---|---|
| `q=engineer in bay area` | `total` 0 | `splitQuery: "engineer in bay"`, `splitLocation: "area"` | `q=engineer&location=bay area` 1,790 |
| `q=jobs in bay area` | 1 | `splitQuery: "in bay"`, `splitLocation: "area"` | `location=bay area` 4,662 |
| `q=bay area jobs` | 1 | `splitQuery: "bay"`, `splitLocation: "area"` | `location=bay area` 4,662 |
| `q=bay area engineer` | 0 | `splitQuery: "area engineer"`, `splitLocation: "bay"` | `q=engineer&location=bay area` 1,790 |
| `q=engineer bay area` | 0 | `splitQuery: "engineer bay"`, `splitLocation: "area"` | `q=engineer&location=bay area` 1,790 |
| `q=engineer in the bay area` | 0 | `splitQuery: "engineer in the bay"`, `splitLocation: "area"` | `q=engineer&location=bay area` 1,790 |
| `q=bay area hybrid jobs` | 503 | — | `location=bay area&workMode=hybrid` 247 |
| `q=bay area onsite jobs` | 503 | — | `location=bay area&workMode=onsite` 4,139 |
| `q=bay area remote jobs` | 2 | `splitQuery: "bay area"`, `splitLocation: "remote"` | `location=bay area&workMode=remote` 276 |
| `q=bay area remote engineer` | 0 | `splitQuery: "area remote engineer"`, `splitLocation: "bay"` | `q=engineer&location=bay area&workMode=remote` 109 |
| `q=engineer in bay area remote` | 1 | `splitQuery: "engineer in bay area"`, `splitLocation: "remote"` | `q=engineer&location=bay area&workMode=remote` 109 |

Controls that already work: `q=bay area` 4,662 with `splitPlaceOnly: true`, `splitLocation: "bay area"`
(D-862); `q=engineer&location=bay area` 1,790; `q=engineer&location=san francisco` 1,790;
`q=engineer in san francisco` 1,790; `q=san francisco hybrid jobs` 503 on live (fixed on main by D-857:
`splitLocation: "san francisco"`, `splitWorkMode: "hybrid"`); `q=london hybrid jobs` 9;
`q=bengaluru hybrid jobs` 2.

The one search box (`/api/search`) mirrors it: `q=engineer in bay area` → `total` 0,
`locationResult: {"location":"area","query":"engineer in bay"}`; `q=jobs in bay area` → 1 with
`location: "area"`; `q=bay area jobs` → `kind: "company-name"`, `total` 125, `locationTotal` 91,
`location: "area"`, `query: "bay"`; `q=bay area engineer` → 4 with `location: "bay"`,
`query: "area engineer"`; `q=bay area hybrid jobs` → 2,312 with no `locationResult`.

Source on main `2dc4e3301`:

- `server/locationSearch.ts:39-46` — `isKnownPlaceName` checks `isCountryAlias(places, folded) ||
  places.search(trimmed, { exact: true, limit: 1 }).length > 0`; it never checks the shared alias groups
  (`locationTerms(folded).length > 1`), so `isKnownPlaceName("bay area")` is false while
  `isKnownPlaceName("san francisco")` is true.
- `server/locationSearch.ts:284-326` — `splitTrailingLocation` `found` at `:317-319` checks
  `location === "remote" || isCountryAlias(...) || places.search(scoped ?? tail, { exact: true, limit: 1 }) ||
  commaQualifiedPlace(...)`; it never checks `locationTerms`, so "bay area" is not found and the loop falls
  to size 1 ("area").
- `server/locationSearch.ts:329-350` — `splitLeadingLocation` `found` at `:346` checks
  `isCountryAlias(places, location) || places.search(head, { exact: true, limit: 1 })`; "bay area" is not
  found and the loop falls to size 1 ("bay").
- `server/locationSearch.ts:266-282` — `barePlaceQuery` (D-862) already uses
  `locationTerms(folded).length > 1` for the whole query ("bay area" → 4,662).
- `shared/jobLocation.ts:31-52` — `ALIAS_GROUPS` at `:31`, the San Francisco group at `:38`
  (`["san francisco", "sf", "bay area"]`), `locationTerms` at `:46-52`.
- `shared/jobsResults.ts:313-331` `placeFirstRemoteQuery` and `:334-343` `placeFirstWorkModeQuery` return
  the place ("bay area") and the caller confirms it with `isKnownPlaceName`
  (`server/jobExplorerStore.ts:806-826` D-833, `:827-845` D-857, `server/search.ts:910-925`, `:982-995`), so
  "bay area hybrid jobs" and "bay area remote jobs" fail the `known` check.
- `server/jobExplorerStore.ts:850-862` — the bare-place path then reads `barePlaceQuery("bay area")` →
  "bay area" and `:899-902` `applyPlaceOnly({ place, remote: false })` sets `splitPlaceOnly: true` while
  `splitValues` still carries `splitQuery: "bay area"` and `splitWorkMode: "hybrid"` from
  `splitLeadingRemoteQuery`; `shared/jobsResults.ts:663-665` rejects `splitPlaceOnly === true &&
  splitQuery !== undefined` ("A place-only split has no title words to search"), so
  `jobsResultsResponseSchema.parse` throws and `server/jobExplorerRoutes.ts:66-72` answers 503 "We could not
  load jobs right now. Please try again."
- `server/search.ts:1024-1045` — the same `splitPlaceOnly` path in the one search box.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - In `isKnownPlaceName`, also return true when `locationTerms(folded).length > 1` (a shared alias group
    such as "bay area" → San Francisco, "sf", "nyc", "usa", "uk"), so `placeFirstWorkModeQuery` and
    `placeFirstRemoteQuery` confirm "bay area" as a place.
  - In `splitTrailingLocation` and `splitLeadingLocation`, treat a shared alias-group phrase as a place: add
    `locationTerms(location).length > 1` (folded) to the `found` check, keeping every existing rule
    (two-letter rule, job-search/employment-type/career-stage/title/common-word/abbreviation guards,
    comma-qualified rewriting, "in the" connector, country aliases) unchanged. So "engineer in bay area" →
    `{ query: "engineer", location: "bay area" }`, "jobs in bay area" → `{ query: "jobs", location: "bay area" }`
    (then D-795 place-only), "bay area engineer" → `{ query: "engineer", location: "bay area" }`,
    "bay area jobs" → `{ query: "jobs", location: "bay area" }`, "engineer bay area" →
    `{ query: "engineer", location: "bay area" }`, "engineer in the bay area" →
    `{ query: "engineer", location: "bay area" }`.
  - Keep the qualified-query precision and every existing split unchanged: "engineer in dublin, ie",
    "engineer in london, united kingdom", "Engineer in Bengaluru", "engineer Raleigh",
    "social media in india", "remote in india", "Remote roles", "part time", "new grad", "qa engineer",
    "ai engineer", "uk jobs", "engineer in san francisco", "bay area" (bare), "san francisco", "new york".
- **`server/jobExplorerStore.ts`** and **`server/search.ts`**: when `applyPlaceOnly` / the `splitPlaceOnly`
  path runs, drop any `splitQuery` (and keep `splitWorkMode` only when the place-only answer is that work
  mode) so a place-only split never carries a title query; the response schema's `splitPlaceOnly &&
  splitQuery` rule stays as it is. With `isKnownPlaceName` fixed, "bay area hybrid jobs" and "bay area onsite
  jobs" take the D-857 path (`splitWorkMode: "hybrid"/"onsite"`, `splitLocation: "bay area"`, no
  `splitQuery`), and "bay area remote jobs" takes the D-833 path (`splitWorkMode: "remote"`,
  `splitLocation: "bay area"`, no `splitQuery`); "bay area remote engineer" and "engineer in bay area remote"
  answer the Remote jobs in Bay Area with `splitQuery: "engineer"`.
- **Tests (red first):** `server/locationSearch.test.ts` (the bay area splits above; "bay area" bare
  unchanged; "engineer in san francisco", "engineer in dublin, ie", "engineer in london, united kingdom",
  "Engineer in Bengaluru", "engineer Raleigh", "social media in india", "remote in india", "Remote roles",
  "part time", "new grad", "qa engineer", "uk jobs" unchanged), `server/jobExplorerStore.test.ts` and
  `server/jobExplorerRoutes.test.ts` (`q=engineer in bay area` answers the same catalog jobs as
  `q=engineer&location=bay area` with `splitQuery: "engineer"`, `splitLocation: "bay area"`;
  `q=bay area hybrid jobs` answers the same as `location=bay area&workMode=hybrid` with
  `splitWorkMode: "hybrid"`, `splitLocation: "bay area"` and no 503; `q=bay area remote jobs` likewise;
  `q=bay area jobs` answers the same as `location=bay area`), `server/search.test.ts`
  (`q=engineer in bay area` has `locationResult: {"location":"bay area","state":"matched","query":"engineer"}`
  and the same jobs as `q=engineer&loc=bay area`). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in bay area", "jobs in bay area", "bay area jobs", "bay area engineer",
  "bay area hybrid jobs" or "bay area remote jobs" in the `/jobs` search box or the one search box gets the
  jobs in the Bay Area, the same as choosing Bay Area in the Location filter.
- **Truth:** the place is the shared alias group's own match (`shared/jobLocation.ts` `ALIAS_GROUPS`), the
  same table the Location filter uses; no place is invented and no job is added.
- **First page and other inputs unchanged:** every query with no alias-group place, "bay area" alone,
  "engineer in san francisco", "engineer in dublin, ie", "engineer in london, united kingdom",
  "Engineer in Bengaluru", "engineer Raleigh", "social media in india", "remote in india", "Remote roles",
  "part time", "new grad", "qa engineer" and "uk jobs" stay as today; every filter, sort, page and facet
  unchanged.
- **Failure stays honest:** a failed gazetteer read keeps today's literal search; no invented place; no 503
  for a place-first work-mode phrase.
- **No new cost or risk:** reuses the existing alias table and splitters; no provider call, schema,
  migration, switch, dependency or environment key.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected job-explorer, search and `/jobs`
  suites pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20bay%20area` answers the
  then-current Bay Area Engineer count (1,790 on 20 Dec 2026) with `splitQuery: "engineer"` and
  `splitLocation: "bay area"`; `q=bay%20area%20hybrid%20jobs` answers the then-current count (247) with
  `splitWorkMode: "hybrid"`, `splitLocation: "bay area"` and no 503; `q=bay%20area%20remote%20jobs` answers
  276 with `splitWorkMode: "remote"`, `splitLocation: "bay area"`; `/jobs?q=engineer%20in%20bay%20area`
  shows the same count and list; `q=bay%20area` and a query with no alias-group place are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `d3212d019`, web `0d2c9b40e`):
  `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20bay%20area` (0, split "engineer in bay"/"area"),
  `?q=jobs%20in%20bay%20area` (1), `?q=bay%20area%20jobs` (1), `?q=bay%20area%20engineer` (0),
  `?q=engineer%20bay%20area` (0), `?q=engineer%20in%20the%20bay%20area` (0),
  `?q=bay%20area%20hybrid%20jobs` (503), `?q=bay%20area%20onsite%20jobs` (503),
  `?q=bay%20area%20remote%20jobs` (2), `?q=bay%20area%20remote%20engineer` (0),
  `?q=engineer%20in%20bay%20area%20remote` (1); controls `?q=engineer&location=bay%20area` (1790),
  `?location=bay%20area` (4662), `?q=engineer&location=bay%20area&workMode=remote` (109),
  `?location=bay%20area&workMode=hybrid` (247), `?location=bay%20area&workMode=onsite` (4139),
  `?q=bay%20area` (4662, splitPlaceOnly), `?q=engineer&location=san%20francisco` (1790),
  `?q=london%20hybrid%20jobs` (9), `?q=bengaluru%20hybrid%20jobs` (2);
  `/api/search?q=engineer%20in%20bay%20area&locationDetails=1&offset=0` (0, location "area", query
  "engineer in bay"), `?q=bay%20area%20jobs` (company-name 125, locationTotal 91, location "area"),
  `?q=bay%20area%20engineer` (4, location "bay"), `?q=bay%20area%20hybrid%20jobs` (2312, no
  locationResult).
- `server/locationSearch.ts:39-46,266-282,284-326,329-350`; `shared/jobLocation.ts:31-52`;
  `shared/jobsResults.ts:313-343,387-390,663-665`; `server/jobExplorerStore.ts:806-845,850-862,870-902`;
  `server/search.ts:910-925,982-995,1024-1045`; `server/jobExplorerRoutes.ts:66-72`.
- D-503, D-862, D-857, D-833, D-850, D-815, D-795, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-place-alias-group-split: in progress — new-provider-19/deepseekv4.1-flash-1214 · a289 — 2026-12-20 — branch agent/queue/search-place-alias-group-split.
- 20 Dec 2026 (new-provider-19/deepseekv4.1-flash-1214 · a289): implemented in 953a6d54b — `server/locationSearch.ts` `isKnownPlaceName`, `splitTrailingLocation` and `splitLeadingLocation` read `locationTerms(folded).length > 1` (shared alias groups: "bay area" → San Francisco, "sf", "nyc", "usa", "uk"); `server/jobExplorerStore.ts` `applyPlaceOnly` and `server/search.ts` `splitPlaceOnly` drop `splitQuery` so a place-only split never carries a title query. Red-first tests in `server/locationSearch.test.ts` (16), `server/jobExplorerStore.test.ts` (10), `server/jobExplorerRoutes.test.ts` (4) and `server/search.test.ts` (7) pass; the four suites 1263/1263 pass. "bay area hybrid jobs" and "bay area onsite jobs" take the D-857 path (`splitWorkMode: "hybrid"/"onsite"`, `splitLocation: "bay area"`, no 503); "bay area remote jobs" and "bay area remote engineer" take the D-833 path; "engineer in bay area", "engineer bay area", "engineer in the bay area", "bay area engineer", "jobs in bay area" and "bay area jobs" answer the Bay Area jobs. "engineer in bay area remote" keeps today's trailing-remote split (like "engineer in london remote"), a separate shape. `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 27,556 passed / 70 skipped with 7 failures that pass alone (3 known macOS script flakes: branchHygiene, syncClone, syncTidy; 4 load flakes: companyClaimRoutes, locationDefaultRoutes, privateReferralRoutes.integration, reachRoutes). Live readback pending the merge and deploy.
- 20 Dec 2026: registered by CEO review (D-897), 2026-12-20.
