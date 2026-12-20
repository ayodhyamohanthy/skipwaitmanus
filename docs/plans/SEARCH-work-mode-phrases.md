# SEARCH-work-mode-phrases: "hybrid jobs" and "onsite jobs" answer 0 jobs while 2,321 hybrid and 31,398 onsite jobs exist

| Field | Value |
|---|---|
| Task / tier | `SEARCH-work-mode-phrases` / Tier 2 |
| Lane / branch | `search-work-mode-phrases` / `agent/queue/search-work-mode-phrases` |
| Depends on | none (shares `shared/jobsResults.ts`, `shared/search.ts`, `server/search.ts`, `server/jobExplorerStore.ts`, `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/explore/universalSearch.ts` and `client/src/pages/explore/UniversalSearchResults.tsx` with open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-503, D-772, D-777, D-796, D-783, D-770) |
| Checked | main `1359265ad` (live API read 2026-12-20, API `68af2fde3`), D-811 |

## Why

D-503 (owner): SkipWait is a global job-search engine with LinkedIn-style filters including
remote/hybrid/onsite. D-796 made "work from home", "wfh" and "work from anywhere" the Remote work mode,
and D-772/D-777 make a leading "remote" the Remote place. "Hybrid jobs", "onsite jobs" and "work from
office" are just as common, and the catalog holds 2,321 hybrid jobs (203 in India) and 31,398 onsite jobs
(2,575 in India). Today they answer nothing:

| Read (live 20 Dec 2026, API `68af2fde3`) | Answer |
|---|---|
| `GET https://skipwait.me/api/jobs/results?q=hybrid%20jobs&offset=0` | `total` 0, no split |
| `GET https://skipwait.me/api/jobs/results?q=hybrid%20roles&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=hybrid%20jobs&location=India&locDefault=1&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=hybrid&offset=0` | `total` 106 (title matches such as "…(RegTech) \| London, Hybrid") |
| `GET https://skipwait.me/api/jobs/results?workMode=hybrid&offset=0` | `total` 2321 |
| `GET https://skipwait.me/api/jobs/results?workMode=hybrid&location=India&offset=0` | `total` 203 |
| `GET https://skipwait.me/api/jobs/results?q=hybrid%20engineer&offset=0` | `total` 11 |
| `GET https://skipwait.me/api/jobs/results?workMode=hybrid&q=engineer&offset=0` | `total` 671 |
| `GET https://skipwait.me/api/jobs/results?q=onsite%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=on-site%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=on%20site%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=onsite%20roles&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=onsite&offset=0` | `total` 11 |
| `GET https://skipwait.me/api/jobs/results?workMode=onsite&offset=0` | `total` 31398 |
| `GET https://skipwait.me/api/jobs/results?workMode=onsite&location=India&offset=0` | `total` 2575 |
| `GET https://skipwait.me/api/jobs/results?q=onsite%20engineer&offset=0` | `total` 1 |
| `GET https://skipwait.me/api/jobs/results?workMode=onsite&q=engineer&offset=0` | `total` 9775 |
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20office&offset=0` | `total` 4 |
| `GET https://skipwait.me/api/jobs/results?q=work%20from%20office%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=in%20office%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=in-office%20jobs&offset=0` | `total` 0 |
| `GET https://skipwait.me/api/search?q=hybrid%20jobs&offset=0&locationDetails=1` | `kind: "job-title"`, `total` 0, no `locationResult` |
| `GET https://skipwait.me/api/search?q=onsite%20jobs&offset=0&locationDetails=1` | `kind: "job-title"`, `total` 0 |
| `GET https://skipwait.me/api/search?q=on-site%20jobs&offset=0&locationDetails=1` | `kind: "job-title"`, `total` 0 |
| `GET https://skipwait.me/api/search?q=work%20from%20office&offset=0&locationDetails=1` | `kind: "job-title"`, `total` 0 |
| `GET https://skipwait.me/api/search?q=hybrid%20engineer&offset=0&locationDetails=1` | `kind: "job-title"`, 11 jobs, no `locationResult` |
| `GET https://skipwait.me/api/search?q=remote%20jobs&offset=0&locationDetails=1` | 4,709 jobs, `locationResult: {"location":"remote","state":"matched"}` |
| `GET https://skipwait.me/jobs?q=hybrid%20jobs` | `No jobs match this search.` |
| `GET https://skipwait.me/api/locations?q=hybrid`, `?q=onsite` | `suggestions: []` |

