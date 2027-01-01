# SEARCH-for-connector-query: "remote jobs for software engineer" and "for software engineer" answer 0 on /jobs and 85 and 3,644 on /explore because the connector "for" is read as a place (Fortaleza alias FOR) and stays in the title query

| Field | Value |
|---|---|
| Task / tier | `SEARCH-for-connector-query` / Tier 2 |
| Lane / branch | `search-for-connector-query` / `agent/queue/search-for-connector-query` |
| Packet | `docs/plans/SEARCH-for-connector-query.md` |
| Checked | main `5deb95e5b`, D-964 |
| Depends on | none (shares `shared/jobTitleTerms.ts`, `shared/jobsResults.ts`, `server/locationSearch.ts`, `server/jobExplorerStore.ts`, `server/search.ts` and the `/jobs` and `/explore` clients with open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

"remote jobs for software engineer", "for software engineer" and "engineer for stripe" are natural ways
to type a job search. The connector word "for" is read as a place (Fortaleza's alias `FOR`) and stays
in the title query:

| Read (live 20 Dec 2026, API `47fb0d200`, web `d5dde8712`) | Answer |
|---|---|
| `GET /api/jobs/results?q=for%20software%20engineer&offset=0` | `total` 0, `splitQuery: "software engineer"`, `splitLocation: "for"` |
| `GET /api/jobs/results?q=software%20engineer&offset=0` | `total` 3,644 (control) |
| `GET /api/jobs/results?q=for%20engineer&offset=0` | `total` 0, `splitLocation: "for"` |
| `GET /api/jobs/results?q=engineer&offset=0` | `total` 11,878 (control) |
| `GET /api/jobs/results?q=remote%20jobs%20for%20software%20engineer&offset=0` | `total` 0, `splitQuery: "software engineer"`, `splitWorkMode: "remote"`, `splitLocation: "for"` |
| `GET /api/jobs/results?q=remote%20software%20engineer&offset=0` | `total` 475 (control) |
| `GET /api/jobs/results?q=remote%20jobs%20for%20data%20analyst&offset=0` | `total` 0, `splitLocation: "for"` |
| `GET /api/jobs/results?q=remote%20data%20analyst&offset=0` | `total` 10 (control) |
| `GET /api/jobs/results?q=remote%20jobs%20for%20designer&offset=0` | `total` 0, `splitLocation: "for"` |
| `GET /api/jobs/results?q=remote%20designer&offset=0` | `total` 826 (control) |
| `GET /api/jobs/results?q=remote%20jobs%20for%20product%20manager&offset=0` | `total` 0, `splitLocation: "for"` |
| `GET /api/jobs/results?q=remote%20product%20manager&offset=0` | `total` 1,281 (control) |
| `GET /api/jobs/results?q=remote%20work%20for%20data%20analyst&offset=0` | `total` 0, `splitLocation: "for"` |
| `GET /api/jobs/results?q=remote%20work%20data%20analyst&offset=0` | `total` 10 (control) |
| `GET /api/jobs/results?q=engineer%20for%20stripe&offset=0` | `total` 3 |
| `GET /api/jobs/results?q=engineer%20stripe&offset=0` | `total` 157 (control) |
| `GET /api/jobs/results?q=designer%20for%20stripe&offset=0` | `total` 0 |
| `GET /api/jobs/results?q=designer%20stripe&offset=0` | `total` 23 (control) |
| `GET /api/jobs/results?q=software%20engineer%20for%20stripe&offset=0` | `total` 1 |
| `GET /api/jobs/results?q=software%20engineer%20stripe&offset=0` | `total` 50 (control) |
| `GET /api/jobs/results?q=jobs%20for%20software%20engineer&offset=0` | `total` 3,644 (works: `stripJobSearchWord` drops the leading "jobs for" pair) |
| `GET /api/search?q=remote%20jobs%20for%20software%20engineer&locationDetails=1&offset=0` | `total` 85, `locationResult: {"location":"remote","state":"matched","query":"for software engineer"}` |
| `GET /api/search?q=remote%20software%20engineer&locationDetails=1&offset=0` | `total` 3,644, `locationResult: {"location":"remote","state":"matched","query":"software engineer"}` (control) |
| `GET /api/search?q=remote%20jobs%20for%20data%20analyst&locationDetails=1&offset=0` | `total` 0, `locationResult: {"location":"remote","state":"none","query":"for data analyst"}` |
| `GET /api/search?q=remote%20data%20analyst&locationDetails=1&offset=0` | `total` 103 (control) |
| `GET /api/search?q=remote%20jobs%20for%20designer&locationDetails=1&offset=0` | `total` 7, `query: "for designer"` |
| `GET /api/search?q=remote%20jobs%20for%20product%20manager&locationDetails=1&offset=0` | `total` 11, `query: "for product manager"` |
| `GET /api/search?q=for%20software%20engineer&locationDetails=1&offset=0` | `total` 3,644, `locationResult: {"location":"for","state":"none","query":"software engineer"}` |
| `GET /api/search?q=engineer%20for%20stripe&locationDetails=1&offset=0` | `total` 3 |
| `GET /api/search?q=engineer%20stripe&locationDetails=1&offset=0` | `total` 157 (control) |
| `GET /api/search?q=designer%20for%20stripe&locationDetails=1&offset=0` | `total` 0 |
| `GET /api/search?q=designer%20stripe&locationDetails=1&offset=0` | `total` 23 (control) |
| `GET /api/search?q=software%20engineer%20for%20stripe&locationDetails=1&offset=0` | `total` 1 |
| `GET /api/search?q=software%20engineer%20stripe&locationDetails=1&offset=0` | `total` 50 (control) |
| `/jobs?q=remote%20jobs%20for%20software%20engineer` (rendered) | "0 jobs match this search." |

Source on main `5deb95e5b`:

- `server/locationSearch.ts:253` — `COMMON_WORD_PLACE_ALIASES` guards media/center/centre/art/ops/law/
  mobile/ios/ml/it but not "for"; `:256-290` `splitTrailingLocation` and `:294-320`
  `splitLeadingLocation` therefore read "for" as Fortaleza's alias `FOR`.
- `server/data/gazetteer.json` — Fortaleza (BR, id 3399415, population 2,400,000) carries alias `FOR`.
- `shared/jobsResults.ts:277-294` — `splitLeadingRemote` strips "remote" and one job-search word
  ("jobs"), leaving "for software engineer" as the title query.
- `shared/jobTitleTerms.ts:159-180` — `stripRoleAtConnector` drops only the connector "at".
- `server/jobExplorerStore.ts:817` (`placeCandidate`) and `:868-918` (D-783 strip) apply the
  leading-place split to "for software engineer" and set `location: "for"`.

No open row or pull request covers it: `SEARCH-role-at-company` (D-790) is the connector "at";
`SEARCH-common-word-place-split` (D-829) guards media/center/art/ops/law/mobile/ios/ml/it;
`SEARCH-role-jobs-query` (D-783) drops the leading "jobs for" pair; `SEARCH-remote-work-query` (D-830)
and `SEARCH-remote-in-place-query` (D-813) read remote phrases; `SEARCH-jobs-word-place-query` (D-845)
re-splits after the job word.

## What to build (`owns`)

- **`server/locationSearch.ts`**: guard "for" as a common connector word in `splitLeadingLocation` and
  `splitTrailingLocation` (never a place, like `COMMON_WORD_PLACE_ALIASES`), so "for software engineer"
  and "remote jobs for software engineer" never split `splitLocation: "for"`.
- **`shared/jobTitleTerms.ts`**: drop a leading connector "for" from the title reading (like
  `stripRoleAtConnector` for "at"): "for software engineer" → "software engineer"; "engineer for
  stripe" → "engineer stripe"; "designer for stripe" → "designer stripe"; "software engineer for
  stripe" → "software engineer stripe"; keep a title that literally contains "for" first, a company
  whose name contains "for" (e.g. "Forbes") whole, and a query with no "for" unchanged.
- **`shared/jobsResults.ts`**: drop a leading connector "for" after a leading remote phrase in
  `splitLeadingRemote` ("remote jobs for software engineer" → "software engineer"; "remote work for
  data analyst" → "data analyst"), so the split query is the role words.
- **`server/jobExplorerStore.ts`**, **`server/search.ts`**: use the shared helpers (no second phrase
  list), so `/api/jobs/results?q=remote%20jobs%20for%20software%20engineer` answers 475 with
  `splitQuery: "software engineer"` and `splitWorkMode: "remote"`, `?q=for%20software%20engineer`
  3,644 with no `splitLocation: "for"`, `?q=engineer%20for%20stripe` 157, `?q=designer%20for%20stripe`
  23, `?q=software%20engineer%20for%20stripe` 50, `?q=remote%20jobs%20for%20data%20analyst` 10,
  `?q=remote%20jobs%20for%20designer` 826, `?q=remote%20jobs%20for%20product%20manager` 1,281,
  `?q=remote%20work%20for%20data%20analyst` 10; `/api/search?q=remote%20jobs%20for%20software%20engineer`
  answers 3,644 with `locationResult: {"location":"remote","state":"matched","query":"software engineer"}`,
  `?q=remote%20jobs%20for%20data%20analyst` 103, `?q=engineer%20for%20stripe` 157, `?q=for%20software%20engineer`
  3,644 with no `locationResult: {"location":"for"}`.
- **Tests (red first):** `shared/jobTitleTerms.test.ts` (the connector "for" cases and controls),
  `server/locationSearch.test.ts` ("for software engineer" and "remote jobs for software engineer"
  never split "for"; "for" alone, "Fortaleza" and "engineer Raleigh" unchanged),
  `server/jobExplorerStore.test.ts` and `server/search.test.ts` (the live queries above, strict
  responses), `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx` (the split applied to the Work mode filter,
  query box and URL). Keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every existing control unchanged: "jobs for software engineer" 3,644, "remote software engineer"
475, "remote jobs" 4,709, "remote work jobs" 4,709, "engineer stripe" 157, "engineer at stripe" 157,
"for" alone, a company whose name contains "for", explicit workMode/location and `exact=1`.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "remote jobs for software engineer", "for software engineer" or "engineer for
  stripe" in `/jobs` or the one search box gets the same jobs as the same query without "for".
- **Truth:** the results are the catalog's own Location/Work mode filter and title match; no job is
  invented and no non-matching job is added.
- **First page and other inputs unchanged:** "jobs for software engineer", "remote software engineer",
  "remote jobs", "remote work jobs", "engineer stripe", "engineer at stripe", "for" alone, a company
  whose name contains "for", an explicit work mode or place, and every filter, sort, page and facet
  stay as today.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the split is a pure
  query rewrite with no provider call.
- **No new cost or risk:** reuses the existing gazetteer and Location/Work mode reads; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobTitleTerms.test.ts`, `server/locationSearch.test.ts`,
  `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected job-explorer, search and `/jobs`
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=remote%20jobs%20for%20software%20engineer`
  answers the then-current remote software engineer count (475 on 20 Dec 2026) with
  `splitQuery: "software engineer"` and `splitWorkMode: "remote"`; `?q=for%20software%20engineer`
  the then-current software engineer count (3,644) with no `splitLocation: "for"`;
  `?q=engineer%20for%20stripe` 157; `GET /api/search?q=remote%20jobs%20for%20software%20engineer`
  answers `locationResult` with `location: "remote"` and `query: "software engineer"`;
  `/jobs?q=remote%20jobs%20for%20software%20engineer` shows the Work mode filter Remote and the query
  box `software engineer`; the controls above are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `47fb0d200`, web `d5dde8712`): `/api/jobs/results?q=for%20software%20engineer`
  (0, splitLocation "for"), `?q=software%20engineer` (3,644), `?q=for%20engineer` (0), `?q=engineer`
  (11,878), `?q=remote%20jobs%20for%20software%20engineer` (0), `?q=remote%20software%20engineer` (475),
  `?q=remote%20jobs%20for%20data%20analyst` (0), `?q=remote%20data%20analyst` (10),
  `?q=remote%20jobs%20for%20designer` (0), `?q=remote%20designer` (826),
  `?q=remote%20jobs%20for%20product%20manager` (0), `?q=remote%20product%20manager` (1,281),
  `?q=remote%20work%20for%20data%20analyst` (0), `?q=remote%20work%20data%20analyst` (10),
  `?q=engineer%20for%20stripe` (3), `?q=engineer%20stripe` (157), `?q=designer%20for%20stripe` (0),
  `?q=designer%20stripe` (23), `?q=software%20engineer%20for%20stripe` (1),
  `?q=software%20engineer%20stripe` (50), `?q=jobs%20for%20software%20engineer` (3,644);
  `/api/search?q=remote%20jobs%20for%20software%20engineer` (85, query "for software engineer"),
  `?q=remote%20software%20engineer` (3,644), `?q=remote%20jobs%20for%20data%20analyst` (0),
  `?q=remote%20data%20analyst` (103), `?q=remote%20jobs%20for%20designer` (7),
  `?q=remote%20jobs%20for%20product%20manager` (11), `?q=for%20software%20engineer` (3,644,
  locationResult for/none), `?q=engineer%20for%20stripe` (3), `?q=engineer%20stripe` (157),
  `?q=designer%20for%20stripe` (0), `?q=designer%20stripe` (23),
  `?q=software%20engineer%20for%20stripe` (1), `?q=software%20engineer%20stripe` (50).
- Main `5deb95e5b`: `server/locationSearch.ts:253,226-254,257-270`; `shared/jobsResults.ts:277-294`;
  `shared/jobTitleTerms.ts:159-180`; `server/data/gazetteer.json` Fortaleza BR id 3399415 alias FOR;
  `server/jobExplorerStore.ts:817,777-805`.
- D-790, D-829, D-783, D-770, D-772, D-777, D-796, D-811, D-813, D-815, D-830, D-837, D-845, D-503,
  D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-for-connector-query: done — 00bf32077 — DeepSeek V4.1 Flash · 2daa — 2026-12-21 — branch agent/queue/search-for-connector-query
- Evidence: branch agent/queue/search-for-connector-query @ 00bf32077, merged with origin/main ddb4e4968; red first: 56 failing before the fix in shared/jobTitleTerms.test.ts, shared/jobsResults.test.ts, server/locationSearch.test.ts, server/jobExplorerStore.test.ts, server/search.test.ts, client/src/pages/jobs/JobsResultsPage.test.tsx and client/src/pages/explore/universalSearch.test.tsx; gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · affected seven files 2,255/2,255 · build 0; full local suite on the previous head 28,455 passed / 70 skipped with three parallel-suite auth flakes (121/121 in isolation); required CI, landing and live readback are recorded on PR #4181; left out: none.
