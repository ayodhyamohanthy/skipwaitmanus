# SEARCH-abbreviation-place-alias: "qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst" and "sde engineer" are split into a place (Qatar, Anguilla, Croatia, Burundi, Puerto Rico, Saint Pierre and Miquelon, Santiago del Estero) and a role word, answering 0 jobs on /jobs and the wrong role's jobs in the one search box

| Field | Value |
|---|---|
| Task / tier | `SEARCH-abbreviation-place-alias` / Tier 2 |
| Lane / branch | `search-abbreviation-place-alias` / `agent/queue/search-abbreviation-place-alias` |
| Packet | `docs/plans/SEARCH-abbreviation-place-alias.md` |
| Checked | main `5cbe16f7a` (live API `1bdd8b3e7`, web `1bdd8b3e7`, read 2026-12-20), D-876 |
| Depends on | none (shares `server/locationSearch.ts` and its tests with the open search rows) |

## Why

D-503 (owner): SkipWait is a global job-search engine. "qa engineer", "ai engineer",
"hr manager", "bi analyst", "pr manager", "pm analyst" and "sde engineer" are everyday
job-title searches. The leading-place splitter (`splitLeadingLocation`,
`server/locationSearch.ts:270-291`, D-815) asks the gazetteer for an exact match, and the
bundled gazetteer holds two-letter job-title abbreviations as exact place aliases:

- `qa` → Qatar (country, aliases `QA`, `QAT`);
- `ai` → Anguilla (country, aliases `AI`, `AIA`);
- `hr` → Croatia (country, aliases `HR`, `HRV`);
- `bi` → Burundi (country, aliases `BI`, `BDI`);
- `pr` → Puerto Rico (country, aliases `PR`, `PRI`);
- `pm` → Saint Pierre and Miquelon (country, aliases `PM`, `SPM`);
- `sde` → Santiago del Estero (city, AR, alias `SDE`).

`COMMON_WORD_PLACE_ALIASES` (`server/locationSearch.ts:229`) guards only `media`, `center`,
`centre`, `art`, `ops`, `law`, `mobile`, `ios`, `ml` and `it` (D-829). `splitLeadingLocation`
has no short-alias guard (unlike `splitTrailingLocation`'s `location.length <= 2 && !afterIn`
at `:254`), so a leading two-letter place alias always splits when the rest holds a job-title
word (`TITLE_WORDS`, `:212`).

Live on 20 Dec 2026 (main `5cbe16f7a`, API `1bdd8b3e7`, web `1bdd8b3e7`):

| Query | `/api/jobs/results` | `/api/search` (one box) | Same words + " remote" (correct) |
|---|---|---|---|
| `qa engineer` | `total` 0, `splitQuery: "engineer"`, `splitLocation: "qa"` | `total` 11878, `locationResult: {"location":"qa","state":"none","query":"engineer"}` | 261 |
| `ai engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "ai"` | 11878, `locationResult: {"location":"ai","state":"none","query":"engineer"}` | 1172 |
| `hr manager` | 1, `splitQuery: "manager"`, `splitLocation: "hr"` | 7331, `locationResult: {"location":"hr","state":"matched","query":"manager"}`, `locationTotal` 1 | 58 |
| `bi analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "bi"` | 901, `locationResult: {"location":"bi","state":"none","query":"analyst"}` | 2 |
| `pr manager` | 0, `splitQuery: "manager"`, `splitLocation: "pr"` | 7331, `locationResult: {"location":"pr","state":"none","query":"manager"}` | 7 |
| `qa analyst` | 1, `splitQuery: "analyst"`, `splitLocation: "qa"` | 901, `locationResult: {"location":"qa","state":"matched","query":"analyst"}` | 12 |
| `qa lead` | 1, `splitQuery: "lead"`, `splitLocation: "qa"` | 2958, `locationResult: {"location":"qa","state":"matched","query":"lead"}` | 16 |
| `qa manager` | 1, `splitQuery: "manager"`, `splitLocation: "qa"` | 7331, `locationResult: {"location":"qa","state":"matched","query":"manager"}` | 22 |
| `qa intern` | 0, `splitQuery: "intern"`, `splitLocation: "qa"` | 837, `locationResult: {"location":"qa","state":"none","query":"intern"}` | 13 |
| `qa automation engineer` | 0, `splitQuery: "automation engineer"`, `splitLocation: "qa"` | 121, `locationResult: {"location":"qa","state":"none","query":"automation engineer"}` | 26 |
| `hr executive` | 0, `splitQuery: "executive"`, `splitLocation: "hr"` | 2518, `locationResult: {"location":"hr","state":"none","query":"executive"}` | 1 |
| `hr recruiter` | 0, `splitQuery: "recruiter"`, `splitLocation: "hr"` | 272, `locationResult: {"location":"hr","state":"none","query":"recruiter"}` | 1 |
| `bi developer` | 0, `splitQuery: "developer"`, `splitLocation: "bi"` | 11878, `locationResult: {"location":"bi","state":"none","query":"developer"}` | 7 |
| `ai researcher` | 0, `splitQuery: "researcher"`, `splitLocation: "ai"` | 67, `locationResult: {"location":"ai","state":"none","query":"researcher"}` | 14 |
| `pm analyst` | 0, `splitQuery: "analyst"`, `splitLocation: "pm"` | 901, `locationResult: {"location":"pm","state":"none","query":"analyst"}` | 0 |
| `sde engineer` | 0, `splitQuery: "engineer"`, `splitLocation: "sde"` | 11878, `locationResult: {"location":"sde","state":"none","query":"engineer"}` | 3249 |