Source on main `1359265ad`:

- `shared/jobsResults.ts:156-173` — `readRemoteWorkPhrase` recognises only "work from home", "work from
  anywhere" and "wfh"; `isRemoteJobsQuery` (`:177-185`) and `splitLeadingRemote` (`:195-205`) recognise only a
  leading "remote" or those phrases, so no hybrid or onsite phrase maps to `workMode: "hybrid"` / `"onsite"`.
- `shared/jobsResults.ts:270-303` — `splitLeadingRemoteQuery` returns `splitWorkMode` only as `"remote"`;
  `:385` types the `/jobs` response as `splitWorkMode: z.literal("remote").optional()`.
- `server/jobExplorerStore.ts:667` — `/jobs` delegates to `splitLeadingRemoteQuery`; the D-798 trailing-place
  branch (`:689`) and bare-phrase reading are remote-only.
- `server/search.ts:146-150,184-197,681-698,783,798,1257-1263` — `/api/search`'s work-mode read is typed
  `workMode?: "remote"`, `catalogJobQueryParts` equates only `catalogJobs.workMode = 'remote'`, and only
  `isRemoteJobsQuery`/`splitLeadingRemote` reach it.
- `shared/search.ts:101-133` — `searchResponseSchema` carries `locationResult` and `splitQuery` but no
  work-mode field, so the one search box cannot say a work mode was applied.
- `client/src/pages/jobs/JobsResultsPage.tsx:84-110` — the page applies `splitWorkMode` only when it is
  `"remote"`.
- `client/src/pages/explore/universalSearch.ts:162` — `remoteJobs` is computed from
  `isRemoteJobsQuery(query) && data.locationResult`; `client/src/pages/explore/UniversalSearchResults.tsx:90-111`
  uses it to hide the alert offer and point "See all jobs" at `/jobs?workMode=remote`;
  `client/src/pages/explore/SearchJobsPaged.tsx:38-66` pages with `q`/`loc` only.
- `server/locationSearch.ts:101` — the typeahead suggests `Remote` for a prefix of "remote" or a remote-work
  phrase (`isRemoteJobsQuery`); there is no Hybrid or Onsite place suggestion and none is added (a work mode is
  not a place).

No open row or pull request covers it: `SEARCH-work-from-home-query` (D-796, landed `1359265ad`) covers the
remote phrases only; `SEARCH-remote-prefix-query` (D-772), `SEARCH-remote-jobs-query` (D-777),
`SEARCH-role-jobs-query` (D-783), `SEARCH-employment-type-query` (D-789), `JOBS-inline-place-query` (D-770) and
`JOBS-remote-in-place` (D-798) are other queries.

## What to build (`owns`)

- **`shared/jobsResults.ts`**:
  - recognise the hybrid and onsite phrases beside the remote phrases in the shared reader (case-insensitive,
    the phrase anywhere in the query, like D-796):
    - hybrid: "hybrid" with an optional job-search word or "work" ("hybrid jobs", "hybrid roles", "hybrid work",
      "hybrid openings");
    - onsite: "onsite", "on-site", "on site", "work from office", "in office", "in-office" with or without a
      job-search word ("onsite jobs", "on-site roles", "work from office", "work from office jobs",
      "in office jobs", "in-office jobs");
    - a phrase followed by role words ("hybrid engineer", "onsite data analyst", "on-site engineer",
      "work from office engineer") sets that work mode and keeps the role words as the title search, the same
      way D-772/D-796 treat "remote data analyst"/"work from home engineer";
    - an explicit `workMode` or an explicit `location`/`loc` the seeker chose still wins (a connection default
      `locDefault=1` does not count, D-514);
    - "hybrid" alone and "onsite"/"on-site"/"on site" alone stay today's title search (like "remote" alone,
      D-777); "remote roles" (D-758), "remote data analyst" (D-772), "work from home"/"wfh" (D-796) stay
      unchanged;
  - follow the D-798 place reading for the new work modes: "hybrid jobs in india" / "hybrid jobs india" →
    work mode hybrid with the Location filter India (gazetteer-confirmed, as for remote); a word after the
    phrase that is not a place ("hybrid in sales") keeps today's title words;
  - widen the `/jobs` response `splitWorkMode` (`:385`) from `z.literal("remote")` to
    `z.enum(["remote", "hybrid", "onsite"])`; keep `splitQuery` (remaining words; absent for a bare phrase) and
    `splitLocation` (D-798) rules unchanged.
