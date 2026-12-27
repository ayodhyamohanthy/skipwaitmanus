# PERF-explore-one-search: a page that looks ready keeps working — /explore fires two searches for one query, and /plans can wedge the next navigate

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P2.** [D-1232](../decisions/D-1232.md) · `agent/queue/perf-explore-one-search` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker searches a company on `/explore` and the page looks finished, then it searches the same query again and keeps fetching seconds later; on `/plans` a person who taps a link three seconds after landing can get a frozen screen. Both are pages that report ready while they are still doing work.

## Evidence (23-24 Dec 2026)

Issue [#4999](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4999) (23 Dec 2026, build `bf8938515d6e3e9fba3e2aa9cbfe19fc37d8668a`):

- **`/plans` main-thread wedge.** Loaded `/plans` at 390, signed out; it rendered and was readable ("₹0 / month · verified card required"). Three to four seconds after load, a normal navigation to `/reviewer-sign-in` never completed: it hung past 100 seconds and the browser reported `context deadline exceeded; tab 1 is busy running the page's own JavaScript`. The identical sign-in on a fresh lease a minute later completed in 27 seconds. Two occurrences in the session, one with data.
- **`/explore` one query, two searches.** On `/explore?q=wipro` (build `597bd396`, 390, fresh profile): FCP 0.68s, company row on screen at 2.30s; `/api/search?q=wipro&typos=1` returned at 1.35s and `/api/search?q=wipro&loc=India&locationDetails=1&locDefault=1&typos=1` returned at 4.22s — the same query searched twice; `/api/companies` at 2.10s; network busy until 12.35s.

Re-measured live 24 Dec 2026 on web/API `7cd82f1f6`, `/explore?q=wipro` at 390x844, fresh profile, Playwright network log:

- `/api/search?q=wipro&locationDetails=1&typos=1` at 2.63s, then `/api/search?q=wipro&loc=India&locationDetails=1&locDefault=1&typos=1` at 3.36s — the same query searched twice.
- `/api/companies` twice at 2.63s.
- The `/plans` wedge did not reproduce in one fresh attempt on 24 Dec (a navigation 3.5s after `/plans` load completed in 816 ms); it stays in the row as the unproven leg.

Code read main `a9eeb0544`:

- `client/src/pages/Explore.tsx:170` — `const preferredLocation = useDefaultedPreferredLocation();` and `:211` — `useUniversalSearch(query, typeahead, preferredLocation, { exactQuery: exactFor }, locationSource === "network")`. The hook returns the saved location, which starts empty and is filled from the visitor's country with source `network` when the lookup answers (`client/src/lib/useLocationDefault.ts:41-42,49`), so the first search fires with no location and the second when the country lands.
- `client/src/pages/jobs/JobsResultsPage.tsx:167,208` — `/jobs` already waits for the default (`awaitingDefault = defaultApplies && (settling || Boolean(preferred))`, `enabled: !nav.error && online && !awaitingDefault`); `/explore` does not.
- `client/src/lib/companyDirectory.ts:33,51` — `fetchCompanyDirectory` / `useCompanyDirectory`; called by `client/src/pages/Explore.tsx:113` and `client/src/pages/Ask.tsx:72` (the lazy Ask drawer mounted on `/explore`).
- `client/src/App.tsx:349` — `/plans` renders `PlansV2Connected` (`PLAN_FAMILY_V2_CLIENT` default true, `client/src/lib/planFamilyFlag.ts:11`).

No row or open PR covers it (board and open PRs checked 24 Dec 2026). `PERF-explore-company-logos` (D-1220) names the `/explore` double search as out of scope; `PERF-jobs-lighthouse` (PR #5436) covers `/jobs` (#5051), not `/explore`.

## What to build (`owns`)

- **`client/src/pages/Explore.tsx`**, **`client/src/pages/explore/universalSearch.ts`**, **`client/src/lib/useLocationDefault.ts`**: on `/explore`, wait for the default-location lookup to settle (bounded by `LOCATION_DEFAULT_TIMEOUT_MS` 2500 ms) before firing the first `/api/search`, the way `/jobs` does with `awaitingDefault`, so one query sends one search. A saved location or a typed place still wins; the first list is never worldwide-then-jumping; the box and the URL stay in step.
- **`client/src/lib/companyDirectory.ts`**, **`client/src/pages/Ask.tsx`**: stop the duplicate `/api/companies` read on `/explore` — one directory read per page load, shared by the page and the lazy Ask drawer (the query cache key already exists; find why two requests leave the browser and fix it at the source).
- **`client/src/pages/PlansV2Connected.tsx`**, **`client/src/pages/PlansV2.tsx`**: reproduce the `/plans` main-thread wedge with a profile first (two occurrences, one with data: a navigation 3-4s after `/plans` load hung past 100s). If it reproduces, fix the cause; if it cannot be reproduced, record the attempt and the profile in this packet and keep the `/explore` fix.
- **`client/src/pages/explore.test.tsx`**, **`client/src/pages/explore/universalSearch.test.tsx`** (red first): one `/api/search` call for one query on `/explore` while the default location settles; one `/api/companies` call; the existing explore tests pass.
- **This packet**, **`docs/plans/tasks/1461-PERF-explore-one-search.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the `/explore` company logos (#4992, `PERF-explore-company-logos`), the `/jobs` list and its Lighthouse score (#5051, `PERF-jobs-lighthouse`), the landing, any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** one query on `/explore` sends one search and one directory read; the first result is the right place's result, not a worldwide list that jumps; `/plans` never freezes the next navigation.
- **Truth (D-153):** the default location is still named under the box and still only ranks (D-514/D-1122); a saved or typed place still wins; no result is hidden.
- **Privacy and reliability:** no new request, storage, cookie or third party; the default lookup stays bounded by its 2.5s timeout.
- **Failures stay honest:** a failed or slow default lookup still settles as "no default" (jobs everywhere), never an error or a hung page.

## Acceptance

- Red-first `client/src/pages/explore.test.tsx` and `client/src/pages/explore/universalSearch.test.tsx` fail before the change and pass after; affected explore, directory and plans suites pass.
- Local built server + browser at 390, fresh profile, `/explore?q=wipro`: one `/api/search` request for the query and one `/api/companies` request; the result is the same list as today; record the before/after network log.
- Lighthouse mobile on `/explore` before and after with the same instrument (simulated 4G, 4x CPU, cache-busted, three runs, worst of three) and both numbers recorded; the `/plans` wedge either reproduces with a profile and is fixed, or the attempt and profile are recorded in this packet.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#4999](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/4999) (23 Dec 2026, build `bf8938515d6e3e9fba3e2aa9cbfe19fc37d8668a`); live re-measure 24 Dec 2026 on web/API `7cd82f1f6`.
- `client/src/pages/Explore.tsx:113,170,211`; `client/src/lib/useLocationDefault.ts:41-42,49`; `client/src/pages/jobs/JobsResultsPage.tsx:167,208`; `client/src/lib/companyDirectory.ts:33,51`; `client/src/pages/Ask.tsx:72`; `client/src/App.tsx:349`; `client/src/lib/planFamilyFlag.ts:11`.
- D-1232, D-437, D-153, D-434, D-200, D-085.

## Status

- PERF-explore-one-search: in progress — Buffy · 3127 — 2026-12-25 — branch agent/queue/perf-explore-one-search
- PERF-explore-one-search: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — branch `agent/queue/perf-explore-one-search`; the red CI on `63962ce95` was the old-main e2e testkit (`e2e/catalog-sync-scale.e2e.ts`, `e2e/job-catalog-sync.e2e.ts`), fixed on main by #5630 (`a0e7e0642`) and #5634 (`1df70b249`); merged current main into the branch and re-running the gate.

  25 Dec 2026: `/explore` now waits for the default-location lookup to settle (bounded by `LOCATION_DEFAULT_TIMEOUT_MS` 2500 ms) before its first search: `Explore.tsx` reads `{ location, settling }` from `useDefaultedPreferredLocationState()` and `useUniversalSearch` holds the query while `awaitingDefault`, reporting `loading` until the lookup settles. One query then sends one `/api/search` with the settled place; a saved place, a shared `?location=` link or a typed place wins and skips the wait. `fetchCompanyDirectory` now shares one directory read in flight per query client (and one direct read), so the early prefetched answer is not taken once and re-fetched by a second caller; the cache clears when the read settles so a retry or invalidation still asks again.

  Red-first: the three new tests failed before the change (two `/api/search` calls with a 400 ms default lookup; two `/api/companies` reads; a search sent while awaiting default) and pass after; `explore.test.tsx` + `universalSearch.test.tsx` 215/215 passed. `tsc --noEmit` clean, `vite build` passed, design-token audit, migration lint and deploy-trigger check exit 0.

  Live before (25 Dec 2026, 390x844 fresh context, `/explore?q=wipro`): `/api/companies` ×1, `/api/locations/default` ×1, `/api/search?q=wipro&locationDetails=1&typos=1` aborted, then `/api/search?q=wipro&loc=United+States&locationDetails=1&locDefault=1&typos=1` → 2 search requests for one query.

  `/plans` wedge attempt (25 Dec 2026, live `/plans` signed out at 390x844): tab in this browser (307 ms), then two fresh mobile contexts (295 ms, 203 ms), each navigating to `/reviewer-sign-in` 3.5 s after `/plans` `domcontentloaded`; all three completed and the page titled "Reviewer sign in — skipwait.me". Not reproduced; left as the unproven leg per D-1232.

  Not run here: local built server + browser before/after log and Lighthouse mobile before/after — this VM has no MySQL/Docker, so the local built server cannot answer the API; the live after-deploy network log is recorded in the landing report.
- PERF-explore-one-search: done — 84f2d68a0 — verified 2026-12-25 (verification re-sync, D-942) by new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 1de1 — [PR #5572](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5572) (head `d3aeef15e`, merged 2026-12-25T15:00:02Z) merged as `84f2d68a0`, an ancestor of `origin/main`; it changed `client/src/lib/companyDirectory.ts`, `client/src/pages/Explore.tsx`, `client/src/pages/explore/universalSearch.ts`, their two test files and this packet. PR head checks all green: typecheck, unit + component + route tests, unit shards 1-3, production build, e2e journeys shards 1-4, CodeQL. Landed report `925c0da0d` records focused explore 215/215, check/token-audit/migrations/deploy-triggers/build passing, full vitest 32983 passed / 5 known flakes, and the `/plans` wedge not reproduced (three attempts recorded above). This re-sync changes only the row status in `docs/plans/assignments.json` and this Status line; no runtime, schema, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
