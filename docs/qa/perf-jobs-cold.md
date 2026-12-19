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

## Live readback (after deploy)

Pending the merge and the Pages deploy. To verify signed out at 390 and 1280:

- `GET https://skipwait.me/api/jobs/results` (default first page) carries `x-edge-cache: hit | stale | miss`; `GET /api/jobs/results?location=India` and `GET /api/jobs/results?offset=50` do not.
- `/explore/stripe` makes one `/api/companies/stripe/jobs` request after the location default settles, not two.
- The notification badge read follows first paint while the job list loads.
- Record the after timings and the QA filer's closure of #3585 and #3586 on the matching live pass (D-409).
