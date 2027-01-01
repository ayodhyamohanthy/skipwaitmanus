# SEARCH-in-the-place-query: "engineer in the UK" and "engineer in the United States" leave "in the" in the title query — 1 and 47 jobs instead of 470 and 5,523

| Field | Value |
|---|---|
| Task / tier | `SEARCH-in-the-place-query` / Tier 2 |
| Lane / branch | `search-in-the-place-query` / `agent/queue/search-in-the-place-query` |
| Depends on | none (shares `server/locationSearch.ts` and `shared/jobsResults.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-804, D-793, D-770, D-759) |
| Checked | main `4fba2b0e4` (live API read 2026-12-20), D-837 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "Engineer in the UK", "engineer in the United States" and
"engineer in the Philippines" are everyday ways to search a role in a country. The trailing-place splitter reads
the place but leaves "in the" in the title query — and for a two-letter place like "UK" it does not split at all:

| Read (live 20 Dec 2026, API `4834fab27`) | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20uk` | `total` 1, no split |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=uk` | `total` 470 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20united%20states` | `total` 47, `splitQuery: "engineer in the"`, `splitLocation: "united states"` |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=united%20states` | `total` 5523 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20united%20kingdom` | `total` 2 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=united%20kingdom` | `total` 470 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20philippines` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=philippines` | `total` 33 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20czech%20republic` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=czech%20republic` | `total` 10 |
| `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20usa` | `total` 47 |
| `GET https://skipwait.me/api/jobs/results?q=engineer&location=usa` | `total` 5523 |
| `GET https://skipwait.me/api/search?q=engineer%20in%20the%20uk` | `kind: "job-title"`, 0 jobs, no `locationResult` |
| `GET https://skipwait.me/api/search?q=engineer%20in%20the%20united%20states` | `kind: "job-title"`, 1 job, no `locationResult` |
| `GET https://skipwait.me/jobs?q=engineer%20in%20the%20uk` | `1 job matches this search.` |
| `GET https://skipwait.me/jobs?q=engineer%20in%20the%20united%20states` | `47 jobs match this search.` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20the%20uk` | `total` 39, `splitQuery: "in the uk"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20uk` | `total` 178, `splitLocation: "uk"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20the%20united%20states` | `total` 248, `splitQuery: "in the united states"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20united%20states` | `total` 2204, `splitLocation: "united states"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20jobs%20in%20the%20uk` | `total` 39, `splitQuery: "in the uk"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20jobs%20in%20the%20united%20states` | `total` 248, `splitQuery: "in the united states"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=uk` | `total` 178 |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=united%20states` | `total` 2204 |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20the%20uk` | `total` 69, `splitQuery: "in the uk"` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20uk` | `total` 1402, `splitLocation: "uk"`, `splitPlaceOnly: true` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20the%20united%20states` | `total` 2285, `splitQuery: "in the united states"` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20united%20states` | `total` 15883, `splitLocation: "united states"`, `splitPlaceOnly: true` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20the%20philippines` | `total` 10 |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20philippines` | `total` 162, `splitPlaceOnly: true` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20the%20czech%20republic` | `total` 8 |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20czech%20republic` | `total` 41, `splitPlaceOnly: true` |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20the%20united%20kingdom` | `total` 279 |
| `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20united%20kingdom` | `total` 1402, `splitPlaceOnly: true` |
| `GET https://skipwait.me/api/jobs/results?q=careers%20in%20the%20uk` | `total` 69 |
| `GET https://skipwait.me/api/jobs/results?q=careers%20in%20uk` | `total` 1402, `splitPlaceOnly: true` |

Source on main `4fba2b0e4`:

- `server/locationSearch.ts:216-243` — `splitTrailingLocation` sets `afterIn = foldLocation(rest[rest.length - 1] ?? "") === "in"` (line 229) and strips only that one token (`if (afterIn) rest = rest.slice(0, -1)`). For "engineer in the united states" the token before the tail is "the", so `afterIn` is false: the tail "united states" splits with `rest = "engineer in the"` (the "in the" stays in the title query), and for "engineer in the uk" the two-letter tail "uk" is skipped by `(location.length <= 2 && !afterIn) continue` (line 232) so nothing splits.
- `shared/jobsResults.ts:414-419` — `leadingRemotePlace` takes everything after "in" as the place (`"in the uk"` → `"the uk"`), so `splitLeadingRemoteQuery` returns `splitLocation: "the uk"`; the store's confirmation (`server/jobExplorerStore.ts:696-708`) compares it with `splitTrailingLocation(parsed.q)`, which finds `"uk"` (not `"the uk"`), so the remote-in-place split is rejected and falls back to `splitQuery: "in the uk"` with the Remote work mode.
- `shared/jobsResults.ts:367-390` — `placeOnlyJobQuery` skips `in` but not `the`, so "jobs in the uk" with place "uk" keeps `"the"` in `kept` and returns null; the store's place-only path (`server/jobExplorerStore.ts`) then leaves the query as a title search for "in the uk" (69 jobs) instead of the place-only jobs (1,402).
- `server/jobExplorerStore.ts` and `server/search.ts` call `splitTrailingLocation` for the `/jobs` search and the one search box, so both surfaces inherit the gap.

Fixture run on main `4fba2b0e4` (`splitTrailingLocation`, temporary vitest, then deleted):

```
FIXTURE "engineer in the united states" -> {"query":"engineer in the","location":"united states"}
FIXTURE "engineer in united states" -> {"query":"engineer","location":"united states"}
FIXTURE "engineer in the uk" -> null
FIXTURE "engineer in uk" -> {"query":"engineer","location":"uk"}
FIXTURE "engineer in the united kingdom" -> {"query":"engineer in the","location":"united kingdom"}
FIXTURE "engineer in the philippines" -> {"query":"engineer in the","location":"philippines"}
FIXTURE "engineer in the czech republic" -> {"query":"engineer in the","location":"czech republic"}
FIXTURE "engineer in the usa" -> {"query":"engineer in the","location":"usa"}
FIXTURE "engineer in the netherlands" -> {"query":"engineer","location":"the netherlands"}
```

No open row or pull request covers it: `SEARCH-common-word-place-split` (D-829), `SEARCH-employment-type-query`
(D-789), `SEARCH-new-grad-query` (D-810), `SEARCH-leading-place-query` (D-815), `SEARCH-remote-in-place-query`
(D-813), `SEARCH-remote-place-order` (D-833), `SEARCH-jobs-in-place-query` (D-795) and
`SEARCH-work-from-home-query` (D-796) are other query shapes; `JOBS-inline-place-query` (D-770) and
`SEARCH-country-names` (D-804) are done.

## What to build (`owns`)

- **`server/locationSearch.ts`**: treat "in the" as the "in" connector in `splitTrailingLocation` — when the token
  before the tail is "the" and the token before that is "in", strip both ("engineer in the united states" →
  `{ query: "engineer", location: "united states" }`, "engineer in the uk" → `{ query: "engineer", location: "uk" }`),
  so the two-letter place rule sees the "in" connector and the title query keeps no "in the". Keep every other
  split unchanged: "engineer in united states", "engineer in uk", "Engineer in Bengaluru", "engineer Raleigh",
  "social media in india", "remote in india", "Remote roles", "part time", "new grad" and the
  D-756/D-762/D-778/D-793/D-804/D-816 suggestions.
- **`shared/jobsResults.ts`**: `leadingRemotePlace` strips a leading "the" from the place after "in" ("in the uk" →
  `"uk"`, "in the united states" → `"united states"`), so `splitLeadingRemoteQuery` returns the same place the
  trailing splitter confirms and "remote in the uk", "remote jobs in the uk", "remote in the united states" and
  "remote jobs in the united states" answer the Remote work mode in that place (178 and 2,204 jobs) instead of a
  title search for "in the …". `placeOnlyJobQuery` also skips a `"the"` immediately before the matched place, so
  "jobs in the uk", "careers in the uk", "openings in the uk", "vacancies in the uk", "roles in the uk" and
  "hiring in the uk" answer the place-only jobs (1,402) and "jobs in the united states" answers 15,883 instead of
  2,285. Keep "remote in uk", "remote in united states", "remote in india", "remote in sales", "jobs in uk",
  "jobs in united states" and every other phrase unchanged.
- **Tests (red first):** `server/locationSearch.test.ts` ("engineer in the united states", "engineer in the uk",
  "engineer in the united kingdom", "engineer in the philippines", "engineer in the czech republic",
  "engineer in the usa" split with the query without "in the"; the controls above unchanged),
  `shared/jobsResults.test.ts` ("remote in the uk" and "remote jobs in the united states" return `splitLocation`
  "uk" and "united states" with `splitWorkMode: "remote"` and no `splitQuery`; `placeOnlyJobQuery("jobs in the uk", "uk")`
  returns `{ place: "uk", remote: false }` and "jobs in the united states" likewise; "remote in uk", "remote in sales",
  "jobs in uk" and "jobs in united states" unchanged), `server/jobExplorerStore.test.ts` and
  `server/jobExplorerRoutes.test.ts` (`q=engineer in the united states` answers the same catalog jobs as
  `q=engineer&location=united states` with `splitQuery: "engineer"`, `splitLocation: "united states"`;
  `q=engineer in the uk` likewise; `q=remote in the uk` answers the same jobs as `q=remote in uk` with
  `splitLocation: "uk"` and `splitWorkMode: "remote"`; `q=jobs in the uk` answers the same jobs as `q=jobs in uk`
  with `splitLocation: "uk"` and `splitPlaceOnly: true`), `server/search.test.ts`
  (`q=engineer in the uk` has `locationResult: {"location":"uk","state":"matched"}` and the same jobs as
  `q=engineer&loc=uk`). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer in the UK", "engineer in the United States" or "engineer in the Philippines" in
  the `/jobs` search box or the one search box gets the jobs in that place, the same as typing the place without
  "the".
- **Truth:** the place is the gazetteer's own exact match; no place is invented and no job is added.
- **First page and other inputs unchanged:** a query with no "in the <place>" tail, "engineer in united states",
  "Engineer in Bengaluru", "social media in india", "remote in india", "Remote roles", "part time" and "new grad"
  stay as today; every filter, sort, page and facet unchanged.
- **Failure stays honest:** a failed gazetteer read keeps today's literal search; no invented place.
- **No new cost or risk:** one connector check in the existing splitter; no provider call, schema, migration,
  switch, dependency or environment key.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`
  and `server/search.test.ts`; affected job-explorer, search and `/jobs` suites pass; `pnpm check`,
  `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20uk` answers the
  then-current UK Engineer count (470 on 20 Dec 2026) with `splitQuery: "engineer"` and `splitLocation: "uk"`;
  `q=engineer%20in%20the%20united%20states` answers the then-current US Engineer count (5,523) with
  `splitQuery: "engineer"`; `/jobs?q=engineer%20in%20the%20uk` shows the same count and list;
  `q=engineer%20in%20uk` and a query with no "in the <place>" tail are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`): `GET https://skipwait.me/api/jobs/results?q=engineer%20in%20the%20uk`
  (1, no split), `?q=engineer&location=uk` (470), `?q=engineer%20in%20the%20united%20states` (47, splitQuery
  "engineer in the", splitLocation "united states"), `?q=engineer&location=united%20states` (5523),
  `?q=engineer%20in%20the%20united%20kingdom` (2), `?q=engineer&location=united%20kingdom` (470),
  `?q=engineer%20in%20the%20philippines` (0), `?q=engineer&location=philippines` (33),
  `?q=engineer%20in%20the%20czech%20republic` (0), `?q=engineer&location=czech%20republic` (10),
  `?q=engineer%20in%20the%20usa` (47), `?q=engineer&location=usa` (5523);
  `GET https://skipwait.me/api/search?q=engineer%20in%20the%20uk` (0 jobs, no locationResult),
  `?q=engineer%20in%20the%20united%20states` (1 job); `GET https://skipwait.me/jobs?q=engineer%20in%20the%20uk`
  (`1 job matches this search.`), `?q=engineer%20in%20the%20united%20states` (`47 jobs match this search.`);
  `GET https://skipwait.me/api/jobs/results?q=remote%20in%20the%20uk` (39, splitQuery "in the uk", splitWorkMode
  "remote"), `?q=remote%20in%20uk` (178, splitLocation "uk"), `?q=remote%20in%20the%20united%20states` (248,
  splitQuery "in the united states"), `?q=remote%20in%20united%20states` (2204, splitLocation "united states"),
  `?q=remote%20jobs%20in%20the%20uk` (39), `?q=remote%20jobs%20in%20the%20united%20states` (248),
  `?workMode=remote&location=uk` (178), `?workMode=remote&location=united%20states` (2204);
  `?q=jobs%20in%20the%20uk` (69, splitQuery "in the uk"), `?q=jobs%20in%20uk` (1402, splitLocation "uk",
  splitPlaceOnly true), `?q=jobs%20in%20the%20united%20states` (2285), `?q=jobs%20in%20united%20states` (15883),
  `?q=jobs%20in%20the%20philippines` (10), `?q=jobs%20in%20philippines` (162), `?q=jobs%20in%20the%20czech%20republic`
  (8), `?q=jobs%20in%20czech%20republic` (41), `?q=jobs%20in%20the%20united%20kingdom` (279),
  `?q=jobs%20in%20united%20kingdom` (1402), `?q=careers%20in%20the%20uk` (69), `?q=careers%20in%20uk` (1402).
