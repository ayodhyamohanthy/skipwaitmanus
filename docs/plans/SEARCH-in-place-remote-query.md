# SEARCH-in-place-remote-query: "jobs in india remote" and "engineer in india remote" read the trailing "remote" as the Location and leave "in india" in the title query

| Field | Value |
|---|---|
| Task / tier | `SEARCH-in-place-remote-query` / Tier 2 |
| Lane / branch | `search-in-place-remote-query` / `agent/queue/search-in-place-remote-query` |
| Packet | `docs/plans/SEARCH-in-place-remote-query.md` |
| Depends on | none (shares `shared/jobsResults.ts`, `server/locationSearch.ts`, `server/jobExplorerStore.ts`, `server/search.ts` with the open search rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-813, D-833, D-857, D-871, D-153, D-437) |
| Checked | main `deb9565f9` (live API `0b1be7b9c`, web `0b1be7b9c`, 20 Dec 2026), D-915 |

## Why

The leading-remote order ("remote engineer in india" → 23) and the place-first order ("bengaluru remote
jobs" → 11) already answer the Remote work mode in that place (D-813, D-833). The "in <place> remote"
order does not: the trailing-place splitter reads the final "remote" as the Location `remote` and leaves
"in <place>" in the title query, so the seeker gets 0–30 jobs instead of the Remote jobs in that place:

| Query (live 20 Dec 2026, API `0b1be7b9c`) | `/api/jobs/results` | Split | Control |
|---|---|---|---|
| `q=jobs in india remote` | `total` 30 | `splitQuery: "in india"`, `splitLocation: "remote"` | `location=india&workMode=remote` 205 |
| `q=engineer in india remote` | 1 | `splitQuery: "engineer in india"`, `splitLocation: "remote"` | `q=engineer&location=india&workMode=remote` 23 |
| `q=engineer in london remote` | 1 | `splitQuery: "engineer in london"`, `splitLocation: "remote"` | `q=engineer&location=london&workMode=remote` 17 |
| `q=engineer in usa remote` | 0 | `splitQuery: "engineer in usa"`, `splitLocation: "remote"` | `q=engineer&location=usa&workMode=remote` 721 |
| `q=jobs in bengaluru remote` | 0 | `splitQuery: "in bengaluru"`, `splitLocation: "remote"` | `location=bengaluru&workMode=remote` 11 |
| `q=engineer in bengaluru remote` | 0 | `splitQuery: "engineer in bengaluru"`, `splitLocation: "remote"` | `q=engineer&location=bengaluru&workMode=remote` 3 |
| `q=engineer in india remote jobs` | 1 | `splitQuery: "engineer in india"`, `splitLocation: "remote"` | `q=engineer&location=india&workMode=remote` 23 |

Controls that already work: `q=bengaluru remote jobs` 11 (`splitLocation: "bengaluru"`,
`splitWorkMode: "remote"`), `q=remote jobs in bengaluru` 11, `q=remote engineer in india` 23,
`q=remote jobs in india` 205, `q=engineer remote jobs in india` 81 (D-871, pending).

The one search box mirrors it: `GET /api/search?q=jobs%20in%20india%20remote&locationDetails=1` answers
`total` 1 with `locationResult: {"location":"remote","state":"none","query":"in india"}`;
`q=engineer%20in%20india%20remote` answers `total` 1 with
`locationResult: {"location":"remote","state":"none","query":"engineer in india"}`.

Source on main `deb9565f9`:

- `server/locationSearch.ts:331-378` — `splitTrailingLocation` reads the final token `remote` as
  `location === "remote"` (`:364`) and returns `{ query: "in india" | "engineer in india", location: "remote" }`;
  it never looks for an `in <place>` phrase before the trailing `remote`.
- `shared/jobsResults.ts:313-326` — `placeFirstRemoteQuery` rejects any place words containing `in`
  (`:318`), so "jobs in india remote" never takes the D-833 path; `splitLeadingRemote` (`:277-296`) only
  reads a leading remote phrase.
- `server/jobExplorerStore.ts:753-830` — `splitLeadingRemoteQuery` (`:753`) and `placeFirstRemoteQuery`
  (`:813`) run before the trailing split, then `splitTrailingLocation` (`:761`) returns the wrong split.
- `server/search.ts:585-601,863-945` — `remoteInPlaceQuery` (`:585`) only reads a leading remote phrase;
  `splitTrailingLocation` (`:867`) returns the wrong split and `remoteInPlaceQuery(split.query)` (`:926`)
  sees "in india" / "engineer in india", which is not a remote phrase.

## What to build (`owns`)

- **`shared/jobsResults.ts`**: add `inPlaceRemoteQuery(query)` (pure): when the query ends with a remote
  phrase ("remote", optionally followed by a job-search word such as "jobs"/"roles", or "remote work")
  and the words before it end with `in <place>` or `in the <place>`, return `{ place, query }` where
  `query` is the role words before `in` (empty for a bare "jobs in <place> remote"). Null when there is
  no `in <place>` before the remote phrase, when the place is empty, or when the words are not a remote
  phrase. Keep `placeFirstRemoteQuery` and `splitLeadingRemote` unchanged.
- **`server/jobExplorerStore.ts`**: apply `inPlaceRemoteQuery` before the trailing split (beside the D-833
  `placeFirstRemoteQuery` path), confirm the place with `isKnownPlaceName`, and set
  `splitWorkMode: "remote"`, `splitLocation: place`, `splitQuery` only when role words remain (a bare
  "jobs in <place> remote" is the place-only Remote list, like D-795/D-833). An explicit `location` or
  `workMode` the seeker chose still wins (D-463).
- **`server/search.ts`**: apply the same helper in `runUniversalSearch` beside `remoteInPlaceQuery` /
  `placeFirstRemoteQuery`, so the one search box answers `splitWorkMode: "remote"`,
  `splitLocation: place` and the role words (or place-only for "jobs in <place> remote").
- **Tests (red first):** `shared/jobsResults.test.ts` (`inPlaceRemoteQuery` for "jobs in india remote",
  "engineer in india remote", "engineer in london remote", "engineer in usa remote",
  "engineer in india remote jobs", "jobs in bengaluru remote", "engineer in bengaluru remote"; null for
  "remote in india", "bengaluru remote jobs", "engineer remote jobs in india", "jobs in india",
  "engineer in india", "remote jobs"), `server/jobExplorerStore.test.ts` and
  `server/jobExplorerRoutes.test.ts` (`q=jobs in india remote` answers the same catalog jobs as
  `location=india&workMode=remote` with `splitWorkMode: "remote"`, `splitLocation: "india"` and no
  `splitQuery`; `q=engineer in india remote` answers the same as
  `q=engineer&location=india&workMode=remote` with `splitQuery: "engineer"`; `q=engineer in usa remote`
  likewise; `q=engineer in bengaluru remote` likewise), `server/search.test.ts`
  (`q=jobs in india remote` has `locationResult: {"location":"india","state":"matched","query":""}` and
  the same jobs as `location=india&workMode=remote`; `q=engineer in india remote` likewise with
  `query: "engineer"`). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "jobs in india remote", "engineer in india remote", "engineer in london remote"
  or "engineer in usa remote" in the `/jobs` search box or the one search box gets the Remote jobs in
  that place, the same as choosing the place and the Remote work mode in the filters.
- **Truth:** the place is confirmed by the same gazetteer/alias check the other place splits use; no
  place is invented and no job is added.
- **First page and other inputs unchanged:** "remote in india", "bengaluru remote jobs",
  "engineer remote jobs in india", "jobs in india", "engineer in india", "remote jobs" and every query
  with no `in <place>` before a trailing remote stay as today; every filter, sort, page and facet
  unchanged.
- **Failure stays honest:** a failed gazetteer read keeps today's literal search; no invented place.
- **No new cost or risk:** reuses the existing place and remote-phrase reads; no provider call, schema,
  migration, switch, dependency or environment key.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected job-explorer, search and
  `/jobs` suites pass; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build`
  pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20india%20remote` answers the
  then-current Remote India count (205 on 20 Dec 2026) with `splitWorkMode: "remote"`,
  `splitLocation: "india"` and no `splitQuery`; `q=engineer%20in%20india%20remote` answers 23 with
  `splitQuery: "engineer"`; `q=engineer%20in%20usa%20remote` answers 721; `/jobs?q=jobs%20in%20india%20remote`
  shows the same count and list; `q=remote%20in%20india` and `q=bengaluru%20remote%20jobs` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal
  or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `0b1be7b9c`, web `0b1be7b9c`):
  `GET https://skipwait.me/api/jobs/results?q=jobs%20in%20india%20remote` (30, split "in india"/"remote"),
  `?q=engineer%20in%20india%20remote` (1), `?q=engineer%20in%20london%20remote` (1),
  `?q=engineer%20in%20usa%20remote` (0), `?q=jobs%20in%20bengaluru%20remote` (0),
  `?q=engineer%20in%20bengaluru%20remote` (0), `?q=engineer%20in%20india%20remote%20jobs` (1); controls
  `?location=india&workMode=remote` (205), `?q=engineer&location=india&workMode=remote` (23),
  `?q=engineer&location=london&workMode=remote` (17), `?q=engineer&location=usa&workMode=remote` (721),
  `?location=bengaluru&workMode=remote` (11), `?q=engineer&location=bengaluru&workMode=remote` (3),
  `?q=bengaluru%20remote%20jobs` (11, splitLocation bengaluru, splitWorkMode remote),
  `?q=remote%20jobs%20in%20bengaluru` (11), `?q=remote%20engineer%20in%20india` (23),
  `?q=remote%20jobs%20in%20india` (205); `/api/search?q=jobs%20in%20india%20remote&locationDetails=1`
  (1, location "remote", state "none", query "in india"),
  `?q=engineer%20in%20india%20remote&locationDetails=1` (1, location "remote", state "none", query
  "engineer in india").
