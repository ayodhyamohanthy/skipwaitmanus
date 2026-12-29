# SEARCH-see-all-same-list — the search box's pager and its "See all jobs" link open one ranked list (D-1029)

Packet for row `SEARCH-see-all-same-list` (Tier 2, lane `search-see-all-same-list`, branch
`agent/queue/search-see-all-same-list`), registered by the CEO review recorded as D-1020 and ruled
by D-1029.

## The moment (D-434)

A seeker types `dev` in the one box on `/explore`, with Bengaluru as their place. The box lists
their first matches, then the paged list below counts **"324 in Bengaluru · 11,800 across all
locations"** and pages **236** pages. Under it, the link **"See all jobs for “dev”"** opens
`/jobs?q=dev&location=Bengaluru`, which says **"324 jobs match this search"** and pages **7**
pages. One search, two numbers, two lists. The seeker wants everything that matched; the link
labelled "all" opens a seventh of it.

## What is live today (verified 21 Dec 2026, main `a1f42bbb1`; live reads from D-1020)

| Read | Answer |
|---|---|
| `/explore?q=dev` (place Bengaluru) | count line "324 in Bengaluru · 11,800 across all locations"; list heading "Matching jobs in Bengaluru"; pager "1 2 3 … 236 Next"; link "See all jobs for “dev”" → `/jobs?q=dev&location=Bengaluru` |
| `/jobs?q=dev&location=Bengaluru` (the link's destination) | "324 jobs match this search"; pages 1–7; Location filter Bengaluru; work-mode facets sum to 324 |
| `GET /api/jobs/results?q=dev&loc=Bengaluru&offset=0` | `total` 11,800, `locationTotal` 324, `locationMatch` on each job — the rank-only read the pager uses |
| `GET /api/jobs/results?q=dev&location=Bengaluru&offset=0` | `total` 324 — the strict filter read the link's destination uses |
| `GET /api/search?q=dev&loc=Bengaluru&locationDetails=1&locDefault=1&offset=0` | `total` 11,800, `locationTotal` 324, `nextOffset` 20 |

Code read (main `a1f42bbb1`):

- `client/src/pages/explore/UniversalSearchResults.tsx:116-136` builds `seeAll` with
  `location=<place>` in every branch that has a place; `:162` renders the label "See all jobs for
  “<namedLabel>”". `:82` `rankedLocation`, `:104` `alertLocation`, `:143` `paged`.
- `client/src/pages/explore/SearchJobsPaged.tsx:67-83` reads `/api/jobs/results` with `loc` only
  (rank, no filter); `:111-123` prints "N in <place> · M across all locations" and splits
  `LocatedJobs` into "Matching jobs in <place>" / "Matching jobs in other locations"; `:124-131`
  pages on `data.total` (11,800 → 236 pages).
- `client/src/pages/explore/SearchJobList.tsx:42-56` `LocatedJobs` owns the headings and the
  no-match sentence (EXPLORE-paged-location-copy, PR #3619 merged).
- `client/src/pages/jobs/JobsResultsPage.tsx:229` prints "N jobs match this search."; `:234-247`
  renders one flat `JobsResultsList`; `:64-75` applies the D-514 default location as a strict
  `location` filter whenever `location` is absent.
- `client/src/pages/jobs/JobsResultsFilters.tsx:246-249` is the strict Location filter;
  `:204-211` `update("location", …)` keeps every other key.
- `shared/jobsResults.ts:878` `SINGLE_FILTER_KEYS` omits `loc`; `:888-909` `readJobsResultsUrl`
  ignores `loc`; `:911-929` `buildJobsResultsSearch` never emits `loc`; `:930-933`
  `jobsResultsPageHref` builds page links from it.
- `functions/jobs/index.ts:20-29,65` reads the URL through `readJobsResultsUrl` and calls
  `/api/jobs/results`; `shared/jobsListPageHtml.ts:73-91` renders the total line and one flat list.
- `server/jobExplorerStore.ts:659-683` already answers `loc` as a rank (`locationFirstFilter`,
  `locationTotal`, `locationMatch`) and `location` as a strict filter (`predicates` at `:220-246`);
  `server/search.ts:147-215,219-330` already ranks `loc` first for title/employment-type/level
  answers and filters for place-only/work-mode answers.

## The ruling (D-1029)

1. **The search box's place stays a preference (D-441, owner's words).** A place typed in the query
   beside role words or chosen in the "Your location" box on `/explore` ranks jobs there first and
   never filters the rest out; the count line "N in <place> · M across all locations" and the split
   headings "Matching jobs in <place>" / "Matching jobs in other locations" stay. A place-only query
   ("jobs in Bengaluru", D-795) and a work-mode phrase with a place ("remote in india", D-813;
   "hybrid jobs in india", D-811) stay the strict place lists they are today (the box's answer is
   that place's jobs; the link already matches).
2. **The `/jobs` Location filter stays a strict filter.** Choosing Location in the `/jobs` filter
   panel keeps filtering to that place (`location=<place>`), with its count line "N jobs match this
   search". Existing `/jobs` links using `location=` are unchanged.
3. **`/jobs` reads `loc=<place>` additively from a link as a ranked place (preference), not a
   filter.** The API `/api/jobs/results` already accepts `loc` and returns `total`, `locationTotal`
   and `locationMatch` (`shared/jobsResults.ts:117-146,748,791-829`;
   `server/jobExplorerStore.ts:659-683`). `/jobs` passes `loc` through, shows the same count line
   and split headings as the paged list on `/explore`, and pages on `total` (the full ranked list).
   The Location filter stays empty for a `loc`-only link (it does not pretend to filter); a quiet
   line names the ranked place and offers a clear action. `location` and `loc` are mutually
   exclusive in the `/jobs` URL: if both arrive, `location` (the strict filter) wins and `loc` is
   dropped; when the seeker sets a Location filter, the URL sets `location` and drops `loc`;
   clearing the Location filter does not restore `loc`.
4. **The box's "See all jobs" link opens the same ranked list the pager shows.** For a ranked place
   (title/role query with a place, employment-type phrase with a place, career-stage phrase with a
   place, leading "remote" beside role words), the link's href uses `loc=<place>` instead of
   `location=<place>` (keeping `q`, `workMode`, `employmentType`, `level` as today); with no place
   the link is unchanged. The label names the set it opens: the full ranked total ("See all 11,800
   jobs for “dev”", singular "1 job"), never the filtered `locationTotal` and never "in <place>"
   (the place is a preference, not a filter count); when the answer carries no total, the
   numberless "See all jobs for “dev”". SEARCH-see-all-count's label rule (D-1020) is updated for
   the ranked link: it names `total`, not `locationTotal`. The place-only and work-mode+place links
   keep `location=<place>` and their labels (the destination is the same filtered list).
5. **The paged list's own heading and count stay the model**: "N in <place> · M across all
   locations", "Matching jobs in <place>", "Matching jobs in other locations", and the no-match
   sentence from EXPLORE-paged-location-copy ("No more jobs in <place> on this page. Here are jobs
   in other locations." when `locationTotal > 0` and none on the page; "No matching jobs in
   <place> right now." when `locationTotal` is 0 or absent). `/jobs` with `loc` reuses the same
   words (one shared copy helper) so the two surfaces never disagree.
6. **Zero dead links (D-153):** existing `/jobs` links (with `location=`, `q=`, `page=`, filters)
   keep their meaning and canonical form; `buildJobsResultsSearch` emits `loc` only when present;
   `readJobsResultsUrl` accepts `loc` (trimmed, max 200) without changing any existing link. The
   SSR `/jobs` page (`functions/jobs/index.ts`, `shared/jobsListPageHtml.ts`) reads `loc` through
   the same `readJobsResultsUrl` and renders the same ranked count line, split headings and page
   links carrying `loc`, so a crawler or no-JS visitor sees the same 11,800 total and 236 pages.
   No schema, migration, route, API shape, filter, ranking-order, switch, env key, dependency,
   price, money, login, identity, privacy or legal-text change.

## Target behaviour

1. **URL contract (`shared/jobsResults.ts`).**
   - `readJobsResultsUrl` reads `loc` (trimmed, max 200, same as `location`) into `filters.loc`; a
     repeated `loc` is an invalid link like any repeated single filter (`JOBS_RESULTS_URL_ERROR`).
   - If both `location` and `loc` are present, `location` (the strict filter) wins and `loc` is
     dropped from the returned filters (and from the canonical URL).
   - `buildJobsResultsSearch` emits `loc=<place>` when `filters.loc` is set, in a stable position
     after `location`; a filters object without `loc` produces byte-identical output to today.
   - `jobsResultsPageHref` therefore keeps `loc` on numbered page links.
   - Add a pure helper `locatedJobsNoMatchSentence(location: string, locationTotal: number |
     undefined, hasElsewhere: boolean): string` returning exactly:
     - `No more jobs in ${location} on this page.` + (` Here are jobs in other locations.` when
       `hasElsewhere`) when `locationTotal !== undefined && locationTotal > 0`;
     - `No matching jobs in ${location} right now.` + (` Here are jobs in other locations.` when
       `hasElsewhere`) otherwise.
     `LocatedJobs` (`SearchJobList.tsx`) uses it so its existing copy is unchanged.
2. **The box's "See all jobs" link (`UniversalSearchResults.tsx`).**
   - For the ranked-place branches — `splitEmploymentType`, `splitLevel`, and the default
     job-title branch — the link's place parameter is `loc=<place>` (not `location=<place>`),
     keeping `q`, `workMode`, `employmentType`, `level` as today. Examples:
     - `/explore?q=dev` with place Bengaluru → `/jobs?q=dev&loc=Bengaluru`.
     - `Engineer in Bengaluru` → `/jobs?q=Engineer&loc=Bengaluru`.
     - `product designer` with place India → `/jobs?q=product+designer&loc=India`.
     - `fresher engineer` with place Bengaluru → `/jobs?q=engineer&level=2&loc=Bengaluru`.
     - `full-time` with place Bengaluru → `/jobs?employmentType=full_time&loc=Bengaluru`.
     - `remote jobs for software engineer` → `/jobs?q=software+engineer&loc=remote` (the leading
       "remote" is a ranked place, not a filter).
   - The strict-filter branches keep `location=<place>`: `splitPlaceOnly` (`jobs in bengaluru` →
     `/jobs?location=bengaluru`), `splitWorkMode` (`remote in india` →
     `/jobs?workMode=remote&location=india`; `hybrid jobs in india` →
     `/jobs?workMode=hybrid&location=india`; `bengaluru hybrid jobs` →
     `/jobs?workMode=hybrid&location=bengaluru`), and `remoteJobs` (`/jobs?workMode=remote`).
     These destinations already show the same list the box answered.
   - The label names the set the link opens: for a ranked-place link, the full ranked total
     (`total`, e.g. "See all 11,800 jobs for “dev”"), singular "1 job", never `locationTotal` and
     never "in <place>"; with no place, the same total form; when the answer carries no total, the
     numberless "See all jobs for “dev”". For the strict-filter links, the label stays as
     SEARCH-see-all-count defines (the filtered count when the box holds it, else numberless).
     Every number comes from a real answer (D-086/D-087).
   - The count source: the paged list's own answer (`SearchJobsPaged`'s cached
     `["explore-jobs-results", …]` query, as SEARCH-see-all-count's implementation reads it) or the
     box's answer when it carries `total`; never a second request and never an invented number. If
     SEARCH-see-all-count has landed, reuse its `pagedCounts` read and change the ranked-place
     count to `total`; if it has not landed, implement the same count plumbing here and keep the
     label rules above.
3. **`/jobs` with `loc` (`JobsResultsPage.tsx`, `JobsResultsFilters.tsx`,
   `useJobsResultsNavigation.ts`).**
   - A `loc` link is a chosen place: the D-514 default-location effect does not add a strict
     `location` filter when `loc` is present (`locationTouched`/`defaultApplies` treat `loc` as
     touched).
   - The Location filter input stays empty for a `loc`-only link (it is not a strict filter). A
     quiet line above the list says "Showing jobs in <place> first." with a "Show jobs everywhere"
     button that clears `loc` (keeping every other filter).
   - Count line: when `first.loc` is set and `first.locationTotal !== undefined`, show the same
     line as the paged list: "N in <place> · M across all locations" (numbers in `GoalNum`,
     `toLocaleString()`); when `locationTotal` is absent (older API), keep today's "N jobs match
     this search." line.
   - List: when `first.loc` is set and `first.locationTotal !== undefined`, split the page's jobs
     into `locationMatch === true` ("Matching jobs in <place>") and the rest ("Matching jobs in
     other locations"), each rendered with `JobsResultsList` under its heading; when no in-place
     job is on the page, show the shared no-match sentence (`locatedJobsNoMatchSentence`) instead
     of the in-place heading. The detail panel, selection, `Details` buttons and `Ask` flow are
     unchanged.
   - Choosing a Location filter sets `location=<place>` and drops `loc` (one place meaning at a
     time); `readJobsResultsUrl` also drops `loc` when both arrive. "Reset filters" clears `loc`
     too (it already builds a filters object without `loc`). `loc` is not counted as an active
     filter and is not saved in a search alert (`jobsAlertFilters` keeps only the strict
     `location`).
   - Page links and the URL keep `loc` (via `buildJobsResultsSearch`), so page 2 of
     `/jobs?q=dev&loc=Bengaluru` stays ranked.
4. **SSR `/jobs` (`functions/jobs/index.ts`, `shared/jobsListPageHtml.ts`).**
   - `functions/jobs/index.ts` reads `loc` through `readJobsResultsUrl` and sends it to
     `/api/jobs/results` (via `buildJobsResultsSearch`); the API call is
     `/api/jobs/results?q=dev&loc=Bengaluru&offset=0`.
   - `jobsListMarkup` renders the ranked count line ("N in <place> · M across all locations"), the
     split headings "Matching jobs in <place>" / "Matching jobs in other locations", the shared
     no-match sentence when no in-place job is on the page, and page links carrying `loc`; with no
     `loc` the markup is byte-identical to today.
   - `jobsListJsonLd` keeps `numberOfItems: response.total` (the ranked total, 11,800).
5. **Paged list (`SearchJobsPaged.tsx`).**
   - The count line, `LocatedJobs` headings and no-match sentence stay exactly as today (the model
     for `/jobs`).
   - The `JobsResultsPagination` filters prop passes `loc: location || undefined` (instead of
     `location: location || undefined`) so any anchor mode keeps the ranked place; the pager still
     pages on `data.total`.
6. **Unchanged.** No schema, migration, route, API shape, filter, ranking-order, switch,
   environment key, dependency, price, money, login, identity, privacy or legal-text change.
   `/api/search` and `/api/jobs/results` keep their contracts; `location` stays a strict filter and
   `loc` a rank everywhere.

## Files

- **In scope (edit only these):**
  - `shared/jobsResults.ts`, `shared/jobsResults.test.ts`
  - `shared/jobsListPageHtml.ts`, `shared/jobsListPageHtml.test.ts`
  - `functions/jobs/index.ts`, `scripts/jobsListPageFunction.test.ts`
  - `client/src/pages/explore/UniversalSearchResults.tsx`
  - `client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/universalSearch.test.tsx`
  - `client/src/pages/explore/SearchJobsPaged.tsx`, `client/src/pages/explore/SearchJobsPaged.test.tsx`
  - `client/src/pages/explore/SearchJobList.tsx`
  - `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`
  - `client/src/pages/jobs/JobsResultsFilters.tsx`, `client/src/pages/jobs/JobsResultsFilters.test.tsx`
  - `client/src/pages/jobs/useJobsResultsNavigation.ts`, `client/src/pages/jobs/useJobsResultsNavigation.test.ts`
  - `client/src/pages/jobs/jobsLocationDefault.test.tsx`
  - `client/src/pages/jobs/jobsResultsClient.test.ts`
  - `client/public/llms.txt`, `scripts/llmsTxt.test.ts`
  - `docs/plans/SEARCH-see-all-same-list.md`, `docs/plans/assignments.json`
- **Read only:** `client/src/pages/jobs/JobsResultsList.tsx`, `client/src/pages/jobs/JobsResultsPagination.tsx`,
  `client/src/pages/jobs/jobsResultsClient.ts`, `server/jobExplorerStore.ts`, `server/search.ts`,
  `shared/search.ts`, `docs/plans/SEARCH-see-all-count.md`, `docs/plans/EXPLORE-paged-location-copy.md`.
- **Out of scope (never edit here):** `server/`, `drizzle/`, `wrangler.jsonc`, `.env.example`,
  `src/worker.ts`, `docs/DECISIONS.md` (the ruling is already recorded as D-1029), any route, API
  contract, filter or ranking-order file.

## Steps (one commit each)

1. **Shared URL contract and copy helper** — `shared/jobsResults.ts` (`SINGLE_FILTER_KEYS`,
   `readJobsResultsUrl`, `buildJobsResultsSearch`, `locatedJobsNoMatchSentence`),
   `shared/jobsResults.test.ts`; `client/src/pages/explore/SearchJobList.tsx` uses the helper.
   Focused: `pnpm vitest run shared/jobsResults.test.ts client/src/pages/explore/SearchJobsPaged.test.tsx`.
   Commit: `SEARCH-see-all-same-list: read and emit loc on /jobs links and share the located-jobs copy`.
2. **`/jobs` ranked place** — `client/src/pages/jobs/JobsResultsPage.tsx`,
   `JobsResultsFilters.tsx`, `useJobsResultsNavigation.ts` and their tests; the ranked line, count
   line, split headings, no-match sentence, strict Location filter and default-location guard.
   Focused: `pnpm vitest run client/src/pages/jobs/JobsResultsPage.test.tsx client/src/pages/jobs/JobsResultsFilters.test.tsx client/src/pages/jobs/useJobsResultsNavigation.test.ts client/src/pages/jobs/jobsLocationDefault.test.tsx`.
   Commit: `SEARCH-see-all-same-list: /jobs reads loc as a ranked place and keeps Location strict`.
3. **SSR `/jobs`** — `functions/jobs/index.ts`, `shared/jobsListPageHtml.ts` and their tests.
   Focused: `pnpm vitest run shared/jobsListPageHtml.test.ts scripts/jobsListPageFunction.test.ts`.
   Commit: `SEARCH-see-all-same-list: server-rendered /jobs shows the ranked place`.
4. **The box's link and label** — `client/src/pages/explore/UniversalSearchResults.tsx`,
   `universalSearch.ts` (if the count plumbing needs it), `universalSearch.test.tsx`,
   `SearchJobsPaged.tsx` (pager filters prop), `SearchJobsPaged.test.tsx`; `client/public/llms.txt`
   and `scripts/llmsTxt.test.ts`.
   Focused: `pnpm vitest run client/src/pages/explore/universalSearch.test.tsx client/src/pages/explore/SearchJobsPaged.test.tsx scripts/llmsTxt.test.ts`.
   Commit: `SEARCH-see-all-same-list: the See all jobs link opens the ranked list and names its total`.
5. **Evidence and status** — merge the latest `origin/main`, run the full gate from `docs/BRIEF.md`
   "How to ship", fill the evidence block and the Status line in this packet, set the row's
   `status` to `done` in the pull request that lands it (D-520 (4)). Commit:
   `SEARCH-see-all-same-list: record evidence and status`.

## Tests to write first (red before the fix)

1. **`shared/jobsResults.test.ts`**
   - `readJobsResultsUrl("?q=dev&loc=Bengaluru")` returns `filters.loc === "Bengaluru"`, no error;
     `buildJobsResultsSearch({ q: "dev", loc: "Bengaluru" })` returns `?q=dev&loc=Bengaluru`;
     round-trip.
   - `readJobsResultsUrl("?q=dev&location=Bengaluru")` is unchanged (no `loc`);
     `buildJobsResultsSearch({ q: "dev", location: "Bengaluru" })` is byte-identical to today.
   - `readJobsResultsUrl("?q=dev&location=India&loc=Bengaluru")` keeps `location: "India"` and
     drops `loc`; `buildJobsResultsSearch` emits only `location=India`.
   - repeated `loc` is an error (`JOBS_RESULTS_URL_ERROR`); `loc` over 200 chars is an error.
   - `locatedJobsNoMatchSentence("India", 507, true)` = "No more jobs in India on this page. Here
     are jobs in other locations."; `("India", 507, false)` = "No more jobs in India on this page.";
     `("India", 0, true)` = "No matching jobs in India right now. Here are jobs in other
     locations."; `("India", undefined, false)` = "No matching jobs in India right now.".
   - Controls: every existing `readJobsResultsUrl`/`buildJobsResultsSearch` test stays green.
2. **`client/src/pages/explore/universalSearch.test.tsx`**
   - Update the pinned ranked-place hrefs to `loc=` (lines 408, 648, 655, 727, 1123 and any other
     ranked-place case); keep the strict-filter hrefs (`/jobs?location=bengaluru`,
     `/jobs?workMode=remote&location=india`, `/jobs?workMode=hybrid&location=india`,
     `/jobs?workMode=hybrid&location=bengaluru`, `/jobs?workMode=remote`) unchanged.
   - New: with the paged answer cached (`total: 11706, locationTotal: 334`), the link reads "See all
     11,706 jobs for “Engineer in Bengaluru”" (total, not 334) and its href is
     `/jobs?q=Engineer&loc=Bengaluru`; singular `total: 1` reads "See all 1 job for …"; no cached
     total keeps "See all jobs for …"; no place reads "See all 11,800 jobs for “dev”" with `total`.
   - Controls: the paged list's count line "334 in Bengaluru · 11,706 across all locations",
     headings and no-match sentence stay green.
3. **`client/src/pages/jobs/JobsResultsPage.test.tsx`** (and `useJobsResultsNavigation.test.ts`,
   `jobsLocationDefault.test.tsx`, `jobsResultsClient.test.ts`)
   - `/jobs?q=dev&loc=Bengaluru` with a response `{ total: 11800, locationTotal: 324, jobs:
     [in-place, elsewhere] }`: the fetch is `/api/jobs/results?q=dev&loc=Bengaluru&offset=0` (no
     `location=`); the count line reads "324 in Bengaluru · 11,800 across all locations"; headings
     "Matching jobs in Bengaluru" and "Matching jobs in other locations" appear; the Location
     filter input is empty; the ranked line "Showing jobs in Bengaluru first." appears; "Show jobs
     everywhere" clears `loc` from the URL and refetches without `loc`.
   - A page with `locationTotal: 324` and no `locationMatch` job shows "No more jobs in Bengaluru
     on this page. Here are jobs in other locations."; `locationTotal: 0` shows "No matching jobs
     in Bengaluru right now. Here are jobs in other locations."; an older API without
     `locationTotal` keeps "N jobs match this search." and the flat list.
   - Choosing Location=India sets `location=India` and drops `loc`; a URL with both keeps
     `location` only; the D-514 default location does not add `location` when `loc` is present.
   - Page 2 link keeps `loc=Bengaluru`; `Reset filters` clears `loc`.
   - Controls: every existing `/jobs` test (strict `location=` filter, count line, flat list,
     default location) stays green.
4. **`shared/jobsListPageHtml.test.ts` and `scripts/jobsListPageFunction.test.ts`**
   - `/jobs?q=dev&loc=Bengaluru` calls `/api/jobs/results?q=dev&loc=Bengaluru&offset=0`, renders
     "324 in Bengaluru · 11,800 across all locations", the split headings, the no-match sentence
     when needed, and page links with `loc=Bengaluru`; the JSON-LD `numberOfItems` is 11800.
   - Existing controls without `loc` stay byte-identical (the existing assertions).
5. **`client/src/pages/explore/SearchJobsPaged.test.tsx`**
   - The pager's filters prop carries `loc` (if the test inspects it) and the count/headings/no-match
     tests stay green.

## Edge cases and races

- Both `location` and `loc` in a URL: `location` wins; `loc` dropped on canonicalization. No double
  place.
- `loc` with no `locationTotal` (older API/offline): keep the total line and flat list; never claim
  a ranked split or a place count the API did not send.
- `loc` = "remote": the API ranks remote jobs first (preference); `/jobs` shows the ranked count
  line and split; the Location filter stays empty. The strict Remote filter is still chosen via
  Work mode=Remote or Location=Remote.
- `loc` on a page past the end: existing clamp logic runs on `total` (ranked total), unchanged.
- `loc` + D-514 default: the default-location effect must not fire when `loc` is present (a `loc`
  link is a chosen place).
- `loc` + search alert: `loc` is a ranking, not saved in the alert; the alert keeps the strict
  `location` if any.
- `loc` + company/other filters: the API already applies the filters and ranks `loc` first; the
  page passes all filters unchanged.
- SSR fallback: a malformed `loc` (repeated, over 200 chars) makes `readJobsResultsUrl` return an
  error, so the Pages Function falls back to today's response (same as any malformed `/jobs` link);
  the client shows the existing reset message.
- No new request: the label reads the paged list's cached answer (or the box's answer), never a
  second fetch.

## 10/10 precheck (D-437)

- **Any seeker, any device, any entry:** `/explore?q=dev` with a place and
  `/jobs?q=dev&loc=Bengaluru` show the same count line, the same split headings and the same total
  pages; the link label names the full ranked set; the Location filter stays strict and empty for a
  `loc` link; keyboard and screen-reader users get the same headings and the "Show jobs everywhere"
  button; 320/390/1280 layouts keep the existing wrapping.
- **Truth:** every number is the API's own `total`/`locationTotal`; no invented count, no "all"
  over a filtered list, no "in <place>" over a ranked total.
- **Empty and error:** zero-match keeps "No jobs match this search."; a failed read keeps today's
  error/retry; offline keeps today's offline line; a missing `locationTotal` falls back to the
  total line and flat list.
- **Zero dead links (D-153):** every existing `/jobs` link (with `location=`, `q=`, `page=`,
  filters) keeps its meaning and canonical form; the new `loc` link opens the ranked list; the
  place-only and work-mode links keep their strict destinations.
- **Agents (D-443):** `/api/jobs/results` already documents `loc`, `total`, `locationTotal`; the
  SSR `/jobs?q=dev&loc=Bengaluru` carries the same facts for crawlers/agents; update the Location
  filters bullet in `client/public/llms.txt` to say `/jobs` also reads `loc=<place>` from a link as
  a ranked place while its own Location filter stays strict, and pin it in `scripts/llmsTxt.test.ts`.
- **No new cost or risk:** no schema, migration, route, API shape, filter, ranking-order, switch,
  key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests in `shared/jobsResults.test.ts`, `client/src/pages/explore/universalSearch.test.tsx`,
  `client/src/pages/jobs/JobsResultsPage.test.tsx`, `shared/jobsListPageHtml.test.ts` and
  `scripts/jobsListPageFunction.test.ts`; affected explore/jobs/shared suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- Live after deploy: `/explore?q=dev` (place Bengaluru) shows the paged count "324 in Bengaluru ·
  11,800 across all locations" and the link "See all 11,800 jobs for “dev”" opening
  `/jobs?q=dev&loc=Bengaluru`, which shows the same count line, the split headings and 236 pages;
  `/jobs?q=dev&location=Bengaluru` still shows "324 jobs match this search" with the Location
  filter Bengaluru; `/jobs?q=dev&loc=Bengaluru` at 1280 and 390 shows the ranked line and the empty
  Location filter.
- `Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8` at the row's start: one search answer, one
  list, one number (win), the link's promise matches its destination (trust); not itself a new
  reason to return.

## Sources

- D-1020, D-1029, D-441, D-503, D-153, D-437, D-434, D-200, D-085.
- Live 21 Dec 2026 (D-1020): `/explore?q=dev` (place Bengaluru), `/jobs?q=dev&location=Bengaluru`,
  `GET /api/jobs/results?q=dev&loc=Bengaluru&offset=0` (total 11,800, locationTotal 324),
  `…&location=Bengaluru&offset=0` (total 324),
  `GET /api/search?q=dev&loc=Bengaluru&locationDetails=1&locDefault=1&offset=0` (total 11,800,
  locationTotal 324).
- Code on main `a1f42bbb1`: `client/src/pages/explore/UniversalSearchResults.tsx:82,104,116-136,143,162`;
  `client/src/pages/explore/SearchJobsPaged.tsx:67-83,111-131`;
  `client/src/pages/explore/SearchJobList.tsx:42-56`;
  `client/src/pages/jobs/JobsResultsPage.tsx:64-75,180-189,201,229,234-247`;
  `client/src/pages/jobs/JobsResultsFilters.tsx:204-211,228-249`;
  `client/src/pages/jobs/jobsResultsClient.ts:25-41`;
  `client/src/pages/jobs/useJobsResultsNavigation.ts:52-85`;
  `shared/jobsResults.ts:117-146,748,791-829,878,888-933`;
  `functions/jobs/index.ts:20-29,65`; `shared/jobsListPageHtml.ts:36,49-70,73-91`;
  `server/jobExplorerStore.ts:220-246,252,659-683`; `server/search.ts:147-215,219-330`.
- Related rows: `SEARCH-see-all-count` (landed, PR #4397; shares `UniversalSearchResults.tsx` and
  `universalSearch.ts`), `EXPLORE-paged-location-copy` (PR #3619 merged; owns `SearchJobList.tsx`
  copy), `EXPLORE-pager-url`, `SEARCH-api-paging`, `SEARCH-location-total`.

## Evidence (22 Dec 2026, branch merged with `origin/main` `81abfa01a`)

- Red first: `shared/jobsResults.test.ts` failed 4 tests on `loc` read/emit and the missing copy
  helper; `/jobs` tests failed 6 (ranked line, split headings, no-match sentence, Location filter
  dropping `loc`, default location, paged links); SSR tests failed 4; the box link tests failed on
  the old `location=` hrefs and filtered-count labels before the fix.
- Focused after the fix with `origin/main` merged: 11 files, 888 tests passed (`shared/jobsResults`,
  `shared/jobsListPageHtml`, `scripts/jobsListPageFunction`, `scripts/llmsTxt`, `universalSearch`,
  `SearchJobsPaged`, `JobsResultsPage`, `JobsResultsFilters`, `useJobsResultsNavigation`,
  `jobsLocationDefault`, `jobsResultsClient`).
- Full gate on the branch merged with `origin/main`: `pnpm check` clean;
  `node scripts/design-token-audit.mjs` OK; `bash scripts/lint-deploy-migrations.sh` exit 0;
  `node scripts/check-deploy-triggers.mjs` exit 0; `pnpm build` exit 0;
  `LANG=en_US.UTF-8 pnpm vitest run` 29,458 passed / 12 failed, every failure outside this change:
  the 3 known macOS script tests (`branchHygiene`, `syncClone`, `syncTidy`), 2 pre-existing failures
  reproduced on pristine `origin/main` (`postOpportunity`, `jobAsk`), and 7 load flakes that pass
  when re-run alone.
- Live readback after deploy: recorded in the landing report (D-520 (4)).

## Status

- SEARCH-see-all-same-list: done — 0960ed127 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2807 — 2026-12-22 — branch agent/queue/search-see-all-same-list. `shared/jobsResults.ts` reads and emits `loc` on `/jobs` links (strict `location` wins when both arrive) and shares `locatedJobsNoMatchSentence`; `/jobs` renders `loc` as a ranked place (paged count line, split headings, no-match sentence, "Showing jobs in <place> first." with "Show jobs everywhere", empty strict Location filter, page links keeping `loc`, Location filter dropping it); the SSR `/jobs` renders the same ranked markup with JSON-LD `numberOfItems` = total; the box's "See all jobs" link uses `loc=<place>` for ranked-place branches and names the ranked `total` ("See all 11,800 jobs for “dev”") while strict place-only and work-mode branches keep `location=` and their labels; `SearchJobsPaged` pager filters carry `loc`; `llms.txt` documents the `/jobs` `loc` read. No schema, migration, route, API shape, filter, ranking-order, switch, key, dependency, price, money, login, identity, privacy or legal change.
