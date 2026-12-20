# SEARCH-jobs-word-place-query: "software engineer remote jobs" and "engineer in india jobs" answer 11 instead of 475 and 545 on /jobs because the job-search word is stripped after the place split and the kept words are not re-split

| Field | Value |
|---|---|
| Task / tier | `SEARCH-jobs-word-place-query` / Tier 2 |
| Lane / branch | `search-jobs-word-place-query` / `agent/queue/search-jobs-word-place-query` |
| Packet | `docs/plans/SEARCH-jobs-word-place-query.md` |
| Checked | main `96f0d2bc4`, D-845 |
| Depends on | none (shares `server/jobExplorerStore.ts`, `server/search.ts` and the `/jobs` and `/explore` clients with open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

"software engineer remote jobs" and "engineer in india jobs" are everyday ways to type a job search.
On `/jobs` the job-search word "jobs" is stripped by D-783, but the trailing place is not split
afterwards, so the place words are searched as title words:

| Read (live 20 Dec 2026, API `ff9a492fd`, web `d5dde8712`) | Answer |
|---|---|
| `GET /api/jobs/results?q=software%20engineer%20remote%20jobs&offset=0` | `total` 11, `splitQuery: "software engineer remote"`, no `splitLocation` |
| `GET /api/jobs/results?q=software%20engineer%20remote&offset=0` | `total` 475, `splitQuery: "software engineer"`, `splitLocation: "remote"` (control) |
| `GET /api/jobs/results?q=software%20engineer%20jobs%20remote&offset=0` | `total` 475 (control) |
| `GET /api/jobs/results?q=engineer%20in%20india%20jobs&offset=0` | `total` 11, `splitQuery: "engineer in india"`, no `splitLocation` |
| `GET /api/jobs/results?q=engineer%20in%20india&offset=0` | `total` 545, `splitQuery: "engineer"`, `splitLocation: "india"` (control) |
| `GET /api/jobs/results?q=engineer%20jobs%20in%20india&offset=0` | `total` 545 (control) |
| `GET /api/jobs/results?q=software%20engineer%20london%20jobs&offset=0` | `total` 16, `splitQuery: "software engineer london"` |
| `GET /api/jobs/results?q=software%20engineer%20london&offset=0` | `total` 159 (control) |
| `GET /api/jobs/results?q=data%20analyst%20remote%20jobs&offset=0` | `total` 0, `splitQuery: "data analyst remote"` |
| `GET /api/jobs/results?q=data%20analyst%20remote&offset=0` | `total` 10 (control) |
| `GET /api/jobs/results?q=nurse%20remote%20jobs&offset=0` | `total` 66, `splitQuery: "nurse remote"` |
| `GET /api/jobs/results?q=nurse%20remote&offset=0` | `total` 63 (control) |
| `GET /api/jobs/results?q=engineer%20remote%20jobs&offset=0` | `total` 81, `splitQuery: "engineer remote"` |
| `GET /api/jobs/results?q=engineer%20remote&offset=0` | `total` 1413 (control) |
| `GET /api/jobs/results?q=jobs%20remote%20software%20engineer&offset=0` | `total` 11, `splitQuery: "remote software engineer"` |
| `GET /api/jobs/results?q=remote%20software%20engineer&offset=0` | `total` 475, `splitQuery: "software engineer"`, `splitWorkMode: "remote"` (control) |
| `GET /api/jobs/results?q=jobs%20remote%20data%20analyst&offset=0` | `total` 0, `splitQuery: "remote data analyst"` |
| `GET /api/jobs/results?q=remote%20data%20analyst&offset=0` | `total` 10 (control) |
| `GET /api/search?q=jobs%20remote%20software%20engineer&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 11, `splitQuery: "remote software engineer"`, no `locationResult` |
| `GET /api/search?q=remote%20software%20engineer&locationDetails=1&offset=0` | `total` 475, `locationResult: {"location":"remote","state":"matched","query":"software engineer"}` (control) |
| `GET /api/search?q=software%20engineer%20remote%20jobs&locationDetails=1&offset=0` | `total` 3644, `locationResult: {"location":"remote","state":"matched","query":"software engineer"}`, `splitQuery: "software engineer"` (already works) |
| `GET /api/search?q=engineer%20in%20india%20jobs&locationDetails=1&offset=0` | `locationResult: {"location":"india","state":"matched","query":"engineer"}`, `splitQuery: "engineer"` (already works) |
| `GET /api/search?q=software%20engineer%20london%20jobs&locationDetails=1&offset=0` | `locationResult: {"location":"london","state":"matched","query":"software engineer"}`, `splitQuery: "software engineer"` (already works) |
| `/jobs?q=software%20engineer%20remote%20jobs` (rendered) | "11 jobs match this search." with no Location filter |

Source on main `96f0d2bc4`:

- `server/jobExplorerStore.ts:674` — `splitLeadingRemoteQuery(parsed)` runs before the D-783 strip, so a
  leading job-search word ("jobs remote software engineer") blocks the leading-remote reading.
- `server/jobExplorerStore.ts:741-746` — `placeCandidate = await splitTrailingLocation(query.q)` runs
  before the D-783 strip; a trailing "jobs" is refused by the `JOB_SEARCH_WORDS` guard
  (`server/locationSearch.ts`), so `placeCandidate` is null.
- `server/jobExplorerStore.ts:777-805` — the D-783 `stripJobSearchWord` block sets
  `query = { ...query, q: stripped.query }` and `splitQuery: stripped.query` without re-trying the
  trailing-place split or the leading-remote split on the kept words.
- `server/search.ts:950-990` — the D-783 block re-tries `splitTrailingLocation(keptQuery)` (so the
  trailing-place forms already work in the one search box) but not the leading-remote reading.

No open row or pull request covers it: `SEARCH-role-jobs-query` (D-783) strips the job-search word;
`JOBS-inline-place-query` (D-770) and `SEARCH-leading-place-query` (D-815) split a trailing or leading
place; `SEARCH-remote-in-place-query` (D-813), `SEARCH-remote-work-query` (D-830) and
`SEARCH-remote-place-order` (D-833) read remote phrases; `SEARCH-in-the-place-query` (D-837) is
"in the <place>"; `SEARCH-common-word-place-split` (D-829) is common words as places.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`**: in the D-783 strip block, when no place was chosen and no
  `placeCandidate`/`leadingPlace` applied, re-try `splitTrailingLocation(kept)` and apply the place
  and kept query (`q: keptPlace.query`, `location: place`, `splitQuery: keptPlace.query`,
  `splitLocation: place`), so "software engineer remote jobs" → `q: "software engineer"`,
  `location: "remote"`, `splitQuery: "software engineer"`, `splitLocation: "remote"`;
  "engineer in india jobs" → `q: "engineer"`, `location: "india"`, `splitLocation: "india"`;
  "software engineer london jobs" → 159; "data analyst remote jobs" → 10; "nurse remote jobs" → 63;
  "engineer remote jobs" → 1413. When the kept words start with a remote phrase, re-run
  `splitLeadingRemoteQuery` on the kept words with the same explicit workMode/location guards
  (D-514: `locDefault=1` does not count), so "jobs remote software engineer" → `q: "software
  engineer"`, `workMode: "remote"`, `splitQuery: "software engineer"`, `splitWorkMode: "remote"`;
  "jobs remote data analyst" → 10.
- **`server/search.ts`**: in the D-783 block, also re-read the leading remote phrase on `keptQuery`
  when no location was chosen (`searchText = leading.query`, `effectiveLocation = leading.location`,
  `inline = { query: leading.query, location: leading.location }`), so "jobs remote software
  engineer" answers 475 with `locationResult: {"location":"remote","state":"matched","query":"software
  engineer"}`.
- **Tests (red first):** `server/jobExplorerStore.test.ts` (the live queries above, strict responses,
  SQL carries the place filter and no "jobs" title word), `server/search.test.ts` (the one search box
  answers "jobs remote software engineer" and "jobs remote data analyst" with the Remote location
  result), `client/src/pages/jobs/JobsResultsPage.test.tsx` (the split applied to the Location/Work
  mode filter, query box and URL) and `client/src/pages/explore/universalSearch.test.tsx` (the
  locationResult query applied). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every existing control unchanged: "software engineer remote" 475, "software engineer jobs
remote" 475, "engineer jobs in india" 545, "bengaluru software engineer jobs" 123, "remote software
engineer" 475, "remote jobs" 4709, "remote work jobs" 4709, "engineer jobs" 11878, "jobs" alone, a
company's own name, explicit workMode/location and `exact=1`.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "software engineer remote jobs", "engineer in india jobs", "software engineer
  london jobs" or "jobs remote software engineer" in `/jobs` or the one search box gets the same jobs
  as the same query without the job-search word or with it before the place.
- **Truth:** the results are the catalog's own Location/Work mode filter and title match; no job is
  invented and no non-matching job is added.
- **First page and other inputs unchanged:** "software engineer remote", "software engineer jobs
  remote", "engineer jobs in india", "bengaluru software engineer jobs", "remote software engineer",
  "remote jobs", "remote work jobs", "engineer jobs", "jobs" alone, a company's own name, an explicit
  work mode or place, and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the split is a pure
  query rewrite with no provider call.
- **No new cost or risk:** reuses the existing gazetteer and Location/Work mode reads; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected job-explorer, search and `/jobs`
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=software%20engineer%20remote%20jobs`
  answers the then-current remote software engineer count (475 on 20 Dec 2026) with
  `splitQuery: "software engineer"` and `splitLocation: "remote"`; `?q=engineer%20in%20india%20jobs`
  the then-current India engineer count (545) with `splitLocation: "india"`;
  `?q=jobs%20remote%20software%20engineer` 475 with `splitWorkMode: "remote"`;
  `GET /api/search?q=jobs%20remote%20software%20engineer` answers `locationResult` with
  `location: "remote"` and `query: "software engineer"`; `/jobs?q=software%20engineer%20remote%20jobs`
  shows the Location filter Remote and the query box `software engineer`; the controls above are
  unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `ff9a492fd`, web `d5dde8712`): `/api/jobs/results?q=software%20engineer%20remote%20jobs`
  (11, splitQuery "software engineer remote"), `?q=software%20engineer%20remote` (475), `?q=software%20engineer%20jobs%20remote`
  (475), `?q=engineer%20in%20india%20jobs` (11), `?q=engineer%20in%20india` (545), `?q=engineer%20jobs%20in%20india`
  (545), `?q=software%20engineer%20london%20jobs` (16), `?q=software%20engineer%20london` (159),
  `?q=data%20analyst%20remote%20jobs` (0), `?q=data%20analyst%20remote` (10), `?q=nurse%20remote%20jobs` (66),
  `?q=nurse%20remote` (63), `?q=engineer%20remote%20jobs` (81), `?q=engineer%20remote` (1413),
  `?q=jobs%20remote%20software%20engineer` (11), `?q=remote%20software%20engineer` (475),
  `?q=jobs%20remote%20data%20analyst` (0), `?q=remote%20data%20analyst` (10);
  `/api/search?q=jobs%20remote%20software%20engineer` (11, splitQuery "remote software engineer", no
  locationResult), `?q=remote%20software%20engineer` (475, locationResult remote/software engineer),
  `?q=software%20engineer%20remote%20jobs` (locationResult remote/software engineer, splitQuery
  "software engineer"), `?q=engineer%20in%20india%20jobs` (locationResult india/engineer),
  `?q=software%20engineer%20london%20jobs` (locationResult london/software engineer).
- Main `96f0d2bc4`: `server/jobExplorerStore.ts:674,741-746,777-805`; `server/search.ts:950-990`;
  `server/locationSearch.ts` `JOB_SEARCH_WORDS`.
- D-783, D-770, D-772, D-777, D-795, D-796, D-811, D-813, D-815, D-830, D-837, D-503, D-153, D-437,
  D-434, D-200, D-085.

## Status

- SEARCH-jobs-word-place-query: done — cb2480ada — DeepSeek V4.1 Flash · 8575 — 2026-12-20 — branch agent/queue/search-jobs-word-place-query.
- Evidence: `server/jobExplorerStore.ts` D-783 strip block re-reads the kept words for a leading remote phrase (`splitLeadingRemoteQuery`, same explicit workMode/chosen-place guards, `locDefault=1` does not count) and for a trailing place (`splitTrailingLocation` + `typedSplitPlace`, skipped when the remainder names a listed company or the coalesced directory read is empty), so "software engineer remote jobs" → q "software engineer" + Location remote, "engineer in india jobs" → q "engineer" + india, "software engineer london jobs", "data analyst remote jobs", "nurse remote jobs", "engineer remote jobs", "jobs remote software engineer" → q "software engineer" + workMode remote, "jobs remote data analyst"; `server/search.ts` D-783 block re-reads `splitLeadingRemote` on the kept words when no location was chosen, so "jobs remote software engineer"/"jobs remote data analyst" answer with `locationResult` remote and `splitQuery`. Red-first (11 server tests failed before the fix; client pins pass since `JobsResultsPage` and `universalSearch` already apply `splitQuery`/`splitLocation`/`splitWorkMode`/`locationResult.query`): focused `server/jobExplorerStore.test.ts`, `server/search.test.ts`, `JobsResultsPage.test.tsx`, `universalSearch.test.tsx` 827/827 on the re-merged head; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 26,860 passed / 70 skipped with 10 unrelated host/load flakes (3 macOS git-template/`/private/var` script tests + 7 route tests passing alone 290/290). Live readback after deploy pending.
