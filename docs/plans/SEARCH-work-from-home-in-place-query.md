# SEARCH-work-from-home-in-place-query: "work from home jobs in india" and "wfh jobs in india" answer 1 or 0 in the one search box while the Remote work mode in India has 204

| Field | Value |
|---|---|
| Task / tier | `SEARCH-work-from-home-in-place-query` / Tier 2 |
| Lane / branch | `search-work-from-home-in-place-query` / `agent/queue/search-work-from-home-in-place-query` |
| Packet | `docs/plans/SEARCH-work-from-home-in-place-query.md` |
| Checked | main `c223c34e5`, live API `de39dc424`, D-861 |
| Depends on | none (shares `server/search.ts` and `shared/jobsResults.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

D-796 (owner, Dec 2 2026) made the everyday remote-work phrases ("work from home", "wfh", "work from
anywhere") the Remote work mode, and D-813 made "remote in <place>" the Remote work mode in that place.
The same phrases with a place are one of the most common ways a seeker asks for remote work in a country
or city, and `/jobs` already answers them correctly (D-798/D-796), but the one search box (`/api/search`,
`/explore`) does not: it searches the phrase as title words in the place (1 or 0 jobs) or drops the place
and searches the role word in the Remote place (11,878 engineer jobs).

Live on 20 Dec 2026 (API `de39dc424`, web `aa70aba2`):

| Read | Answer |
|---|---|
| `GET /api/search?q=work%20from%20home%20jobs%20in%20india&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 1, `locationResult: { location: "india", state: "none", query: "work from home" }`, `splitQuery: "work from home"` |
| `GET /api/search?q=wfh%20jobs%20in%20india&locationDetails=1&offset=0` | `total` 0, `locationResult: { location: "india", state: "none", query: "wfh" }`, `splitQuery: "wfh"` |
| `GET /api/search?q=work%20from%20home%20in%20india&locationDetails=1&offset=0` | `total` 1, `locationResult: { location: "india", state: "none", query: "work from home" }` |
| `GET /api/search?q=work%20from%20anywhere%20jobs%20in%20india&locationDetails=1&offset=0` | `total` 0, `locationResult: { location: "india", state: "none", query: "work from anywhere" }`, `splitQuery: "work from anywhere"` |
| `GET /api/search?q=work%20from%20home%20jobs%20in%20bengaluru&locationDetails=1&offset=0` | `total` 1, `locationResult: { location: "bengaluru", state: "none", query: "work from home" }` |
| `GET /api/search?q=wfh%20jobs%20in%20bengaluru&locationDetails=1&offset=0` | `total` 0, `locationResult: { location: "bengaluru", state: "none", query: "wfh" }` |
| `GET /api/search?q=work%20from%20home%20jobs%20in%20usa&locationDetails=1&offset=0` | `total` 1, `locationResult: { location: "usa", state: "none", query: "work from home" }` |
| `GET /api/search?q=work%20from%20home%20engineer%20in%20india&locationDetails=1&offset=0` | `total` 11878, `locationResult: { location: "remote", state: "matched", query: "engineer" }` (place ignored) |
| `GET /api/search?q=wfh%20engineer%20in%20india&locationDetails=1&offset=0` | `total` 11878, `locationResult: { location: "remote", state: "matched", query: "engineer" }` (place ignored) |
| `GET /api/jobs/results?q=work%20from%20home%20jobs%20in%20india&offset=0` | `total` 204, `splitWorkMode: "remote"`, `splitLocation: "india"` (control: `/jobs` works) |
| `GET /api/jobs/results?q=wfh%20jobs%20in%20india&offset=0` | `total` 204, `splitWorkMode: "remote"`, `splitLocation: "india"` |
| `GET /api/jobs/results?q=work%20from%20home%20engineer%20in%20india&offset=0` | `total` 23, `splitWorkMode: "remote"`, `splitLocation: "india"`, `splitQuery: "engineer"` |
| `GET /api/jobs/results?q=work%20from%20home%20jobs%20in%20bengaluru&offset=0` | `total` 10, `splitWorkMode: "remote"`, `splitLocation: "bengaluru"` |
| `GET /api/jobs/results?q=work%20from%20home%20jobs%20in%20usa&offset=0` | `total` 2142, `splitWorkMode: "remote"`, `splitLocation: "usa"` |
| `GET /api/jobs/results?workMode=remote&location=India&offset=0` | `total` 204 (control) |
| `GET /api/search?q=work%20from%20home&locationDetails=1&offset=0` | `total` 4706, `locationResult: { location: "remote", state: "matched" }` (D-796 control) |
| `GET /api/search?q=work%20from%20home%20engineer&locationDetails=1&offset=0` | `total` 11878, `locationResult: { location: "remote", state: "matched", query: "engineer" }` (D-796 control) |
| `GET /api/search?q=work%20from%20home%20in%20sales&locationDetails=1&offset=0` | `total` 9, `locationResult: { location: "remote", state: "matched", query: "in sales" }` (not a place: unchanged) |
| `GET /api/search?q=remote%20in%20india&locationDetails=1&offset=0` | `total` 205, `splitWorkMode: "remote"`, `splitLocation: "india"` (D-813 control) |

Source on main `c223c34e5`:

- `server/search.ts:525` — `remoteInPlaceQuery(splitQuery)` only accepts a leading "remote"
  (`tokens[0].toLowerCase() !== "remote"` returns null), so "work from home" / "wfh" / "work from
  anywhere" before the place never reaches the D-813 remote-in-place reading.
- `server/search.ts:843` — `isRemoteJobsQuery(query)` (D-796) matches only a bare phrase with no place;
  `:855` — `splitLeadingRemote(searchText)` (D-796) turns "work from home engineer in india" into
  `{ query: "engineer", location: "remote" }`, dropping the typed place.
- `shared/jobsResults.ts:253,277` — `isRemoteJobsQuery` / `splitLeadingRemote` / `readRemoteWorkPhrase`
  handle the phrases without a place; `:414` `leadingRemotePlace` and `:432` `splitLeadingRemoteQuery`
  (D-798) already read "in <place>" after a phrase for `/jobs`.
- `server/jobExplorerStore.ts` — the `/jobs` store applies `splitLeadingRemoteQuery` and the D-798
  trailing-place split, so `/jobs` answers 204 / 23 / 10 / 2142 correctly.

No open row or pull request covers the one search box for a work-from-home phrase plus a place:
`SEARCH-remote-in-place-query` (D-813) is a leading "remote" plus a place; `SEARCH-work-from-home-query`
(D-796) is the bare phrase and the phrase plus role words; `SEARCH-work-mode-place-query` (D-857) is
hybrid/onsite phrases; `SEARCH-remote-work-query` (D-830) is "remote work <role>"; `SEARCH-bare-place-query`
(D-856) is a bare place; `SEARCH-in-the-place-query` (D-837) is "in the" connectors.

## What to build (`owns`)

- **`server/search.ts`** (+ **`server/search.test.ts`**): extend the D-813 remote-in-place reading so a
  leading remote-work phrase (D-796: "work from home", "wfh", "work from anywhere", with optional
  job-search words) followed by "in <place>" or a trailing place reads the Remote work mode in that
  place: `workMode: "remote"` plus the location filter, returning `kind: "job-title"`, the place's
  remote jobs, `total` = the remote-in-place count (India 204, Bengaluru 10, USA 2142), `locationResult:
  { location: <place>, state: "matched" }`, `splitWorkMode: "remote"` and `splitLocation: <place>` (no
  `splitQuery`); role words ("work from home engineer in india", "wfh engineer in india") stay the title
  search in that Remote work mode and place with `splitQuery` = the role words and `locationResult.query`
  = the role words (India 23); an explicit `loc` the seeker chose still wins (D-463) and the connection
  default (D-514) does not; bare "work from home"/"wfh"/"work from anywhere" (D-796), "work from home
  engineer" (D-796), "remote in india" (D-813), "remote data analyst" (D-772), "remote jobs" (D-777),
  "engineer in bengaluru" (D-770), "jobs in bengaluru" (D-795), "work from home in sales" and every
  existing fixture stay unchanged.
- **`shared/jobsResults.ts`** (+ **`shared/jobsResults.test.ts`**): only if a shared helper is needed to
  read the phrase plus place (for example a pure `workFromHomeInPlaceQuery` beside `remoteInPlaceQuery`);
  keep `isRemoteJobsQuery`, `splitLeadingRemote` and `splitLeadingRemoteQuery` unchanged.
- **`client/src/pages/explore/universalSearch.test.tsx`**: pin that the answer's `splitWorkMode` /
  `splitLocation` (already carried by `universalSearch.ts` and `UniversalSearchResults.tsx` since
  D-813/D-811) show the place's jobs, hide the alert offer and link "See all jobs" to
  `/jobs?workMode=remote&location=<place>`; no layout or new field is added.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "work from home jobs in india", "wfh jobs in india", "work from home in india",
  "work from anywhere jobs in india", "work from home jobs in bengaluru", "wfh jobs in bengaluru",
  "work from home jobs in usa", "work from home engineer in india" or "wfh engineer in india" in the one
  box sees the remote jobs in that place (204 / 10 / 2142 / 23), the place named and "See all jobs"
  opening `/jobs?workMode=remote&location=<place>`.
- **Truth:** the jobs are the catalog's own `workMode = 'remote'` jobs in that place, matching the
  `/jobs` filters; no invented job or count; an explicit place the seeker chose still wins.
- **Unchanged:** bare "work from home"/"wfh"/"work from anywhere" (D-796), "work from home engineer"
  (D-796), "remote in india" (D-813), "remote data analyst" (D-772), "remote jobs" (D-777),
  "engineer in bengaluru" (D-770), "jobs in bengaluru" (D-795), "work from home in sales" and every
  existing fixture keep today's answers.
- **Failure stays honest:** a failed catalog read keeps `catalogState: "unavailable"` and the existing
  error answers; an invalid query keeps its 400. **Reversible and free:** query normalization and the
  existing additive split fields only; no provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts` and `client/src/pages/explore/universalSearch.test.tsx` (and
  `shared/jobsResults.test.ts` if a helper is added); affected search and explore suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required
  CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=work%20from%20home%20jobs%20in%20india&locationDetails=1&offset=0`
  answers the 204 remote India jobs with `locationResult: { location: "india", state: "matched" }` and
  `splitWorkMode: "remote"` / `splitLocation: "india"`; `?q=wfh%20jobs%20in%20india` 204;
  `?q=work%20from%20home%20jobs%20in%20bengaluru` 10; `?q=work%20from%20home%20jobs%20in%20usa` 2142;
  `?q=work%20from%20home%20engineer%20in%20india` 23 with `splitQuery: "engineer"`;
  `?q=work%20from%20home`, `?q=work%20from%20home%20engineer`, `?q=remote%20in%20india` and
  `?q=work%20from%20home%20in%20sales` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `de39dc424`, web `aa70aba2`): `GET https://skipwait.me/api/search` with
  `q=work%20from%20home%20jobs%20in%20india`, `q=wfh%20jobs%20in%20india`,
  `q=work%20from%20home%20in%20india`, `q=work%20from%20anywhere%20jobs%20in%20india`,
  `q=work%20from%20home%20jobs%20in%20bengaluru`, `q=wfh%20jobs%20in%20bengaluru`,
  `q=work%20from%20home%20jobs%20in%20usa`, `q=work%20from%20home%20engineer%20in%20india`,
  `q=wfh%20engineer%20in%20india`, `q=work%20from%20home`, `q=wfh`, `q=work%20from%20home%20engineer`,
  `q=work%20from%20home%20in%20sales`, `q=remote%20in%20india`; `GET https://skipwait.me/api/jobs/results`
  with `q=work%20from%20home%20jobs%20in%20india`, `q=wfh%20jobs%20in%20india`,
  `q=work%20from%20home%20engineer%20in%20india`, `q=work%20from%20home%20jobs%20in%20bengaluru`,
  `q=work%20from%20home%20jobs%20in%20usa`, `workMode=remote&location=India`.
- Main `c223c34e5`: `server/search.ts:525,843,855`; `shared/jobsResults.ts:253,277,414,432`;
  `server/jobExplorerStore.ts`; `client/src/pages/explore/universalSearch.ts`;
  `client/src/pages/explore/UniversalSearchResults.tsx`.
- D-796, D-813, D-798, D-811, D-857, D-772, D-777, D-770, D-795, D-441, D-503, D-514, D-463, D-153,
  D-437, D-434, D-200, D-085.

## Status

- SEARCH-work-from-home-in-place-query: green — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 5903 — 2026-12-20: `remoteInPlaceQuery` reads D-796 work-from-home phrases before a place as the Remote work mode in that place, with role words kept as the title search; PR #3984 (commit `16a9e11fd`, merged with main `5cbe16f7a` at `7c7ee22f2`); red-first 17→0 (18 D-861 tests) + 2 client pins, focused 476 passed, check/audit/migration-lint/deploy-triggers/build pass, full vitest 26,960 passed with 12 load/env failures passing in isolation; live readback unverified until deploy.
