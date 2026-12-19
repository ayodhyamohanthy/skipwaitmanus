# EXPLORE-paged-location: the /explore paged search results drop the D-441 location split and show the worldwide count as the location's count

Status: registered by CEO review D-728 (D-085, D-434) from the live signed-out seeker journey review, 2026-12-19.
Focus: the seeker journey (search, request, pay) on desktop and phone, starting at `/explore?q=dev` and `/explore?q=welder`.

## Finding (live, 19 Dec 2026; live web and API `3665fafca817d95102387acd26ec811bcb050fbd`, main `56c4a04b1`)

At 1280x800 and 390x844 in fresh signed-out browser contexts (connection country India):

- `/explore?q=dev` loads `?q=dev&location=India` and shows "11,565 jobs match this search." with pages
  `1 2 3 … 232` and the heading "Matching jobs" — no "Matching jobs in India" / "Matching jobs in other
  locations" split. The alert says "Sign in to save “dev” in India." The "See all jobs for “dev”" link goes to
  `/jobs?q=dev&location=India`, which shows "505 jobs match this search." and "Showing jobs in India, from your
  internet connection's country. Show jobs everywhere". The same search and location shows 11,565 on `/explore`
  and 505 on `/jobs`.
- `/explore?q=welder` (default location India) shows "36 jobs match this search. Matching jobs Welder SpaceX ·
  McGregor, TX …" — no "No matching jobs in India right now. Here are jobs in other locations." line, although
  all 36 matches are outside India. `/explore?q=plumber` (6 matches, short answer) shows "No matching jobs in
  India right now. Here are jobs in other locations." and "Matching jobs in other locations".
- API: `GET /api/jobs/results?q=dev&loc=India&sort=relevant` returns `total: 11565` and the same page-1 order as
  `location=India` (`ids 449383,489903,484723`; page 2 `450663,450661,450659`), while `location=India` returns
  `total: 505`. `q=welder&loc=India` returns `total: 36` with the first three all SpaceX US (McGregor TX,
  Starbase TX, Bastrop TX).

## Source

- `client/src/pages/explore/SearchJobsPaged.tsx:30-38` calls `fetchJobsResultsPage({ q, location: undefined,
  ...(location ? { loc: location } : {}), sort: "relevant", offset })` — `loc` is the ranking hint, not the
  strict filter; `:60` prints `data.total` (the worldwide total) as "jobs match this search"; `:62` renders one
  `JobList` with `label="Matching jobs"`, bypassing `LocatedJobs`.
- `client/src/pages/explore/UniversalSearchResults.tsx:92-106` uses `SearchJobsPaged` with `fallback={plainList}`
  whenever `jobs.length >= SEARCH_JOB_LIMIT` (20) and the search is a job-title search; `plainList` uses
  `LocatedJobs` only while loading or for short answers.
- `client/src/pages/explore/SearchJobList.tsx:34-45` `LocatedJobs` splits `locationMatch === true` jobs under
  "Matching jobs in <place>" and the rest under "Matching jobs in other locations", and prints "No matching jobs
  in <place> right now. Here are jobs in other locations." when none match.
- `shared/jobsResults.ts:112-114` defines `loc` as "rank jobs in this place first without filtering the rest out
  (the /explore search box)" and `location` as the strict filter; `server/jobExplorerStore.ts:411-414` builds
  `locationFilter` from `location` and `locationFirstFilter` from `loc`; `pageOrderBy` (`:166-172`) uses
  `locationFirstFilter` only for ordering, so `total` is the worldwide count. `jobsResultsResponseSchema`
  (`shared/jobsResults.ts:199-204`) has no location-matched count or `locationMatch` flag.
- D-441 (owner, Dec 2 2026): "on https://skipwait.me/explore let users select an location . so that the location
  jobs will be shown first . else show no jobs at location but have on other locations". D-153 truthfulness;
  D-720/D-639 pager; D-434/D-085 CEO review.

No open row, open pull request or issue covers this at registration (checked `docs/plans/assignments.json` and
open PRs for `SearchJobsPaged`, `LocatedJobs`, `D-441`, `jobs match this search` on 19 Dec 2026;
`EXPLORE-pager-url` is the separate page-in-URL row and `EXPLORE-location-url` is the separate location-in-URL
row; both touch the same files).

