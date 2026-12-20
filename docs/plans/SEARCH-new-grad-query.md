# SEARCH-new-grad-query: "new grad" answers 0 jobs on /jobs and wrong company-first results on /explore because the trailing-place splitter reads "grad" as Grad, Slovenia

| Field | Value |
|---|---|
| Task / tier | `SEARCH-new-grad-query` / Tier 2 |
| Lane / branch | `search-new-grad-query` / `agent/queue/search-new-grad-query` |
| Packet | `docs/plans/SEARCH-new-grad-query.md` |
| Checked | main `e2f7ca72c`, D-810 |
| Depends on | none |

## Why

"new grad" is one of the most common entry-level job searches, and the one search box sends
it to a place that holds no jobs:

- `GET https://skipwait.me/api/jobs/results?q=new%20grad&offset=0` answers `total: 0`,
  `splitQuery: "new"`, `splitLocation: "grad"`, every facet empty, while the same catalog with
  an explicit location answers `q=new grad&location=United States` -> `total` 101,
  `q=new grad&loc=United States` -> `total` 142, `q=new grad&location=India` -> `total` 1,
  `q=new grad engineer&location=United States` -> `total` 82 and
  `q=new grad software engineer&location=United States` -> `total` 47; `q=graduate` answers 69
  and `q=new graduate` answers 42.
- `GET https://skipwait.me/api/search?q=new%20grad&locationDetails=1&typos=1&offset=0` answers
  `kind: "company-name"`, `total: 3963`, `locationResult: {"location":"grad","state":"none","query":"new"}`,
  `companies: ["Brand New Day"]` and jobs such as "New Business Enterprise Account Executive";
  with an explicit location (`?q=new%20grad&loc=United%20States&locationDetails=1&typos=1&offset=0`)
  the same query answers `kind: "job-title"`, `total: 142`, no `locationResult.query` split, and
  `q=new graduate` answers `kind: "job-title"`, `total: 42`.
