# SEARCH-leading-place-query: "london engineer" and "bengaluru software engineer" answer title matches instead of the jobs in that place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-leading-place-query` / Tier 2 |
| Lane / branch | `search-leading-place-query` / `agent/queue/search-leading-place-query` |
| Depends on | none (shares `server/locationSearch.ts`, `server/locationSearch.test.ts`, `server/jobExplorerStore.ts`, `server/search.ts` and `shared/jobsResults.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-770, D-772, D-777, D-783, D-795, D-798, D-804, D-811, D-813) |
| Checked | main `aa5903a03` (live API `68af2fde3` read 2026-12-20), D-815 |

## Why

Seekers often type the place first: "London engineer", "Bengaluru software engineer", "New York engineer",
"India designer". The trailing-place splitter (D-770) only reads a place at the end of the query ("engineer in
London", "engineer London"), so a place-first query is searched as title words and answers only the few jobs whose
title happens to contain the place name.

Live on 20 Dec 2026 (API `68af2fde3`; main `aa5903a03`):

| Read | Answer |
|---|---|
| `GET /api/jobs/results?q=london%20engineer&offset=0` | `total` 32, no split |
| `GET /api/jobs/results?location=London&q=engineer&offset=0` | `total` 485 |
| `GET /api/jobs/results?q=bengaluru%20engineer&offset=0` | `total` 1 |
| `GET /api/jobs/results?location=Bengaluru&q=engineer&offset=0` | `total` 333 |
| `GET /api/jobs/results?q=india%20engineer&offset=0` | `total` 11 |
| `GET /api/jobs/results?location=India&q=engineer&offset=0` | `total` 544 |
| `GET /api/jobs/results?q=new%20york%20engineer&offset=0` | `total` 4 |
| `GET /api/jobs/results?location=New%20York&q=engineer&offset=0` | `total` 1,020 |
| `GET /api/jobs/results?q=san%20francisco%20engineer&offset=0` | `total` 18 |
| `GET /api/jobs/results?location=San%20Francisco&q=engineer&offset=0` | `total` 1,790 |
| `GET /api/jobs/results?q=bengaluru%20software%20engineer&offset=0` | `total` 0 |
| `GET /api/jobs/results?location=Bengaluru&q=software%20engineer&offset=0` | `total` 123 |
| `GET /api/jobs/results?q=new%20york%20software%20engineer&offset=0` | `total` 0 |
| `GET /api/jobs/results?location=New%20York&q=software%20engineer&offset=0` | `total` 392 |
| `GET /api/jobs/results?q=london%20software%20engineer&offset=0` | `total` 16 |
| `GET /api/jobs/results?location=London&q=software%20engineer&offset=0` | `total` 159 |
| `GET /api/jobs/results?q=india%20designer&offset=0` | `total` 3 |
| `GET /api/jobs/results?location=India&q=designer&offset=0` | `total` 25 |
| `GET /api/jobs/results?q=bengaluru%20designer&offset=0` | `total` 0 |
| `GET /api/jobs/results?location=Bengaluru&q=designer&offset=0` | `total` 18 |
| `GET /api/search?q=london%20engineer&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 32, `locationResult: {"location":"India","state":"none"}` |
| `GET /api/search?q=bengaluru%20engineer...` | `kind: "job-title"`, `total` 1, `locationResult: {"location":"India","state":"matched"}` |
| `GET /api/search?q=new%20york%20engineer...` | `kind: "job-title"`, `total` 4 |
| `GET /api/search?q=bengaluru%20software%20engineer...` | `kind: "job-title"`, `total` 0 |
| `GET /jobs?q=bengaluru%20software%20engineer` (rendered) | "No jobs match this search." |

Source on main `aa5903a03`:

- `server/locationSearch.ts:148-174` — `splitTrailingLocation` reads only a trailing place (`tokens.slice(-size)`);
  there is no leading-place split.
- `server/jobExplorerStore.ts:714` — `/api/jobs/results` calls `splitTrailingLocation(query.q)` only; `:762`
  `leadingPlaceCandidate` is used only for a place-only query ("bengaluru jobs", D-795), not a place plus role.
- `server/search.ts:667-670` — `/api/search` calls `splitTrailingLocation(query)` only.
- `shared/jobsResults.ts:296-309` — `leadingPlaceCandidate` strips trailing job-search words only; it does not
  split a leading place from role words.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-109` — the `/jobs` page already applies `splitQuery`/`splitLocation`
  from the response to the Location filter and URL, so a server split needs no page change.

No open row or pull request covers it: `JOBS-inline-place-query` (D-770) and `SEARCH-jobs-in-place-query` (D-795)
cover a trailing place and a place-only query; `SEARCH-remote-in-place-query` (D-813) covers a leading "remote"
plus a place; `SEARCH-multiword-place-query` (D-799) covers a multi-word place typed alone; `LOC-inline-country-alias`
(D-804) covers everyday country names in the trailing split; `SEARCH-work-mode-phrases` (D-811) covers work-mode
phrases.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add a pure `splitLeadingLocation(phrase, index?)` beside `splitTrailingLocation`: when the query starts with a
    known place (1-3 words, or an everyday country name, exact gazetteer match or country alias, never a
    `JOB_SEARCH_WORDS`/`EMPLOYMENT_TYPE_WORDS`/`TITLE_WORDS` word) and at least one role word follows, return
    `{ query: <remaining words>, location: <typed place> }`; a leading "in" is not a place; a leading "remote"
    stays with D-772/D-777/D-796/D-813; a company whose own name starts with a place ("London Stock Exchange")
    stays whole (the caller's listed-company check, D-770); a query with no leading place is unchanged.
- **`server/jobExplorerStore.ts`**: when no place was chosen (a connection default `locDefault=1` does not count,
  D-514) and the trailing split found nothing, try `splitLeadingLocation`; apply the place as the Location filter
  and the remaining words as the title query, returning `splitQuery`/`splitLocation` like the trailing split
  ("london engineer" → `location=London`, `q=engineer`; "bengaluru software engineer" → `location=Bengaluru`,
  `q=software engineer`; "london engineer jobs" → the same after the job-search-word strip). Keep every existing
  trailing, remote, work-mode, employment-type and place-only split unchanged.
- **`server/search.ts`**: the one search box (`/api/search`) uses the same helper so "london engineer" answers the
  London engineer jobs with `locationResult: {"location":"london","state":"matched"}` and `splitQuery: "engineer"`.
- **Tests (red first):** `server/locationSearch.test.ts` (leading place splits for "london engineer",
  "bengaluru software engineer", "new york engineer", "india designer", "san francisco engineer"; controls:
  "engineer in london" unchanged, "remote engineer" unchanged, "London Stock Exchange" whole, "jobs in bengaluru"
  unchanged, "part time" unchanged), `server/jobExplorerStore.test.ts` (the `/jobs` split and the `locDefault=1`
  default), `server/search.test.ts` (the one search box answers the place's jobs with the split fields). Keep every
  existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "london engineer", "bengaluru software engineer", "new york engineer" or "india designer"
  in the `/jobs` search box or the one search box gets the jobs in that place (485 / 123 / 1,020 / 25), the same
  as choosing the Location filter.
- **Truth:** the results are the catalog's own Location filter; no job is invented and no non-matching job is
  added.
- **First page and other inputs unchanged:** "engineer in london", "engineer london", "remote engineer",
  "jobs in bengaluru", "bengaluru jobs", "part time", a company whose name starts with a place, and every filter,
  sort, page and facet stay as today.
- **Failure stays honest:** a failed read keeps today's error answer; the place split is a pure query rewrite with
  no provider call.
- **No new cost or risk:** reuses the existing gazetteer and Location filter read; no new provider, dependency,
  table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts` and `server/search.test.ts`;
  affected search and job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=london%20engineer&offset=0` answers `total` 485
  with `splitQuery: "engineer"` and `splitLocation: "london"`; `?q=bengaluru%20software%20engineer` 123;
  `?q=new%20york%20engineer` 1,020; `?q=india%20designer` 25; `GET /api/search?q=london%20engineer&offset=0`
  answers the London engineer jobs; `/jobs?q=london%20engineer` shows the Location filter London and the jobs.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 2026-12-20 (API `68af2fde3`): `GET https://skipwait.me/api/jobs/results?q=london%20engineer&offset=0`
  (32), `?q=bengaluru%20engineer&offset=0` (1), `?q=india%20engineer&offset=0` (11),
  `?q=new%20york%20engineer&offset=0` (4), `?q=san%20francisco%20engineer&offset=0` (18),
  `?q=bengaluru%20software%20engineer&offset=0` (0), `?q=new%20york%20software%20engineer&offset=0` (0),
  `?q=london%20software%20engineer&offset=0` (16), `?q=india%20designer&offset=0` (3),
  `?q=bengaluru%20designer&offset=0` (0); reference `?location=London&q=engineer&offset=0` (485),
  `?location=Bengaluru&q=engineer&offset=0` (333), `?location=India&q=engineer&offset=0` (544),
  `?location=New%20York&q=engineer&offset=0` (1,020), `?location=San%20Francisco&q=engineer&offset=0` (1,790),
  `?location=Bengaluru&q=software%20engineer&offset=0` (123),
  `?location=New%20York&q=software%20engineer&offset=0` (392),
  `?location=London&q=software%20engineer&offset=0` (159), `?location=India&q=designer&offset=0` (25),
  `?location=Bengaluru&q=designer&offset=0` (18); `GET https://skipwait.me/api/search?q=london%20engineer&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (kind job-title, 32, locationResult {location: "India", state: "none"}), `?q=bengaluru%20engineer...` (1),
  `?q=new%20york%20engineer...` (4), `?q=bengaluru%20software%20engineer...` (0); rendered
  `/jobs?q=bengaluru%20software%20engineer` ("No jobs match this search.").
- Main `aa5903a03`: `server/locationSearch.ts:148-174`; `server/jobExplorerStore.ts:714,762`;
  `server/search.ts:667-670`; `shared/jobsResults.ts:296-309`; `client/src/pages/jobs/JobsResultsPage.tsx:84-109`;
  D-503, D-770, D-772, D-777, D-783, D-795, D-798, D-799, D-804, D-811, D-813, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-leading-place-query: in progress — ZCode DeepSeek V4.1 Flash · 4ee2 — 2026-12-28 — branch agent/queue/search-leading-place-query-20261228.
- SEARCH-leading-place-query: verification 28 Dec 2026 on live API/web ec9e09781 (PR #3856 merge af7d8104d) — PASS: `/api/jobs/results?q=london%20engineer&offset=0` total 582 with `splitQuery: "engineer"`/`splitLocation: "london"` (same as `location=London&q=engineer` 582; catalog grew from 485 on 20 Dec), `?q=bengaluru%20software%20engineer` 286 / `?q=new%20york%20engineer` 1,300 / `?q=india%20designer` 118 / `?q=san%20francisco%20engineer` 1,972 with the same split fields, controls unchanged ("engineer in london" 582 trailing, "remote engineer" 2,138 workMode remote, "London Stock Exchange" no split, "jobs in bengaluru" place-only, "part time" employmentType part_time); `GET /api/search?q=london%20engineer&locationDetails=1&offset=0` answers London jobs with `locationResult: {location:"london",state:"matched",query:"engineer"}` and `locationTotal: 582`. FAIL: `/jobs?q=london%20engineer` requests `?q=london+engineer&loc=India&locDefault=1&offset=0` (connection-country default, D-514/D-1122) and answers total 32 with no split, Location filter empty; `server/jobExplorerStore.ts:1042` guards the trailing/leading split with `!query.loc` instead of treating `locDefault=1` as no place chosen, so `loc=India&locDefault=1` also blocks "engineer in london" (0) and "jobs in bengaluru" (2); PR #3856's test covers `location=India&locDefault=1` only. Remaining leg: allow the split when `locDefault=1` even with `loc` set (as the newer D-833/D-915 guards do), add red-first `loc`+`locDefault=1` cases in server/jobExplorerStore.test.ts, re-verify `/jobs?q=london%20engineer`, then mark the row done. Branch moved to fresh carrier `agent/queue/search-leading-place-query-20261228` (D-1209).
- Earlier: in progress — DeepSeek V4.1 Flash 1214 · f9de — 2026-12-20 — branch agent/queue/search-leading-place-query.
- SEARCH-leading-place-query: done — f1afc4025 — verified 2026-12-28 (verification re-sync, D-986) by GPT-6 Astra · ffd4 — PR #6380 (merge 2a8d10c9c) is merged on main and live on API `commitSha` `f1afc4025`; `server/jobExplorerStore.ts` now allows the trailing/leading/place-only split when `locDefault=1` even with a ranked `loc` set and drops the connection-default `loc`/`location` when applying the split place; 15 `SEARCH-leading-place-query` tests in `server/jobExplorerStore.test.ts` pass (including the new `loc`+`locDefault=1` cases). Live reads 28 Dec 2026 (API `f1afc4025`): `GET /api/jobs/results?q=london%20engineer&loc=India&locDefault=1&offset=0` → total 582, `splitQuery: "engineer"`, `splitLocation: "london"` (same as `?q=london%20engineer` without `loc`: 582); `?q=bengaluru%20software%20engineer&loc=India&locDefault=1` → 286, `splitQuery: "software engineer"`, `splitLocation: "bengaluru"`; `?q=new%20york%20engineer&loc=India&locDefault=1` → 1,300, `splitQuery: "engineer"`, `splitLocation: "new york"`; `?q=india%20designer&loc=India&locDefault=1` → 118, `splitQuery: "designer"`, `splitLocation: "india"`; controls unchanged: `engineer in london` 582 (`splitQuery` engineer/`splitLocation` london), `remote engineer` 2,146 (`splitQuery` engineer/`splitWorkMode` remote), `London Stock Exchange` 0 with no split, `jobs in bengaluru` 3,176 `splitPlaceOnly: true`, `part time` 233 `splitEmploymentType: "part_time"`; `GET /api/search?q=london%20engineer&locationDetails=1&offset=0` → `locationResult: {location:"london",state:"matched",query:"engineer"}`, `locationTotal: 582`; rendered `https://skipwait.me/jobs?q=london%20engineer` → address `?q=engineer&location=london`, Location filter `london`, "582 jobs match this search". Every acceptance leg passes; row marked done.
