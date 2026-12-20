# SEARCH-short-country-jobs-query: "uk jobs", "us jobs" and "remote jobs uk" answer the word "uk"/"us" as a title query instead of the UK/US jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-short-country-jobs-query` / Tier 2 |
| Lane / branch | `search-short-country-jobs-query` / `agent/queue/search-short-country-jobs-query` |
| Packet | `docs/plans/SEARCH-short-country-jobs-query.md` |
| Checked | main `90126bb31`, live API `47fb0d200`, live web `cb156940c`, D-888 |
| Depends on | none (shares `server/locationSearch.ts` with the open `SEARCH-abbreviation-place-alias`, `SEARCH-state-code-place-query` and `LOC-*` rows) |

## Why

A two-letter country alias typed first before a job-search word is not read as a place. The location
typeahead knows both aliases (`GET /api/locations?q=uk` → `United Kingdom`, `?q=us` → `United States`), and
the same queries with "in" or with a role word work, but the everyday "uk jobs" / "us jobs" forms fall through
to a plain title search for the word "uk"/"us":

| Read (`GET https://skipwait.me/api/jobs/results?q=…&offset=0`) | Answer | Control |
|---|---|---|
| `uk jobs` | `total` 1065, `splitQuery: "uk"`, no location | `jobs in uk` 1396 (`splitLocation: "uk"`), `uk engineer` 470 (`splitLocation: "uk"`), `london jobs` 1588 (`splitLocation: "london"`), `uae jobs` 117 (`splitLocation: "uae"`) |
| `us jobs` | `total` 28323, `splitQuery: "us"`, no location | `jobs in us` 15762 (`splitLocation: "us"`), `us engineer` 5526 (`splitLocation: "us"`) |
| `uk roles` / `uk openings` / `uk careers` / `uk vacancies` | `total` 1065, `splitQuery: "uk"` | `jobs in uk` 1396 |
| `us roles` / `us openings` | `total` 28323, `splitQuery: "us"` | `jobs in us` 15762 |
| `remote jobs uk` | `total` 181, `splitQuery: "uk"`, `splitWorkMode: "remote"` | `uk remote jobs` 178 (`splitLocation: "uk"`, `splitWorkMode: "remote"`), `remote jobs in uk` 178 (`splitLocation: "uk"`) |

The one search box answers the same way: `GET /api/search?q=uk%20jobs&locationDetails=1&offset=0` →
`kind: "job-title"`, `total` 425, `splitQuery: "uk"`, no `locationResult`; `?q=us%20jobs` → `kind: "job-title"`,
`total` 1531, `splitQuery: "us"`, no `locationResult`; while `?q=uk%20engineer` → `locationResult: { location: "uk",
state: "matched", query: "engineer" }`, `?q=london%20jobs` → `locationResult: { location: "london", state: "matched" }`
and `?q=jobs%20in%20uk` → `locationResult: { location: "uk", state: "matched" }`, `total` 1396.

On `/jobs?q=uk%20jobs` at 1280 the page also applies the visitor's default country (India) to the unsplit
query: it shows "Showing jobs in India, from your internet connection's country. Show jobs everywhere" and
"16 jobs match this search." — a seeker asking for UK jobs sees 16 India matches for the word "uk".

Cause:

- `server/locationSearch.ts:299` — `splitTrailingLocation` rejects a two-letter place unless it follows "in"
  (`location.length <= 2 && !afterIn`), so the D-795 leading-place probe `splitTrailingLocation("jobs uk")`
  (`server/jobExplorerStore.ts:912`, `server/search.ts:1003`) returns null.
- `server/locationSearch.ts:331` — `splitLeadingLocation` requires `queryHasJobTitleWords(query)` after the
  place; "jobs", "roles", "openings", "careers" and "vacancies" are `JOB_SEARCH_QUERY_WORDS`
  (`shared/jobsResults.ts:300-303`), not title words, so "uk jobs" never splits there either.
- `shared/jobsResults.ts:352-359` — `leadingPlaceCandidate("uk jobs")` returns "uk", but the probe above is
  the only place that confirms it, and the probe is blocked by the two-letter rule.
