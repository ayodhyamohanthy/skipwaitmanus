# SEARCH-saved-location-phrases: a saved location switches off the one search box's phrase reading

| Field | Value |
|---|---|
| Task / tier | `SEARCH-saved-location-phrases` / Tier 2 |
| Lane / branch | `search-saved-location-phrases` / `agent/queue/search-saved-location-phrases` |
| Packet | `docs/plans/SEARCH-saved-location-phrases.md` |
| Checked | main `aa2490204`, D-1053 |
| Depends on | none |

## Why

A seeker who has a saved place — a city they typed or picked once, or the one "Use my location" saved
(`skipwait:preferred-location-source` is `typed` or `device`) — opens `/explore` (Find) and types a
phrase into the one search box. `client/src/pages/Explore.tsx:170` sends that saved place as `loc` with
every search, and marks it as only the connection's default (`locDefault=1`) only when its source is
`network`. The server reads a work-mode phrase or a place typed in the words only while
`(!location || locationDefault)` (`server/search.ts:1024,1093,1105,1121,1183,1223,1283,1330`), so for
that seeker every phrase is searched as literal title words and collapses:

Live 22 Dec 2026 (API `1f5b29b9c`, web `2b5aa0659`), saved place `Gajuwaka, Andhra Pradesh, India` (the
browser's own `device` saved place; requests are the bytes the page sends,
`/api/search?q=…&loc=Gajuwaka, Andhra Pradesh, India&locationDetails=1&typos=1&offset=0`):

| Query | No `loc` (or with `locDefault=1`) | With the saved `loc` |
|---|---|---|
| `remote jobs` | 4,855, Remote work mode (`locationResult.location: remote`) | **0** |
| `remote roles` | 4,855, Remote work mode | **0** |
| `work from home` | 4,855, Remote work mode | **1** |
| `hybrid jobs` | 3,536 | **162** |
| `onsite jobs` | 30,330 | **16** |
| `engineer in bengaluru` | 12,489, 602 in Bengaluru (`locationResult: { location: bengaluru, state: matched, query: engineer }`) | **2** |
| `jobs in bengaluru` | 1,858, `locationResult: { location: bengaluru, state: matched }` | **2** |
| `software engineer remote` | 3,656, 487 remote | **11** |

The same words typed and clicked give two answers: at 1280 the live `/explore?q=remote jobs` with that
saved place prints **"No matching companies yet"**, no Search results section at all, and the location
field reads "Gajuwaka, Andhra Pradesh, India" — while the Try chip "Remote roles" beside it opens
`/jobs?workMode=remote` and the 4,855 remote jobs. The seeker's saved place is a stale default; the
phrase they just typed is more specific, and the box lets the default erase the search (D-153, D-437).

Code read (main `aa2490204`):

- `server/search.ts:1024` (inline place split), `:1093,1105` (remote-in-place), `:1121` (bare Remote
  work-mode phrases), `:1183` (place-only job queries), `:1223,1283` (stripped-job-word readers),
  `:1330` (leading place + listed company) — each starts with `(!location || locationDefault)`; with any
  other `location`, none of them runs and the query is matched literally.
- `client/src/pages/Explore.tsx:170` — `useUniversalSearch(query, typeahead, preferredLocation,
  { exactQuery: exactFor }, locationSource === "network")`.
- `client/src/pages/explore/universalSearch.ts:35-41` — sends `loc` and `locationDetails=1`; adds
  `locDefault=1` only when `locationDefault` is true.
- `server/searchRoutes.ts:55` — `locationDefault = locDefault === "1" && loc !== undefined`.
- Tests pin the literal path: `server/search.test.ts:1202` (remote data analyst), `:1259` (remote jobs),
  `:1314` (work from home), `:1384` (hybrid engineer), `:2388` (remote in india), `:2536` (work from
  home jobs in india), `:2669` (inline city), `:3977` (leading place), `:4128` (remote work engineer),
  `:4232` (bengaluru remote engineer), `:4323` (engineer remote jobs in india), `:5153` (stripe remote
  software engineer).

