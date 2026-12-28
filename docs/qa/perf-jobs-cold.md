# PERF-jobs-cold: cold-path fixes for /jobs and the company page (D-751, #3585, #3586)

## What was measured (before, signed out at 390, 19 Dec 2026)

- **`/explore/stripe` (#3585):** first job row at 5,017 ms; HTML TTFB 1,813 ms; at about 1,937 ms eight API calls fired in parallel; `/api/companies/stripe/jobs` was fetched at 1,938 ms and again as `?location=Bengaluru` at 3,311 ms (1,195 ms) because the defaulted location arrived after the first fetch and applying it refetched the page.
- **`/jobs` (#3586):** eight shell API calls (preferences, notifications, best-bets, company-referrals/access, credits/summary twice, chargebee/banded/offer, wall/job-markers) fired while the jobs request was in flight; the container degraded about 2.5x under that burst (0.96 s single, 2.19–2.53 s with eight concurrent).
- **`/api/jobs/results`:** answered `cache-control: public, max-age=30` with `cf-cache-status: DYNAMIC`; every visitor reached the container (3.5 s cold, about 0.9 s warm).

## Original fixes (19 Dec 2026; PRs superseded under D-753)

- **Company page single fetch (#3594):** `useCompanyJobs` gains an `enabled` flag; `CompanyJobs` holds the first fetch while the defaulted-location lookup is still out (`awaitingDefault = !filters.location && settling`), bounded by that lookup's own timeout. With no default to apply the request goes immediately. `client/src/pages/explore/companyJobsGate.test.tsx` pins no request while waiting and exactly one after.
- **Notification badge (#3595):** `useAfterFirstPaint` (idle callback, 1.2 s fallback) gates the notification bell's read. The landing fix also adds `afterFirstPaint` to the effect dependencies so the read runs once the signal flips, and updates the three existing timing tests (`explore.test.tsx`, `shellParts.goal.test.tsx`, `accountMenu.test.tsx`) to wait for the deferred load.
- **Edge cache for the default jobs first page (#3600):** the shared `shared/edgeJobsCache.ts` caches only the default first `/api/jobs/results` page for 60 s fresh, stale-while-revalidate, keyed on the build/release id; filters, pages, `Authorization` and `set-cookie` bypass it; `x-edge-cache: hit | stale | miss` for live readback. `server/edgeJobsCache.test.ts` covers fresh hit, stale refresh, Authorization bypass and filtered/paged bypass. **Live finding (19 Dec 2026):** the first merge put the cache in `functions/api/[[path]].ts`, but `wrangler.jsonc` routes `skipwait.me/api/*` to the API Worker (`src/worker.ts`), which bypasses the Pages Function; the live default `/api/jobs/results` had no `x-edge-cache`. The follow-up moves the same cache into `shared/edgeJobsCache.ts`, used by the Worker (keyed on `API_RELEASE`) and the Pages Function (keyed on `CF_PAGES_COMMIT_SHA`).

## Original verification (19 Dec 2026)

- Focused: `companyJobs.test.tsx`, `companyJobsGate.test.tsx`, the goal app-shell suites, `edgeJobsCache.test.ts`, `pagesCspReporting.test.ts` and `securityHeaders.test.ts` — 10 files / 106 tests pass.
- `pnpm check`, design-token audit, migration lint, deploy triggers, `pnpm build` and scope-check pass.
- Full `pnpm test`: recorded in the PR; only the known macOS script-harness flakes and parallel flakes that pass alone remain.

## Live readback (after deploy, web/API `e6587d164`, 19 Dec 2026)

- **Edge cache (verified):** `GET https://skipwait.me/api/jobs/results` answered `x-edge-cache: miss` on the first read and `x-edge-cache: hit` on the next; `?offset=0` answered `hit`; `?location=India`, `?offset=50` and `?q=engineer` carried no `x-edge-cache` header. The first merge (#3620) put the cache in the Pages Function, which `wrangler.jsonc`'s `skipwait.me/api/*` Worker route bypasses; the follow-up (#3625) moved it into `shared/edgeJobsCache.ts` used by `src/worker.ts`.
- **Company page (not met then):** signed out at 390 and 1280, `/explore/stripe` still made two `/api/companies/stripe/jobs` requests: the first at 7,247 / 5,547 ms, then `?location=Bengaluru%2C+Karnataka%2C+India` at 8,334 / 6,119 ms. The [script](../../design/goal-ui/captures/perf-jobs-cold/live-readback.mjs) recorded only request starts for `/api/locations/default` (5,244 / 4,930 ms). Its `main li h3, main li a` selector could match unrelated links, so the [recorded](../../design/goal-ui/captures/perf-jobs-cold/live-readback.json) 5,265 / 4,931 ms are not reliable first-job timings. LCP was 2,648 / 2,716 ms.
- **Notification badge:** neither signed-out visit requested `/api/notifications`. This did not measure a signed-in read.

## D-753 one-request company page fix (19 Dec 2026)

- **Server:** `GET /api/companies/:slug/jobs` accepts an optional `preferLocation` query param. When no explicit `location` is given, it picks the busiest matching facet place with the shared `jobMatchesLocation` matcher (the same rule the client used), filters the jobs by that place with the existing place resolver, and returns `preferredLocation: { place, others }` in the same response. An explicit `location` wins and omits `preferredLocation`; no match returns `{ place: null, others: 0 }` and every job.
- **Client:** `useCompanyJobs` sends `preferLocation` on the first request (keyed) and `CompanyJobs` shows the applied place in the Location select, the same "Showing jobs in …" note and "Show all locations" without a second fetch; "Show all locations" or changing the location clears the preference and fetches the unfiltered list.
- **Tests:** `server/jobCatalogRoutes.test.ts` (4 new `preferLocation` cases), `shared/jobCatalog.test.ts` (schema), `client/src/pages/explore/companyJobs.test.tsx` (D-441 tests updated to the one-request server response), `client/src/pages/explore/companyJobsGate.test.tsx` (`preferLocation` key) — 4 files / 74 tests pass; 8 owned/related files / 184 tests pass; `pnpm check` passes.

## Live verification, 23 Dec 2026

**Verification remains open.** The country-ranked first request on `/jobs` bypassed the edge cache on all six visits. In this lab sample, median time from navigation to the first job row in layout was 9,548 ms at 390 px and 8,940 ms at 1280 px. Across the six visits, the row entered layout 74–141 ms after that request’s `responseEnd`. Field and peer timings remain unmeasured. The company page fetched jobs once, and the bare endpoint passed its separate cache check.

[Release verification 51376581760](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51376581760): web `21e3717c3`, API `0c6b6f448`. All 13 checks bracketing 12 visits to `https://skipwait.me` returned HTTP 200 and the same pair (16:02–16:05 UTC). D-753 superseded #3594, #3595 and #3600. All four merges below passed main CI and are ancestors of both live SHAs:

| Merged change | Merge | Main CI |
|---|---|---|
| [#3620](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3620) initial fixes | `2cdd8b182` | [50482402075](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50482402075) |
| [#3625](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3625) Worker cache | `e6587d164` | [50486381720](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50486381720) |
| [#3659](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3659) `preferLocation` | `62cb2d068` | [50504314889](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50504314889) |
| [#3668](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3668) strict country cache key | `b44544221` | [50506597552](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50506597552) |

[#3585](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3585#issuecomment-7881274488) and [#3586](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/3586#issuecomment-7881274945) closed on [20 Dec evidence](fixed-bug-issues-verification-3.md).

### Signed-out visits

Three sequential visits per route and viewport, each in a fresh headless Playwright Chromium 151.0.7922.34 context. Browser cache disabled, service workers blocked, canonical GET/HEAD only; `cellular4g`, 150 ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU slowdown. Observed for at least 4 s after rows and relevant reads. Times are ms from navigation: HTML TTFB (`responseStart`), latest buffered LCP and first row in run order.

| Route | Viewport | TTFB median / worst | LCP median / worst | First row, runs 1 / 2 / 3 |
|---|---|---:|---:|---:|
| `/explore/stripe` | 390×844 | 1782 / 6761 | 3736 / 8496 | 8470 / 3669 / 3715 |
| `/jobs` | 390×844 | 783 / 799 | 3196 / 4372 | 13756 / 9548 / 7094 |
| `/explore/stripe` | 1280×900 | 1276 / 1658 | 3088 / 3196 | 2866 / 3065 / 3173 |
| `/jobs` | 1280×900 | 924 / 2087 | 4476 / 4700 | 10955 / 8940 / 8229 |

First row means the first animation frame with a nonempty, positive-size row and title visible in layout: `ul[aria-label="Careers-site jobs"] li h3` on Stripe or `ul[aria-label="Job results"] li[data-testid="goal-list-row"]` on `/jobs`. This can precede paint or the location lookup; it does not prove visibility above the fold or a speed gain over 19 Dec.

- **Company:** 6/6 visits made exactly one `GET /api/companies/stripe/jobs?preferLocation=India` (200). Resource Timing `startTime` was 22.4–41.9 ms after `/api/locations/default` `responseEnd`. The note said “Showing jobs in India, from your location” with one more matching place and “Show all locations”.
- **Bell:** 0/12 visits requested `/api/notifications`. The [D-831 check](../plans/QA-verify-orphaned-fixed-bug-issues.md) permits the signed-out check plus shipped timing tests: `shellParts.goal.test.tsx` and `accountMenu.test.tsx` passed 56/56 on web `21e3717c3`. Separately, 5/5 isolated fake-clock cases passed: one read at controlled idle (37 ms) or fallback (1200 ms, none at 1199 ms), no repeat, no guest read. **Live signed-in badge timing was not measured.**
- **Limits:** the BrowserStack lane does not measure these signed-out routes and timings. [skipwait-devices-51365692959](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51365692959) failed elsewhere; no device pass. An earlier run crossed an API rollout (`c81901947` → `0c6b6f448`): readiness returned 503 at 15:57 UTC and the following `/jobs` 390 visit recorded a 17,637 ms first row. That run is separate from the stable sample.

### Direct cache controls

16:07 UTC, same release pair. Node 22.21.1 `fetch`, three sequential GET rounds per path, no credentials, cookies, client cache, retries or cache busting. Medians are ms from fetch start to headers and body end, before JSON decoding and validation. `—` means no `x-edge-cache` header.

| `/api/jobs/results` suffix | HTTP | `x-edge-cache` in order | Median headers / body end |
|---|---:|---|---:|
| (bare) | 200 | miss / miss / hit | 1096.8 / 1434.3 |
| `?offset=0` | 200 | hit / hit / hit | 280.1 / 339.3 |
| `?location=India&offset=0` | 200 | miss / hit / hit | 352.5 / 408.7 |
| `?loc=India&locDefault=1&offset=0` | 200 | — / — / — | 1019.9 / 1836.8 |
| `?q=engineer` | 200 | — / — / — | 663.7 / 770.5 |
| `?offset=50` | 200 | — / — / — | 834.6 / 945.6 |
| `?page=2` (invalid API query) | 400 | — / — / — | 321.7 / 323.8 |

All 18/18 valid responses passed the `shared/jobsResults.ts` schema. Search and page two (`offset=50`) bypassed the cache. The literal `page=2` is an invalid API query and was rejected 3/3 times.

**Remaining check:** [D-1122](../decisions/D-1122.md) ranks a guessed country first (`loc=India&locDefault=1`: 6,658 local of 44,383 total); a chosen `location=India` filters to 6,658. Neither the strict nor bare answer can substitute for the ranked one. The actual ranked query carried `x-edge-cache` on **0/6 browser visits and 0/3 direct controls**. Recheck first visits after [JOBS-page-seed-first-load](../plans/JOBS-page-seed-first-load.md) (D-1150, [#4974](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4974#issuecomment-7999610165)) or a distinct ranked cache key. A matching document seed can avoid a request; that is not an edge-cache hit.

## Live verification, 24 Dec 2026

**Verification remains open.** The country-ranked first `/jobs` query still bypasses the edge cache; the company page single fetch and guest notification checks pass on the current release.

Release pair: web `07bf4b43d`, API `f7a964452` (both contain the four merges `2cdd8b182`, `e6587d164`, `62cb2d068`, `b44544221`). Direct cache controls (three sequential GETs per path, no credentials, cookies, client cache, retries or cache busting):

| `/api/jobs/results` suffix | HTTP | `x-edge-cache` in order |
|---|---:|---|
| (bare) | 200 | miss / hit / hit |
| `?offset=0` | 200 | hit / hit / hit |
| `?location=India&offset=0` | 200 | miss / hit / hit |
| `?loc=India&locDefault=1&offset=0` | 200 | — / — / — |
| `?q=engineer` | 200 | — / — / — |
| `?offset=50` | 200 | — / — / — |
| `?page=2` (invalid API query) | 400 | — / — / — |

Signed-out Playwright readback at 390×844 and 1280×900 (slow-4G profile, service workers blocked): `/explore/stripe` made exactly one `GET /api/companies/stripe/jobs?preferLocation=India` (200) after `/api/locations/default` (390: 5,117 ms, LCP 3,164 ms, first row 4,659 ms; 1280: 5,208 ms, LCP 3,204 ms, first row 4,482 ms) and zero `/api/notifications` requests.

**Remaining check:** the country-ranked first `/jobs` query (`loc=India&locDefault=1&offset=0`) carries no `x-edge-cache` (0/3 direct controls); `JOBS-page-seed-first-load` (#4974) is still open/todo. Recheck after that row lands or a distinct ranked cache key exists.

## Live verification, 24 Dec 2026 (second pass)

**Verification remains open.** The written acceptance passes on web/API `a03d52f96`, which now includes `JOBS-page-seed-first-load` (#5071, #5119). The country-ranked first query is still uncached on a cold miss.

Direct cache controls (three sequential GETs per path, no credentials, cookies, client cache or cache busting):

| `/api/jobs/results` suffix | HTTP | `x-edge-cache` in order |
|---|---:|---|
| (bare) | 200 | miss / hit / hit |
| `?offset=0` | 200 | hit / hit / hit |
| `?location=India&offset=0` | 200 | miss / hit / hit |
| `?location=United+States&offset=0` | 200 | miss / hit / hit |
| `?loc=India&locDefault=1&offset=0` | 200 | — / — / — |
| `?q=engineer` | 200 | — / — / — |
| `?offset=50` | 200 | — / — / — |
| `?page=2` | 200 | — / — / — |

Signed-out browser readback (Chromium; 150 ms RTT, 1.6 Mbps down, 750 kbps up, CPU 4x; service workers blocked; connection country United States):

| Page | Size | Seed in HTML | `/api/jobs/results` calls | Company jobs calls | First row | LCP |
|---|---|---|---:|---:|---:|---:|
| `/explore/stripe` | 390x844 | n/a | 0 | 1 (`?preferLocation=United+States`, after `/api/locations/default`) | n/a | 2,644 ms |
| `/explore/stripe` | 1280x900 | n/a | 0 | 1 (same) | n/a | 2,532 ms |
| `/jobs`, cold colo | 390x844 | no | 1 (`?loc=United+States&locDefault=1&offset=0`, no `x-edge-cache`) | — | 7,598 ms | 2,540 ms |
| `/jobs`, cold colo | 1280x900 | no | 1 (same) | — | 7,627 ms | 2,516 ms |
| `/jobs`, warm, 3 loads | 390x844 | yes ×3 | 0 / 0 / 0 | — | 5,753 / 6,091 / 5,817 ms | 2,520-2,524 ms |
| `/jobs`, warm, 3 loads | 1280x900 | yes, no, yes | 0 / 1 / 0 | — | 5,762 / 7,276 / 5,754 ms | 2,520-2,532 ms |

Zero `/api/notifications` requests on every load. The first cold `curl https://skipwait.me/jobs` returned a 25 KB stream with no seed. The next four returned 323 KB with both seed keys, `/api/jobs/results?offset=0` and `/api/jobs/results?loc=United+States&locDefault=1&offset=0`, in 0.30-1.50 s.

**Remaining check:** let the ranked default key `loc=<country>&locDefault=1&offset=0` join the Worker edge cache as its own entry, then show it `miss/hit/hit` and the cold `/jobs` load served from one cached read.

**Build, 25 Dec 2026.** The ranked default key now joins the Worker edge cache as its own entry (`cacheableJobsView`, `shared/edgeJobsCache.ts`; four new tests in `server/edgeJobsCache.test.ts`). The `miss/hit/hit` control and the cold `/jobs` load are recorded here after the API rolls the change out.
