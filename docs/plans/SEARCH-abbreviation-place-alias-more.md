# SEARCH-abbreviation-place-alias-more: "sr software engineer", "sr engineer", "sr developer", "sr product manager", "sr data analyst", "sr manager", "sr recruiter", "sr qa engineer", "ba analyst" and "ba manager" are split into a place (Suriname, Bosnia and Herzegovina) and a role word, answering 0 jobs on /jobs (or Bosnia's 2) and the whole role's jobs in the one search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-abbreviation-place-alias-more` / Tier 2 |
| Lane / branch | `search-abbreviation-place-alias-more` / `agent/queue/search-abbreviation-place-alias-more` |
| Packet | `docs/plans/SEARCH-abbreviation-place-alias-more.md` |
| Checked | main `4ab702cff` (live API `29163acb2`, web `194643ed1`, read 2026-12-20), D-906 |
| Depends on | none (shares `server/locationSearch.ts` and its tests with the open search rows) |

## Why

D-503 (owner): SkipWait is a global job-search engine. `sr` and `ba` are two of the
reviewed job-title abbreviations the title search already understands (`SYNONYM_EQUIVALENCES`,
`shared/jobTitleTerms.ts:55,64`: `sr` = senior, `ba` = business analyst; both in
`JOB_TITLE_VOCABULARY` at `:190,192`). The leading-place splitter (`splitLeadingLocation`,
`server/locationSearch.ts:380-399`) asks the gazetteer for an exact match, and the bundled
gazetteer holds both abbreviations as exact country aliases:

- `sr` → Suriname (country, alias `SR`);
- `ba` → Bosnia and Herzegovina (country, alias `BA`).

