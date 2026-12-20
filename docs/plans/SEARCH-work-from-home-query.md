# SEARCH-work-from-home-query: "work from home", "wfh" and "work from anywhere" answer 3 or 0 jobs while the catalog has 4,713 remote jobs

| Field | Value |
|---|---|
| Task / tier | `SEARCH-work-from-home-query` / Tier 2 |
| Lane / branch | `search-work-from-home-query` / `agent/queue/search-work-from-home-query` |
| Depends on | none (shares `shared/jobsResults.ts`, `server/jobExplorerStore.ts` and `server/search.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-783, D-770) |
| Checked | main `fb9665368` (live API read 2026-12-20), D-796 |

## Why

D-503 (owner): SkipWait is a global job-search engine. "Work from home" and "WFH" are among the most common
ways seekers look for remote jobs — especially in India — and the catalog holds 4,713 remote jobs
(`workMode=remote`), 205 of them in India. The search answers almost nothing:

| Read (live 20 Dec 2026, main `fb9665368`) | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20home` | `total` 3 (literal title/snippet matches) |
| `GET https://skipwait.me/api/jobs/results?q=wfh` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20home%20jobs` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20anywhere` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20home&location=India` | `total` 0 (the D-514 default country) |
| `GET https://skipwait.me/api/jobs/results?workMode=remote` | `total` 4713 |
| `GET https://skipwait.me/api/jobs/results?workMode=remote&location=India` | `total` 205 |
| `GET https://skipwait.me/api/jobs/results?q=remote%20jobs` | `total` 4713 (D-777 works) |
| `GET https://skipwait.me/api/search?q=work%20from%20home` | `kind: "job-title"`, 1 job, no `locationResult` |
| `GET https://skipwait.me/api/search?q=wfh` | `kind: "job-title"`, 0 jobs |
| `GET https://skipwait.me/api/search?q=remote%20jobs` | 20 jobs, `locationResult: {"location":"remote","state":"matched"}` |
| `GET https://skipwait.me/jobs?q=work%20from%20home` | `3 jobs match this search.` |
| `GET https://skipwait.me/jobs?q=wfh` | `0 jobs match this search.` |
| `GET https://skipwait.me/api/locations?q=work%20from%20home` | `suggestions: []` (only a prefix of "remote" suggests Remote) |

Source on main `fb9665368`:

- `shared/jobsResults.ts:138-170` — `isRemoteJobsQuery` (D-777) and `splitLeadingRemote` (D-772) recognise only a
  leading "remote" (`REMOTE_PREFIX_WORDS`, `REMOTE_JOBS_WORDS`); no phrase maps "work from home", "wfh" or
  "work from anywhere" to the Remote work mode.
- `shared/jobsResults.ts:212-235` — `splitLeadingRemoteQuery` is the `/jobs` entry point; it only calls those two
  helpers.
- `server/jobExplorerStore.ts:667` — `results()` calls `splitLeadingRemoteQuery(parsed)` only.
- `server/search.ts:683,695` — `/api/search` calls `isRemoteJobsQuery(query)` and `splitLeadingRemote(searchText)`
  only.
- `server/locationSearch.ts:38` — `findLocationSuggestions` adds the Remote suggestion only when
  `"remote".startsWith(folded)`.
- `client/src/pages/explore/universalSearch.ts:162` — the `/explore` client recognises a remote-jobs answer with
  `isRemoteJobsQuery(query)` directly, so the shared helper must recognise the new phrases too.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-109` — the `/jobs` page already applies `splitQuery`/`splitWorkMode`
  from the response, so a server split needs no page change.

No open row or pull request covers it: `SEARCH-remote-prefix-query` (D-772, done) and `SEARCH-remote-jobs-query`
(D-777, done) cover a leading "remote"; `SEARCH-role-jobs-query` (D-783), `SEARCH-company-title-query` (D-786),
`SEARCH-employment-type-query` (D-789), `SEARCH-role-at-company` (D-790) and `LOC-typeahead-country-names` (D-793)
are other queries; `JOBS-inline-place-query` (D-770) and `JOBS-company-careers-query` (D-771) are done.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - recognise the everyday remote-work phrases — "work from home", "wfh", "work from anywhere" (case-insensitive;
    with optional job-search words around them, e.g. "work from home jobs", "wfh jobs", "work from home engineer",
    "remote work from home") — as the Remote work mode, the same way D-772/D-777 treat a leading "remote": a bare
    phrase is the Remote work mode with no title words; a phrase followed by role words searches those words with
    the Remote work mode; an explicit `workMode` or an explicit place the seeker chose still wins (a connection
    default `locDefault=1` does not count, D-514); a query with no remote-work phrase is unchanged; "Remote roles"
    (D-758) unchanged;
  - keep the existing `isRemoteJobsQuery`/`splitLeadingRemote`/`splitLeadingRemoteQuery` results for every current
    input unchanged, and return the same `splitQuery`/`splitWorkMode` response fields the client already applies.
- **`server/jobExplorerStore.ts`**: the `/jobs` results path uses the shared helper (no separate phrase list).
- **`server/search.ts`**: the one search box (`/api/search`) uses the same shared helper so "work from home" answers
  the remote jobs with `locationResult: {"location":"remote","state":"matched"}` like "remote jobs".
- **`server/locationSearch.ts`**: the location typeahead suggests `Remote` for "work from home", "wfh" and
  "work from anywhere" (the same suggestion "remote" already returns).
- **`client/src/pages/explore/universalSearch.ts`**: the `/explore` client recognises the new phrases through the
  shared helper (so the remote-jobs answer is treated as remote jobs: no alert offer, "See all jobs" to
  `/jobs?workMode=remote`).
- **Tests (red first):** `shared/jobsResults.test.ts` (each phrase and variant; explicit workMode/place wins; a
  query with no remote phrase unchanged; Remote roles unchanged), `server/jobExplorerStore.test.ts` (the `/jobs`
  split for the phrases, with the default country `locDefault=1`), `server/search.test.ts` (the one search box
  answers remote jobs with the remote locationResult), `server/locationSearch.test.ts` (Remote suggestion for the
  phrases), `client/src/pages/explore/universalSearch.test.tsx` (remoteJobs recognised for the phrases),
  `client/src/pages/jobs/JobsResultsPage.test.tsx` (the page applies the split to the work mode and URL). Keep every
  existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "work from home", "wfh", "work from anywhere" or "work from home engineer" in the `/jobs`
  search box or the one search box gets the remote jobs (4,713; 205 in India), the same as choosing the Remote work
  mode.
- **Truth:** the Remote work mode is the catalog's own `workMode = 'remote'` filter; no job is invented and no
  non-remote job is added.
- **First page and other inputs unchanged:** a query with no remote-work phrase, an explicit work mode or place, a
  company or job-title query, and "Remote roles" stay as today; every filter, sort, page and facet unchanged.
- **Failure stays honest:** a failed read keeps today's error answer; the phrase split is a pure query rewrite with
  no provider call.
- **No new cost or risk:** reuses the existing Remote work-mode read and the shared helper; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `server/locationSearch.test.ts`, `client/src/pages/explore/universalSearch.test.tsx` and
  `client/src/pages/jobs/JobsResultsPage.test.tsx`; affected job-explorer, search and `/jobs` suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=work%20from%20home` answers the then-current
  remote count (4,713 on 20 Dec 2026) with `splitWorkMode: "remote"`; `/jobs?q=work%20from%20home` shows the same
  count and list; `GET https://skipwait.me/api/search?q=work%20from%20home` answers remote jobs with
  `locationResult: {"location":"remote","state":"matched"}`; `q=remote%20jobs`, `q=software%20engineer` and a query
  with no remote phrase are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (main `fb9665368`): `GET https://skipwait.me/api/jobs/results?q=work%20from%20home` (3),
  `?q=wfh` (0), `?q=work%20from%20home%20jobs` (0), `?q=work%20from%20anywhere` (0),
  `?q=work%20from%20home&location=India` (0), `?workMode=remote` (4713), `?workMode=remote&location=India` (205),
  `?q=remote%20jobs` (4713); `GET https://skipwait.me/api/search?q=work%20from%20home` (1 job, no locationResult),
  `?q=wfh` (0), `?q=remote%20jobs` (20, locationResult remote matched); `GET https://skipwait.me/jobs?q=work%20from%20home`
  (3 jobs), `?q=wfh` (0); `GET https://skipwait.me/api/locations?q=work%20from%20home` (no suggestions).
- `shared/jobsResults.ts:138-170,212-235`; `server/jobExplorerStore.ts:667`; `server/search.ts:683,695`;
  `server/locationSearch.ts:38`; `client/src/pages/explore/universalSearch.ts:162`;
  `client/src/pages/jobs/JobsResultsPage.tsx:84-109`.
- D-503, D-772, D-777, D-783, D-770, D-758, D-514, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-work-from-home-query: done — a4edafe79 — new-provider-19/deepseekv4.1-flash-1214 · 8d1f — 2026-12-20 — branch agent/queue/search-work-from-home-query. `readRemoteWorkPhrase` in `shared/jobsResults.ts` recognises "work from home", "wfh" and "work from anywhere" (case-insensitive, with optional job-search words or a "remote" word around them) as the Remote work mode: a bare phrase is `splitWorkMode: "remote"` with no title words (`isRemoteJobsQuery`), a phrase with role words searches those words with the Remote place (`splitLeadingRemote`), an explicit workMode or place wins and `locDefault=1` still lets the phrase win; `/api/jobs/results` and `/api/search` use the shared helpers, `/api/locations` suggests Remote for the phrases, and `/explore`/`/jobs` apply the existing split fields. Red-first tests in `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`, `server/locationSearch.test.ts`, `client/src/pages/explore/universalSearch.test.tsx` and `client/src/pages/jobs/JobsResultsPage.test.tsx`; focused 689/689; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full local vitest 26,021 passed / 70 skipped with 9 pre-existing/environmental failures (3 macOS script process tests failing on origin/main too, 5 load flakes passing in isolation, 1 D-790 fixture fixed by PR #3790); live readback after deploy.
