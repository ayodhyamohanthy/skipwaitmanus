# JOBS-inline-place-query: the /jobs search box does not split an inline place from the query — "Engineer in Bengaluru" answers 1 job instead of 333

| Field | Value |
|---|---|
| Task / tier | `JOBS-inline-place-query` / Tier 2 |
| Lane / branch | `jobs-inline-place-query` / `agent/queue/jobs-inline-place-query` |
| Depends on | none (shares the job-explorer files with the todo `JOBS-*` and `EXPLORE-*` rows, D-770) |
| Tracked issue | none (measured live on 19 Dec 2026; D-441, D-514, D-759, D-503) |
| Checked | main `86a2fcbe7` (live web and API read 2026-12-19/20), D-770 |

## Why

D-503 (owner): SkipWait is a global job-search engine, and `/jobs` is its full search page. D-441/D-514
and D-759 made the one search box split a trailing place from the words ("Engineer in Bengaluru" →
`Engineer` in `Bengaluru`) for `/api/search` and `/explore`. `/jobs` never splits: its query is matched
literally against the title, snippet, company and locations, so a natural query with a place returns a
near-empty list.

Live on 19-20 Dec 2026 (main `86a2fcbe7`, web `336b9b0a8`, API `65f91bf0f`):

| Read | Answer |
|---|---|
| `GET https://skipwait.me/jobs?q=Engineer%20in%20Bengaluru` | `1 job matches this search.` — Application Engineer, Bengaluru |
| `GET https://skipwait.me/api/jobs/results?q=Engineer%20in%20Bengaluru` | `total` 1 |
| `GET https://skipwait.me/api/jobs/results?q=Engineer&location=Bengaluru` | `total` 333 |
| `GET https://skipwait.me/api/jobs/results?q=Engineer%20in%20Bengaluru&location=India` | `total` 1 (the D-514 default country is sent as `location`) |
| `GET https://skipwait.me/api/jobs/results?q=designer%20in%20London` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=designer&location=London` | `total` 27 |
| `GET https://skipwait.me/api/jobs/results?q=product%20manager%20in%20Bengaluru` | `total` 0 |
| `GET https://skipwait.me/api/jobs/results?q=product%20manager&location=Bengaluru` | `total` 39 |
| `GET https://skipwait.me/jobs?q=software%20engineer%20in%20London` | `16 jobs match this search` |
| `GET https://skipwait.me/api/jobs/results?q=software%20engineer&location=London` | `total` 159 |

Source on main `86a2fcbe7`:

- `server/jobExplorerStore.ts:196-221` — `predicates` matches `query.q` literally through
  `titleSearchPredicate` / `companyNameSearchSql`; `splitTrailingLocation` is never called.
- `server/jobExplorerRoutes.ts:35` — the route parses the query as sent and passes it to the store.
- `server/locationSearch.ts:34-53` — `splitTrailingLocation` exists and is used only by
  `server/search.ts:585-588` (`/api/search`).
