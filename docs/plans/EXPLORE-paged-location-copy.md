# EXPLORE-paged-location-copy: the /explore paged results say "No matching jobs in India right now" on page 12 while 507 jobs match in India

| Field | Value |
|---|---|
| Task / tier | `EXPLORE-paged-location-copy` / Tier 2 |
| Lane / branch | `explore-paged-location-copy` / `agent/queue/explore-paged-location-copy` |
| Depends on | none (follow-up to landed `EXPLORE-paged-location`, D-728) |
| Checked | main `c63dbb32c` (live web `cbc6c597b`, API `00e40bd34`), D-750 |

## Why

`EXPLORE-paged-location` (D-728) added the D-441 location split and the truthful count line to the paged
`/explore` results. The count line is right, but the no-match sentence below it is not: `LocatedJobs` prints
"No matching jobs in India right now. Here are jobs in other locations." whenever the current page has no
in-location job, even when the count line above it says hundreds of jobs match in India on earlier pages.

Live evidence, 19 Dec 2026 (web `cbc6c597b`, API `00e40bd34`, 390 signed-out):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/explore?q=dev&page=12` | count line `507 in India · 11,565 across all locations`, then `No matching jobs in India right now. Here are jobs in other locations.` and `Matching jobs in other locations` |
| `GET https://skipwait.me/explore?q=dev&page=11` | count line `507 in India · 11,565 across all locations`, `Matching jobs in India` (7 jobs) and `Matching jobs in other locations` (43 jobs) |
| `GET https://skipwait.me/api/jobs/results?q=dev&loc=India&offset=550` | `total` 11565, `locationTotal` 507, 50 jobs, 0 with `locationMatch: true` |
| `GET https://skipwait.me/explore?q=welder&page=2` | count line `0 in India · 36 across all locations`, then `No matching jobs in India right now. Here are jobs in other locations.` (truthful: `locationTotal` is 0) |

Source on main `c63dbb32c`:

- `client/src/pages/explore/SearchJobList.tsx:34-45` — `LocatedJobs` takes only `jobs`, `label`, `location`,
  `markers` and `onOpenJobLink`; when `here.length === 0` it always prints
  `No matching jobs in {location} right now.` plus `Here are jobs in other locations.` when `elsewhere` is non-empty.
- `client/src/pages/explore/SearchJobsPaged.tsx:98-112` — the paged results know `data.locationTotal` and
  print the truthful count line, then pass only `jobs` to `LocatedJobs`, so the no-match line cannot tell
  "no job matches the place" from "no more jobs in the place on this page".
- `client/src/pages/explore/UniversalSearchResults.tsx:92-107` — short answers (`jobs.length < SEARCH_JOB_LIMIT`)
  render `LocatedJobs` directly as `plainList`; the server ranks in-location jobs first, so a short answer
  with `locationTotal > 0` always has in-location jobs on its first page.
- `server/jobExplorerStore.ts:440,516,529` — `locationTotal` is the full in-location match count for the query,
  independent of the page offset; `shared/jobsResults.ts:208,215-216` already carries it on every response.

## What to build (`owns`)