## Fix

- Keep D-441's location split and message in the paged `/explore` results: when a location is set, show the jobs
  on the page that match the location under "Matching jobs in <place>" and the rest under "Matching jobs in
  other locations"; when no job on the page matches the location, show "No matching jobs in <place> right now.
  Here are jobs in other locations." (the same wording as `LocatedJobs`).
- Make the count truthful: do not present the worldwide `total` from `loc` as the location's count. Either show
  the location-filtered count beside the worldwide count (for example "505 in India · 11,565 across all
  locations") or use the strict `location` filter for the paged list when a location is set (with the same
  "Show jobs everywhere" escape as `/jobs`), so the count matches the jobs the seeker sees and the "See all
  jobs" link.
- Keep the first-20 fallback, the alert button, the "See all jobs" link, the Ask drawer, the pager and all other
  copy and layout unchanged. If the fix needs a server field (`locationMatch` or a location-matched count), add
  it to `shared/jobsResults.ts` and `server/jobExplorerStore.ts` with route and store tests; no schema,
  migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## Owns

`client/src/pages/explore/SearchJobsPaged.tsx`, `client/src/pages/explore/SearchJobList.tsx`,
`client/src/pages/explore/UniversalSearchResults.tsx`, `client/src/pages/explore/universalSearch.test.tsx`,
`client/src/pages/explore/SearchJobsPaged.test.tsx`, `shared/jobsResults.ts`, `server/jobExplorerStore.ts`,
`server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `docs/plans/EXPLORE-paged-location.md`,
`docs/plans/assignments.json`.

Shares `SearchJobsPaged.tsx`, `UniversalSearchResults.tsx`, `universalSearch.test.tsx` and
`SearchJobsPaged.test.tsx` with `EXPLORE-pager-url` (PR #3538 open); merge main and keep both changes.

## 10/10 precheck (D-437)

- **Truth:** the count and headings match the jobs on screen and the chosen location (D-153, D-441);
  `/explore?q=dev` (location India) does not call 11,565 jobs "in India" without the India count, and
  `/explore?q=welder` says "No matching jobs in India right now. Here are jobs in other locations."
- **Any seeker, desktop or phone:** same wording and split at 1280 and 390, 44px targets, keyboard usable.
- **Edge states:** no location set keeps today's single "Matching jobs" list; a page with some location matches
  and some elsewhere jobs shows both headings; a page with none shows the "No matching jobs in <place>" line;
  loading, error and offline fallbacks are unchanged.
- **No new cost or risk:** no schema, migration, switch or dependency change; if a server field is added, it is
  additive and covered by route and store tests.
- **Privacy:** no new data in the URL or response beyond the existing query, location and job fields.

## Acceptance

- Red-first tests: `/explore?q=welder` (location India, 20+ matches, none in India) shows "No matching jobs in
  India right now. Here are jobs in other locations." and the "in other locations" heading; `/explore?q=dev`
  (location India) shows the location-filtered count beside or instead of the worldwide count and the "in
  India" / "in other locations" headings; a short answer (`q=plumber`) keeps today's `LocatedJobs` output; no
  location keeps today's single list. Existing Explore, `SearchJobsPaged` and `/jobs` tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused Vitest files, `pnpm build`; Gauge 8/8 and Agent
  4/4 with evidence links; required CI green on the exact head.
- Live readback after deploy at 1280 and 390: `/explore?q=dev` shows the India count and the split;
  `/explore?q=welder` shows the "No matching jobs in India right now" line; the "See all jobs" link and the
  count agree with `/jobs?q=dev&location=India` (505).

## Sources

- `client/src/pages/explore/SearchJobsPaged.tsx:30-38,60-62`; `client/src/pages/explore/SearchJobList.tsx:34-45`;
  `client/src/pages/explore/UniversalSearchResults.tsx:92-106`; `shared/jobsResults.ts:112-114,199-204`;
  `server/jobExplorerStore.ts:166-172,411-414`.
- D-441, D-153, D-720, D-639, D-437, D-430, D-434, D-085.

## Status

- EXPLORE-paged-location: registered — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — CEO review (D-728); build, tests and live readback pending.
