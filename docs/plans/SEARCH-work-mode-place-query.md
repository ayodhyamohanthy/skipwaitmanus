# SEARCH-work-mode-place-query: place-first hybrid and onsite queries answer title matches instead of the work-mode jobs in that place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-work-mode-place-query` / Tier 2 |
| Lane / branch | `search-work-mode-place-query` / `agent/queue/search-work-mode-place-query` |
| Packet | `docs/plans/SEARCH-work-mode-place-query.md` |
| Checked | main `2d97d49d4`, live API `f3d46a346`, D-857 |
| Depends on | none (shares search files with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

D-811 made bare hybrid/onsite phrases ("hybrid jobs", "hybrid engineer", "hybrid jobs in bengaluru")
the Hybrid and On-site work modes, and D-833 made place-first remote phrases the Remote work mode in
that place. The same place-first order with a hybrid or onsite phrase still answers title matches
instead of the work-mode jobs in that place, and the one search box also drops the place on
phrase-first role forms:

| Read (live 20 Dec 2026, API `f3d46a346`, web `d5dde8712`) | Answer |
|---|---|
| `GET /api/jobs/results?q=bengaluru%20hybrid%20jobs&location=India&locDefault=1&offset=0` | `total` 2, `splitQuery: "bengaluru"`, `splitWorkMode: "hybrid"`, no `splitLocation` |
| `GET /api/jobs/results?location=Bengaluru&workMode=hybrid&offset=0` | `total` 59 (control) |
| `GET /api/jobs/results?q=hybrid%20jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 59, `splitLocation: "bengaluru"`, `splitWorkMode: "hybrid"` (control) |
| `GET /api/jobs/results?q=bengaluru%20onsite%20jobs&location=India&locDefault=1&offset=0` | `total` 11, `splitQuery: "bengaluru"`, `splitWorkMode: "onsite"`, no `splitLocation` |
| `GET /api/jobs/results?location=Bengaluru&workMode=onsite&offset=0` | `total` 838 (control) |
| `GET /api/jobs/results?q=onsite%20jobs%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 838, `splitLocation: "bengaluru"`, `splitWorkMode: "onsite"` (control) |
| `GET /api/jobs/results?q=bengaluru%20hybrid%20roles&...` / `?q=bengaluru%20hybrid%20openings&...` | `total` 2 each, `splitQuery: "bengaluru"` |
| `GET /api/jobs/results?q=bengaluru%20hybrid%20engineer&location=India&locDefault=1&offset=0` | `total` 46, `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "hybrid"` (already works) |
| `GET /api/jobs/results?q=hybrid%20engineer%20in%20bengaluru&location=India&locDefault=1&offset=0` | `total` 46, `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "hybrid"` (already works) |
| `GET /api/search?q=bengaluru%20hybrid%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` | `kind: "job-title"`, `total` 2313, `splitQuery: "bengaluru"`, `splitWorkMode: "hybrid"`, no `locationResult` |
| `GET /api/search?q=hybrid%20jobs%20in%20bengaluru&...` | `total` 59, `splitWorkMode: "hybrid"`, `locationResult: {"location":"bengaluru","state":"matched"}` (control) |
| `GET /api/search?q=hybrid%20jobs%20bengaluru&...` | `total` 59, `splitWorkMode: "hybrid"`, `locationResult: {"location":"bengaluru","state":"matched"}` (control) |
| `GET /api/search?q=bengaluru%20hybrid%20engineer&...` | `total` 2313, `splitQuery: "bengaluru engineer"`, `splitWorkMode: "hybrid"`, no `locationResult` |
| `GET /api/search?q=hybrid%20engineer%20in%20bengaluru&...` | `total` 2313, `splitQuery: "engineer in bengaluru"`, `splitWorkMode: "hybrid"`, no `locationResult` |
| `GET /api/search?q=bengaluru%20onsite%20jobs&...` | `total` 31405, `splitQuery: "bengaluru"`, `splitWorkMode: "onsite"`, no `locationResult` |
| `GET /api/search?q=onsite%20engineer%20in%20bengaluru&...` | `total` 31405, `splitQuery: "engineer in bengaluru"`, `splitWorkMode: "onsite"`, no `locationResult` |

Cause on main `2d97d49d4`:

- `/jobs` (`server/jobExplorerStore.ts`): `splitLeadingRemoteQuery` reads "bengaluru hybrid jobs" as
  `query { q: "bengaluru", workMode: "hybrid" }` with `splitQuery: "bengaluru"` (D-811
  `readWorkModePhrase` drops the job-search word "jobs" and leaves the place as the title phrase);
  the D-798 trailing-place block only helps when a trailing place follows a bare phrase
  ("hybrid jobs bengaluru", "hybrid jobs in bengaluru"), the D-783 strip is bypassed because
  `query.q` is already "bengaluru", and D-815 leading-place split refuses a rest with no role word
  ("hybrid jobs"). So the place is searched as title words (2/11 wrong).
- `/api/search` (`server/search.ts`): the D-811 `workModePhrase` block runs
  `splitWorkModePhrase(query)` on the raw query and overwrites the D-815 leading place split
  (`searchText` becomes "bengaluru" / "bengaluru engineer", `effectiveLocation` is cleared and no
  `locationResult` is returned); for "hybrid engineer in bengaluru" its `in <place>` check only
  tests a phrase that starts with "in", so the trailing place "in bengaluru" stays in the title
  words. The existing place form works only when `splitTrailingLocation(query)` finds a bare
  work-mode phrase before the place ("hybrid jobs in bengaluru").

No open row or pull request covers it: `SEARCH-work-mode-phrases` (D-811) made hybrid/onsite phrases
work modes and `SEARCH-remote-place-order` (D-833, landed `14f77387c`) covered the place-first remote
order; `SEARCH-jobs-word-place-query` (D-845) re-splits a trailing place after the job-search-word
strip for role + place + "jobs"; `SEARCH-in-the-place-query` (D-837) covers "in the" connectors;
`SEARCH-place-postal-qualifier` (D-850) covers comma-qualified places; `SEARCH-role-word-jobs-suffix`
/ `SEARCH-role-jobs-company-substring` (D-852) cover role-word company matching.

## What to build (`owns`)

- **`shared/jobsResults.ts`** (+ **`shared/jobsResults.test.ts`**): add `placeFirstWorkModeQuery(query)`
  — a pure reading of a place before a hybrid/onsite phrase when the phrase leaves no role words
  ("bengaluru hybrid jobs", "new york onsite roles", "bengaluru hybrid openings" →
  `{ place, mode }`; role words present, "hybrid"/"onsite" alone, an "in <place>" connector and
  remote/work-from-home phrases stay null). The caller confirms the place with the gazetteer.
  Red-first shared tests for the bare forms and controls.
- **`server/jobExplorerStore.ts`** (+ **`server/jobExplorerStore.test.ts`**): when
  `splitLeadingRemoteQuery` returns a hybrid/onsite split whose `splitQuery` is a known place
  (`isKnownPlaceName`, D-833) and there is no chosen work mode or place, apply it as the Location
  filter with no title words and keep the work mode: "bengaluru hybrid jobs" → 59 with
  `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"`, no `splitQuery`; "bengaluru onsite jobs"
  → 838; "bengaluru hybrid roles/openings" → the same; keep explicit work mode/place, `exact=1`,
  `locDefault=1` (D-514), D-798/D-811/D-815 forms ("hybrid jobs in bengaluru", "hybrid jobs
  bengaluru", "bengaluru hybrid engineer", "hybrid engineer in bengaluru") unchanged.
- **`server/search.ts`** (+ **`server/search.test.ts`**): extend the D-811 work-mode phrase block to
  carry a place in either order: a place before the phrase ("bengaluru hybrid jobs",
  "bengaluru hybrid engineer", "bengaluru onsite jobs") via `placeFirstWorkModeQuery` +
  `isKnownPlaceName`/the existing D-815 split, and a trailing place in the phrase's role words
  ("hybrid engineer in bengaluru", "onsite engineer in bengaluru") via `splitTrailingLocation` on
  the kept words; return `splitWorkMode: mode`, `splitLocation: place`, `splitQuery` = role words
  when present, `locationResult: { location: place, state: "matched", ...(role ? { query: role } : {}) }`
  and read with the work mode + place + role words (59 / 46 / 838 / 284, matching `/jobs`). Keep
  explicit location (D-463), `locDefault=1` (D-514), `exact=1`, bare "hybrid"/"onsite"/"hybrid
  engineer", remote readings (D-772/D-777/D-796/D-813/D-833) and "hybrid jobs in bengaluru" /
  "hybrid jobs bengaluru" unchanged.
- **`client/src/pages/jobs/JobsResultsPage.test.tsx`** and
  **`client/src/pages/explore/universalSearch.test.tsx`**: pin that a hybrid/onsite place answer
  (splitWorkMode + splitLocation) clears the query, applies the Location and Work mode filters and
  points "See all jobs" at `/jobs?workMode=<mode>&location=<place>`; the existing generic split
  handling in `JobsResultsPage.tsx`, `universalSearch.ts` and `UniversalSearchResults.tsx` already
  reads these additive fields, so no layout or new field is added.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "bengaluru hybrid jobs", "bengaluru hybrid roles", "bengaluru onsite jobs",
  "bengaluru hybrid engineer", "hybrid engineer in bengaluru" or "onsite engineer in bengaluru" on
  desktop or phone gets the same jobs as choosing the Work mode and Location filters (59, 838, 46,
  284), with the typed query cleared and both filters applied on `/jobs`, and the same work-mode
  list in the placed location with a matched `locationResult` on the one search box.
- **Truth:** the results are the catalog's own `workMode` + Location filter; no job is invented and
  no count differs from the filter control.
- **Unchanged:** "hybrid jobs", "hybrid engineer", "onsite jobs", "hybrid jobs in bengaluru",
  "hybrid jobs bengaluru", "remote jobs in bengaluru", "remote in india", "bengaluru remote jobs",
  "jobs in bengaluru", "engineer in bengaluru" and a non-place word before the phrase keep today's
  answers.
- **Failure stays honest:** a failed read keeps today's error answer; place confirmation is the
  bundled gazetteer only. **Reversible and free:** query normalization and the existing additive
  split fields only; no provider, dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/search.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected search, job-explorer and client
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=bengaluru%20hybrid%20jobs&location=India&locDefault=1&offset=0`
  answers `total` 59 with `splitLocation: "bengaluru"`, `splitWorkMode: "hybrid"` and no
  `splitQuery`; `?q=bengaluru%20onsite%20jobs&...` answers 838; `?q=bengaluru%20hybrid%20engineer&...`
  answers 46 with `splitQuery: "engineer"`; `GET /api/search?q=bengaluru%20hybrid%20jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0`
  and `?q=hybrid%20engineer%20in%20bengaluru&...` answer the matching work-mode list with
  `locationResult: { location: "bengaluru", state: "matched" }`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `f3d46a346`, web `d5dde8712`): `GET https://skipwait.me/api/jobs/results`
  with `q=bengaluru%20hybrid%20jobs`, `location=Bengaluru&workMode=hybrid`,
  `q=hybrid%20jobs%20in%20bengaluru`, `q=bengaluru%20onsite%20jobs`,
  `location=Bengaluru&workMode=onsite`, `q=onsite%20jobs%20in%20bengaluru`,
  `q=bengaluru%20hybrid%20roles`, `q=bengaluru%20hybrid%20openings`,
  `q=bengaluru%20hybrid%20engineer`, `q=hybrid%20engineer%20in%20bengaluru`; `GET https://skipwait.me/api/search`
  with `q=bengaluru%20hybrid%20jobs`, `q=hybrid%20jobs%20in%20bengaluru`,
  `q=hybrid%20jobs%20bengaluru`, `q=bengaluru%20hybrid%20engineer`,
  `q=hybrid%20engineer%20in%20bengaluru`, `q=bengaluru%20onsite%20jobs`,
  `q=onsite%20engineer%20in%20bengaluru`.
- Main `2d97d49d4`: `shared/jobsResults.ts` (`readWorkModePhrase`, `splitWorkModePhrase`,
  `splitLeadingRemoteQuery`, `placeFirstRemoteQuery`); `server/jobExplorerStore.ts`;
  `server/search.ts` (`splitWorkModePhrase` block, `remoteInPlaceQuery`); `server/locationSearch.ts`
  (`isKnownPlaceName`, D-833); `client/src/pages/jobs/JobsResultsPage.tsx`;
  `client/src/pages/explore/universalSearch.ts`; `client/src/pages/explore/UniversalSearchResults.tsx`.
- D-811, D-833, D-815, D-798, D-777, D-772, D-783, D-845, D-837, D-850, D-852, D-441, D-503, D-514,
  D-463, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-work-mode-place-query: in progress — Kimi k3.1 pro · 8972 — 2026-12-20 — branch agent/queue/search-work-mode-place-query — `placeFirstWorkModeQuery` in `shared/jobsResults.ts` plus the /jobs and /api/search place readers, red-first across the five named suites; unverified: post-deploy live read.
- SEARCH-work-mode-place-query: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — [PR #3947](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3947) (head `e4f2e4127`, merged 2026-12-20T13:45:22Z) is merged as `2dc4e3301`, an ancestor of main and of live API `c07ebd1b2`. Focused `shared/jobsResults.test.ts`, `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` pass 2051/2051 on main. Live readback (catalog totals have grown since 20 Dec): `/api/jobs/results?q=bengaluru hybrid jobs&location=India&locDefault=1&offset=0` answers 135 with `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"` and no `splitQuery`; `?q=bengaluru onsite jobs` answers 1047 with `splitWorkMode: "onsite"`, `splitLocation: "bengaluru"`; `?q=bengaluru hybrid roles` and `?q=bengaluru hybrid openings` answer 135 with the same split; `?q=bengaluru hybrid engineer` answers 69 with `splitQuery: "engineer"`, `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"`; `?q=hybrid engineer in bengaluru` answers 69; `?q=hybrid jobs in bengaluru` and `?q=hybrid jobs bengaluru` answer 135. `/api/search?q=bengaluru hybrid jobs&loc=India&locationDetails=1&locDefault=1&typos=1&offset=0` answers 135 with `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"` and `locationResult: { location: "bengaluru", state: "matched" }`; `?q=hybrid engineer in bengaluru` answers 135 with `splitQuery: "engineer"`, `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"` and `locationResult: { location: "bengaluru", state: "matched", query: "engineer" }`; `?q=bengaluru onsite jobs` answers 1047 with `splitWorkMode: "onsite"`, `splitLocation: "bengaluru"` and `locationResult` matched; `?q=onsite engineer in bengaluru` answers 1047 with `splitQuery: "engineer"`, `splitWorkMode: "onsite"`, `splitLocation: "bengaluru"` and `locationResult` matched with `query: "engineer"`; `?q=hybrid jobs in bengaluru` and `?q=hybrid jobs bengaluru` answer 135 with `locationResult` matched. Remaining leg: the one search box still answers place-first role queries as title matches — `/api/search?q=bengaluru hybrid engineer` answers 3700 with `splitQuery: "bengaluru engineer"`, `splitWorkMode: "hybrid"` and no `locationResult` (while `/jobs` answers 69 with `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "hybrid"`), and `/api/search?q=bengaluru onsite engineer` answers 31432 with `splitQuery: "bengaluru engineer"`, `splitWorkMode: "onsite"` and no `locationResult` (while `/jobs` answers 331 with `splitQuery: "engineer"`, `splitLocation: "bengaluru"`, `splitWorkMode: "onsite"`). The packet Why table and 10/10 precheck name "bengaluru hybrid engineer" as a broken case and require the one search box to answer the work-mode list in the placed location with a matched `locationResult`; PR #3947 body says that form stays unchanged. Row left open (`todo`) with this remaining leg recorded.
- SEARCH-work-mode-place-query: verification re-sync (second pass) — Claude Code · 7b00 — 2026-12-23 — live API `e65530e26`, live web `d2208a523`, main `d2208a523`; every leg of the packet's Acceptance passes and grows with the catalog: `/api/jobs/results?q=bengaluru hybrid jobs&location=India&locDefault=1` 138 with `splitWorkMode: "hybrid"`, `splitLocation: "bengaluru"` and no `splitQuery`, against 138 for `?location=Bengaluru&workMode=hybrid`; `?q=bengaluru onsite jobs` 1043 against 1043 for `?location=Bengaluru&workMode=onsite`; `?q=bengaluru hybrid engineer` and `?q=hybrid engineer in bengaluru` 73 with `splitQuery: "engineer"`, `splitLocation: "bengaluru"`; `/api/search?q=bengaluru hybrid jobs` 138 with `locationResult: {location: "bengaluru", state: "matched"}`; `?q=hybrid engineer in bengaluru` 138 with `splitQuery: "engineer"` and matched `locationResult`; `?q=bengaluru onsite jobs` 1043 matched; `?q=onsite engineer in bengaluru` 1043 matched with `query: "engineer"`. Still failing, and it is a code fix rather than a verify: the one search box reads a leading place *before* the mode phrase when role words follow — `/api/search?q=bengaluru hybrid engineer&loc=India&locationDetails=1&locDefault=1&typos=1` answers 3659 with `splitQuery: "bengaluru engineer"`, `splitWorkMode: "hybrid"` and no `locationResult`, and `?q=bengaluru onsite engineer` 31412 with no `locationResult`, while `/jobs` answers 73 and 1043 with `splitLocation: "bengaluru"`. The D-857 block in `server/search.ts` (`:1128-1180`) tries `splitTrailingLocation` for the phrase words and `placeFirstWorkModeQuery` only when the phrase leaves no role words, so `placeFirstWorkModeQuery("bengaluru hybrid engineer")` is null and the fallback keeps `splitQuery: "bengaluru engineer"`; the leading-place reader that would fix it, `splitLeadingLocation` (`server/locationSearch.ts:604`), already answers `/jobs` and plain `/api/search?q=bengaluru engineer` (`locationResult` matched, `query: "engineer"`). Per D-373 (6) the row moves to the fresh branch `agent/queue/search-work-mode-place-query-2` with this remaining step, so the picker hands the build instead of the same verification again; row left open (`todo`), no `status` change.
- SEARCH-work-mode-place-query: in progress — GPT-6.3 Astra (Xingchi 1) · 70cf — 2026-12-23 — branch agent/queue/search-work-mode-place-query-2 — fixing the remaining leg: the one search box reads a leading place before a hybrid/onsite phrase when role words follow (`/api/search?q=bengaluru hybrid engineer`, `?q=bengaluru onsite engineer`); red-first tests and `/api/search` fix within the owned files, full gate and post-deploy live readback.
- SEARCH-work-mode-place-query: in progress (evidence) — GPT-6.3 Astra (Xingchi 1) · 70cf — 2026-12-23 — branch agent/queue/search-work-mode-place-query-2 @ `3dab600b3`, merged with origin/main `416a3d26f`; red first: the two new `bengaluru hybrid engineer` / `bengaluru onsite engineer` cases failed on the old `bengaluru engineer` title read with no place filter. Fix: in the D-857 work-mode phrase block, when trailing-place split finds nothing, read a leading place via `splitLeadingLocation` + `isKnownPlaceName` and search role words in that place with the work mode. Focused `shared/jobsResults.test.ts`, `server/search.test.ts`, `server/jobExplorerStore.test.ts`, `client/src/pages/jobs/JobsResultsPage.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` pass 2068/2068. Gate: `pnpm check` 0 · design-token-audit OK · migration lint OK · deploy-trigger check OK · `pnpm build` 0 · full vitest 31876 passed / 70 skipped / 11 failed, none in search (all 9 failing files pass focused: 6 server files 100/100, 3 scripts tests pass on rerun). Live readback pending after deploy.