- **`server/jobExplorerStore.ts`**: the `/jobs` path returns `splitWorkMode` `"hybrid"` / `"onsite"` with the
  related `splitQuery`/`splitLocation`; the D-798 place branches apply to every work-mode phrase, not only
  remote.
- **`shared/search.ts` + `server/search.ts`**: the one search box answers the hybrid and onsite phrases the
  same way as the remote phrases:
  - a bare phrase answers that work mode's jobs (`kind: "job-title"`, newest first, `total` = the work-mode
    count) with an additive `splitWorkMode: "hybrid"` / `"onsite"` on the response; no `locationResult` claims a
    place for them ("remote jobs" keeps its existing `locationResult: { location: "remote", state: "matched" }`);
  - a phrase with role words answers the matching titles in that work mode, with `splitQuery` = the role words
    and `splitWorkMode` = the work mode;
  - an explicit `loc` still wins; `locDefault=1` does not;
  - widen the remote-only work-mode plumbing (`workMode?: "remote"`, `if (workMode === "remote")`,
    `eq(catalogJobs.workMode, "remote")`) to the `"remote" | "hybrid" | "onsite"` work modes, keeping every
    existing remote and plain title read unchanged.
- **`client/src/pages/jobs/JobsResultsPage.tsx`**: apply `splitWorkMode` whatever the mode: set the Work mode
  filter to it (hybrid/onsite/remote), clear or keep the query box from `splitQuery`, and write the URL
  `?workMode=hybrid` / `?workMode=onsite`; keep the equality guard and D-798's `splitLocation` handling.
- **`client/src/pages/explore/universalSearch.ts` + `UniversalSearchResults.tsx` + `SearchJobsPaged.tsx`**:
  carry `splitWorkMode` from the answer; when it is set, hide the alert offer, send "See all jobs" to
  `/jobs?workMode=<mode>` (with `q=<splitQuery>` when role words remain), and pass the work mode to the paged
  `/api/jobs/results` read so page 2 stays in that work mode.
- **Tests (red first):** `shared/jobsResults.test.ts` (each phrase and variant, phrase with role words, explicit
  workMode/location winning, single-word "hybrid"/"onsite" unchanged, remote and work-from-home unchanged,
  `splitWorkMode` present for hybrid/onsite); `server/jobExplorerStore.test.ts` (the live queries above, with
  and without `locDefault=1`, and the D-798 place form); `server/search.test.ts` (bare and role-word phrases,
  explicit location, unchanged remote queries); `client/src/pages/jobs/JobsResultsPage.test.tsx` (The Work mode
  filter, query box and URL); `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/explore/SearchJobsPaged.test.tsx` and `client/src/pages/explore.test.tsx` (state, hidden
  alert, "See all jobs" link, paged work mode). Keep every existing fixture unchanged.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
ranking-order change. The location typeahead is unchanged (there is no Hybrid or Onsite place suggestion).

## 10/10 precheck (D-437)

- **Any seeker** typing "hybrid jobs", "hybrid engineer", "onsite jobs", "on-site jobs", "onsite engineer",
  "work from office" or "in office jobs" in the `/jobs` box or the one search box gets the jobs in that Work
  mode with the Work mode filter applied: 2,321 hybrid (203 in India) and 31,398 onsite (2,575 in India) on
  20 Dec 2026, the same list the filter gives.
- **Truth:** the Work mode filter is the catalog's own `workMode` value; no job is invented and no other work
  mode is included.
- **First page and other inputs unchanged:** a query with no work-mode phrase, "remote roles", "work from
  home"/"wfh", a single "hybrid"/"onsite", an explicit work mode or place, a company or job-title query, and
  every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed catalog read keeps today's error answer; the split is a pure query rewrite
  with no provider call.
