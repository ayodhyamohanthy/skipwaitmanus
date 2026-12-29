# SEARCH-leading-place-space-qualifier: place-first queries with a space-qualified place ("austin tx engineer", "new york ny hybrid jobs") split at the shorter place and leave the qualifier as a title word

| Field | Value |
|---|---|
| Task / tier | `SEARCH-leading-place-space-qualifier` / Tier 2 |
| Lane / branch | `search-leading-place-space-qualifier` / `agent/queue/search-leading-place-space-qualifier` |
| Packet | `docs/plans/SEARCH-leading-place-space-qualifier.md` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and `server/search.test.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-815, D-856, D-897, D-153, D-437) |
| Checked | main `494c77732` (live API and web `0b1be7b9c`, 20 Dec 2026), D-967 |

## Why

D-815 splits a leading place from role words ("london engineer" → `location=London`, `q=engineer`).
D-856 resolves a space-separated qualifier ("london uk", "austin tx", "new york ny", "san francisco ca",
"bengaluru india", "toronto on", "sydney nsw") in the typeahead and in `splitTrailingLocation`
("engineer in austin tx" → 201). The leading splitter and `isKnownPlaceName` never got the D-856
space-qualifier rewrite, so a place-first query with a qualified place splits at the shorter place and
leaves the qualifier as a title word, and the place-first work-mode/remote phrases reject the place:

| Query (live 20 Dec 2026, API and web `0b1be7b9c`) | `/api/jobs/results` | Split | Control |
|---|---|---|---|
| `q=austin tx engineer` | `total` 4 | `splitQuery: "tx engineer"`, `splitLocation: "austin"` | `q=engineer&location=austin tx` 201 |
| `q=new york ny engineer` | 24 | `splitQuery: "ny engineer"`, `splitLocation: "new york"` | `q=engineer&location=new york ny` 1,020 |
| `q=london uk engineer` | 19 | `splitQuery: "uk engineer"`, `splitLocation: "london"` | `q=engineer&location=london uk` 485 |
| `q=san francisco ca engineer` | 206 | `splitQuery: "ca engineer"`, `splitLocation: "san francisco"` | `q=engineer&location=san francisco ca` 1,790 |
| `q=bengaluru india engineer` | 6 | `splitQuery: "india engineer"`, `splitLocation: "bengaluru"` | `q=engineer&location=bengaluru india` 333 |
| `q=toronto on engineer` | 68 | `splitQuery: "on engineer"`, `splitLocation: "toronto"` | `q=engineer&location=toronto on` 233 |
| `q=sydney nsw engineer` | 0 | `splitQuery: "nsw engineer"`, `splitLocation: "sydney"` | `q=engineer&location=sydney nsw` 68 |
| `q=austin tx hybrid jobs` | 1 | `splitQuery: "austin tx"`, `splitWorkMode: "hybrid"` | `location=austin tx&workMode=hybrid` 175 |
| `q=austin tx remote jobs` | 0 | `splitQuery: "austin tx"`, `splitLocation: "remote"` | `location=austin tx&workMode=remote` 25 |
| `q=new york ny hybrid jobs` | 0 | `splitQuery: "new york ny"`, `splitWorkMode: "hybrid"` | `location=new york ny&workMode=hybrid` 325 |
| `q=london uk remote jobs` | 1 | `splitQuery: "london uk"`, `splitLocation: "remote"` | `location=london uk&workMode=remote` 68 |
| `q=austin tx remote engineer` | 0 | `splitQuery: "tx remote engineer"`, `splitLocation: "austin"` | `q=engineer&location=austin tx&workMode=remote` 6 |
| `q=austin tx hybrid engineer` | 1 | `splitQuery: "tx engineer"`, `splitLocation: "austin"`, `splitWorkMode: "hybrid"` | `q=engineer&location=austin tx&workMode=hybrid` 96 |
| `q=new york ny hybrid engineer` | 2 | `splitQuery: "ny engineer"`, `splitLocation: "new york"`, `splitWorkMode: "hybrid"` | `q=engineer&location=new york ny&workMode=hybrid` 147 |
| `q=london uk remote engineer` | 0 | `splitQuery: "uk remote engineer"`, `splitLocation: "london"` | `q=engineer&location=london uk&workMode=remote` 17 |

Controls that already work: the unqualified leading place (`q=austin engineer` 201,
`q=new york engineer` 1,020, `q=london engineer` 485, `q=austin hybrid jobs` 175,
`q=new york hybrid jobs` 325, `q=london remote jobs` 68); the trailing space-qualified form
(`q=engineer in austin tx` 201, `q=engineer in new york ny` 1,020, `q=engineer in london uk` 485,
`q=hybrid jobs in austin tx` 175, `q=remote jobs in austin tx` 25, `q=hybrid jobs in new york ny` 325,
`q=remote jobs in london uk` 68); and the location typeahead (`GET /api/locations?q=austin tx` →
`Austin, Texas, United States`; `?q=new york ny` → `New York City, New York, United States`;
`?q=london uk` → `London, England, United Kingdom`).

The one search box (`/api/search`) mirrors it: `q=austin tx engineer&locationDetails=1` answers
`kind: "job-title"`, `total` 6, `locationResult: {"location":"austin","state":"matched","query":"tx engineer"}`;
`q=austin tx hybrid jobs&locationDetails=1` answers 2,315 with no `locationResult` while
`q=austin hybrid jobs&locationDetails=1` answers 175 with `location: "austin"`;
`q=austin tx remote jobs&locationDetails=1` answers 8 with
`locationResult: {"location":"remote","state":"none","query":"austin tx"}`;
`q=london uk remote jobs&locationDetails=1` answers 6 with
`locationResult: {"location":"remote","state":"matched","query":"london uk"}`.

Source on main `494c77732`:

- `server/locationSearch.ts:380-401` — `splitLeadingLocation`; the `found` check at `:397` is
  `isCountryAlias(places, location) || locationTerms(location).length > 1 || places.search(head, { exact: true, limit: 1 }).length > 0`
  and never calls `spaceQualifierQueries`, so "austin tx" is not found and the loop falls to size 1
  ("austin") leaving "tx engineer" as the query.
- `server/locationSearch.ts:331-374` — `splitTrailingLocation`; its `qualified` check at `:369-371`
  already reads `spaceQualifierQueries(places, tail)` (D-856), which is why the trailing form works.
- `server/locationSearch.ts:39-46` — `isKnownPlaceName` checks only `isCountryAlias`,
  `locationTerms` and an exact gazetteer match; it never resolves a space-qualified place, so
  `isKnownPlaceName("austin tx")`, `("new york ny")` and `("london uk")` are false.
- `server/locationSearch.ts:141-162` — `spaceQualifierQueries` (D-856) rewrites a space-separated
  qualifier through the same country/region tables the typeahead and the trailing splitter use.
- `server/jobExplorerStore.ts:813-816` — `placeFirstRemoteQuery` confirms the place with
  `isKnownPlaceName` (D-833), so "austin tx remote jobs" is rejected.
- `server/jobExplorerStore.ts:838-841` — `placeFirstWorkModeQuery` confirms the place with
  `isKnownPlaceName` (D-857), so "austin tx hybrid jobs" is rejected.
- `server/jobExplorerStore.ts:863` — `/api/jobs/results` calls `splitLeadingLocation` after
  `splitTrailingLocation`.
- `server/search.ts:876` — `/api/search` calls `splitLeadingLocation`; `:932-935` and `:1004-1007`
  confirm the place-first remote and work-mode phrases with `isKnownPlaceName`.

No open row or pull request covers it: `SEARCH-leading-place-query` (D-815) and
`SEARCH-place-space-qualifier` (D-856) are both done and each covered only its own half;
`SEARCH-place-alias-group-split` (D-897) is the shared alias group ("bay area"); the open
`SEARCH-*` rows cover other query shapes (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - In `isKnownPlaceName`, also return true when the phrase has no comma and
    `spaceQualifierQueries(places, trimmed)` has a rewrite that is an exact gazetteer match
    (`places.search(rewritten, { exact: true, limit: 1 }).length > 0`), the same test
    `splitTrailingLocation` uses at `:369-371`. Keep the existing country-alias, shared-alias-group
    and exact-match checks unchanged.
  - In `splitLeadingLocation`, add the same space-qualifier check to `found` at `:397`:
    `(!head.includes(",") && spaceQualifierQueries(places, head).some(rewritten => places.search(rewritten, { exact: true, limit: 1 }).length > 0))`.
    The loop already tries the longest head first, so "austin tx engineer" resolves the head
    "austin tx" (not "austin") and returns `{ query: "engineer", location: "austin tx" }`.
  - Keep the D-815/D-856/D-897 rules, the comma-qualified path (D-850), the typeahead, the filter
    and every existing fixture unchanged; a head that resolves to no place stays unsplit; a
    qualifier word that is a job-title, employment-type, career-stage or common-word place alias is
    never read as a qualifier (already enforced by `isNeverPlaceQualifier` inside
    `spaceQualifierQueries`).
- **Tests (red first):**
  - `server/locationSearch.test.ts`: `isKnownPlaceName("austin tx")`, `("new york ny")`,
    `("london uk")`, `("san francisco ca")`, `("bengaluru india")`, `("toronto on")`,
    `("sydney nsw")` are true; `splitLeadingLocation("austin tx engineer")` returns
    `{ query: "engineer", location: "austin tx" }`; `splitLeadingLocation("new york ny engineer")`
    returns `{ query: "engineer", location: "new york ny" }`; `splitLeadingLocation("london uk engineer")`
    returns `{ query: "engineer", location: "london uk" }`; `splitLeadingLocation("austin tx hybrid jobs")`
    returns `{ query: "hybrid jobs", location: "austin tx" }`; a non-place head stays unsplit; the
    D-815/D-856/D-897 fixtures unchanged.
  - `server/jobExplorerStore.test.ts`: the queries above answer the same totals as the place alone
    with `splitQuery: "engineer"` and the typed location ("austin tx engineer" 201,
    "new york ny engineer" 1,020, "london uk engineer" 485, "san francisco ca engineer" 1,790,
    "bengaluru india engineer" 333, "toronto on engineer" 233, "sydney nsw engineer" 68);
    "austin tx hybrid jobs" 175, "austin tx remote jobs" 25, "new york ny hybrid jobs" 325,
    "london uk remote jobs" 68; "austin tx remote engineer" 6, "austin tx hybrid engineer" 96,
    "new york ny hybrid engineer" 147, "london uk remote engineer" 17; "austin tx jobs" stays 527
    place-only; the unqualified leading and trailing fixtures unchanged.
  - `server/search.test.ts`: the one search box answers the same totals with `locationResult`
    matched for "austin tx engineer", "new york ny engineer", "london uk engineer",
    "austin tx hybrid jobs", "austin tx remote jobs" and "london uk remote jobs"; the unqualified
    fixtures unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep the typeahead, the Location filter, the comma-qualified path, the shared alias groups, the
company-name guards and every other query shape unchanged. No schema, migration, API shape, switch,
environment key, dependency, provider call, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone:** typing "austin tx engineer", "new york ny hybrid jobs" or
  "london uk remote jobs" in the one search box or on `/jobs` finds the same jobs as choosing that
  place in the Location box; the Location box already suggests the place.
- **Truth:** the place comes from the bundled gazetteer and the shared postal-code/country-name
  tables the typeahead and filter already use; no place is invented; a head that resolves to no
  place stays unsplit.
- **No regression:** the unqualified leading place (D-815), the trailing space-qualified place
  (D-856), the shared alias groups (D-897), the comma-qualified path (D-850), bare state codes
  (D-628), short country names (D-854), multi-word place names and every existing fixture keep
  their current answers.
- **Failure stays honest:** no new fetch or state; the existing "no jobs match" and suggestion
  messages are unchanged.
- **No new cost or risk:** two conditions in one file; no provider, dependency, table, key or paid
  service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and
  `server/search.test.ts`; affected suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live readback: `GET /api/jobs/results?q=austin%20tx%20engineer&offset=0` answers
  the then-current `q=engineer&location=austin%20tx` count with `splitQuery: "engineer"` and
  `splitLocation: "austin tx"`; the same for `new york ny`, `london uk`, `san francisco ca`,
  `bengaluru india`, `toronto on` and `sydney nsw`; `q=austin%20tx%20hybrid%20jobs` answers the
  `location=austin%20tx&workMode=hybrid` count; `q=austin%20tx%20remote%20jobs` answers the
  `location=austin%20tx&workMode=remote` count; `GET /api/search?q=austin%20tx%20engineer&locationDetails=1`
  answers `locationResult` matched with `location: "austin tx"`, `query: "engineer"`; signed out at
  1280 and 390 `/jobs?q=austin%20tx%20engineer` and `/explore?q=austin%20tx%20engineer` show the
  Austin jobs.
- No schema, migration, switch, environment key, dependency, price, money, login-policy, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 20 Dec 2026 (API and web `0b1be7b9c`): the `/api/jobs/results`, `/api/search` and
  `/api/locations` reads in the table above.
- Code read 20 Dec 2026 (main `494c77732`): `server/locationSearch.ts:39-46,141-162,331-374,380-401`;
  `server/jobExplorerStore.ts:813-816,838-841,863`; `server/search.ts:876,932-935,1004-1007`.
- D-503, D-815, D-856, D-897, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-leading-place-space-qualifier: in progress — new-provider-19/deepseekv4.1-flash-1214 · 4b8b — 2026-12-21 — branch agent/queue/search-leading-place-space-qualifier.

## Evidence

- `server/locationSearch.ts`: `isKnownPlaceName` and `splitLeadingLocation` now also accept a comma-free phrase whose D-856 `spaceQualifierQueries` rewrite is an exact gazetteer match; the D-815/D-850/D-856/D-876/D-897/D-931 rules are unchanged.
- Red-first tests in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and `server/search.test.ts` (37 failing before the change, 1485 passing after): `isKnownPlaceName` accepts `austin tx`, `new york ny`, `london uk`, `san francisco ca`, `bengaluru india`, `toronto on`, `sydney nsw`; `splitLeadingLocation` splits `austin tx engineer`, `new york ny engineer`, `london uk engineer`, `san francisco ca engineer`, `bengaluru india engineer`, `toronto on engineer`, `sydney nsw engineer`; the store answers 201/1,020/485/1,790/333/233/68 for those, 175/25/325/68 for `austin tx hybrid jobs`, `austin tx remote jobs`, `new york ny hybrid jobs`, `london uk remote jobs`, 6/96/147/17 for `austin tx remote engineer`, `austin tx hybrid engineer`, `new york ny hybrid engineer`, `london uk remote engineer`, and 527 place-only for `austin tx jobs`; the one search box answers the same totals with `locationResult` matched.
- `splitLeadingLocation("austin tx hybrid jobs")` stays unsplit: the remaining words are a bare work-mode phrase with no job-title word, so the D-815 `queryHasJobTitleWords` guard keeps it out of the leading splitter; the store and one-box paths answer it through `placeFirstWorkModeQuery`/`placeFirstRemoteQuery` (covered by the store and search tests above). Changing that guard would break the existing D-833 `bengaluru remote jobs` reading.
- Gate: `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; full `pnpm vitest run` 28,304 passed with 7 environment/pre-existing failures (e.g. `scripts/syncTidy.test.ts` also fails on main in this macOS `/var` vs `/private/var` environment). Live readback waits on the deploy.
