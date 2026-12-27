# ANALYTICS-search-executed-route: the `search_executed` funnel counter counts only `/api/jobs/results` reads — it misses every one-box search on `/explore` (`/api/search`) and counts a bare `/jobs` load and each continuation page as another search

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1393.md) · `agent/queue/analytics-search-executed-route` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` to see where people drop between signing in, searching, opening the ask drawer and sending a request. "Searches run" is the first step the app reports itself, added by PR #5989 and shown by `ADMIN-funnel-drawer-counters` (D-1365, PR #6161). But the only writer is the `/api/jobs/results` route. The landing search bar sends typed words to `/explore?q=`, and `/explore` searches through `GET /api/search`, reading `/api/jobs/results` only when the answer fills a 20-job page. So the searches most people make from the landing page are never counted, while simply loading `/jobs` and each "next page" click are each counted as another search. The number the panel labels "Searches run" is not the searches people ran.

## Evidence (28 Dec 2026; main `60491d1c9`; code read)

- **The label and its single writer.** `shared/activationFunnel.ts:16-24` lists `search_executed` in `FUNNEL_COUNTER_STEPS` (`:23`); `server/jobExplorerRoutes.ts:35` defaults `countSearch` to `incrementFunnelStep("search_executed", source, device, at)`; `:68-73` calls it inside `GET /api/jobs/results` after the Zod query parse (`:43`) and the per-IP rate limit (`:47-63`), before the store read, for every admitted non-crawler request. `server/funnelCounter.ts:35-55` writes the closed source/device labels to `funnelDaily`.
- **`/api/search` has no funnel writer.** `server/searchRoutes.ts:29-84`: `searchQuerySchema` parse (`:30-31`), per-IP rate limit (`:39-50`), `deps.search(...)` (`:52-66`) — no `incrementFunnelStep`/`countSearch`. Across `server/`, `shared/` and `client/src/`, `search_executed` appears only in `shared/activationFunnel.ts`, `server/jobExplorerRoutes.ts` and the closed-list test.
- **The landing hero and the `/explore` box call `/api/search`.** `client/src/pages/goal/home/useLandingBar.ts:157-159` (`searchHref`) sends typed words to `/explore?q=<words>`; `Explore.tsx:216` calls `useUniversalSearch` (`client/src/pages/explore/universalSearch.ts:43,147`), which fetches `GET /api/search`. Universal search is on in production: `Explore.tsx:161` reads `COMPANY_TYPEAHEAD_ENABLED` (`useCompanySearch.ts:17`, `VITE_COMPANY_TYPEAHEAD === "true"`), set in `.github/workflows/deploy-pages.yml:160` and `.github/workflows/ci.yml:559`.
- **`/api/jobs/results` is read only when the `/api/search` answer fills a 20-job page.** `SEARCH_JOB_LIMIT = 20` (`shared/search.ts:26`); `UniversalSearchResults.tsx:172` mounts `SearchJobsPaged` only when `state.kind === "job-title" && jobs.length >= SEARCH_JOB_LIMIT && !jobLink && !named && !remoteJobs && !splitPlaceOnly && !remoteInPlace` and a query/filter is present; `SearchJobsPaged.tsx:67-86` then fetches `/api/jobs/results?...&sort=relevant&offset=0` (`client/src/pages/jobs/jobsResultsClient.ts:29-42`). A title with fewer than 20 hits, a company name (`named`), a pasted link, a work-mode-only or place-only answer never calls `/api/jobs/results` and never writes `search_executed`.
- **`/api/jobs/results` counts reads that are not searches.** The count runs for every admitted non-crawler request: a bare `/jobs` list load (valid query, empty `q`, no filter; `jobsResultsQuerySchema` at `shared/jobsResults.ts:115-131`), and each continuation page (`offset` 50, 100, … sent by `/jobs` and `SearchJobsPaged`) adds a row. `/jobs` has its own search form (`client/src/pages/jobs/JobsResultsFilters.tsx:267`), so its first page is a real search and its later pages are not.
- **The admin panel reads it as "Searches run".** `ADMIN-funnel-drawer-counters` (D-1365, PR #6161) renders the drawer steps in the Activation funnel panel with the limit line "Searches run counts admitted /api/jobs/results calls before the store read."
- **Not covered.** Board rows under `docs/plans/rows/` and open pull requests checked 28 Dec 2026 name none of this: D-1365 exposes the count, D-937 is the visit counter, D-1325 the drafted step; `SEARCH-universal`/`JOBS-*` rows are search features.

## What to build (`owns`)

- **`server/searchRoutes.ts`**
  - Add an optional `countSearch?: (source: JourneySource, device: JourneyDevice, nowMs: number) => Promise<boolean> | boolean` dep beside `search`/`now`/`reachWitness`, defaulting to `incrementFunnelStep("search_executed", source, device, at)` (import from `server/funnelCounter.ts`, labels from `shared/journeyDimensions.ts`).
  - Inside `GET /api/search`, after the Zod parse and after the per-IP rate-limit admission check (`:30-50`), before `deps.search(...)`: when `!isBotUserAgent(req.get("user-agent"))`, call `countSearch(classifySource(req.get("referer"), req.get("host")), classifyDevice(req.get("user-agent")), at)` in a try/catch that swallows failure — the same boundary as `jobExplorerRoutes.ts:68-73`. Invalid (400) and rate-limited (429) requests write nothing.
- **`shared/jobsResults.ts` and `client/src/pages/explore/SearchJobsPaged.tsx`**
  - Add an optional additive `explore: z.literal("1").optional()` to `jobsResultsQuerySchema` (`:115-140`) meaning "this read continues a one-box search already counted by `/api/search`".
  - `SearchJobsPaged` passes `explore: "1"` through `fetchJobsResultsPage` so the Explore paged read carries it; `buildJobsResultsSearch` never emits `explore` into a public `/jobs` URL.
- **`server/jobExplorerRoutes.ts`**
  - Count `search_executed` only when the request starts a search: `offset` absent or 0, `query.data.explore !== "1"`, and the query carries words or a filter (`q` trimmed non-empty, or any of `company`, `location`, `loc`, `workMode`, `level`, `function`, `posted`, `postedSalary`, `referrer`, `industry` present). A continuation page, the bare `/jobs` browse and the Explore paged list's first page write nothing. Keep the closed labels, the crawler drop and the swallowed failure.
- **Tests (red first)**
  - `server/searchRoutes.test.ts` (or the existing `/api/search` route suite): an admitted non-crawler request increments once with its closed source/device labels; a crawler user agent, a 400 invalid query and a 429 rate-limited request do not; a counting failure never fails the search.
  - `server/jobExplorerRoutes.test.ts`: offset=50, a bare browse (no q, no filters) and `explore=1` do not increment; a first-page q search and a first-page filter search do; a crawler does not.
  - `client/src/pages/explore/SearchJobsPaged.test.tsx`: the Explore paged read sends `explore=1`; a `/jobs` read built by `buildJobsResultsSearch` never carries it.
- **`docs/plans/ANALYTICS-search-executed-route.md`** and **`docs/plans/rows/1646-ANALYTICS-search-executed-route.json`** — row state only.

**Not in scope:** no change to `shared/activationFunnel.ts`, `FUNNEL_COUNTER_STEPS`, the three drawer steps, the visit counter, the admin panel or its copy (`GoalAdminFlowHealth.tsx` keeps its limits sentence), `server/funnelCounter.ts`, `funnelDaily`, `server/db.ts`, any other unfunnel route, or any schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** every counted event is an admitted request that actually executed or started a search; a continuation page, a bare browse, a crawler, an invalid query and a rate-limited request write nothing; the admin's "Searches run" count then matches the searches people ran on both the landing/explore box and `/jobs`.
- **Any reader, desktop and phone:** no screen changes; the admin panel keeps its existing tables and limits sentence, which stays true once both routes count once per search.
- **Empty, error, offline:** counting is best-effort and swallowed — a counter failure never fails a search; with no searches the count stays zero when the `funnelDaily` read succeeded and "Not measured" when it failed (unchanged).
- **Privacy:** closed labels (`JourneySource`, `JourneyDevice`) and whole counts only; no person, query text, email, referrer URL or user agent enters the contract.

## Acceptance

- Red-first tests in `server/searchRoutes.test.ts` (or the existing route suite), `server/jobExplorerRoutes.test.ts` and `client/src/pages/explore/SearchJobsPaged.test.tsx` fail before the change and pass after; existing search route, job explorer, `jobsResults` and `SearchJobsPaged` suites stay green.
- `pnpm check`, focused `pnpm vitest run` on the touched suites, `pnpm build` and required CI on the exact head pass (D-082).
- No change to `shared/activationFunnel.ts`, the admin panel, any writer of `funnelDaily` other than the two search routes, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order behaviour.

## Sources

- Code on main `60491d1c9`: `shared/activationFunnel.ts:16-30`; `server/jobExplorerRoutes.ts:20,23,35,41,43,47-63,68-73`; `server/searchRoutes.ts:29-84`; `server/funnelCounter.ts:35-55`; `shared/search.ts:26`; `shared/jobsResults.ts:115-131`; `client/src/pages/goal/home/useLandingBar.ts:157-159`; `client/src/pages/Explore.tsx:161,216`; `client/src/pages/explore/universalSearch.ts:43,147`; `client/src/pages/explore/useCompanySearch.ts:17`; `client/src/pages/explore/UniversalSearchResults.tsx:172`; `client/src/pages/explore/SearchJobsPaged.tsx:40,67-86`; `client/src/pages/jobs/jobsResultsClient.ts:29-42`; `client/src/pages/jobs/JobsResultsFilters.tsx:267`; `.github/workflows/deploy-pages.yml:160`; `.github/workflows/ci.yml:559`.
- Decisions and packets: D-054, D-937 (`ANALYTICS-funnel-visit`), D-1325 (`ADMIN-funnel-ask-drafted`), D-1365 (`ADMIN-funnel-drawer-counters`), D-153, D-437, D-434, D-200; PR #5989 (the three drawer counter steps and their writers).
- Tests: `shared/activationFunnel.test.ts` (closed counter step set), `server/jobExplorerRoutes.test.ts`, `server/searchRoutes.test.ts`, `client/src/pages/explore/SearchJobsPaged.test.tsx`.

## Status

- ANALYTICS-search-executed-route: todo — registered by CEO review (D-085, D-515 stand-in, money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), 28 Dec 2026, main `60491d1c9`; no implementation yet.
- ANALYTICS-search-executed-route: in progress — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — branch agent/queue/analytics-search-executed-route