Rendered signed-out, `/jobs?q=qa%20engineer`, `/jobs?q=ai%20engineer`, `/jobs?q=bi%20analyst`
and `/jobs?q=pr%20manager` show "0 jobs match this search. No jobs match this search.";
`/jobs?q=hr%20manager` shows "1 job matches this search."

Controls that already work: `qa` alone (`/api/search` 441 QA jobs), `qa engineer remote`
(`/api/search` 261, `locationTotal` 7; `/api/jobs/results` 7), `senior qa engineer` (74/71),
`software qa engineer` (51/51), `quality assurance engineer` (228/228), `qa tester` (30/29),
`uk engineer` (470), `us engineer` (5526), `uae engineer` (18) — so a blanket two-letter guard
would break real place-first queries like `uk engineer`.

Source on main `5cbe16f7a`:

- `server/locationSearch.ts:212` — `TITLE_WORDS`; `:215` `JOB_SEARCH_WORDS`; `:219`
  `EMPLOYMENT_TYPE_WORDS`; `:223` `CAREER_STAGE_WORDS`; `:229` `COMMON_WORD_PLACE_ALIASES`;
  `:232-264` `splitTrailingLocation` (short-alias guard `:254`, common-word guard `:256`);
  `:270-291` `splitLeadingLocation` (common-word guard `:280`, no short-alias guard).
- `server/data/gazetteer.json` — the exact aliases listed above.
- `server/jobExplorerStore.ts:788-790` — `/jobs` applies `splitTrailingLocation` then
  `splitLeadingLocation` to `query.q` and sets `splitQuery`/`splitLocation`.
- `server/search.ts:754-771` — `/api/search` applies the same two splitters and sets
  `locationResult`/`effectiveLocation`.

No open row or pull request covers these abbreviations: `SEARCH-common-word-place-split`
(D-829) guards `media`, `center`, `centre`, `art`, `ops`, `law`, `mobile`, `ios`, `ml` and
`it`; `SEARCH-leading-place-query` (D-815) added the leading-place split; `SEARCH-try-chips`
(D-758) guards job-search words; `SEARCH-employment-type-query` (D-789) guards time/part/day;
`SEARCH-new-grad-query` (D-810) guards career-stage words `grad`/`mid`; the open
`SEARCH-bare-place-query`, `SEARCH-place-space-qualifier`, `SEARCH-place-postal-qualifier`,
`SEARCH-work-mode-place-query`, `SEARCH-work-from-home-in-place-query`,
`SEARCH-role-company-place-alias` and `SEARCH-bare-jobs-query` rows cover other query shapes.

## What to build (`owns`)