- **`client/src/pages/explore/SearchJobList.tsx`**:
  - add an optional `locationTotal?: number` prop to `LocatedJobs` (existing callers pass nothing and keep
    today's copy);
  - when `here.length === 0` and `locationTotal !== undefined && locationTotal > 0`, do not claim no job
    matches the place: say the in-location jobs are not on this page and that the list below is in other
    locations (for example `No more jobs in {location} on this page. Here are jobs in other locations.`),
    keeping the existing `No matching jobs in {location} right now.` sentence only when `locationTotal` is
    0 or absent;
  - keep the `data-testid="universal-search-no-location-jobs"` hook, the `Matching jobs in {location}` and
    `Matching jobs in other locations` headings, and the single-list fallback when `location` is empty.
- **`client/src/pages/explore/SearchJobsPaged.tsx`**:
  - pass `locationTotal={data.locationTotal}` to `LocatedJobs` so a page past the in-location results uses
    the truthful sentence while the count line stays `N in {location} · M across all locations`;
  - keep the `located` fallback for an older API without `locationTotal` and every other line unchanged.
- **`client/src/pages/explore/SearchJobsPaged.test.tsx`** (red first): a page with `locationTotal > 0` and no
  `locationMatch` job shows the count line and the "not on this page" sentence, never
  `No matching jobs in {location} right now`; a page with `locationTotal: 0` keeps today's sentence; a page
  with in-location jobs keeps both headings.
- **`client/src/pages/explore/universalSearch.test.tsx`** (red first): a short answer with `locationTotal: 0`
  keeps today's sentence; a paged answer on a later page with `locationTotal > 0` shows the truthful
  sentence; keep every existing case unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Shares `client/src/pages/explore/SearchJobList.tsx` with the todo
`EXPLORE-paged-location` follow-ups and `client/src/pages/explore/SearchJobsPaged.tsx` with the todo
`EXPLORE-pager-url`; whoever lands second merges current `main` and keeps both changes. No schema,
migration, switch, environment key, dependency, price, money, login, identity, privacy, legal, matching,
ranking order, count or `/jobs` change.

## 10/10 precheck (D-437)

- **Any seeker on any page** sees a sentence that agrees with the count line above it: a later page never
  says no job matches the place while the count line says hundreds do.
- **Truth:** the sentence distinguishes "no job matches this place" (`locationTotal` 0 or absent) from "no
  more in-location jobs on this page" (`locationTotal > 0`, none on the page); no invented job or count.
- **No regression:** page 1, short answers, the `locationTotal: 0` case, the older-API fallback and the
  `/jobs` page keep their current copy and layout.
- **Failure stays honest:** the existing loading, error and offline states are unchanged.
- **No new cost or risk:** copy and one optional prop only; no new read, provider, dependency, table or key.

## Acceptance

- Red-first `client/src/pages/explore/SearchJobsPaged.test.tsx` and
  `client/src/pages/explore/universalSearch.test.tsx`; affected explore suites pass; `pnpm check`,
  design-token audit and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live 390 signed-out `/explore?q=dev&page=12` shows `507 in India · 11,565 across all
  locations` with a sentence that does not say no job matches India, and `/explore?q=welder&page=2` keeps
  `0 in India · 36 across all locations` with `No matching jobs in India right now.`
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal,
  matching, ranking order, count or `/jobs` change.

## Evidence

- Live 19 Dec 2026 (web `cbc6c597b`, API `00e40bd34`, 390 signed-out): `/explore?q=dev&page=12` count line
  `507 in India · 11,565 across all locations` with `No matching jobs in India right now. Here are jobs in
  other locations.`; `/explore?q=dev&page=11` shows `Matching jobs in India` and `Matching jobs in other
  locations`; `/explore?q=welder&page=2` shows `0 in India · 36 across all locations` with the same
  no-match sentence; `GET /api/jobs/results?q=dev&loc=India&offset=550` returns `total` 11565,
  `locationTotal` 507, 50 jobs, 0 with `locationMatch: true`.
- `client/src/pages/explore/SearchJobList.tsx:34-45`; `client/src/pages/explore/SearchJobsPaged.tsx:98-112`;
  `client/src/pages/explore/UniversalSearchResults.tsx:92-107`; `server/jobExplorerStore.ts:440,516,529`;
  `shared/jobsResults.ts:208,215-216`; `client/src/pages/explore/SearchJobsPaged.test.tsx`;
  `client/src/pages/explore/universalSearch.test.tsx`.
- D-728, D-441, D-153, D-434, D-200, D-085.

## Status

- EXPLORE-paged-location-copy: in progress — DeepSeek V4.1 Flash 1214 · 3a09 — 2026-12-19 — branch agent/queue/explore-paged-location-copy. Added optional `locationTotal` to `LocatedJobs`: when `locationTotal > 0` and the page has no in-location job it says "No more jobs in {location} on this page. Here are jobs in other locations." instead of "No matching jobs in {location} right now."; `locationTotal` 0 or absent keeps the existing sentence; `SearchJobsPaged` passes `data.locationTotal`. Red-first `SearchJobsPaged.test.tsx` and `universalSearch.test.tsx` (2 new tests failed on the old copy, then passed); affected explore suites 28 files / 364 tests pass; full vitest 25,135 passed / 59 skipped with only the 3 known macOS script-harness flakes (branchHygiene, syncClone, syncTidy) and 5 parallel flakes (approvalQueueRoutes, healthRoutes, privateReferralRoutes.pinnedWork, reachRoutes, smartPitchAndShareCards) that pass alone (86/86); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; scope-check clean. PR #3619 open with auto-merge; exact-head CI/landing and the live 390 signed-out readback remain unverified.
