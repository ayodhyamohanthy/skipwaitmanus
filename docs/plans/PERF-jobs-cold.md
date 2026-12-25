# PERF-jobs-cold: cold-path fixes for `/jobs` and the company page (D-751, 19 Dec 2026)

The original brief below records the 19 Dec scope. See [Status](#status) for the latest verification.

| Field | Value |
|---|---|
| Task / tier | `PERF-jobs-cold` / Tier 2 |
| Lane / branch | `perf-jobs-cold` / `agent/queue/perf-jobs-cold` |
| Tracked issues | #3585 and #3586 (open, 19 Dec 2026) |
| Pushed PRs | #3594 (`perf-company-jobs-single-fetch`), #3595 (`perf-first-paint-deferrals`), #3600 (`perf-edge-cache-jobs`) — open, no queue row on main |
| Checked | main `58ced65d4`, D-751 |

## Why

Signed out at 390 on 19 Dec 2026, the first load is slow for measured, localized reasons:

- `/explore/stripe` (issue #3585): the first job row lands at 5,017 ms; HTML TTFB 1,813 ms; at
  about 1,937 ms eight API calls fire in parallel; `/api/companies/stripe/jobs` is fetched at
  1,938 ms and again as `?location=Bengaluru` at 3,311 ms (1,195 ms) because the defaulted
  location arrives after the first fetch and applying it refetches the page.
- `/jobs` (issue #3586): eight shell API calls (preferences, notifications, best-bets,
  company-referrals/access, credits/summary twice, chargebee/banded/offer, wall/job-markers)
  fire while the jobs request is in flight; the container degrades about 2.5x under that
  burst (0.96 s single, 2.19–2.53 s with eight concurrent).
- `/api/jobs/results` answers `cache-control: public, max-age=30` with `cf-cache-status: DYNAMIC`:
  a Pages Function response is cached only when the Function stores it, so every visitor
  reaches the container (3.5 s cold, about 0.9 s warm).

Three open product PRs carry the measured fixes with red-first tests, but no queue row or
packet on main names them (D-751):

- **#3594** — `useCompanyJobs` gains an `enabled` flag and `CompanyJobs` holds the first fetch
  while the defaulted-location lookup is still out, bounded by that lookup's timeout; new
  `client/src/pages/explore/companyJobsGate.test.tsx`, 37 existing company-jobs tests pass.
- **#3595** — `useAfterFirstPaint` (idle callback, 1.2 s fallback) gates the notification
  bell's read; nothing is removed, the badge appears after first paint; 30 goalAppShell
  tests pass.
- **#3600** — a 60 s fresh, stale-while-revalidate edge cache in `functions/api/[[path]].ts`
  for the default first `/api/jobs/results` page only, keyed with `CF_PAGES_COMMIT_SHA`;
  filters, pages, `Authorization` and `set-cookie` bypass it; `x-edge-cache: hit | stale |
  miss` for live readback; 5 tests in `server/edgeJobsCache.test.ts`. Its body records it
  as "the approved free-tier cold-path step, one key only, exactly as scoped".

## What to build (`owns`)

Do **not** rebuild the three fixes. Land each open PR on green exact-head CI merged with the
current main (merge commit), then prove live signed out at 390:

- the default `/api/jobs/results` first page answers with an `x-edge-cache` header (hit, stale
  or miss), and a filtered or paged request still reaches the container;
- `/explore/stripe` makes one `/api/companies/*/jobs` request after the location default
  settles, not two;
- the notification badge read follows first paint while the job list loads;
- record the before/after timings in `docs/qa/perf-jobs-cold.md` and the closure of #3585 and
  #3586 by the QA filer on a matching live pass (D-409).

Owns: `functions/api/[[path]].ts`, `server/edgeJobsCache.test.ts`,
`client/src/components/NotificationBell.tsx`, `client/src/lib/useAfterFirstPaint.ts`,
`client/src/pages/explore/CompanyJobs.tsx`, `client/src/pages/explore/companyJobsApi.ts`,
`client/src/pages/explore/companyJobsGate.test.tsx`, `docs/plans/PERF-jobs-cold.md`,
`docs/qa/perf-jobs-cold.md`, `design/goal-ui/captures/perf-jobs-cold/**`,
`docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person opening `/jobs` or a company page** sees the roles sooner, with the same page,
  filters, pager and keyboard behaviour.
- **Truth:** only the default first `/api/jobs/results` page is cached, keyed to the build;
  filters, pages and signed-in requests are never served another request's answer.
- **Money and privacy:** no price, credit, plan, consent, login or identity change; cached
  responses never store `set-cookie`.
- **Reversible:** each PR reverts independently; the edge cache is one function change.

## Acceptance

- The three open PRs (#3594, #3595, #3600) land on green exact-head CI merged with the latest
  main; required CI green on each merged head.
- Live signed-out readback at 390 and 1280: the default `/api/jobs/results` first page carries
  `x-edge-cache`; a filtered request and `page=2` do not; `/explore/stripe` fetches its jobs
  once after the location default; the notification badge appears after first paint.
- Before/after timings and links in `docs/qa/perf-jobs-cold.md`.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity,
  privacy or legal-text change.

## Sources

- Issues #3585 and #3586 (open, 19 Dec 2026); PRs #3594, #3595, #3600.
- D-751; D-589 (API latency, the container cold start); D-018, D-026, D-085, D-200, D-409, D-437.

## Status

- PERF-jobs-cold: built, awaiting the live leg — Claude Code · db76 — 2026-12-25 — branch agent/queue/perf-jobs-cold-20261224. The country-ranked default `?loc=<country label>&locDefault=1&offset=0` is now its own Worker edge cache entry (`cacheableJobsView` in `shared/edgeJobsCache.ts`, key `&loc=<country>&locDefault=1`), kept apart from the plain and `location=` entries because `loc` ranks the whole catalog while `location` filters. Only a country label with `locDefault=1` and no `location` joins the key; a chosen ranking place, a city, a second value, `locDefault` alone or any other parameter bypasses, so the entries stay bounded by the country list. `cacheableJobsLocation` keeps a ranked request uncacheable, so the page snapshots (keyed by `location` alone) never answer it with the plain page. Tests: `server/edgeJobsCache.test.ts` (4 new, red first). Live leg after the API rolls out: the ranked key `miss/hit/hit` directly, and a cold `/jobs` load whose ranked read comes from one cached response.
- PERF-jobs-cold: verification re-sync — Claude Code · db76 — 2026-12-24 — Re-verified live on web/API `a03d52f96`, which contains all four merges plus the landed `JOBS-page-seed-first-load` (#5071, #5119). The written acceptance passes:
  - Direct cache controls (three sequential GETs each): bare `miss/hit/hit`; `?offset=0` `hit/hit/hit`; `?location=India&offset=0` and `?location=United+States&offset=0` `miss/hit/hit`. `?q=engineer`, `?offset=50` and `?page=2` carry no header (`?page=2` now answers 200, not 400).
  - Signed out at 390x844 and 1280x900 (150 ms RTT, 1.6 Mbps, CPU 4x, service workers blocked), `/explore/stripe` made exactly one `GET /api/companies/stripe/jobs?preferLocation=United+States` after `/api/locations/default` (390: 10,341 ms after 7,208 ms; 1280: 8,347 ms after 5,951 ms; LCP 2,644/2,532 ms).
  - Zero `/api/notifications` requests.

  The leg the previous pass left open is still unmet on a cold miss. The country-ranked first query `?loc=United+States&locDefault=1&offset=0` carries no `x-edge-cache` (0/3 direct). The seed now covers warm loads only:
  - Six warm `/jobs` loads: five carried both seed scripts (plain `?offset=0` and the ranked key) and made zero `/api/jobs/results` calls (first row 5,753-6,091 ms).
  - One had no seed and fetched the uncached ranked key (6,512 ms; first row 7,276 ms).
  - The first cold `curl` of `/jobs` returned a 25 KB stream with neither seed, because both Pages Function reads missed `JOBS_SEED_WAIT_MS`.

  So the first visitor per colo pays two cold reads of the same ranked URL: the Pages Function's and then the browser's. Remaining build, in this row's own `shared/edgeJobsCache.ts`, `server/edgeJobsCache.test.ts` and `src/worker.ts` path: let `loc=<country label>&locDefault=1&offset=0` join the edge cache key as a ranked entry. Keep it distinct from `location=<country>` because the answers differ (`loc` ranks the whole catalog with `locationTotal`; `location` filters). Use the same closed `canonicalCountryLabel` set, and leave every other `loc` value or extra key bypassed. Then the next post-deploy readback must show the ranked key `miss/hit/hit` and the cold `/jobs` load at one cached read. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change. Row stays `todo`. Branch moved to the fresh carrier `agent/queue/perf-jobs-cold-20261224` (D-1209), and no other row owns this leg. Evidence: `docs/qa/perf-jobs-cold.md`, "Live verification, 24 Dec 2026 (second pass)".
- PERF-jobs-cold: verification re-sync — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — Re-verified live against web `07bf4b43d` / API `f7a964452` (all four merges `2cdd8b182`, `e6587d164`, `62cb2d068`, `b44544221` are ancestors): `/explore/stripe` at 390 and 1280 made exactly one `/api/companies/stripe/jobs?preferLocation=India` request after `/api/locations/default` (5,117/5,208 ms; LCP 3,164/3,204 ms; first row 4,659/4,482 ms) and zero `/api/notifications` requests; direct cache controls: bare `miss/hit/hit`, `?offset=0` `hit/hit/hit`, `?location=India&offset=0` `miss/hit/hit`, `?q=engineer` and `?offset=50` no header, `?page=2` 400. The country-ranked first `/jobs` query `?loc=India&locDefault=1&offset=0` still carries no `x-edge-cache` (0/3), and `JOBS-page-seed-first-load` (#4974) remains `todo`/open, so the remaining live acceptance leg is unmet; row stays `todo`.
- PERF-jobs-cold: verification open — GPT-6.3 Astra (Xingchi 3) · 241f — 2026-12-23 — Original work merged through #3668 `b44544221`. On stable web `21e3717c3` / API `0c6b6f448`, the single company fetch, search/paging bypass and guest notification checks passed, but 0/6 country-ranked `/jobs` first visits returned `x-edge-cache`. Keep `todo`; recheck after `JOBS-page-seed-first-load` (#4974) or a distinct ranked cache key. [Live evidence](../qa/perf-jobs-cold.md#live-verification-23-dec-2026).
- 19 Dec 2026: registered by CEO review D-751 (Claude Code · 8972) under D-200; docs-only
  carrier. The fixes already sit on the three open PRs; this row is their queue order,
  landing and live proof.
- PERF-jobs-cold: owns widened — DeepSeek V4.1 Flash 1214 · b0f0 — 2026-12-19 — added `client/src/pages/explore.test.tsx`, `client/src/components/shellParts.goal.test.tsx` and `client/src/components/accountMenu.test.tsx` to owns: the company-page single fetch and the after-first-paint notification read change the timing these existing tests assert, so the landing PR must update them; no runtime change.
- PERF-jobs-cold: owns widened — DeepSeek V4.1 Flash 1214 · b0f0 — 2026-12-19 — added `src/worker.ts` and `shared/edgeJobsCache.ts` to owns: the live readback showed `/api/*` is served by the Worker route (`src/worker.ts`), not the Pages Function `functions/api/[[path]].ts`, so the approved default-first-page edge cache must live in the Worker; the shared helper keeps the Pages Function and Worker on one cache contract. No new behavior beyond the approved cache.
- PERF-jobs-cold: live finding and follow-up — DeepSeek V4.1 Flash 1214 · b0f0 — 2026-12-19 — live readback after PR #3620 showed no `x-edge-cache` on the default `/api/jobs/results` because `wrangler.jsonc` routes `skipwait.me/api/*` to the Worker `src/worker.ts`, bypassing `functions/api/[[path]].ts`; moved the approved cache into `shared/edgeJobsCache.ts` used by the Worker (keyed on `API_RELEASE`) and the Pages Function (keyed on `CF_PAGES_COMMIT_SHA`), with the redirect-origin fix and tests kept; follow-up PR #3625 merged as e6587d164 and deployed; live readback: edge cache verified (default first page x-edge-cache miss then hit, filtered/paged bypass); company page still makes two /api/companies/stripe/jobs requests because the facet-based place selection needs the first page facets (first row 5,265 ms at 390, 4,931 ms at 1280; LCP 2,648/2,716 ms), so the "fetches its jobs once after the location default" acceptance is not met and #3585 cannot close on this pass; question for the owner/CEO: fetch the preferred location directly (one request, changing the busiest-place facet selection) or keep the two-request facet mapping.
- PERF-jobs-cold: in progress — DeepSeek V4.1 Flash 1214 · b0f0 — 2026-12-19 — branch agent/queue/perf-jobs-cold. Cherry-picked the three pushed PERF-jobs-cold commits (company jobs single fetch, notification badge after first paint, edge cache for the default jobs first page) onto the queue branch from current main; the unrelated FLOW-data-quality and MONEY-check-housekeeping commits that sat under the old PR branches are not carried. PR #3620 open with auto-merge; exact-head CI/landing and the live 390/1280 readback remain unverified.
- PERF-jobs-cold: UNBLOCK ruling (D-753) — CEO review — 2026-12-19 — the block is valid: the live readback after PR #3625 (`docs/qa/perf-jobs-cold.md`) shows `/explore/stripe` still makes two `/api/companies/stripe/jobs` requests (no-location at 7,247 ms / 5,547 ms, then `?location=Bengaluru%2C+Karnataka%2C+India` at 8,334 ms / 6,119 ms) after `/api/locations/default` settles (5,244 ms / 4,930 ms), because the facet-based busiest-place selection needs the first page's facets and refetches. Fix: apply the preferred location on the first request so the page makes one request — the server picks the busiest matching facet place in the same response (e.g. an optional `preferLocation` query param on `GET /api/companies/:slug/jobs` that applies the same `jobMatchesLocation` + busiest-count rule the client uses and returns the applied place) and the client shows the same filter, note and "Show all locations" without a second fetch. Owns widened to `server/jobCatalogRoutes.ts`, `server/jobCatalogRoutes.test.ts`, `shared/jobCatalog.ts` and `shared/jobCatalog.test.ts`. Keep D-441's behavior, the same visible page and the edge cache as verified; no schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change. The three original PRs #3594, #3595 and #3600 are superseded by the merged queue-branch PRs #3620 and #3625 and may be closed (D-542 (9)).
- PERF-jobs-cold: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `client/src/pages/explore/companyJobs.test.tsx` to owns: the D-753 one-request company-page fix changes the D-441 tests in that file (they assert the old second `?location=` request), so the landing PR must update them; no runtime change.
- PERF-jobs-cold: takeover — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — branch `agent/queue/perf-jobs-cold`, merged current `origin/main` `e2286c700` (D-753 owns and `syncedTo: D-753`). Continuing the D-753 unblock: apply the preferred location on the first company-jobs request (server-side busiest matching place in the same response) so `/explore/stripe` makes one request; no schema, migration, switch, env, dependency, price, money, login, identity, privacy or legal-text change.
- PERF-jobs-cold: D-753 one-request company page fix — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — branch `agent/queue/perf-jobs-cold`. `GET /api/companies/:slug/jobs` accepts an optional `preferLocation` and picks the busiest matching facet place with the shared `jobMatchesLocation` matcher in the same response (`preferredLocation: { place, others }`), filtering by that place; an explicit `location` wins and omits it; no match returns every job with `place: null`. `useCompanyJobs` sends `preferLocation` on the first request and `CompanyJobs` shows the same Location select, note and "Show all locations" without a second fetch. Tests: `server/jobCatalogRoutes.test.ts`, `shared/jobCatalog.test.ts`, `client/src/pages/explore/companyJobs.test.tsx`, `client/src/pages/explore/companyJobsGate.test.tsx` — 4 files / 74 tests pass; 8 owned/related files / 184 tests pass; `pnpm check` passes. Live readback pending deploy; no schema, migration, switch, env, dependency, price, money, login, identity, privacy or legal-text change.
- PERF-jobs-cold: cache-key widening — Claude Code · this agent — 2026-12-19 — live readback after the Worker cache landed: `GET /api/jobs/results?offset=0` is a `cf-cache-status: HIT` at 70-74 ms, but no signed-out visitor asks that way - the page resolves `/api/locations/default` first and then requests `/api/jobs/results?location=United+States&offset=0`, which bypassed the cache at 683-787 ms. Change: a `location` value joins the cache key only when it names a country from `shared/countryLabels.ts` (generated from the gazetteer's country rows, 252 labels), matched case- and space-insensitively; a city, postcode, ISO code or any other free text still bypasses, so typing cannot fragment the cache and the entry count stays bounded by the country list. Owns widened to `shared/countryLabels.ts`, `server/edgeJobsCache.test.ts` and `shared/edgeJobsCache.ts`; no schema, migration, switch, env key, dependency, price, money, login, identity, privacy or legal-text change, and no change to what any view returns.
