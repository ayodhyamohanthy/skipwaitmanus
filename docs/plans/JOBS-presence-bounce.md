# JOBS-presence-bounce: the `/jobs` verified-referrer presence counts a bounced work email as a current referrer

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-7310000000000.md) · `agent/queue/jobs-presence-bounce` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker on `/jobs` ticks "Has a verified referrer" or reads a job card's "Referrers here" line and sees a company counted as having a verified referrer when its only referrer's work email has hard-bounced. Routing, candidate search, the digest and the same company's `/explore` page all refuse that bounced person under D-494/D-840, so the two public search surfaces disagree about the same company.

## Evidence (31 Dec 2026; origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`; code read)

- **The live freshness rule.** `shared/reverify.ts:4,35-53` (`REVERIFY_DAYS = 30`, `isReferrerWorkEmailFresh`, `isReferrerReverifyCurrent`); production sets `"REVERIFY_ENFORCE": "true"` (`wrangler.jsonc:145`, forwarded by `src/worker.ts:44`, pinned in `server/configContract.test.ts:582-583`).
- **Routing and the `/explore` directory apply it.** `server/referrerAvailability.ts:81-86` `isOpenReferrer`; `server/companyDirectory.ts:40-44` `isJoinedReferrer` calls `isReferrerReverifyCurrent(candidate.workEmailVerifiedAt, nowMs, candidate.workEmailBouncedAt)` at `:42`, and `computePresentCompanyIds` (`:46-55`) calls it at `:52`. Their candidate rows come from `drizzleCompanySource.loadReferrerCandidates` (`server/companyDirectorySource.ts:55-58`), which selects `workEmailBouncedAt` at `:57`; `/explore` (`server/search.ts:1586-1587`), similar companies (`server/similarCompanies.ts:229,235`) and the seeker radar (`server/seekerRadarRoutes.ts:166-167`) all use that source.
- **The `/jobs` store builds its own candidates and drops the bounce.** `server/jobExplorerStore.ts:1533-1550` `presentIdsFor` selects `userId`, `accountType`, `workEmailDomain`, `workEmailVerifiedAt` (`:1543`), `paused`, `referralCapacity` (`:1544`), `userSuspended`, `personSuspended` (`:1545`) and no `workEmailBouncedAt`; its `.where` (`:1548`) requires `accountType = "referrer"` and `workEmailVerifiedAt IS NOT NULL`; `:1549` calls `computePresentCompanyIds(domains, candidates)`. With the column absent, `candidate.workEmailBouncedAt` is `undefined` and `isReferrerReverifyCurrent` never sees the bounce.
- **Where the verdict reaches a seeker.** `GET /api/jobs/results` (`server/jobExplorerRoutes.ts:23`): `referrer=verified` filter (`server/jobExplorerStore.ts:306`), summary `referrer_count` (`:329`), facet `referrer`/`verified` (`:369`; combined path `:427,463`), results `referrerPresence` (`:1020`). `GET /api/jobs/:id` (`server/jobExplorerRoutes.ts:24`): `:1497-1498`. Both snapshot reads (`presentCompanyIds`, `presentCompanyIdsAll`, `:1553-1554`, called at `:906`) are `presentIdsFor`. Client: checkbox "Has a verified referrer" with `count={facets?.referrer?.verified}` (`client/src/pages/jobs/JobsResultsFilters.tsx:277`); per-job "Referrers here" versus "Request now · goes to `<Company>` employees as they join" (`shared/referrerPresenceCopy.ts:11-13`, used at `client/src/pages/jobs/JobsResultsDetail.tsx:54-55` and `client/src/pages/explore/SearchJobList.tsx:28`).
- **The bounced row is admitted.** `server/db.ts:2533-2542` `recordWorkEmailBouncedByEmail` sets only `profiles.workEmailBouncedAt`; `workEmailVerifiedAt` stays non-null, so the row passes the candidate `.where`.
- **Tests today.** `server/jobExplorerStore.test.ts:167-172` stubs `presentCompanyIds` / `presentCompanyIdsAll`; the production path is exercised once for round trips (`:1044-1072`) with `select: () => ({ from: async () => [] })` and never with a bounced candidate; no test names `workEmailBouncedAt` or a bounced referrer.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/`, `docs/DECISIONS.md` table rows and every open pull request's changed files checked): no row, packet or decision names the bounce for `jobExplorerStore.ts` presence. D-840 (`COMPANY-presence-freshness`) fixed `isJoinedReferrer` and the public presence readers in `companyDirectory.ts` / `companySeoDirectory.ts` and did not include this hand-rolled candidate query; D-173000000, D-90000000, D-2340000000 and D-6000000000 are the referrer-search, digest, weekly-note and OPEN readers; no open pull request touches `server/jobExplorerStore.ts`.

## What to build (`owns`)

`server/jobExplorerStore.ts`, `server/jobExplorerStore.test.ts`, this packet and its row file.

- **`server/jobExplorerStore.ts`** — add `workEmailBouncedAt: profiles.workEmailBouncedAt` to the candidate select in `presentIdsFor` (`:1542-1546`) so `computePresentCompanyIds` receives the bounce and `isJoinedReferrer` → `isReferrerReverifyCurrent` refuses a bounced work email exactly as routing and the directory source already do. Keep the same candidate predicate (account type, non-null `workEmailVerifiedAt`, domain match, joins), the same repeatable-read snapshot and round trips, and `computePresentCompanyIds`, `isJoinedReferrer`, `shared/reverify.ts`, every aggregate, filter, facet, response shape and client string unchanged.
- **`server/jobExplorerStore.test.ts`** — red-first tests with `REVERIFY_ENFORCE=true` through the file's existing mocked `getDb` pattern (`vi.mock("./db")`, `:17-21`): mock the read-only snapshot's `select` chain to project one referrer candidate row to the queried selection only (as MySQL returns only the selected columns), and prove (a) a bounced referrer with a recent `workEmailVerifiedAt` yields `referrerPresence: "none"`, no `referrer`/`verified` facet count and no match under `referrer: "verified"`; (b) a fresh non-bounced referrer on the same query yields `"present"` and counts; (c) the existing stale (>30 days) case stays refused. The bounced case fails on main before the select gains the column and passes after.
- **This packet** and its row file.

**Not in scope:** `computePresentCompanyIds`, `isJoinedReferrer`, `computeOpenCompanyIds`, `isOpenReferrer`, `shared/reverify.ts`, `server/companyDirectorySource.ts`, the `/explore` search, company pages, similar companies, the seeker radar, `server/jobExplorerRoutes.ts`, the facet or filter definitions, response shapes, client copy or components, `server/db.ts`, the bounce handler, `server/referrerSearch.ts`, the Open-to-referrals flow, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy text, legal text or ranking order.

## Red-first test (fails before the change)

A new case in `server/jobExplorerStore.test.ts` (mocked `getDb`, `REVERIFY_ENFORCE=true`, one referrer candidate with a recent `workEmailVerifiedAt` and `workEmailBouncedAt` set, projected to the selection the query actually asks for) fails on main `de5b957a8e` — the bounced candidate is admitted, so the company reads `"present"` and counts in `referrer.verified` — and passes after the select gains `workEmailBouncedAt`. The fresh non-bounced and the >30-day stale cases stay green.

## 10/10 precheck (D-437)

- **Any seeker on `/jobs`:** the "Has a verified referrer" facet, filter and per-job presence ignore a bounced work email exactly as `/explore` and routing already do; a fresh referrer is unchanged; a stale referrer stays refused.
- **Truth (D-153, D-176):** the page no longer says "Referrers here" for a company whose only referrer cannot receive a request, and the two public search surfaces agree about the same company.
- **Privacy:** the read adds one column from a profile row the query already reads; no new response field, no id or name leaves the server.
- **No new cost or risk:** no table, route, switch or dependency; the same single query keeps the same round trips (JOBS-results-round-trips).

## Acceptance

- Red-first pins fail before and pass after; `server/jobExplorerStore.test.ts` is green and `pnpm check` and required CI on the exact head pass (D-082).
- A bounced referrer with a recent `workEmailVerifiedAt` is not "present" on `/api/jobs/results` or `/api/jobs/:id`, not counted in `referrer.verified` and not matched by `referrer=verified`; a fresh referrer is unchanged; a stale (>30 days) referrer stays refused.
- No change to `computePresentCompanyIds`, `isJoinedReferrer`, `isOpenReferrer`, `shared/reverify.ts`, `server/companyDirectorySource.ts`, `server/jobExplorerRoutes.ts`, filters, facets, response shapes, client copy, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`: `server/jobExplorerStore.ts:1533-1550,1541-1549,306,329,369,427,463,906,1020,1497-1498,1553-1554`; `server/jobExplorerRoutes.ts:23-24`; `server/companyDirectory.ts:40-55`; `server/companyDirectorySource.ts:55-58`; `server/referrerAvailability.ts:81-86`; `shared/reverify.ts:4,35-53`; `wrangler.jsonc:145`; `src/worker.ts:44`; `server/configContract.test.ts:582-583`; `server/db.ts:2533-2542`; `server/search.ts:1586-1587`; `server/similarCompanies.ts:229,235`; `server/seekerRadarRoutes.ts:166-167`; `shared/referrerPresenceCopy.ts:11-13`; `client/src/pages/jobs/JobsResultsFilters.tsx:277`; `client/src/pages/jobs/JobsResultsDetail.tsx:54-55`; `client/src/pages/explore/SearchJobList.tsx:28`; `server/jobExplorerStore.test.ts:17-21,167-172,1044-1072`.
- D-7310000000000, D-494, D-724, D-840, D-360, D-363, D-439, D-176, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOBS-presence-bounce: todo — registered by CEO review (D-085, D-515 stand-in — the seeker journey: search, request, pay), 31 Dec 2026, origin/main `de5b957a8e780e4c6b82a9af500854f21af18066`.