- Rendered signed-out, `/jobs?q=new%20grad` shows "No jobs match this search."
- A sibling collision: `GET /api/jobs/results?q=engineer%20mid&offset=0` answers `total: 1`,
  `splitQuery: "engineer"`, `splitLocation: "mid"` (Mérida's alias `MID`) while `q=engineer`
  answers 11,869.

Cause on main `e2f7ca72c`: `splitTrailingLocation` (`server/locationSearch.ts:143-164`) guards
only `JOB_SEARCH_WORDS` (`:136`, D-758) and `EMPLOYMENT_TYPE_WORDS` (`:140`, D-789), and
`server/data/gazetteer.json` contains region `Grad` (SI, id 3344939, population 0) as an exact
name, so the trailing token "grad" matches it; `server/jobExplorerStore.ts:703` splits a trailing
place when no place was chosen (the connection country default counts as no chosen place) and
applies it as the Location filter, so nothing matches. `server/search.ts:666-669` splits the same
way for the one search box, searches "new" with location "grad" and falls back to company-first
results. `"grad"` is not in `TITLE_WORDS` (`server/locationSearch.ts:133`), which is why the
`TITLE_WORDS` guard does not catch it.

No open row or pull request covers it: `SEARCH-try-chips` (D-758) added the job-search-word guard;
`SEARCH-employment-type-query` (D-789, done) guards time/part/day; `SEARCH-employment-type-jobs-query`
(D-806, open PR #3813) maps employment-type and work-mode phrases to filters and only names D-789's
guard; `SEARCH-job-title-word-company` (D-802, open PR #3801) refines company-name classification
for job-title words (sales/data/intern); `JOBS-inline-place-query` (D-770), `SEARCH-role-jobs-query`
(D-783), `SEARCH-jobs-in-place-query` (D-795), `JOBS-remote-in-place` (D-798),
`SEARCH-work-from-home-query` (D-796) and `LOC-inline-country-alias` / `SEARCH-inline-country-query`
(D-804) cover other query shapes. None guards career-stage words in the trailing-place split.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add a reviewed `CAREER_STAGE_WORDS` set with the common career-stage words that are exact
    gazetteer aliases: `grad` (region Grad, SI) and `mid` (Mérida alias `MID`);
  - in `splitTrailingLocation`, skip a trailing place whose words are in `CAREER_STAGE_WORDS`
    beside the existing `JOB_SEARCH_WORDS` and `EMPLOYMENT_TYPE_WORDS` guards (`:156`), so
    "new grad", "software engineer grad", "engineer mid" and "mid grad" are never split; keep real
    place splits ("new grad in India" -> `{query: "new grad", location: "india"}`, "new grad remote"
    -> `{query: "new grad", location: "remote"}`, "Engineer in Bengaluru", "engineer Raleigh"), the
    D-758/D-789 guards and every D-756/D-762/D-778/D-793 suggestion unchanged.
- **`server/locationSearch.test.ts`** (red first): a D-810 block pinning `splitTrailingLocation`
  null for "new grad", "software engineer grad", "engineer mid"; controls "new grad in india" ->
  `{query: "new grad", location: "india"}`, "new grad remote" -> `{query: "new grad", location: "remote"}`,
  "Engineer in Bengaluru", "engineer Raleigh", "Remote roles", "part time", "full time"; keep every
  existing fixture unchanged.
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`** (red first):
  `q=new grad` answers the same catalog jobs as the same query with an explicit location and
  returns no `splitQuery`/`splitLocation` (the catalog has New Grad titles on the fixture);
  `q=engineer mid` answers the same as `q=engineer` and returns no split; `q=new grad in india`
  still splits the place India; keep every existing fixture unchanged.
- **`server/search.test.ts`** (red first): `q=new grad` has no `locationResult.query: "new"` /
  `location: "grad"` split and answers `kind: "job-title"` with the catalog's New Grad jobs on the
  fixture (not the company-name fallback); `q=new grad&loc=United States` keeps the explicit
  location; `q=new grad in india` still splits India; keep every existing fixture unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `server/locationSearch.ts` and `server/locationSearch.test.ts`
with the open `SEARCH-employment-type-jobs-query` (D-806, PR #3813), `LOC-inline-country-alias`
(D-804, PR #3807) and `SEARCH-inline-country-query` (D-804, PR #3812) rows, and
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`
with the open search rows; whoever lands second merges current `main` and keeps both changes. No
schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "new grad", "software engineer grad" or "engineer mid"
  gets the real matching jobs on `/jobs` and the one search box (142 new-grad jobs with the US
  location, 42 for "new graduate", 1 in India) instead of 0 or 3,963 wrong company-first results,
  with the query shown as typed and no nonsense place "grad" or "mid".
- **Truth:** the results are the same jobs the query already returns when an explicit location is
  chosen; no invented count or job.
- **Real places still split:** "new grad in India", "new grad remote", "Engineer in Bengaluru" and
  "engineer Raleigh" keep working; the Location box and its suggestions are unchanged.
- **Failure stays honest:** an unavailable catalog keeps its existing state; no new query, provider,
  dependency, table, key or paid service.
- **Reversible:** a pure guard in the shared splitter with no data or schema change.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected search and job-explorer
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=new%20grad&offset=0` answers the
  New Grad jobs with no `splitQuery`/`splitLocation` (the US location control still answers 142);
  `?q=engineer%20mid&offset=0` answers the same as `?q=engineer&offset=0`; `GET /api/search?q=new%20grad`
  answers `kind: "job-title"` with the New Grad jobs and no `locationResult: {"location":"grad"}`;
  rendered `/jobs?q=new%20grad` lists jobs instead of "No jobs match this search.".
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (API `68af2fde3`, web `efbf0817f`): `GET https://skipwait.me/api/jobs/results?q=new%20grad&offset=0`
  (`total` 0, `splitQuery` "new", `splitLocation` "grad"), `?q=new%20grad&location=United%20States&offset=0`
  (`total` 101), `?q=new%20grad&loc=United%20States&offset=0` (`total` 142), `?q=new%20grad&location=India&offset=0`
  (`total` 1), `?q=new%20grad%20engineer&location=United%20States&offset=0` (82), `?q=new%20grad%20software%20engineer&location=United%20States&offset=0`
  (47), `?q=graduate&offset=0` (69), `?q=new%20graduate&offset=0` (42), `?q=engineer%20mid&offset=0`
  (`total` 1, `splitQuery` "engineer", `splitLocation` "mid"); `GET https://skipwait.me/api/search?q=new%20grad&locationDetails=1&typos=1&offset=0`
  (`kind` "company-name", `total` 3963, `locationResult: {"location":"grad","state":"none","query":"new"}`,
  `companies: ["Brand New Day"]`), `?q=new%20grad&loc=United%20States&locationDetails=1&typos=1&offset=0`
  (`kind` "job-title", `total` 142), `?q=new%20graduate&locationDetails=1&typos=1&offset=0` (`kind`
  "job-title", `total` 42), `?q=new%20grad&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  (3963 with the same grad split); rendered `/jobs?q=new%20grad` ("No jobs match this search.").
- Main `e2f7ca72c`: `server/locationSearch.ts:133-164` (`TITLE_WORDS` `:133`, `JOB_SEARCH_WORDS`
  `:136`, `EMPLOYMENT_TYPE_WORDS` `:140`, `splitTrailingLocation` `:143-164`, guard `:156`);
  `server/data/gazetteer.json` (region Grad SI id 3344939 population 0; Mérida MX alias `MID`);
  `server/jobExplorerStore.ts:703` and the place application; `server/search.ts:666-669`; `server/companySearch.ts:34-42`.
- D-758, D-770, D-778, D-783, D-789, D-793, D-795, D-796, D-798, D-802, D-804, D-806, D-153, D-437,
  D-434, D-200, D-085.

## Status

- SEARCH-new-grad-query: done — 971aed638 — DeepSeek V4.1 Flash · 6bea — 2026-12-20 — branch agent/queue/search-new-grad-query — "new grad", "software engineer grad", "engineer mid" and "mid grad" are no longer split as Grad or Mérida; the real place splits ("new grad in India", "new grad remote", "Engineer in Bengaluru", "engineer Raleigh") and the D-758/D-789/D-804 guards are kept. Merged origin/main (SEARCH-work-mode-phrases and SEARCH-remote-in-place-query) and kept both changes. Red first: 13 new D-810 cases failed for the split; after the guard the four affected suites were 626/626 and all seven search/job-explorer/locationSearch suites were 680/680; after merging the later search work the seven affected suites are 735/735. Full local vitest on 1a49af748: 26,325 passed / 70 skipped / 6 failed, with the three server failures passing alone and the three macOS script failures passing with a local git-template/TMPDIR fix. Gate: pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, pnpm build 0. Required CI, landing and live readback remain pending.