- **`server/locationSearch.ts`**:
  - add the two-letter job-title abbreviations that are exact gazetteer aliases to
    `COMMON_WORD_PLACE_ALIASES` (`:229`): `qa`, `hr`, `ai`, `bi`, `pr`, `pm`, `sde` (and any
    other reviewed job-title abbreviation that is an exact alias, e.g. `cs`, `ba`, `da`, `se`
    only if a test shows the same break);
  - keep `splitLeadingLocation` (`:270-291`) and `splitTrailingLocation` (`:232-264`) using the
    set, so a leading or trailing abbreviation is never read as a place; keep real place splits
    (`uk engineer`, `us engineer`, `uae engineer`, `engineer in qatar`, `qa engineer in london`
    → `{ query: "qa engineer", location: "london" }`, `qa engineer remote` →
    `{ query: "qa engineer", location: "remote" }`), the D-758/D-789/D-810/D-829 guards and
    every D-756/D-762/D-778/D-793 suggestion unchanged.
- **`server/locationSearch.test.ts`** (red first): a D-876 block pinning `splitLeadingLocation`
  null for "qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst",
  "sde engineer", "qa analyst", "qa lead", "qa manager", "qa intern", "qa automation engineer",
  "hr executive", "hr recruiter", "bi developer", "ai researcher"; controls "uk engineer" →
  `{ query: "engineer", location: "uk" }`, "us engineer", "uae engineer", "qa engineer in london"
  → `{ query: "qa engineer", location: "london" }`, "qa engineer remote" →
  `{ query: "qa engineer", location: "remote" }`, "engineer in qatar" →
  `{ query: "engineer", location: "qatar" }`; keep every existing fixture unchanged.
- **`server/jobExplorerStore.test.ts`** and **`server/jobExplorerRoutes.test.ts`** (red first):
  `q=qa engineer` answers the same catalog jobs as the "qa engineer" phrase and returns no
  `splitQuery`/`splitLocation`; `q=ai engineer`, `q=hr manager`, `q=bi analyst`, `q=pr manager`
  likewise; `q=qa engineer in london` still splits the place London; keep every existing fixture
  unchanged.
- **`server/search.test.ts`** (red first): `q=qa engineer` has no `locationResult.query:
  "engineer"` / `location: "qa"` split and answers `kind: "job-title"` with the catalog's QA
  Engineer jobs on the fixture (not the 11878 engineer fallback); `q=ai engineer`,
  `q=hr manager`, `q=bi analyst`, `q=pr manager` likewise; `q=qa engineer&loc=India` keeps the
  explicit location; `q=qa engineer in london` still splits London; keep every existing fixture
  unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `server/locationSearch.ts`, `server/locationSearch.test.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`
with the open search rows; whoever lands second merges current `main` and keeps both changes.
No schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager",
  "pm analyst" or "sde engineer" on `/jobs` or `/explore` gets the real jobs those words match
  instead of 0 or the wrong role's jobs.
- **Truth:** the results are exactly the jobs the same words return with an explicit location;
  no invented job or count.
- **First page and other inputs unchanged:** "qa engineer in london", "qa engineer remote",
  "uk engineer", "us engineer", "uae engineer", "engineer in qatar", "senior qa engineer",
  "software qa engineer", "quality assurance engineer", "qa tester", "qa" alone and every
  filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed gazetteer or catalog read keeps the existing error answer;
  no invented job.