- `server/jobExplorerStore.ts:836-843` and `server/search.ts:839-855` — the bare-place and split passes run
  before the job-search-word strip; the strip path (`server/jobExplorerStore.ts:900-930`,
  `server/search.ts:995-1010`) uses the same blocked probe.

No open row or pull request covers the leading two-letter country alias plus a job-search word:
`SEARCH-abbreviation-place-alias` (D-876) is the opposite direction (two-letter job-title abbreviations read
as title words, not places); `LOC-inline-country-alias` (D-804) is "engineer in uk" (now 470);
`SEARCH-leading-place-query` (D-815) is "london engineer" (now 470); `SEARCH-bare-place-query` (D-862) is
bare multi-word places; `LOC-typeahead-country-short-names` is the typeahead suggestions; `SEARCH-state-code-place-query`
(open PR #3999) is bare USPS state codes; `SEARCH-for-connector-query` (open PR #4000) is the connector "for".

## What to build (`owns`)

- **`server/locationSearch.ts`** (+ `server/locationSearch.test.ts`):
  - let a leading two-letter country alias ("uk", "us") split before a job-search word as a place: in
    `splitLeadingLocation`, accept a rest that is only `JOB_SEARCH_QUERY_WORDS` when the head is a country
    alias (so "uk jobs" → `{ query: "", location: "uk" }` or the place-only form the callers already apply),
    or let the D-795 probe confirm a two-letter country alias after a job-search word; keep the two-letter
    rule for trailing places without "in" (so "engineer uk" stays unchanged) and keep the D-876 common-word
    alias guard (`qa`, `ai`, `hr`, `bi`, `pr`, `pm`, `sde` are never places);
  - "uk jobs", "us jobs", "uk roles", "uk openings", "uk careers", "uk vacancies", "us roles", "us openings"
    and "remote jobs uk" answer the UK/US jobs; "jobs in uk", "uk engineer", "london jobs", "uae jobs",
    "remote jobs in uk", "uk remote jobs" and "engineer in uk" keep their answers.
- **`shared/jobsResults.ts`** (+ `shared/jobsResults.test.ts` if present): keep `leadingPlaceCandidate` and
  `placeOnlyJobQuery` consistent with the new leading-place split; a job-search word alone stays unchanged.
- **`server/jobExplorerStore.ts`** (+ `server/jobExplorerStore.test.ts`): the D-795 leading-place probe and
  the place-only application use the new split; keep D-795 place-only, D-770/D-815 place splits, D-783
  job-search-word strips and D-843/D-868 company/place rules unchanged.
- **`server/search.ts`** (+ `server/search.test.ts`): the one search box answers `kind: "job-title"` with
  `locationResult: { location: "uk", state: "matched" }` and the UK jobs for "uk jobs" (and "us jobs" for the
  US); keep "uk engineer", "london jobs", "jobs in uk" and "remote jobs uk" consistent.
- **`server/jobExplorerRoutes.test.ts`**: the new queries pass through unchanged with the strict response.
- Red-first tests in `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `server/search.test.ts`: "uk jobs", "us jobs", "uk roles",
  "uk openings", "uk careers", "uk vacancies", "us roles", "us openings" and "remote jobs uk" answer the
  place's jobs (count matching `jobs in uk` / `jobs in us` / `remote jobs in uk`); "jobs in uk", "uk engineer",
  "london jobs", "uae jobs", "remote jobs in uk", "uk remote jobs", "engineer in uk", "qa engineer" and
  "ai engineer" keep their answers.
- This packet and `docs/plans/assignments.json` (row state).

Shares `server/locationSearch.ts`, `shared/jobsResults.ts`, `server/jobExplorerStore.ts` and `server/search.ts`
with the open `SEARCH-abbreviation-place-alias`, `SEARCH-state-code-place-query` and `LOC-*` rows; whoever lands
second merges current main and keeps both changes. No schema, migration, switch, environment key, dependency,
price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone** typing "uk jobs", "us jobs", "uk roles" or "remote jobs uk" gets the UK/US
  jobs instead of title matches for the word "uk"/"us" (and no default-country India filter on the unsplit
  word).
- **Truth:** the count equals the place's jobs (`jobs in uk` 1396, `jobs in us` 15762, `remote jobs in uk`
  178); no invented job or place; "uk engineer" and "london jobs" keep their place split; "qa engineer" and
  "ai engineer" stay title searches (D-876).
- **Unchanged:** "jobs in uk", "jobs in us", "uk engineer", "us engineer", "london jobs", "uae jobs",
  "remote jobs in uk", "uk remote jobs", "engineer in uk", "qa engineer", "ai engineer", "jobs in phoenix",
  "jobs for software engineer".
- **Reversible and free:** query normalization only; no new field, route or dependency.

## Acceptance

- Red-first server tests; affected location-search, job-explorer, search and route suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=uk%20jobs&offset=0` answers the UK jobs
  (count matching `?q=jobs%20in%20uk&offset=0` 1396, `splitLocation: "uk"`); `?q=us%20jobs&offset=0` answers
  15762 (`splitLocation: "us"`); `?q=uk%20roles&offset=0` 1396; `?q=us%20openings&offset=0` 15762;
  `?q=remote%20jobs%20uk&offset=0` 178 (`splitLocation: "uk"`, `splitWorkMode: "remote"`);
  `GET /api/search?q=uk%20jobs&locationDetails=1&offset=0` answers `kind: "job-title"` with
  `locationResult: { location: "uk", state: "matched" }`; `?q=uk%20engineer` and `?q=london%20jobs` keep
  their place split; `?q=qa%20engineer` and `?q=ai%20engineer` stay title searches.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `47fb0d200`, web `cb156940c`): `GET /api/jobs/results` with `q=uk%20jobs`,
  `q=jobs%20in%20uk`, `q=uk%20engineer`, `q=uk%20remote%20jobs`, `q=remote%20jobs%20uk`,
  `q=remote%20jobs%20in%20uk`, `q=us%20jobs`, `q=jobs%20in%20us`, `q=us%20engineer`, `q=uae%20jobs`,
  `q=uk%20roles`, `q=uk%20openings`, `q=uk%20careers`, `q=uk%20vacancies`, `q=us%20roles`, `q=us%20openings`;
  `GET /api/search` with `q=uk%20jobs`, `q=us%20jobs`, `q=uk%20engineer`, `q=london%20jobs`,
  `q=jobs%20in%20uk` (`locationDetails=1`); `GET /api/locations?q=uk` and `?q=us`; `/jobs?q=uk%20jobs` at 1280
  ("Showing jobs in India, from your internet connection's country", "16 jobs match this search.").