- **No new cost or risk:** reuses the existing work-mode filter and catalog readers; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first `shared/jobsResults.test.ts`, `server/jobExplorerStore.test.ts`, `server/search.test.ts`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/explore/SearchJobsPaged.test.tsx` and `client/src/pages/explore.test.tsx`; affected
  job-explorer, search and `/jobs` suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=hybrid%20jobs` answers the then-current hybrid
  count (2,321 on 20 Dec 2026) with `splitWorkMode: "hybrid"`; `?q=onsite%20jobs` the then-current onsite count
  (31,398 on 20 Dec 2026) with `splitWorkMode: "onsite"`; `?q=hybrid%20jobs&location=India&locDefault=1` the
  India hybrid count (203 on 20 Dec 2026); `/jobs?q=hybrid%20jobs` shows the Work mode filter Hybrid;
  `GET https://skipwait.me/api/search?q=hybrid%20jobs` answers the hybrid jobs with `splitWorkMode: "hybrid"`;
  `q=remote%20jobs`, `q=work%20from%20home`, `q=software%20engineer` and `q=hybrid` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or
  ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `68af2fde3`): `/api/jobs/results?q=hybrid%20jobs` (0), `?q=hybrid%20roles` (0),
  `?q=hybrid%20jobs&location=India&locDefault=1` (0), `?q=hybrid` (106), `?workMode=hybrid` (2321),
  `?workMode=hybrid&location=India` (203), `?q=hybrid%20engineer` (11), `?workMode=hybrid&q=engineer` (671),
  `?q=onsite%20jobs` (0), `?q=on-site%20jobs` (0), `?q=on%20site%20jobs` (0), `?q=onsite%20roles` (0),
  `?q=onsite` (11), `?workMode=onsite` (31398), `?workMode=onsite&location=India` (2575), `?q=onsite%20engineer`
  (1), `?workMode=onsite&q=engineer` (9775), `?q=work%20from%20office` (4), `?q=work%20from%20office%20jobs` (0),
  `?q=in%20office%20jobs` (0), `?q=in-office%20jobs` (0); `/api/search?q=hybrid%20jobs` (0),
  `?q=onsite%20jobs` (0), `?q=on-site%20jobs` (0), `?q=work%20from%20office` (0), `?q=hybrid%20engineer` (11),
  `?q=remote%20jobs` (4709, `locationResult` remote matched); `/jobs?q=hybrid%20jobs` ("No jobs match this
  search."); `/api/locations?q=hybrid` and `?q=onsite` (no suggestions).
- `shared/jobsResults.ts:156-205,270-303,385`; `server/jobExplorerStore.ts:667,689`; `server/search.ts:146-150,184-197,681-698,783,798,1257-1263`;
  `shared/search.ts:101-133`; `client/src/pages/jobs/JobsResultsPage.tsx:84-110`;
  `client/src/pages/explore/universalSearch.ts:162`; `client/src/pages/explore/UniversalSearchResults.tsx:90-111`;
  `client/src/pages/explore/SearchJobsPaged.tsx:38-66`; `server/locationSearch.ts:101`.
- D-503, D-772, D-777, D-796, D-783, D-770, D-514, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-work-mode-phrases: built — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/search-work-mode-phrases — shared/jobsResults.ts reads hybrid/onsite phrases and widens splitWorkMode; server/jobExplorerStore.ts and server/search.ts apply them (bare, role words, D-798 place form, explicit mode/location wins); client JobsResultsPage.tsx, universalSearch.ts, UniversalSearchResults.tsx and SearchJobsPaged.tsx carry the work mode; red-first tests in shared/jobsResults.test.ts, server/jobExplorerStore.test.ts, server/search.test.ts, JobsResultsPage.test.tsx, universalSearch.test.tsx, SearchJobsPaged.test.tsx and explore.test.tsx; affected suites 1,465 passed (jobAsk load flake passes alone); pnpm check, token audit, migration lint, deploy triggers and pnpm build pass; full vitest 26,286 passed with 5 unrelated failures (3 known macOS script flakes + 2 load flakes passing alone); required CI and live readback follow the PR.
- Registered by CEO review (D-811), 2026-12-20.