D-876 (`SEARCH-abbreviation-place-alias`) added the guard set
`SHORT_JOB_ABBREVIATION_ALIASES = new Set(["qa", "ai", "hr", "bi", "pr", "pm", "sde"])`
(`server/locationSearch.ts:305`, used by `splitTrailingLocation` at `:362` and
`splitLeadingLocation` at `:390`; the set is on main through the merged search rows, while
the row is still `todo` and PR #3996 is still open as its original carrier). `sr` and `ba` were not in that list, so a
leading `sr` or `ba` still splits as a country whenever the rest holds a job-title word.

Live on 20 Dec 2026 (main `c507cf05b`, API `29163acb2`, web `194643ed1`; D-876's fix is live —
`qa engineer` answers 274, `hr manager` 83, `business analyst` 174):

| Query | `/api/jobs/results` | `/api/search?locationDetails=1` | Control |
|---|---|---|---|
| `sr software engineer` | `total` 0, `splitQuery: "software engineer"`, `splitLocation: "sr"` | `kind: "job-title"`, `total` 3644, `locationResult: {"location":"sr","state":"none","query":"software engineer"}` | `senior software engineer` 1080 / 1080 |
| `sr engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "sr"` | 11877, `locationResult: {"location":"sr","state":"none","query":"engineer"}` | `senior engineer` 2860 / 2860 |
| `sr developer` | 0, `splitQuery: "developer"`, `splitLocation: "sr"` | — | `senior developer` 2860 |
| `sr product manager` | 0, `splitQuery: "product manager"`, `splitLocation: "sr"` | 1280, `locationResult: {"location":"sr","state":"none","query":"product manager"}` | `senior product manager` 334 / 334 |
| `sr data analyst` | 0, `splitQuery: "data analyst"`, `splitLocation: "sr"` | — | `senior data analyst` 38 |
| `sr manager` | 0, `splitQuery: "manager"`, `splitLocation: "sr"` | — | `senior manager` 1476 |
| `sr recruiter` | 0, `splitQuery: "recruiter"`, `splitLocation: "sr"` | — | `senior recruiter` 54 |
| `sr qa engineer` | 0, `splitQuery: "qa engineer"`, `splitLocation: "sr"` | — | `senior qa engineer` 74 |
| `ba analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "ba"` | `kind: "job-title"`, `total` 901, `locationResult: {"location":"ba","state":"none","query":"analyst"}` | `business analyst` 174 / 141 |
| `ba manager` | 0, `splitQuery: "manager"`, `splitLocation: "ba"` | 7329, `locationResult: {"location":"ba","state":"none","query":"manager"}` | `business analyst` 174 / 141 |
| `ba lead` | 0, `splitQuery: "lead"`, `splitLocation: "ba"` | — | — |
| `ba business analyst` | 0, `splitQuery: "business analyst"`, `splitLocation: "ba"` | — | `business analyst` 174 / 141 |
| `ba developer` | 2, `splitQuery: "developer"`, `splitLocation: "ba"` (Bosnia jobs) | — | — |
| `ba engineer` | 2, `splitQuery: "engineer"`, `splitLocation: "ba"` (Bosnia jobs) | — | — |

(Five-column cells are `/api/jobs/results` total `/` `/api/search` total where both were read.)

Controls that already work and must stay unchanged: `qa engineer` 274, `hr manager` 83,
`senior software engineer` 1080, `senior engineer` 2860, `senior qa engineer` 74,
`business analyst` 174, `mgr engineer` 819, `jr software engineer` 6, `jobs in suriname` 0
(`splitLocation: "suriname"`), `jobs in bosnia and herzegovina` 4
(`splitLocation: "bosnia and herzegovina"`), `bosnia jobs` 3 (`splitQuery: "bosnia"`),
`uk engineer`, `us engineer`, `uae engineer`. The typeahead keeps suggesting Suriname for
`/api/locations?q=sr` and Bosnia and Herzegovina for `?q=ba` (expected: a person typing a place
still gets the place); only the title splitter must stop reading the abbreviation as a leading
place.

Source on main `c507cf05b`:

- `shared/jobTitleTerms.ts:52-65` — `SYNONYM_EQUIVALENCES`; `:55` `["sr", "senior"]`; `:64`
  `["ba", "business analyst"]`; `:190` and `:192` list both in `JOB_TITLE_VOCABULARY`; `:303`
  documents `"sr product manager"` → `[["sr", "senior"], ["product manager", "pm"]]`.
- `server/locationSearch.ts:300` — `COMMON_WORD_PLACE_ALIASES`; `:305`
  `SHORT_JOB_ABBREVIATION_ALIASES = new Set(["qa", "ai", "hr", "bi", "pr", "pm", "sde"])`;
  `:331-372` `splitTrailingLocation` (guard at `:362`); `:380-399` `splitLeadingLocation`
  (guard at `:390`).
- `server/jobExplorerStore.ts:862` — `/jobs` calls `splitLeadingLocation(query.q)` and sets
  `splitQuery`/`splitLocation`.
- `server/search.ts:854` — `/api/search` calls `splitLeadingLocation(query)` and sets
  `locationResult`/`effectiveLocation`.
- `server/locationSearch.test.ts:511,515` — D-876's trailing/leading `it.each` lists;
  `server/jobExplorerStore.test.ts:3037` and `server/search.test.ts:1874` — D-876's two-query
  store and search tests.

No open row or pull request covers `sr` or `ba`:
`SEARCH-abbreviation-place-alias` (D-876) guards only
`qa`/`ai`/`hr`/`bi`/`pr`/`pm`/`sde` (the guard is on main; open PR #3996 lists the same
seven); `SEARCH-abbreviation-place-alias-more` is a distinct
follow-up and not in `docs/plans/assignments.json`; `SEARCH-place-alias-group-split` (D-897)
covers "bay area"; `SEARCH-short-country-jobs-query` (D-888) covers `uk`/`us` in trailing
position; `SEARCH-common-word-place-split` (D-829) guards `media`/`center`/`centre`/`art`/`ops`/
`law`/`mobile`/`ios`/`ml`/`it`; `SEARCH-new-grad-query` (D-810) guards `grad`/`mid`;
`SEARCH-employment-type-query` (D-789) guards `time`/`part`/`day`; D-892's open rows cover
"fresher"/"entry level"/"junior" and "mid level".

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add `sr` and `ba` to `SHORT_JOB_ABBREVIATION_ALIASES` at `:305`, beside D-876's seven, so
    `splitLeadingLocation` (`:390`) and `splitTrailingLocation` (`:362`) never read `sr`
    (Suriname) or `ba` (Bosnia and Herzegovina) as a place;
  - keep the real place splits unchanged: `jobs in suriname` → `{ query: "jobs", location:
    "suriname" }`, `jobs in bosnia and herzegovina` → `{ query: "jobs", location: "bosnia and
    herzegovina" }`, `uk engineer`, `us engineer`, `uae engineer`, `engineer in qatar`,
    `qa engineer in london` → `{ query: "qa engineer", location: "london" }`, `qa engineer
    remote` → `{ query: "qa engineer", location: "remote" }`; keep the D-758/D-789/D-810/D-829/
    D-876 guards and every D-756/D-762/D-778/D-793 suggestion unchanged.
- **`server/locationSearch.test.ts`** (red first): extend the D-876 `it.each` at `:515` with
  "sr software engineer", "sr engineer", "sr developer", "sr product manager", "sr data
  analyst", "sr manager", "sr recruiter", "sr qa engineer", "ba analyst", "ba manager",
  "ba lead", "ba business analyst" (each `splitLeadingLocation` null); add "sr software
  engineer", "sr engineer", "ba analyst", "ba manager" to the trailing `:511` list if the
  splitter can split them there; controls "jobs in suriname", "jobs in bosnia and
  herzegovina", "uk engineer", "qa engineer in london" stay as today.
- **`server/jobExplorerStore.test.ts`** (red first): `q=sr software engineer`, `q=sr engineer`,
  `q=ba analyst`, `q=ba manager` return no `splitLocation`, no `splitPlaceOnly` and no
  `splitQuery` (same shape as the D-876 test at `:3037`); `q=qa engineer in london` still splits
  London.
- **`server/jobExplorerRoutes.test.ts`** (red first): the route answers the same jobs for
  `q=sr software engineer` as `q=senior software engineer` on the fixture, and `q=ba analyst`
  as `q=business analyst`; no `splitLocation: "sr"`/`"ba"`.
- **`server/search.test.ts`** (red first): `q=sr software engineer`, `q=sr engineer`,
  `q=ba analyst`, `q=ba manager` answer `kind: "job-title"` with no `locationResult` and the
  typed words as the search query (same shape as the D-876 test at `:1874`); `q=sr software
  engineer&loc=India` keeps the explicit location; `q=qa engineer in london` still splits
  London.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/locationSearch.ts`, `server/locationSearch.test.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and
`server/search.test.ts` with the open search rows; whoever lands second merges current `main`
and keeps both changes. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "sr software engineer", "sr engineer", "sr developer", "sr product
  manager", "sr data analyst", "sr manager", "sr recruiter", "sr qa engineer", "ba analyst",
  "ba manager" or "ba business analyst" on `/jobs`, `/explore` or the one search box gets the
  jobs those words match (the same result as typing "senior …" or "business analyst") instead
  of 0 jobs or Bosnia's 2 jobs.
- **Truth:** the results are the same jobs the same words return with the title reading; no
  invented job or count.
- **First page and other inputs unchanged:** `jobs in suriname`, `jobs in bosnia and
  herzegovina`, `bosnia jobs`, `uk engineer`, `us engineer`, `uae engineer`, `qa engineer`,
  `hr manager`, `senior software engineer`, `senior engineer`, `business analyst`, `mgr
  engineer`, `jr software engineer`, `salary`-independent filters, sort, page and facets stay
  as today; `/api/locations` suggestions stay as today.
- **Failure stays honest:** a failed gazetteer or catalog read keeps the existing error answer;
  no invented job.
- **No new cost or risk:** reuses the existing guard set, gazetteer and Location filter; no
  new provider, dependency, table, key or paid service.

## Evidence to record

- Red-first tests (the new assertions fail before the `SHORT_JOB_ABBREVIATION_ALIASES` edit).
- `pnpm exec vitest run server/locationSearch.test.ts server/jobExplorerStore.test.ts server/jobExplorerRoutes.test.ts server/search.test.ts`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build`; required CI green on the exact head.
- After deploy: live readback of the table above (`sr software engineer` matches `senior
  software engineer`, `sr engineer` matches `senior engineer`, `ba analyst` matches `business
  analyst`; `jobs in suriname` and `jobs in bosnia and herzegovina` unchanged).

## Status

- SEARCH-abbreviation-place-alias-more: done — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · d033 — 2026-12-21 — branch agent/queue/search-abbreviation-place-alias-more. Added `sr` and `ba` to `SHORT_JOB_ABBREVIATION_ALIASES` in `server/locationSearch.ts` beside D-876's seven, so `splitLeadingLocation` and `splitTrailingLocation` keep sr/ba job-title queries as title searches (real `suriname`/`bosnia and herzegovina` place splits unchanged); red-first tests added in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts` (34 failures before the guard); focused 4 files 1,648/1,648; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; full local vitest with Node 22: 28,374 passed / 70 skipped with 5 unrelated failures (3 scripts temp-dir/hook tests + 2 server tests that pass alone); required CI and live readback remain.