- `client/src/pages/jobs/JobsResultsFilters.tsx:249-251` — the search form submits `q: query` with no
  split; `client/src/pages/jobs/JobsResultsPage.tsx:54-67` applies the D-514 default location (the
  connection's country) as `location`, so a typed place competes with the default country.
- `client/src/pages/jobs/jobsResultsClient.ts:24-38` — `fetchJobsResultsPage` sends `q`, `location`,
  `loc` and `offset`; there is no marker for a location that is only the connection default.
- `functions/jobs/index.ts:20-29` — the server-rendered `/jobs` HTML reads the same `/api/jobs/results`
  answer, so it shows the same 1-job count.

No open row or pull request covers this: `SEARCH-split-query-handoff` (done, D-759) covers the
`/explore` paged list, link and alert; `LOC-typeahead` (todo) covers the location box and one-box
queries on `/explore`; `SEARCH-company-careers-query` (D-765) covers a company name plus "careers" or
"jobs" words; `JOBS-filters-*` and `JOBS-numbered-pages` are done.

## What to build (`owns`)

- **`server/jobExplorerStore.ts`** and **`server/jobExplorerRoutes.ts`**:
  - when `q` has a trailing place (`splitTrailingLocation`) and the request has no `location`/`loc`, or
    `location` is marked as only the connection default (`locDefault=1`, the same marker `/api/search`
    uses, D-514/BUG-2671), split the query: search the words and apply the place as the location filter
    (the same filter the Location box sets), so `q=Engineer in Bengaluru` answers the 333 Engineer jobs
    in Bengaluru with the Bengaluru facets;
  - an explicit `location`/`loc` the seeker chose wins over an inline place (D-463); a company name
    ending in a place ("Acme London") stays whole; a query with no trailing place is unchanged;
  - return the split words and place in optional additive response fields (`splitQuery`,
    `splitLocation`; absent when no split) so the client can show the Location filter and the words
    actually searched; keep the strict schema and every existing field unchanged.
- **`shared/jobsResults.ts`**: the optional `splitQuery` and `splitLocation` fields on
  `jobsResultsResponseSchema` (strict, absent when no split).
- **`client/src/pages/jobs/JobsResultsPage.tsx`** and **`jobsResultsClient.ts`**:
  - when the location is only the connection default (`preferredSource === "network"`), send
    `locDefault=1` so an inline place wins over it (D-514/BUG-2671);
  - when the response carries a split, set the query box to the split words, the Location filter to the
    split place and the URL to `?q=Engineer&location=Bengaluru` (so the person sees the filter and can
    clear it); the page shows the real count and list.
- **`shared/jobsListPageHtml.ts`** (only if the server-rendered HTML needs the split words/place): the
  API split already makes the count and list right for `q=Engineer in Bengaluru`; keep the page links
  and every existing case unchanged.
- **Tests (red first):** `server/jobExplorerStore.test.ts` and `server/jobExplorerRoutes.test.ts` (split
  with no location and with `locDefault=1`, explicit location wins, no trailing place unchanged,
  company name ending in a place stays whole, `splitQuery`/`splitLocation` present and absent);
  `shared/jobsResults.test.ts` (strict schema accepts and refuses the new fields);
  `client/src/pages/jobs/JobsResultsPage.test.tsx` (the page applies the split to the query box, the
  Location filter and the URL, and sends `locDefault=1` for the connection default).

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker** typing "Engineer in Bengaluru" or "designer in London" in the `/jobs` search box sees
  the real jobs in that place, the Location filter set to the place (clearable), and the same count in
  the server-rendered HTML for crawlers and agents.
- **Truth:** the count and list are the same search the Location box would run; no split means no
  change; an explicit chosen location still wins.
- **First page and other inputs unchanged:** a query with no trailing place, a company name ending in a
  place, and every filter, sort, page and facet stay as today.
- **Failure stays honest:** a failed split read keeps today's literal search; no invented place.
- **No new cost or risk:** reuses the existing gazetteer split and the existing location filter; no new
  provider, dependency, table, key or paid service.

## Acceptance

- Red-first `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`,
  `shared/jobsResults.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx`; affected
  job-explorer, search and `/jobs` suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `GET https://skipwait.me/api/jobs/results?q=Engineer%20in%20Bengaluru` answers the
  then-current Bengaluru Engineer count (333 on 20 Dec 2026) with `splitQuery: "Engineer"` and
  `splitLocation: "Bengaluru"`; `/jobs?q=Engineer%20in%20Bengaluru` shows the same count and list;
  `/jobs?q=Engineer&location=Bengaluru` and a query with no trailing place are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-19/20: `GET https://skipwait.me/api/jobs/results?q=Engineer%20in%20Bengaluru`
  (total 1), `?q=Engineer&location=Bengaluru` (total 333), `?q=Engineer%20in%20Bengaluru&location=India`
  (total 1), `?q=designer%20in%20London` (0) vs `?q=designer&location=London` (27),
  `?q=product%20manager%20in%20Bengaluru` (0) vs `?q=product%20manager&location=Bengaluru` (39),
  `?q=software%20engineer%20in%20London` (16) vs `?q=software%20engineer&location=London` (159);
  `GET https://skipwait.me/jobs?q=Engineer%20in%20Bengaluru` (1 job).
- `server/jobExplorerStore.ts:196-221`; `server/jobExplorerRoutes.ts:35`;
  `server/locationSearch.ts:34-53`; `server/search.ts:585-588`;
  `client/src/pages/jobs/JobsResultsFilters.tsx:249-251`;
  `client/src/pages/jobs/JobsResultsPage.tsx:54-67`;
  `client/src/pages/jobs/jobsResultsClient.ts:24-38`; `functions/jobs/index.ts:20-29`.
- D-503, D-441, D-514, D-759, D-463, D-153, D-437, D-434, D-200, D-085.

## Status

- JOBS-inline-place-query: done — 9c1b37631 (PR #3712, merged 2026-12-19T21:07:59Z; branch agent/architect/jobs-inline-place-query) — verified live 2026-12-23: `/api/jobs/results?q=Engineer%20in%20Bengaluru` answers total 718 with `splitQuery: "Engineer"` and `splitLocation: "Bengaluru"`, the same 718 as `?q=Engineer&location=Bengaluru`; `?q=Engineer%20in%20Bengaluru&location=India&locDefault=1` also splits to 718, while an explicit chosen `location=India` wins (2, no split fields); `?q=designer%20in%20London` answers 29 with the split, the same as `?q=designer&location=London` (29); `?q=Engineer` with no trailing place is unchanged (12,947, no split fields); `/jobs?q=Engineer%20in%20Bengaluru` renders "718 jobs match this search." with the Bengaluru list, `/jobs?q=Engineer&location=Bengaluru` the same 718, `/jobs?q=Engineer` 12,947 and `/jobs?q=Engineer%20in%20Bengaluru&location=India` 2. The counts grew with the catalog since the 20 Dec sample (333 → 718). Focused `server/jobExplorerStore.test.ts`, `server/jobExplorerRoutes.test.ts`, `shared/jobsResults.test.ts` and `client/src/pages/jobs/JobsResultsPage.test.tsx` pass 1428/1428 on main, including the company-name-ending-in-a-place and no-split cases. Read: D-770, D-986, D-200.