- `server/locationSearch.ts:331-378`; `shared/jobsResults.ts:277-326`; `server/jobExplorerStore.ts:753-830`;
  `server/search.ts:585-601,863-945`.
- D-503, D-813, D-833, D-857, D-871, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-in-place-remote-query: verification re-sync — Kimi k3.1 pro · 8972 — 2026-12-23 — [PR #4076](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4076) (head `7ae59a7f7`, merged 2026-12-20T18:10:31Z) is merged as `cf0a35f51`, an ancestor of main `45c596f6c` and of live API `e65530e26`. Every remaining live acceptance leg passes on live API `e65530e26` and web `index-LtytQlzY` (read 23 Dec 2026): `GET /api/jobs/results?q=jobs%20in%20india%20remote&offset=0` answers `total` 204 (then-current Remote India count; 205 when the packet was written) with `splitWorkMode: "remote"`, `splitLocation: "india"` and no `splitQuery`, and returns the same 50 job ids in the same order as `location=india&workMode=remote`; `?q=engineer%20in%20india%20remote` answers 23 with `splitQuery: "engineer"`, identical to `q=engineer&location=india&workMode=remote` (23); `?q=engineer%20in%20usa%20remote` answers 751 with `splitQuery: "engineer"`, identical to `q=engineer&location=usa&workMode=remote` (751); `?q=engineer%20in%20london%20remote` answers 23 as its control does; `/jobs?q=jobs%20in%20india%20remote` server-renders `total` 204 with `splitWorkMode: "remote"`, `splitLocation: "india"`, no `splitQuery` and the job rows; `GET /api/search?q=jobs%20in%20india%20remote&locationDetails=1` answers `splitWorkMode: "remote"`, `splitLocation: "india"`, no `splitQuery` and `locationResult: {"location":"india","state":"matched"}` (the bare form carries no `query` key, the same shape as the D-813 answers, rather than the empty string the packet's text sketched), and `?q=engineer%20in%20india%20remote&locationDetails=1` carries `locationResult: {"location":"india","state":"matched","query":"engineer"}` with the role words. Unchanged controls read the same as before: `q=remote%20in%20india` 204 (remote, india), `q=bengaluru%20remote%20jobs` 10 (remote, bengaluru), `q=jobs%20in%20india` 6,746 `splitPlaceOnly`, `q=engineer%20in%20india` 1,342 (engineer, india), `q=remote%20jobs` 4,921 (remote only). Row marked `done`.

- SEARCH-in-place-remote-query: done — cf0a35f51 — 2026-12-23 — verified by Kimi k3.1 pro · 8972 — inPlaceRemoteQuery added in shared/jobsResults.ts and applied in server/jobExplorerStore.ts and server/search.ts; red-first 35 failed then 1535 passed across shared/jobsResults.test.ts, server/jobExplorerStore.test.ts, server/jobExplorerRoutes.test.ts and server/search.test.ts (766 passed in locationSearch/shared search/jobsResults); check, tokens, migrations, triggers and build pass; commit d2326137e — live check and exact-release verification follow the deploy.
