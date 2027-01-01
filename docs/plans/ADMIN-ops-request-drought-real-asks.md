# ADMIN-ops-request-drought-real-asks: the daily ops request count and drought alert miss the real-ask scope

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-60000000.md) · `agent/queue/admin-ops-request-drought-real-asks` · no dependencies. Implementation needs a separate assignment.

**Human:** the founder's daily ops email raises `request_drought` only when no request arrived in the last 24 hours while the weekly average was at least 3 a day. Its one request read excludes only the fixed sandbox seeker, so an operator-domain ask (the `skipwait.me` launch company, `reviewer.skipwait.me`, the admin mailbox domain), an admin account's ask or a suspended person's ask counts as demand — one within 24 hours silences the alert entirely, and a few inside the week raise the printed `last7Days` / `dailyAverage`. Every other demand number (flow-health funnel, activation funnel, D-018 baseline, coverage gaps) already excludes these under D-807/D-086/D-704/D-593/D-710.

## Evidence (31 Dec 2026; origin/main `edf547f2290e97a2d7e3dfb93fa436436b7ee13d`; live API `31cfc0fdb04584a6916d1ea026e4f9116c44f6ad`; code read)

- **The one request read.** `server/dailyOpsCheck.ts:63-84` `readRequests()` reads the database clock (`:66-70`) then runs one aggregate (`:74-82`): `SELECT COUNT(CASE WHEN createdAt >= dayAgo THEN 1 END) AS last24Hours, COUNT(*) AS last7Days FROM referralRequests WHERE createdAt >= weekAgo AND createdAt <= databaseNow AND jobSeekerId NOT IN (SELECT id FROM users WHERE email = SANDBOX_SEEKER_EMAIL)`. The only exclusion is the fixed sandbox seeker (`shared/sandboxRequests.ts:15` `seeker@reviewer.skipwait.me`, imported at `:5`). No join to `jobs` (`jobs.company` is the request's company) and no join to `users`/`canonicalPeople` for role or suspension.
- **The drought alert reads those numbers directly.** `:151` calls `deps.requests()`; `:155-156` raises the finding only when `requests.last24Hours === 0 && requests.last7Days / 7 >= REQUEST_DROUGHT_AVERAGE` (`:19`, `3`) and prints `request_drought {"last24Hours":…,"last7Days":…,"dailyAverage":…}` in the daily owner email (`:151-167`). One operational/admin/suspended request in the last day sets `last24Hours = 1` and the alert never fires; excluded requests inside the week inflate the printed average.
- **The real-ask scope everywhere else.** `server/flowHealthFunnel.ts:76-77` (D-807) builds `realRequests` as `!operator.has(companyDomain) && isDemandEligibleSeeker(request)`. `shared/activationFunnel.ts:282-284` filters the activation cohort by sandbox, operator domain and `isDemandEligibleSeeker(row)`. `server/flowBaseline.ts` (`buildFlowBaseline`, `isRealAsk`) excludes operator domains (including the company-key alias), admin accounts and suspended users/people. `shared/flowBaseline.ts:294-317` `listCoverageGaps` applies the same rule to the waiting-demand table. `shared/companyDemand.ts:85-89` `isDemandEligibleSeeker` is the shared predicate ("an admin account or a suspended person is never live demand on any surface"). `server/flowBaseline.ts:33-38` `operatorDomains()` is the one operator list: the launch `skipwait` seed's domains (`skipwait.me`), `SANDBOX_DOMAIN` (`reviewer.skipwait.me`) and the admin mailbox domain (`SKIPWAIT_ADMIN_EMAIL`).
- **Tests today.** `server/dailyOpsCheck.test.ts:67-85` fakes `db.execute`: for the request aggregate it filters the in-memory rows by the `createdAt` window only and never evaluates a WHERE clause; `:221-234` and `:236-241` drive the drought alert with `newAsk()` requests at `acme.com` from `seeker@example.com`; `:243-254` asserts only the SQL shape and the four parameters `[dayAgo, weekAgo, databaseNow, "seeker@reviewer.skipwait.me"]`. No test creates an operator-domain, admin-account or suspended-seeker request.
- **Not covered** (31 Dec 2026, origin/main `edf547f2290e97a2d7e3dfb93fa436436b7ee13d`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): no row, packet or decision names the daily ops check's request count, `readRequests` or the drought cohort. `QA-sandbox-requests`, `ADMIN-email-switch`, `ADMIN-supply-reading-email` and `REL-ops-invariants` touch `server/dailyOpsCheck.ts` for other checks. `JOBS-coverage-report` (todo, `needsAccess: admin-session`, owns `server/dailyOpsCheck.ts`) is about weekly job coverage, not request counts. No open pull request touches `server/dailyOpsCheck.ts` or its test (#3588 and #625 touch `server/dailyMoneyCheck.ts` only).

## What to build (`owns`)

`server/dailyOpsCheck.ts`, `server/dailyOpsCheck.test.ts`, this packet and its row file.

- **`server/dailyOpsCheck.ts` `readRequests()`** — apply the same real-ask scope as the flow-health funnel, activation funnel and D-018 baseline: exclude requests at an operator domain (`operatorDomains()` compared lowercased and exact against the request's `jobs.company`), requests whose seeker role is `admin`, and requests whose seeker is suspended or whose canonical person is suspended — in addition to the existing sandbox seeker exclusion. Keep the one aggregate query, the one snapshot on the database clock, the `{ last24Hours, last7Days }` shape, `REQUEST_DROUGHT_AVERAGE` and the `request_drought` finding text unchanged.
- **`server/dailyOpsCheck.test.ts`** — make the fixture's request-aggregate fake evaluate the new exclusions (or assert the compiled SQL and its parameters) and add red-first pins: a request at `skipwait.me`, a request by an `admin` user, a request by a suspended user and a request by a suspended canonical person each count in neither `last24Hours` nor `last7Days`; 21 market requests over the week with one admin request in the last hour still raise `request_drought` with `last24Hours: 0` and the market-only count; 21 market requests with no excluded request behave as today; the existing drought tests (`:221-254`) stay green with the parameter assertion updated.
- **This packet** and its row file.

**Not in scope:** the other daily ops checks (`reviewEmails`, `exhaustedJobs`, `purgeCounts`), the Jobs coverage section, the Monday supply reading, the all-clear wording, the email recipients/subject/body, `server/flowHealthFunnel.ts`, `shared/activationFunnel.ts`, `server/flowBaseline.ts`, `shared/flowBaseline.ts`, `shared/companyDemand.ts`, `operatorDomains()`, the flow-health panel, the drought threshold (`REQUEST_DROUGHT_AVERAGE`), schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `server/dailyOpsCheck.test.ts` fail on main `edf547f229` (an operator-domain, admin-account or suspended-seeker request is counted today: `last24Hours` becomes 1 and the drought alert does not fire; the weekly average rises) and pass after; the existing daily ops tests stay green with the updated parameter assertion.

## 10/10 precheck (D-437)

- **Any reader of the daily ops email:** the drought alert reflects market asks only and agrees with the flow-health funnel, activation funnel and D-018 baseline rules (D-807, D-086, D-710).
- **Truth (D-153):** an excluded request never silences the alert or raises the printed average; counts and the email carry no name, email, address or request text.
- **Privacy:** no new field, address, metadata or person-level output; the query reads role/suspension booleans only to exclude and returns two counts.
- **No new cost or risk:** the existing aggregate query with the shared predicate and operator list; no table, endpoint, switch or dependency.

## Acceptance

- Red-first pins fail before and pass after; `server/dailyOpsCheck.test.ts` and `pnpm check` are green and required CI on the exact head passes (D-082).
- Operator-domain, admin-account and suspended-seeker requests count in neither number; 21 market requests with an excluded request in the last hour still alert `request_drought` with `last24Hours: 0`; the finding text, threshold and the other checks are unchanged.
- No change to the other checks, supply reading, Jobs coverage, email wording or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `edf547f2290e97a2d7e3dfb93fa436436b7ee13d`: `server/dailyOpsCheck.ts:5,19,30,63-84,151,155-156`; `shared/sandboxRequests.ts:15`; `shared/companyDemand.ts:85-89`; `server/flowBaseline.ts:33-38`; `server/flowHealthFunnel.ts:76-77`; `shared/activationFunnel.ts:282-284`; `shared/flowBaseline.ts:294-317`; `server/dailyOpsCheck.test.ts:67-85,221-254`.
- Live 31 Dec 2026: `GET https://skipwait.me/api/health/ready` → `31cfc0fdb04584a6916d1ea026e4f9116c44f6ad`.
- D-60000000, D-807, D-086, D-704, D-593, D-710, D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-ops-request-drought-real-asks: in progress — ZCode · 2cb5 — 2026-12-31 — branch agent/queue/admin-ops-request-drought-real-asks.
- ADMIN-ops-request-drought-real-asks: done — 2901fd5e78 — DeepSeek · 7174 (took over from ZCode · 2cb5) — 2026-12-31 — branch agent/queue/admin-ops-request-drought-real-asks — `server/dailyOpsCheck.ts` `readRequests()` now applies the real-ask scope (D-807/D-086/D-704/D-593/D-710): operator-domain requests (`operatorDomains()` lowercased exact against `jobs.company`), admin-role seekers, suspended users and suspended canonical people are excluded in addition to the sandbox seeker, keeping the one aggregate query, database-clock snapshot, `{ last24Hours, last7Days }` shape, `REQUEST_DROUGHT_AVERAGE` and `request_drought` text unchanged; red-first `server/dailyOpsCheck.test.ts` fails 11 of 39 at `27b1f4887e` on main's implementation and passes 39/39 with `2901fd5e78`, pinning a `skipwait.me` request, an admin mailbox domain request, an admin account, a suspended user and a suspended canonical person, plus the compiled SQL and updated parameters; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green on the branch merged with origin/main `52ace09115`; live email readback pending deploy.
