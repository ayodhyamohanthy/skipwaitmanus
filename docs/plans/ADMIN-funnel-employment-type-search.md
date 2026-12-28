# ADMIN-funnel-employment-type-search: the activation funnel's "Searches run" count misses a /jobs search filtered only by Employment type

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6150.md) · `agent/queue/admin-funnel-employment-type-search` · no dependencies. Implementation needs a separate assignment.

**Human:** On `/admin/flow-health` the D-054 activation funnel's "Searches run" step counts first-page `/api/jobs/results` searches (words or a filter). `startsJobSearch` lists every `jobsResultsQuerySchema` filter except `employmentType`, so a seeker who narrows the jobs list by Employment type alone is a real first-page filter search that never increments the counter. Every sibling filter counts; this one should too.

## Evidence (28 Dec 2026, origin/main `e5dbbc781`; code and tests read; temporary route probe; rows, decisions and open PR files checked)

- **The rule and the missing key.** `server/jobExplorerRoutes.ts:31` `SEARCH_START_FILTERS = ["company", "location", "loc", "workMode", "level", "function", "posted", "postedSalary", "referrer", "industry"]`; `startsJobSearch` (`:34-37`) returns false for `offset !== 0` or `explore === "1"`, else true when `q.length > 0` or a listed key is present; the counter fires at `:80-81` before the catalog read. The comment (`:30-31`) names `sort`, `locDefault` and `exact` as modifiers, not filters. `employmentType` is a filter (`shared/jobsResults.ts:125`), is in `SINGLE_FILTER_KEYS` (`:929`), is emitted by `buildJobsResultsSearch` (`:984-989`), and is the "Employment type" facet select on `/jobs` (`client/src/pages/jobs/JobsResultsFilters.tsx:256`, counted among active filters at `:107`); `jobsResultsClient.ts:27-34` sends it to `/api/jobs/results`.
- **Probe (temporary vitest route probe, deleted after the run).** Mounting `registerJobExplorerRoutes` with a `countSearch` stub (same request shape as `server/jobExplorerRoutes.test.ts:1627-1640`; fixed clock, iPhone user agent, `host: skipwait.me`): `{ workMode: "remote" }` counted 1, `{ industry: "Technology" }` counted 1, `{ company: "stripe" }` counted 1, `{ employmentType: "full_time" }` counted **0**.
- **What the panel says.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:61-72` renders the drawer counter steps and `:69` says "Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted)." An Employment-type-only request is a first-page `/api/jobs/results` search and is not counted.
- **Existing tests miss it.** `server/jobExplorerRoutes.test.ts:1635-1640` ("counts a first-page filter search once") uses `workMode=remote` only; `:1628-1633` uses `q=engineer`; `:1642-1670` covers offset, bare browse, `explore=1` and crawlers; `server/jobExplorerSearchCounter.test.ts` covers q, invalid query, crawler and rate limit. No test names `employmentType`.
- **Not covered** (28 Dec 2026, origin/main `e5dbbc781`; `docs/plans/rows/`, `docs/decisions/` and open PR files checked): D-1393 (`ANALYTICS-search-executed-route`), D-1365 (`ADMIN-funnel-drawer-counters`), D-1482 and D-1561 cover other parts of this counter; no row, packet, decision or open PR names `employmentType` in `SEARCH_START_FILTERS` or this undercount.

## What to build (`owns`)

- **`server/jobExplorerRoutes.ts`** — add `"employmentType"` to `SEARCH_START_FILTERS` (`:31`) so a first-page `/api/jobs/results` request whose only filter is Employment type counts once as `search_executed` like every other filter. Keep `q`, the `offset !== 0` / `explore === "1"` exclusions, the `sort`/`locDefault`/`exact` modifier rule, the bot drop, the per-client rate limit and the best-effort count unchanged.
- **`server/jobExplorerRoutes.test.ts`** — red first: `GET /api/jobs/results?employmentType=full_time` calls `countSearch` exactly once with the closed source/device labels (fails on today's file: 0 calls); an `employmentType` continuation page (`offset=50`) does not count; a request with only `sort`, `locDefault` or `exact` still does not count; existing counter and route tests stay green.
- **`server/jobExplorerSearchCounter.test.ts`** — stays green unchanged.
- **Docs:** this packet and its row file (row state only).

## Never

- Do not change the query schema, the API response, the `/jobs` UI or its facets, the funnel copy or labels, another counter, routes, database schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the "Searches run" number matches the panel's own definition and the code's own filter rule for an Employment-type-only search.
- **Instrument:** red-first route test fails on today's file (countSearch not called) and passes after; existing tests keep every non-search case uncounted.
- **States:** first-page employmentType-only search → counted; continuation page → not counted; modifier-only (`sort`, `locDefault`, `exact`) → not counted; bare browse → not counted; crawler → not counted; rate-limited → not counted.
- **Scope:** `server/jobExplorerRoutes.ts` + its test + packet/row docs; no runtime product change beyond the admin funnel counter.

## Acceptance

- A first-page `/api/jobs/results?employmentType=<value>` search counts once as `search_executed` with the closed source/device labels; continuation pages, modifier-only requests, bare browse, `explore=1`, crawlers and rate-limited requests still do not count; the red-first test and the existing route/counter tests pass; required CI on the exact head is green (D-082).
- No change to the schema, API, UI, copy, other counters, migration, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `e5dbbc781`: `server/jobExplorerRoutes.ts:30-37,80-81`; `server/jobExplorerRoutes.test.ts:1620-1670`; `server/jobExplorerSearchCounter.test.ts`; `shared/jobsResults.ts:125,929,984-989`; `client/src/pages/jobs/JobsResultsFilters.tsx:107,239,256`; `client/src/pages/jobs/jobsResultsClient.ts:27-34`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:35,61-72`; `shared/activationFunnel.ts`.
- D-054, D-1393, D-1365, D-1482, D-1561, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-funnel-employment-type-search: done — de8481c24 — DeepSeek V4.1 Flash 1214 · aa66 — 2026-12-28 — branch agent/queue/admin-funnel-employment-type-search; added `employmentType` to `SEARCH_START_FILTERS` (`server/jobExplorerRoutes.ts:31`) so a first-page `/api/jobs/results?employmentType=<value>` search counts once as `search_executed` with the closed source/device labels, keeping the offset/explore/q/modifier/bot/rate-limit rules unchanged; red-first tests in `server/jobExplorerRoutes.test.ts` (Employment-type-only first page counts once; `offset=50` continuation does not; modifier-only `sort`/`locDefault`/`exact` does not); `server/jobExplorerRoutes.test.ts` + `server/jobExplorerSearchCounter.test.ts` 173/173 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; exact-head CI pending.