- **No new cost or risk:** reuses the existing gazetteer and the existing Location filter; no
  new provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`; affected location, search and
  job-explorer suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=qa%20engineer` answers the
  then-current count (261 on 20 Dec 2026) with no `splitQuery`/`splitLocation`;
  `?q=ai%20engineer` 1172; `?q=hr%20manager` 58; `?q=bi%20analyst` 2; `?q=pr%20manager` 7;
  `?q=qa%20analyst` 12; `?q=qa%20lead` 16; `?q=qa%20manager` 22; `?q=qa%20intern` 13;
  `?q=qa%20automation%20engineer` 26; `/jobs?q=qa%20engineer` lists the QA Engineer jobs;
  `/api/search?q=qa%20engineer&locationDetails=1` answers `kind: "job-title"` with no
  `locationResult.query` split; "qa engineer in london", "qa engineer remote", "uk engineer"
  and "engineer in qatar" are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `5cbe16f7a`, API `1bdd8b3e7`, web `1bdd8b3e7`):
  `GET https://skipwait.me/api/jobs/results?q=qa%20engineer&offset=0` (0, split "engineer"/"qa"),
  `?q=ai%20engineer` (0, "engineer"/"ai"), `?q=hr%20manager` (1, "manager"/"hr"),
  `?q=bi%20analyst` (0, "analyst"/"bi"), `?q=pr%20manager` (0, "manager"/"pr"),
  `?q=qa%20analyst` (1, "analyst"/"qa"), `?q=qa%20lead` (1, "lead"/"qa"),
  `?q=qa%20manager` (1, "manager"/"qa"), `?q=qa%20intern` (0, "intern"/"qa"),
  `?q=qa%20automation%20engineer` (0, "automation engineer"/"qa"), `?q=hr%20executive` (0,
  "executive"/"hr"), `?q=hr%20recruiter` (0, "recruiter"/"hr"), `?q=bi%20developer` (0,
  "developer"/"bi"), `?q=ai%20researcher` (0, "researcher"/"ai"), `?q=pm%20analyst` (0,
  "analyst"/"pm"), `?q=sde%20engineer` (0, "engineer"/"sde");
  `GET https://skipwait.me/api/search?q=qa%20engineer&locationDetails=1&offset=0` (11878,
  `locationResult: {"location":"qa","state":"none","query":"engineer"}`), `?q=ai%20engineer`
  (11878, "ai"/none/"engineer"), `?q=hr%20manager` (7331, "hr"/matched/"manager",
  `locationTotal` 1), `?q=bi%20analyst` (901, "bi"/none/"analyst"), `?q=pr%20manager` (7331,
  "pr"/none/"manager"), `?q=qa%20analyst` (901, "qa"/matched/"analyst"), `?q=qa%20lead` (2958,
  "qa"/matched/"lead"), `?q=qa%20manager` (7331, "qa"/matched/"manager"), `?q=qa%20intern`
  (837, "qa"/none/"intern"), `?q=qa%20automation%20engineer` (121, "qa"/none/"automation
  engineer"), `?q=hr%20executive` (2518, "hr"/none/"executive"), `?q=hr%20recruiter` (272,
  "hr"/none/"recruiter"), `?q=bi%20developer` (11878, "bi"/none/"developer"), `?q=ai%20researcher`
  (67, "ai"/none/"researcher"), `?q=pm%20analyst` (901, "pm"/none/"analyst"), `?q=sde%20engineer`
  (11878, "sde"/none/"engineer");
  correct counts via the same words + " remote": `qa engineer remote` 261 (`locationTotal` 7;
  `/api/jobs/results` 7), `ai engineer remote` 1172, `hr manager remote` 58, `bi analyst remote`
  2, `pr manager remote` 7, `qa analyst remote` 12, `qa lead remote` 16, `qa manager remote` 22,
  `qa intern remote` 13, `qa automation engineer remote` 26, `hr executive remote` 1,
  `hr recruiter remote` 1, `bi developer remote` 7, `ai researcher remote` 14,
  `pm analyst remote` 0, `sde engineer remote` 3249;
  controls: `qa` alone `/api/search` 441, `senior qa engineer` 74/71, `software qa engineer`
  51/51, `quality assurance engineer` 228/228, `qa tester` 30/29, `uk engineer` 470,
  `us engineer` 5526, `uae engineer` 18;
  rendered `/jobs?q=qa%20engineer`, `/jobs?q=ai%20engineer`, `/jobs?q=bi%20analyst`,
  `/jobs?q=pr%20manager` ("0 jobs match this search."), `/jobs?q=hr%20manager` ("1 job matches
  this search.").
- `server/locationSearch.ts:212,215,219,223,229,232-264,270-291`; `server/data/gazetteer.json`
  (Qatar `QA`/`QAT`, Anguilla `AI`/`AIA`, Croatia `HR`/`HRV`, Burundi `BI`/`BDI`, Puerto Rico
  `PR`/`PRI`, Saint Pierre and Miquelon `PM`/`SPM`, Santiago del Estero `SDE`);
  `server/jobExplorerStore.ts:788-790`; `server/search.ts:754-771`; D-829, D-815, D-758, D-789,
  D-810, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-abbreviation-place-alias: done — 7e80bfdbe — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/search-abbreviation-place-alias. Landed after merging origin/main (192dc25eb): main already carries the same D-876 guard as `SHORT_JOB_ABBREVIATION_ALIASES` (D-888), so the merge kept main's `server/locationSearch.ts` and the branch's red-first tests; append-only test conflicts resolved in `server/locationSearch.test.ts` and `server/jobExplorerRoutes.test.ts`; focused 5 files 1672/1672; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full local vitest 27,594 passed / 70 skipped with 5 unrelated flakes (4 macOS script tests + 1 parallel-load server test) passing alone.