No open row or pull request covers this (board and open PRs checked 22 Dec 2026):
`JOBS-inline-place-query` (D-770) is the `/jobs` search box only; `SEARCH-leading-place-query` (D-815),
`SEARCH-remote-place-order` (D-833), `SEARCH-work-mode-place-query` (D-857) and
`SEARCH-in-place-remote-query` (D-915) add phrase readings/orders that are not built yet; `LOC-typeahead`
(D-464) is the location picker; `SEARCH-see-all-count` (D-1020) and `SEARCH-see-all-same-list` (D-1029)
are the See-all link. None covers a saved location suppressing the readings that already exist.

## The ruling (amends the explicit-location clause of D-463/D-813)

A saved location is a default preference for where to work, not a veto on what the seeker types. A place
named in the words or a work-mode phrase is a specific instruction for this search and wins, exactly as
it already wins over the connection's country default (D-514/D-441, BUG-2671). The saved place still
applies unchanged whenever the words name neither a place nor a work mode (a plain title query like
`software engineer` stays ranked with that place first, D-441/D-514).

Strongest counterargument: the location box is a choice the seeker made, and D-463 let an explicit
location win over a place in the words. The answer is that the box holds an earlier choice while the
words are the newer, more specific instruction — the rule D-514 already gives a typed place over the
connection default — and a stored default must not turn a natural search into 0 or 2 jobs while the Try
chip for the same words works. Rated 8/10: the one box is the front door (D-360/D-394/D-503), the fix is
the precedence guard and its tests, and no money, data or access is involved.

## What to build (`owns`)

- **`server/search.ts`**: read the existing phrase readers regardless of a saved `location` — the same
  answers the query gives with `locDefault=1` (or with no `loc` where that is the control today). In
  particular:
  - work-mode phrases (`remote jobs`, `remote roles`, `remote work`, `work from home`, `wfh`, `work from
    anywhere`, `hybrid jobs`/`roles`, `onsite`/`on-site`/`on site`/`work from office` + their role-word
    forms) answer that work mode's list even when a location is saved, instead of a literal title search;
  - a place typed in the words (`engineer in bengaluru`, `jobs in bengaluru`, `london engineer`,
    `bengaluru hybrid jobs`) splits and that place wins over the saved location, returning the same
    `locationResult`/`split*` fields the `locDefault=1` path returns today;
  - a phrase that names a place itself (`remote in india`, `remote jobs in bengaluru`, `work from home
    jobs in india`, `engineer remote jobs in india`) keeps whatever reading its owning row/packet has
    already built — do not add a new phrase reader here; those belong to the open rows named above;
  - a plain query with no place and no work-mode phrase keeps the saved location exactly as today;
  - `remote` alone stays the company Remote, a whole company name ending in a place stays whole,
    `exact=1` searches the typed words, and every company-name/listing rule (D-833, D-857, D-915,
    D-957, D-963, D-966, D-971, D-979) keeps its answer.
- **`server/search.test.ts`**: update the explicit-location expectations that the new precedence changes
  (the list above; keep each plain-title/company/exact test unchanged) to the `locDefault=1` answer, and
  add red-first tests: with an explicit `location` (a saved place), `remote jobs`/`remote roles`/`work
  from home` return the Remote work mode, `hybrid jobs`/`onsite jobs` return those modes, `engineer in
  bengaluru` returns the engineer list ranked in Bengaluru with `locationResult.location: bengaluru` and
  `jobs in bengaluru` is the place-only list, `software engineer` with that location stays ranked there
  first, a company name ending in a place stays whole, `remote` alone stays the company Remote, and
  `exact=1` keeps the typed words.