- Code on main `90126bb31`: `server/locationSearch.ts:277,299,315,331`; `shared/jobsResults.ts:300-303,352-359,367`;
  `server/jobExplorerStore.ts:836-843,900-930`; `server/search.ts:839-855,995-1010`.
- D-795, D-804, D-815, D-837, D-862, D-876, D-881, D-884, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-short-country-jobs-query: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/search-short-country-jobs-query. Built: `server/locationSearch.ts` lets a two-letter country alias split before a job-search word or a bare work-mode phrase (`splitTrailingLocation("jobs uk")` → `{ query: "jobs", location: "uk" }`, `splitTrailingLocation("remote jobs uk")` → `{ query: "remote jobs", location: "uk" }`) so the D-795 leading-place probe and D-798 remote-place reading confirm `uk jobs`, `us jobs`, `uk roles`, `uk openings`, `uk careers`, `uk vacancies`, `us roles`, `us openings` and `remote jobs uk`; the two-letter rule stays for `engineer uk`, connectors are never the exception (`remote in`), and the D-876 guard keeps `qa`/`ai`/`hr`/`bi`/`pr`/`pm`/`sde` as title words. Tests: `server/locationSearch.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`, `server/jobExplorerRoutes.test.ts` (new cases plus unchanged `jobs in uk`, `uk engineer`, `london jobs`, `uae jobs`, `remote jobs in uk`, `uk remote jobs`, `engineer in uk`, `qa engineer`, `ai engineer`). Focused 5 files 1494/1494; `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` green; full local vitest 27,288 passed / 70 skipped with 5 unrelated flakes (3 macOS script tests + 2 parallel-load server tests) passing alone. Live readback after deploy remains.