- Fixture run 20 Dec 2026 on main `4fba2b0e4` (temporary vitest, then deleted): `splitTrailingLocation` output
  above.
- `server/locationSearch.ts:216-243`; `shared/jobsResults.ts:367-390,414-419`; `server/jobExplorerStore.ts:696-708`;
  `server/search.ts`.
- D-503, D-804, D-793, D-770, D-759, D-829, D-789, D-810, D-815, D-813, D-833, D-795, D-796, D-153, D-437, D-434,
  D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-837 under D-200; docs-only carrier.
- SEARCH-in-the-place-query: done — d8858b186 — DeepSeek V4.1 Flash · 2daa — 2026-12-20 — branch agent/queue/search-in-the-place-query. `splitTrailingLocation` now treats "in the" as one connector: "engineer in the united states" -> {query:"engineer", location:"united states"} and "engineer in the uk" -> {query:"engineer", location:"uk"}; every other split and the two-letter place rule stay. Red-first tests in server/locationSearch.test.ts, server/jobExplorerStore.test.ts, server/jobExplorerRoutes.test.ts and server/search.test.ts; focused 4 server suites 889/889 and the 2 affected client suites 145/145 after merging the latest search main change (SEARCH-company-role-typos); pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build green; full local vitest 26,787 passed / 70 skipped with 9 failures in 8 unrelated files (the full run was before the latest main merges; 4 server suites pass alone 72/72; branchHygiene, syncClone and syncTidy are known macOS temp-path/hook failures; classifyCiChange passes alone); required CI and live readback follow the merge/deploy.
- SEARCH-in-the-place-query (remote and place-only "in the" parts): PR #3915 merged as `47fb0d200` from head `abf61f921` with the engineer part only; the remote part (`0ffa510eb`, red 8 failures across two suites `5ca9d715a`) and the place-only part (`7762b4fc2`, red 15 failures across four suites `724453b3a`, equivalence `bc4d9f318`) follow in a new PR from the same branch. `leadingRemotePlace` strips one leading "the" after "in" and the store accepts the trailing splitter's "the <place>" spelling, so "remote in the uk", "remote jobs in the uk", "remote in the united states" and "remote jobs in the united states" return splitWorkMode remote and splitLocation uk/united states with no splitQuery, while "remote in the netherlands" keeps the gazetteer's "the netherlands"; `placeOnlyJobQuery` skips a standalone "the" immediately before the matched place, so "jobs in the uk", "careers in the uk", "openings in the uk", "vacancies in the uk", "roles in the uk", "hiring in the uk" and "jobs in the united states" answer the place-only jobs with `splitPlaceOnly: true`, `splitLocation` and no `splitQuery`, while "jobs in uk", "jobs in united states", "jobs in the netherlands" and the listed controls stay unchanged. Focused 5 suites 1,309/1,309 after merging main `5989e243c` (merge `8671c6e06`), again after merging main `80fbe5d9b` (merge `c33fdfcef`), 1,331/1,331 after merging main `35f630d70` (merge `5acce6aeb`, keeping the comma-qualified-place change and its tests), 1,331/1,331 after merging main `150afa3f5` (merge `6f73e370f`; one first-run 401 flake in the unavailable-read route test, passed alone and on rerun), and 1,335/1,335 after merging main `96c5f032c` (merge `1c3d86724`, including the `SEARCH-own-job-page-link` search changes), and 1,335/1,335 after merging main `d4e93151a` (merge `7e4ed139f`), and 1,373/1,373 after merging main `583ae51dd` (merge `941939567`, including the `SEARCH-role-company-place-alias` and shared-file-drift changes), and 1,391/1,391 after merging main `5deb95e5b` (merge `a8c0e399c`, including `SEARCH-work-from-home-in-place-query` and agent alert-channel changes), and 1,435/1,435 after merging main `8a883cd0e` (merge `dad1e01f2`, including `SEARCH-bare-place-query` and the catch-up workflow changes); pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build green on the feature head; full local vitest on the feature head before the latest main merge: 26,971 passed / 70 skipped / 17 failed in 11 files under concurrent load (nine known picker/scripts flakes, seven client load flakes, one jobExplorerRoutes 20s timeout that the focused run passes); required CI on the exact follow-up head and live readback follow.
