# P0: search returns 500 and blames the person's connection (D-499)

**Owner relay, Dec 9 2026.** Two Sentry issues from the web app at 15:13:55 UTC, both from `assets/index-jAtnYPnG`:
- [166892020](https://skipwait.sentry.io/issues/166892020/) "API 500: We could not search. Check your connection and try again."
- [166892021](https://skipwait.sentry.io/issues/166892021/) "We could not search. Check your connection and try again."

## What was checked (Claude Code session, Dec 9 2026, about 15:25 UTC)

- **The live site works now.** Eight `GET https://skipwait.me/api/search` calls returned 200 in 0.6 to 3.1 s: company, job title, typo, job link, location, Remote, one letter and Hindi. Health reports API commit `f29770026`, deployed 15:06 UTC, seven minutes before the error.
- **No session can read Sentry** (no API token in the repo or workflows). The server records its own event, `captureServerError(error, { route: "/api/search" })` (`server/searchRoutes.ts:58`). That event holds the real stack and has not been read.
- **Why one failing part fails the whole search.** In `runUniversalSearch` (`server/search.ts:219-297`), only the company directory has its own answer: `CompanyDirectoryUnavailableError` gives 503. Discovery is already wrapped (`discoverSafely`). Everything else throws straight to a 500:
  - the job-link preview (`:231`);
  - the trailing-location split, which loads the bundled gazetteer (`:274`);
  - `rankedSearchJobs` (`:115-120`): two catalog database reads plus `loadJobPlaceResolver()`, the lazy gazetteer index. A cold container's first load, or a dropped Azure MySQL connection, fails here.
  - the strict `searchResponseSchema.parse` at the end (`:286`). One unexpected job row (for example an odd location value) fails the whole response.
- **The screen says something untrue.** `client/src/pages/explore/universalSearch.ts:12` shows "Check your connection" for a server 500 (D-153).
- **One failure produces two Sentry issues:** the "API 500:" wrapper and the plain message.

## Row: `P0-search-500` (Tier 2, top of the queue)

**Owns:**
- `server/search.ts`
- `server/searchRoutes.ts`
- `server/search.test.ts`
- `server/searchRecovery.ts`, `server/searchRecovery.test.ts` (bounded catalog retry, safe row validation and closed-reason reporting)
- `server/jobPlaces.ts`, `server/jobPlaceFilter.ts` (only the error handling of their loaders)
- `server/_core/index.ts`, `server/gazetteer.ts` (only background warm-up and recovery of failed loader caches)
- `server/jobPlaces.loader.test.ts`, `server/gazetteer.loader.test.ts`, `server/searchStartup.test.ts` (warm-up and loader-recovery regressions)
- `client/src/pages/explore/universalSearch.ts`, `client/src/pages/explore/useCompanySearch.ts`
- `client/src/pages/Explore.tsx` and `client/src/pages/explore.test.tsx` (the existing search failure message and its page-level regression)
- `client/src/pages/explore/universalSearch.test.tsx`, `client/src/pages/explore/companySearch.test.tsx` (retry and truthful error-message regressions)
- the client error reporter that sends the "API 500:" wrapper (find it from `readApiJson`)
- `client/src/lib/searchRequest.ts`, `client/src/lib/searchRequest.test.ts` (shared bounded retry and truthful terminal search errors)
- tests beside each
- `design/goal-ui/captures/p0-search-500/**` (only real, inspected before-and-after screenshots at 1280 and 390, copied by the parent)
- this packet and its assignment row in `docs/plans/assignments.json`
- `AGENTS.md`, `docs/BRIEF.md`, `docs/PRD.md`, `docs/DECISIONS.md` (D-499 execution receipt and current recovery boundary only)

The added ownership is limited to warm-up, failed-cache recovery, optional-source validation/retry, existing client error handling, their tests and inspected capture evidence; it does not extend to search, matching or ranking business logic. D-500–D-514 have been read; none changes the D-499 resilience contract. In particular, D-514's country default and nearest-city registration are preserved.

**Continuation read receipt, December 12:** main `cdb128a7c3`, BRIEF, PRD, AGENTS, BUILD_CONTINUITY, COLLABORATION, build/delegation/worker rules, BUGFREE_GATE and D-499–D-514 read. Earlier #2420 merged; retained source `90dce9795` supplies warm-up/cache recovery, while `7307129d2` supplies the optional-source failure regressions. Takeover `5be02d007` and merge `254b9b62d` retain both. Goal: keep the seeker's company/referral path useful when optional job data fails (L1/L6). No policy change; the picker-observed light-7 incident hold allows branch builds but only its registered repair may land. Protected CI, canonical recovery and Sentry observation are distinct proof.

**10/10 precheck (D-437):** At the search moment, a seeker expects a useful fallback when an optional part fails, one retry and truthful server/offline copy, with keyboard and screen-reader access on desktop (1280) and phone (390).

1. **Reproduce first.** In `server/search.test.ts`, make each of these fail one at a time: the catalog read, the gazetteer or place resolver, the job-link preview and one malformed catalog row. Each returns 500 today.
2. **Optional parts degrade, the search still answers.** Companies are the core answer; jobs, location and the job-link preview are extras.
   - A failed catalog read or place resolver gives `catalogState: "unavailable"` (the field exists), and the location result says `unavailable`.
   - A failed preview gives `jobLink: null`.
   - A row that fails its schema is dropped and reported once to Sentry with its id, never the whole response.
   - Each failure is reported with `captureServerError` and a closed reason code, so the next one is readable.
   - The directory failure keeps its 503.
3. **Transient database errors retry once** inside the catalog read (`ECONNRESET`, `PROTOCOL_CONNECTION_LOST`, `ETIMEDOUT`, MySQL 2006/2013) before degrading.
4. **Warm the gazetteer at boot** in the background, so the first search after a deploy does not pay for the load. If the load fails, the search still answers through step 2.
5. **Client:**
   - On a 5xx or a network error, retry once after about 1 s before showing anything.
   - Then say the truth. A server error reads "Search hit a problem on our side. Try again in a moment." "Check your connection" is kept only when the request never reached us (`fetch` threw while `navigator.onLine` is false).
   - Report one Sentry event per failure, not two.
6. **Proof:**
   - The step-1 tests pass.
   - `/api/search` answers 200 with companies while the catalog is forced to fail (unit and route test).
   - Real, inspected before-and-after screenshots of the search failure/degraded results at 1280 and 390. The parent copies only inspected screenshots into the owned capture directory; this evidence remains pending. Any source-injected local failure fixture stays outside the repository; do not fabricate production data.
   - After the release flip, observe 24 hours with no new `/api/search` 500 in Sentry. This observation remains **unverified** until the owner or anyone with Sentry access confirms the two issues above stay quiet. Under D-497, this is post-release monitoring, with no watch wait or landing hold.

No schema, money or sign-in change.

## Owner (optional, one minute)

In Sentry, search the issues for `route:/api/search` around 15:13 UTC on Dec 9. If there is a server issue, paste its title and first stack line to any session. It names the exact failing part.

## Local recovery proof (December 12)

- Before implementation, `server/search.test.ts` reproduced 6 inherited failures (76 passed); the added boundary cases reproduced 22 failures with those same 76 controls passing.
- `pnpm exec vitest run server/search.test.ts server/searchRecovery.test.ts`: 132 passed (98 search + 34 recovery).
- Related website/location/place/title suites: 149 passed across 10 files, including the 9 loader/startup tests; total server verification is 281 tests across 12 files.
- `pnpm check`: exit 0 on the integrated server/client source. A server-only esbuild also passed. The inherited server test's 525 expect-related calls were retained with zero missing assertions.
- Client focused verification: 152 tests pass across the helper/API reporting/universal/company/page suites. The first six-suite run had one inherited assertion expecting the old request count; it now checks two automatic attempts and three after manual retry, and the complete company suite passes 53/53. Other inherited assertions remain intact.
- `pnpm build`, design-token audit, migration lint and deploy-trigger coverage all pass. The build retains existing environment-placeholder, JSON-import-attribute, Zod annotation and chunk-size warnings; no generated artifact is published.
- Browser setup uses the actual page with local forced failures and a dated real-data directory/search response; no production fault was injected. The original misleading server-error text was read at 1280 and 390. Captures were retaken on 2026-12-14 from the real local page at 1280×900 and 390×844 with a browser-side stub returning 500 for search (the error state, after one retry) and with the catalog genuinely unavailable (company matches preserved). All four images were inspected: `design/goal-ui/captures/p0-search-500/search-error-{1280,390}.png` show "Search hit a problem on our side. Try again in a moment." and no connection blame; `catalog-unavailable-{1280,390}.png` show "Job search is briefly unavailable. Company matches still show." with a live company match. The earlier misleading copy was read by the previous session but not recaptured. Required CI, canonical release and Sentry observation stay separate.
- Required CI, canonical release and the post-release Sentry observation remain separate acceptance.

## Status
P0-search-500: in progress — SubQ Savant 1.4 Free · 0cab — 2026-12-14 — takeover of the retained carrier; server recovery `0a808c2a2` and client retry `d5b53de45` preserved; 272 focused tests and `pnpm check` pass on Node 22.24.0; incident #2509 closed 2026-12-13T05:52:15Z and its repair row is done, so the picker-observed landing hold is lifted; four inspected 1280/390 captures saved; protected CI, canonical release and post-release Sentry observation pending.