- **This packet** and **`docs/plans/tasks/1362-SEARCH-saved-location-phrases.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No client change is expected: `UniversalSearchResults.tsx` already reads `rankedLocation` from the
answer's `locationResult` and headings/alerts follow it (`:72,110,132`). If the builder finds one needed,
include only `client/src/pages/explore/universalSearch.ts`, `client/src/pages/Explore.tsx` or
`client/src/pages/explore/UniversalSearchResults.tsx` with their focused tests and say why in the packet
Status. Do not touch `server/jobExplorerStore.ts` or `shared/jobsResults.ts` (the `/jobs` open rows).
No schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy,
legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, any device, any entry:** a saved place (typed or "Use my location"), a connection
  country, or no location; desktop and phone; typing "remote jobs", "hybrid jobs", "engineer in
  bengaluru" gives the same jobs as the Try chips and `/jobs` filters, and a plain title still ranks the
  saved place first.
- **Truth:** the count and place equal the same query's `locDefault=1` answer at that moment; no
  invented count or place; the list heading names the place the answer actually ranked.
- **Failure stays honest:** a failed split keeps today's literal search; no fabricated place; offline
  and error states unchanged.
- **No new cost or risk:** reuses the existing phrase readers and gazetteer; no new provider,
  dependency, table, key or paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first `server/search.test.ts` tests for the saved-location cases and the unchanged controls; the
  affected search suites and `pnpm check`, design-token audit, migration lint, deploy-trigger check and
  `pnpm build` pass; required CI green on the exact head (D-082).
- Live after deploy: with a saved place as `loc`, `GET /api/search?q=remote%20jobs&loc=<place>&locationDetails=1&typos=1&offset=0`
  answers the Remote work mode (the same total as `&locDefault=1`, 4,855 on 22 Dec 2026), not 0;
  `q=engineer%20in%20bengaluru` answers the engineer list with the Bengaluru count (602 on 22 Dec 2026),
  not 2; `/explore?q=remote jobs` with a saved place lists Remote jobs instead of "No matching companies
  yet"; `software engineer` with a saved place still ranks that place first (D-547).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Live 22 Dec 2026 (API `1f5b29b9c`, web `2b5aa0659`): `GET https://skipwait.me/api/search` for
  `remote jobs`, `remote roles`, `work from home`, `hybrid jobs`, `onsite jobs`, `engineer in
  bengaluru`, `jobs in bengaluru`, `software engineer remote` with no `loc`, with
  `loc=Gajuwaka, Andhra Pradesh, India`, and with `locDefault=1`, all `offset=0&locationDetails=1` plus
  `typos=1`; browser `/explore?q=remote jobs` at 1280 with the device saved place (localStorage
  `skipwait:preferred-location=Gajuwaka, Andhra Pradesh, India`, `…-source=device`) shows "No matching
  companies yet" and no Search results section.
- Code read 22 Dec 2026 (main `aa2490204`): `server/search.ts:1024,1093,1105,1121,1183,1223,1283,1330`;
  `server/searchRoutes.ts:55`; `client/src/pages/Explore.tsx:170`;
  `client/src/pages/explore/universalSearch.ts:35-41`; `server/search.test.ts:1202,1259,1314,1384,2388,
  2536,2669,3977,4128,4232,4323,5153`.
- D-463, D-813, D-514, D-441, D-503, D-153, D-437, D-434, D-200, D-085.

## Status

- SEARCH-saved-location-phrases: done — 3896da6ef — DeepSeek V4.1 Flash · 2daa — 2026-12-22 — branch agent/queue/search-saved-location-phrases — takeover from b94b; `server/search.ts` now reads typed place and work-mode phrases over a saved location (`readPhrases = !exact || !location || locationDefault`), leaving `exact=1` literal; red-first `server/search.test.ts` (7 failed / 4 passed before, 11/11 new after), 633/633 in the file, 66/66 in the adjacent search suites; `pnpm check`, `pnpm build`, design-token audit, migration lint and deploy-trigger check pass; PR #4557. Required CI and live readback after deploy pending; landing waits on the live release's red lights (D-212, D-520 (5)).
