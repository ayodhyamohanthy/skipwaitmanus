# JOBS-remote-in-place: "remote in india" answers 30 jobs and "remote in bengaluru" 0 while the Remote work mode in that place has 205 and 11

| Field | Value |
|---|---|
| Task / tier | `JOBS-remote-in-place` / Tier 2 |
| Lane / branch | `jobs-remote-in-place` / `agent/queue/jobs-remote-in-place` |
| Depends on | none (shares the job-explorer files with the todo `JOBS-*` and `SEARCH-*` rows, D-798) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-770) |
| Checked | main `31f15b737` (live API read 2026-12-20), D-798 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "remote in india", "remote in bengaluru" and
"remote jobs in india" are common ways a seeker asks for remote work in a place. The leading-remote
reading (D-772/D-777) turns "remote" into the Remote work mode, but the remaining "in <place>" is
searched as title words instead of the Location filter, so the answer is a handful of jobs or none.

Live on 20 Dec 2026 (main `31f15b737`, API `d9f819dee`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20india` | `total` 30, `splitQuery: "in india"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=India` | `total` 205 |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20bengaluru` | `total` 0, `splitQuery: "in bengaluru"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=Bengaluru` | `total` 11 |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20usa` | `total` 4, `splitQuery: "in usa"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=United%20States` | `total` 2214 |
| `GET https://skipwait.me/api/jobs/results?q=remote%20in%20london` | `total` 3, `splitQuery: "in london"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=London` | `total` 74 |
| `GET https://skipwait.me/api/jobs/results?q=remote%20jobs%20in%20india` | `total` 30, `splitQuery: "in india"`, `splitWorkMode: "remote"` |
| `GET https://skipwait.me/api/jobs/results?q=remote%20engineer%20in%20india` | `total` 23, `splitQuery: "engineer"`, `splitWorkMode: "remote"` (already works via D-770 + D-772) |

Source on main `31f15b737`:

- `shared/jobsResults.ts:162-170` — `splitLeadingRemote` strips the leading "remote" and one
  `REMOTE_PREFIX_WORDS` word, then returns the rest as the query; "in india" stays in the query.
- `shared/jobsResults.ts:178-205` — `splitLeadingRemoteQuery` sets `workMode: "remote"` and the
  remaining words as `q`, with no location; `isRemoteJobsQuery` (D-777) handles a bare "remote jobs".
- `server/jobExplorerStore.ts:659` — `results()` applies `splitLeadingRemoteQuery`; the location filter
  is never set from the query's "in <place>".
- `server/locationSearch.ts:76` — `splitTrailingLocation` exists (used by `/api/search` and D-770's
  row); it requires words before the place, so "in india" alone does not split.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-91` — the client applies `splitQuery`/`splitWorkMode`
  to the query box, the Work mode filter and the URL; there is no split location to apply.

No open row or pull request covers "remote in <place>": `SEARCH-remote-prefix-query` (D-772) is a
leading "remote" with the rest as title words; `SEARCH-remote-jobs-query` (D-777) is a bare "remote
jobs"/"remote roles"/"remote work"; `JOBS-inline-place-query` (D-770) is a trailing place in a plain
query ("engineer in bengaluru"); `JOBS-remote-in-place` is the combination.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - extend the leading-remote reading so a leading "remote" (optionally followed by a job-search word
    such as "jobs"/"roles") followed by "in <place>" or a trailing place splits the place out:
    "remote in india" → `q: ""`, `workMode: "remote"`, `location: "india"`; "remote jobs in india" →
    the same; "remote in bengaluru" → `location: "bengaluru"`; "remote in usa" → `location: "usa"`;
    "remote engineer in india" keeps today's `q: "engineer"`, `workMode: "remote"`, `location: "india"`;
  - add an optional `splitLocation` (the place the server applied as the location filter when it split
    a place from the query; absent when no split) to `jobsResultsResponseSchema`; keep `splitQuery`
    (absent when empty) and `splitWorkMode: "remote"`;
  - an explicit work mode or location the seeker chose wins; a query with no place stays as today
    (D-772/D-777); "Remote roles" (D-758), "engineer in bengaluru" (D-770), "remote data analyst"
    (D-772) and "remote jobs" (D-777) stay unchanged.
- **`server/jobExplorerStore.ts`**: `results()` applies the split location as the location filter (the
  same filter the Location box sets) and returns `splitLocation`; the facets, total and page are for
  the remote jobs in that place.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: when the response carries `splitLocation`, set the
  Location filter to that place and the URL to `/jobs?workMode=remote&location=India` (with the query
  box showing the remaining words, empty for "remote in india"); keep the D-772/D-777 split handling
  and the equality guard so the page does not loop.
- **Tests (red first):** `shared/jobsResults.test.ts` (`splitLeadingRemoteQuery` for "remote in india",
  "remote jobs in india", "remote in bengaluru", "remote in usa", "remote engineer in india", an
  explicit location/work mode winning, a query with no place unchanged, `splitLocation` present and
  absent); `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (the live queries
  above, the strict response); `client/src/pages/jobs/JobsResultsPage.test.tsx` (the Location filter,
  Work mode filter, query box and URL); keep every existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "remote in india" or "remote in bengaluru" on `/jobs` sees the remote jobs in
  that place with the Work mode filter Remote and the Location filter set, the same as choosing both
  filters.
- **Truth:** the count and list are the same search the two filters run; no place is invented; a query
  with no place is unchanged.
- **First page and other inputs unchanged:** an explicit work mode or location the seeker chose, a
  query with no place, and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps the existing error answer; no invented job.
- **No new cost or risk:** reuses the existing gazetteer split and the existing Work mode and Location
  filters; no new provider, dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`,
  `server/jobExplorerRoutes.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx`; affected
  job-explorer and `/jobs` suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=remote%20in%20india` answers the
  then-current remote-in-India count (205 on 20 Dec 2026) with `splitWorkMode: "remote"` and
  `splitLocation: "india"`; `?q=remote%20in%20bengaluru` 11; `?q=remote%20in%20usa` 2214;
  `/jobs?q=remote%20in%20india` shows the Location filter India and the Work mode filter Remote;
  `q=remote%20data%20analyst`, `q=remote%20jobs` and `q=engineer%20in%20bengaluru` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20: `GET https://skipwait.me/api/jobs/results?q=remote%20in%20india` (30),
  `?q=remote%20in%20bengaluru` (0), `?q=remote%20in%20usa` (4), `?q=remote%20in%20london` (3),
  `?q=remote%20jobs%20in%20india` (30), `?q=remote%20engineer%20in%20india` (23);
  `?workMode=remote&location=India` (205), `&location=Bengaluru` (11), `&location=United%20States`
  (2214), `&location=London` (74).
- `shared/jobsResults.ts:138-205`; `server/jobExplorerStore.ts:659`;
  `server/locationSearch.ts:76`; `client/src/pages/jobs/JobsResultsPage.tsx:84-91`.
- D-503, D-772, D-777, D-770, D-758, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-remote-in-place: in progress — new-provider-18/deepseekv4.1-flash-1214 · e5f2 — 2026-12-20 — branch agent/queue/jobs-remote-in-place.
