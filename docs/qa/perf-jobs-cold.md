# PERF-jobs-cold: cold-path fixes for /jobs and the company page (D-751, #3585, #3586)

## What was measured (before, signed out at 390, 19 Dec 2026)

- **`/explore/stripe` (#3585):** first job row at 5,017 ms; HTML TTFB 1,813 ms; at about 1,937 ms eight API calls fired in parallel; `/api/companies/stripe/jobs` was fetched at 1,938 ms and again as `?location=Bengaluru` at 3,311 ms (1,195 ms) because the defaulted location arrived after the first fetch and applying it refetched the page.
- **`/jobs` (#3586):** eight shell API calls (preferences, notifications, best-bets, company-referrals/access, credits/summary twice, chargebee/banded/offer, wall/job-markers) fired while the jobs request was in flight; the container degraded about 2.5x under that burst (0.96 s single, 2.19–2.53 s with eight concurrent).
- **`/api/jobs/results`:** answered `cache-control: public, max-age=30` with `cf-cache-status: DYNAMIC`; every visitor reached the container (3.5 s cold, about 0.9 s warm).

## Fixes landed on `agent/queue/perf-jobs-cold`

- **Company page single fetch (#3594):** `useCompanyJobs` gains an `enabled` flag; `CompanyJobs` holds the first fetch while the defaulted-location lookup is still out (`awaitingDefault = !filters.location && settling`), bounded by that lookup's own timeout. With no default to apply the request goes immediately. `client/src/pages/explore/companyJobsGate.test.tsx` pins no request while waiting and exactly one after.
- **Notification badge after first paint (#3595):** `useAfterFirstPaint` (idle callback, 1.2 s fallback) gates the notification bell's read; nothing is removed and the badge appears after first paint. The landing fix also adds `afterFirstPaint` to the effect dependencies so the read actually runs once the signal flips, and updates the three existing timing tests (`explore.test.tsx`, `shellParts.goal.test.tsx`, `accountMenu.test.tsx`) to wait for the after-first-paint load.
- **Edge cache for the default jobs first page (#3600):** the shared `shared/edgeJobsCache.ts` caches only the default first `/api/jobs/results` page for 60 s fresh, stale-while-revalidate, keyed on the build/release id; filters, pages, `Authorization` and `set-cookie` bypass it; `x-edge-cache: hit | stale | miss` for live readback. `server/edgeJobsCache.test.ts` covers fresh hit, stale refresh, Authorization bypass and filtered/paged bypass. **Live finding (19 Dec 2026):** the first merge put the cache in `functions/api/[[path]].ts`, but `wrangler.jsonc` routes `skipwait.me/api/*` to the API Worker (`src/worker.ts`), which bypasses the Pages Function; the live default `/api/jobs/results` had no `x-edge-cache`. The follow-up moves the same cache into `shared/edgeJobsCache.ts`, used by the Worker (keyed on `API_RELEASE`) and the Pages Function (keyed on `CF_PAGES_COMMIT_SHA`).

## Verification

- Focused: `companyJobs.test.tsx`, `companyJobsGate.test.tsx`, the goal app-shell suites, `edgeJobsCache.test.ts`, `pagesCspReporting.test.ts` and `securityHeaders.test.ts` — 10 files / 106 tests pass.
- `pnpm check`, design-token audit, migration lint, deploy triggers, `pnpm build` and scope-check pass.
- Full `pnpm test`: recorded in the PR; only the known macOS script-harness flakes and parallel flakes that pass alone remain.

## Live readback (after deploy, web/API `e6587d164`, 19 Dec 2026)

- **Edge cache (verified):** `GET https://skipwait.me/api/jobs/results` answered `x-edge-cache: miss` on the first read and `x-edge-cache: hit` on the next; `?offset=0` answered `hit`; `?location=India`, `?offset=50` and `?q=engineer` carried no `x-edge-cache` header. The first merge (#3620) put the cache in the Pages Function, which `wrangler.jsonc`'s `skipwait.me/api/*` Worker route bypasses; the follow-up (#3625) moved it into `shared/edgeJobsCache.ts` used by `src/worker.ts`.
- **Company page (finding, not met):** signed out at 390 and 1280, `/explore/stripe` still made two `/api/companies/stripe/jobs` requests: `/api/companies/stripe/jobs` at 7,247 ms (390) / 5,547 ms (1280), then `?location=Bengaluru%2C+Karnataka%2C+India` at 8,334 ms / 6,119 ms. `/api/locations/default` settled first (5,244 ms / 4,930 ms), so the first fetch now waits for the default, but the facet-based busiest-place selection still needs the first page's facets and refetches. First row 5,265 ms (390) / 4,931 ms (1280); LCP 2,648 ms / 2,716 ms. The acceptance "fetches its jobs once after the location default" is not met; #3585 cannot close on this pass.
- **Notification badge:** signed out the bell is not rendered and no `/api/notifications` request is made; the signed-in Live QA run covers the after-first-paint badge read, and the unit tests pin the 1.2 s fallback and the effect dependency.
- The readback script and results are in `design/goal-ui/captures/perf-jobs-cold/live-readback.mjs` and `live-readback.json`.

## D-753 one-request company page fix (19 Dec 2026)

- **Server:** `GET /api/companies/:slug/jobs` accepts an optional `preferLocation` query param. When no explicit `location` is given, it picks the busiest matching facet place with the shared `jobMatchesLocation` matcher (the same rule the client used), filters the jobs by that place with the existing place resolver, and returns `preferredLocation: { place, others }` in the same response. An explicit `location` wins and omits `preferredLocation`; no match returns `{ place: null, others: 0 }` and every job.
- **Client:** `useCompanyJobs` sends `preferLocation` on the first request (keyed) and `CompanyJobs` shows the applied place in the Location select, the same "Showing jobs in …" note and "Show all locations" without a second fetch; "Show all locations" or changing the location clears the preference and fetches the unfiltered list.
- **Tests:** `server/jobCatalogRoutes.test.ts` (4 new `preferLocation` cases), `shared/jobCatalog.test.ts` (schema), `client/src/pages/explore/companyJobs.test.tsx` (D-441 tests updated to the one-request server response), `client/src/pages/explore/companyJobsGate.test.tsx` (`preferLocation` key) — 4 files / 74 tests pass; 8 owned/related files / 184 tests pass; `pnpm check` passes.
- **Live readback:** pending the deploy of this commit; the previous readback (two requests) is above.
