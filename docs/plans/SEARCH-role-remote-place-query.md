# SEARCH-role-remote-place-query: "engineer remote jobs in india" and "software engineer remote jobs in usa" search "engineer remote" as title words instead of the Remote work mode with the role in that place

| Field | Value |
|---|---|
| Task / tier | `SEARCH-role-remote-place-query` / Tier 2 |
| Lane / branch | `search-role-remote-place-query` / `agent/queue/search-role-remote-place-query` |
| Packet | `docs/plans/SEARCH-role-remote-place-query.md` |
| Checked | main `80fbe5d9b`, live API `de39dc424`, D-957 |
| Depends on | none (shares `server/search.ts`, `shared/jobsResults.ts` and `server/jobExplorerStore.ts` with the open `SEARCH-*` rows; whoever lands second merges current main and keeps both changes) |

## Why

D-813 made "remote engineer jobs in india" the Remote work mode with the role words in that place (23
jobs), and D-833 made place-first remote phrases the Remote work mode in that place ("bengaluru remote
engineer jobs" 3). The same words with the role before "remote" and a place after it ("engineer remote
jobs in india", "software engineer remote jobs in usa") are still searched as the literal title words
"engineer remote" in the place on both `/api/search` and `/jobs`, so the seeker gets 81 or 11 jobs (or 0)
instead of the 23 / 7 / 3 / 241 remote jobs for that role in that place.

Live on 20 Dec 2026 (API `de39dc424`, web `aa70aba2`):

| Read | Answer |
|---|---|
| `GET /api/search?q=engineer%20remote%20jobs%20in%20india&locationDetails=1&offset=0` | `kind: "job-title"`, `total` 81, `locationResult: { location: "india", state: "matched", query: "engineer remote" }`, `splitQuery: "engineer remote"` |
| `GET /api/search?q=software%20engineer%20remote%20jobs%20in%20india&locationDetails=1&offset=0` | `total` 11, `locationResult: { location: "india", state: "matched", query: "software engineer remote" }`, `splitQuery: "software engineer remote"` |
| `GET /api/search?q=engineer%20remote%20jobs%20in%20bengaluru&locationDetails=1&offset=0` | `total` 81, `locationResult: { location: "bengaluru", state: "none", query: "engineer remote" }`, `splitQuery: "engineer remote"` |
| `GET /api/search?q=software%20engineer%20remote%20jobs%20in%20usa&locationDetails=1&offset=0` | `total` 11, `locationResult: { location: "usa", state: "matched", query: "software engineer remote" }`, `splitQuery: "software engineer remote"` |
| `GET /api/jobs/results?q=engineer%20remote%20jobs%20in%20india&offset=0` | `total` 11, `splitLocation: "india"`, `splitQuery: "engineer remote"` |
| `GET /api/jobs/results?q=software%20engineer%20remote%20jobs%20in%20india&offset=0` | `total` 1, `splitLocation: "india"`, `splitQuery: "software engineer remote"` |
| `GET /api/jobs/results?q=engineer%20remote%20jobs%20in%20bengaluru&offset=0` | `total` 0, `splitLocation: "bengaluru"`, `splitQuery: "engineer remote"` |
| `GET /api/jobs/results?q=software%20engineer%20remote%20jobs%20in%20usa&offset=0` | `total` 4, `splitLocation: "usa"`, `splitQuery: "software engineer remote"` |
| `GET /api/jobs/results?q=engineer&workMode=remote&location=India&offset=0` | `total` 23 (control) |
| `GET /api/jobs/results?q=software%20engineer&workMode=remote&location=India&offset=0` | `total` 7 (control) |
| `GET /api/jobs/results?q=engineer&workMode=remote&location=Bengaluru&offset=0` | `total` 3 (control) |
| `GET /api/jobs/results?q=software%20engineer&workMode=remote&location=United%20States&offset=0` | `total` 241 (control) |
| `GET /api/search?q=remote%20engineer%20jobs%20in%20india&locationDetails=1&offset=0` | `total` 23, `splitWorkMode: "remote"`, `splitLocation: "india"`, `splitQuery: "engineer"` (D-813 control) |
| `GET /api/search?q=remote%20software%20engineer%20jobs%20in%20india&locationDetails=1&offset=0` | `total` 7, `splitWorkMode: "remote"`, `splitLocation: "india"`, `splitQuery: "software engineer"` (D-813 control) |
| `GET /api/search?q=bengaluru%20remote%20engineer%20jobs&locationDetails=1&offset=0` | `total` 3, `splitWorkMode: "remote"`, `splitLocation: "bengaluru"`, `splitQuery: "engineer"` (D-833 control) |
| `GET /api/search?q=engineer%20remote%20jobs&locationDetails=1&offset=0` | `total` 11878, `locationResult: { location: "remote", state: "matched", query: "engineer" }`, `splitQuery: "engineer"` (D-772 control) |
| `GET /api/search?q=remote%20engineer%20jobs&locationDetails=1&offset=0` | `total` 11878, `locationResult: { location: "remote", state: "matched", query: "engineer" }` (control) |

Source on main `80fbe5d9b`:

- `server/search.ts` — the D-813 remote-in-place reading runs `remoteInPlaceQuery(split.query)` only when
  the words before the trailing place start with "remote" (`tokens[0].toLowerCase() !== "remote"` returns
  null), so "engineer remote jobs" before "in india" never reaches it; the D-772 `splitLeadingRemote`
  only reads a leading "remote"; the D-783 `stripJobSearchWord` strips "jobs" from "engineer remote jobs"
  leaving "engineer remote" as the title words.
- `server/jobExplorerStore.ts` — `splitLeadingRemoteQuery` (D-772/D-798) reads a leading "remote" and the
  D-798 trailing-place block only helps when the words before the place are a bare remote phrase
  (`isBareRemotePhrase("engineer remote")` is false), so "engineer remote jobs in india" keeps
  `q: "engineer remote"` with `location: "india"`.
- `shared/jobsResults.ts` — `splitLeadingRemote` / `isBareRemotePhrase` / `leadingRemotePlace` cover the
  leading-remote and place-first orders only.

No open row or pull request covers the role-before-remote order with a place: `SEARCH-remote-in-place-query`
(D-813) is a leading "remote" plus a place; `SEARCH-remote-place-order` (D-833) is place-first remote;
`SEARCH-work-mode-place-query` (D-857) is hybrid/onsite phrases; `SEARCH-work-from-home-in-place-query`
(D-861) is work-from-home phrases plus a place; `SEARCH-remote-prefix-query` (D-772) is a leading "remote"
with the rest as title words; `SEARCH-remote-work-query` (D-830) is "remote work <role>".

## What to build (`owns`)

- **`server/search.ts`** (+ **`server/search.test.ts`**): when the words before a trailing place are
  `<role words> remote [job-search word]` (for example "engineer remote jobs", "software engineer remote
  jobs", "data analyst remote"), read the Remote work mode with the role words in that place:
  `workMode: "remote"` plus the location filter, returning `kind: "job-title"`, the place's remote jobs
  for the role, `total` = the remote-in-place count for the role (India 23 / 7, Bengaluru 3, USA 241),
  `locationResult: { location: <place>, state: "matched", query: <role words> }`, `splitWorkMode:
  "remote"`, `splitLocation: <place>` and `splitQuery: <role words>`; an explicit `loc` the seeker chose
  still wins (D-463) and the connection default (D-514) does not; "remote engineer jobs in india" (D-813),
  "bengaluru remote engineer jobs" (D-833), "engineer remote jobs" (D-772), "remote engineer jobs",
  "remote in india", "work from home jobs in india" (D-861), "engineer in bengaluru" (D-770), "jobs in
  bengaluru" (D-795) and every existing fixture stay unchanged.
- **`shared/jobsResults.ts`** (+ **`shared/jobsResults.test.ts`**): only if a shared helper is needed to
  read the role-before-remote form (for example a pure `roleRemotePlaceQuery`); keep `splitLeadingRemote`,
  `isBareRemotePhrase` and `splitLeadingRemoteQuery` unchanged.
- **`server/jobExplorerStore.ts`** (+ **`server/jobExplorerStore.test.ts`**): apply the same reading on
  `/jobs` when the words before the trailing place are `<role words> remote [job-search word]`, so
  "engineer remote jobs in india" answers 23 with `splitWorkMode: "remote"`, `splitLocation: "india"`,
  `splitQuery: "engineer"` (and Bengaluru 3, USA 241); keep explicit work mode/place, `exact=1`,
  `locDefault=1` and every existing fixture unchanged.
- **`client/src/pages/explore/universalSearch.test.tsx`** and
  **`client/src/pages/jobs/JobsResultsPage.test.tsx`**: pin that the answer's `splitWorkMode` /
  `splitLocation` / `splitQuery` (already carried by the client since D-813/D-811) show the place's jobs,
  hide the alert offer and link "See all jobs" to `/jobs?workMode=remote&location=<place>&q=<role>`; no
  layout or new field is added.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "engineer remote jobs in india", "software engineer remote jobs in india",
  "engineer remote jobs in bengaluru" or "software engineer remote jobs in usa" on desktop or phone gets
  the remote jobs for that role in that place (23 / 7 / 3 / 241), the place named and "See all jobs"
  opening `/jobs?workMode=remote&location=<place>&q=<role>`.
- **Truth:** the jobs are the catalog's own `workMode = 'remote'` jobs for that role in that place,
  matching the `/jobs` filters; no invented job or count; an explicit place the seeker chose still wins.
- **Unchanged:** "remote engineer jobs in india" (D-813), "bengaluru remote engineer jobs" (D-833),
  "engineer remote jobs" (D-772), "remote engineer jobs", "remote in india", "work from home jobs in
  india" (D-861), "engineer in bengaluru" (D-770), "jobs in bengaluru" (D-795) and every existing fixture
  keep today's answers.
- **Failure stays honest:** a failed catalog read keeps `catalogState: "unavailable"` and the existing
  error answers; an invalid query keeps its 400. **Reversible and free:** query normalization and the
  existing additive split fields only; no provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/search.test.ts`, `server/jobExplorerStore.test.ts`,
  `client/src/pages/explore/universalSearch.test.tsx` and `client/src/pages/jobs/JobsResultsPage.test.tsx`
  (and `shared/jobsResults.test.ts` if a helper is added); affected search, job-explorer and client suites
  pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/search?q=engineer%20remote%20jobs%20in%20india&locationDetails=1&offset=0`
  answers the 23 remote engineer India jobs with `locationResult: { location: "india", state: "matched", query: "engineer" }`,
  `splitWorkMode: "remote"`, `splitLocation: "india"` and `splitQuery: "engineer"`;
  `?q=software%20engineer%20remote%20jobs%20in%20india` 7; `?q=engineer%20remote%20jobs%20in%20bengaluru`
  3; `?q=software%20engineer%20remote%20jobs%20in%20usa` 241; `GET /api/jobs/results?q=engineer%20remote%20jobs%20in%20india&offset=0`
  23; `?q=remote%20engineer%20jobs%20in%20india`, `?q=bengaluru%20remote%20engineer%20jobs`,
  `?q=engineer%20remote%20jobs` and `?q=remote%20in%20india` are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `de39dc424`, web `aa70aba2`): `GET https://skipwait.me/api/search` with
  `q=engineer%20remote%20jobs%20in%20india`, `q=software%20engineer%20remote%20jobs%20in%20india`,
  `q=engineer%20remote%20jobs%20in%20bengaluru`, `q=software%20engineer%20remote%20jobs%20in%20usa`,
  `q=remote%20engineer%20jobs%20in%20india`, `q=remote%20software%20engineer%20jobs%20in%20india`,
  `q=bengaluru%20remote%20engineer%20jobs`, `q=engineer%20remote%20jobs`, `q=remote%20engineer%20jobs`;
  `GET https://skipwait.me/api/jobs/results` with `q=engineer%20remote%20jobs%20in%20india`,
  `q=software%20engineer%20remote%20jobs%20in%20india`, `q=engineer%20remote%20jobs%20in%20bengaluru`,
  `q=software%20engineer%20remote%20jobs%20in%20usa`, `q=engineer&workMode=remote&location=India`,
  `q=software%20engineer&workMode=remote&location=India`,
  `q=engineer&workMode=remote&location=Bengaluru`,
  `q=software%20engineer&workMode=remote&location=United%20States`.
- Main `80fbe5d9b`: `server/search.ts` (`remoteInPlaceQuery`, `splitLeadingRemote`, `stripJobSearchWord`);
  `server/jobExplorerStore.ts` (`splitLeadingRemoteQuery`, D-798 trailing-place block);
  `shared/jobsResults.ts` (`splitLeadingRemote`, `isBareRemotePhrase`, `leadingRemotePlace`);
  `client/src/pages/explore/universalSearch.ts`; `client/src/pages/explore/UniversalSearchResults.tsx`;
  `client/src/pages/jobs/JobsResultsPage.tsx`.
- D-813, D-833, D-772, D-798, D-811, D-857, D-861, D-770, D-795, D-441, D-503, D-514, D-463, D-153,
  D-437, D-434, D-200, D-085.

## Status

- SEARCH-role-remote-place-query: done — a23cc200a — DeepSeek V4.1 Flash · a9d5 — 2026-12-21 — branch agent/queue/search-role-remote-place-query. Built: `shared/jobsResults.ts` adds pure `roleRemotePlaceQuery` (role words before a trailing "remote" plus optional job-search words; null for leading remote, empty role, or a role holding "remote"/"in"); `server/search.ts` `remoteInPlaceQuery` and the D-813 split-location branch read `<role words> remote [job-search word]` with a trailing place or "in <place>" (including the splitter's "remote in <country>" tail) as the Remote work mode in that place; `server/jobExplorerStore.ts` applies the same reading before the D-857 place block, keeping explicit work mode/place, `exact=1` and `locDefault=1` precedence. `splitLeadingRemote`, `isBareRemotePhrase` and `splitLeadingRemoteQuery` are unchanged.
- Evidence: red-first tests in `shared/jobsResults.test.ts` (`roleRemotePlaceQuery` positives and negatives), `server/search.test.ts` (the live queries "engineer remote jobs in india", "software engineer remote jobs in india", "engineer remote jobs in bengaluru", "software engineer remote jobs in usa", plus "data analyst remote in india" and "engineer remote jobs india": `splitWorkMode: "remote"`, `splitLocation`, `splitQuery`, `locationResult: { location, state: "matched", query }`; typed place casing; explicit location D-463; country default D-514; D-813/D-833/D-772/D-861/D-770/D-795 controls), `server/jobExplorerStore.test.ts` (the same queries answering 23/7/3/241/2/23 with the work-mode and location SQL filters, explicit work mode/place, `exact=1`, `locDefault=1`, and D-813/D-833/D-795/D-845 controls) and `client/src/pages/explore/universalSearch.test.tsx` + `client/src/pages/jobs/JobsResultsPage.test.tsx` (split fields map, alert hidden, "See all jobs" `/jobs?workMode=remote&q=engineer&location=india`, filters/query box/URL applied). Focused suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `9110c138a`; full local vitest 28,515 passed / 70 skipped with 6 unrelated failures (3 script tests on this macOS `/var` vs `/private/var` + missing git-hooks environment, 2 server files that pass alone). Live readback after deploy is unverified until the deploy completes.
