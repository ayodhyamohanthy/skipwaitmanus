# REFER-colleague-invite-count-family: the colleague-invite waiting count drops waiting requests on a listed company's other domains

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20000000000000000000000.md) · `agent/queue/refer-colleague-invite-count-family` · no dependencies. Implementation needs a separate assignment.

**Human:** a verified employee at a multi-domain listed company opens `/referrer-home` to decide whether to bring a colleague. The "Bring a colleague at <Company>" card reads `GET /api/referrer/colleague-invite`; its waiting count is built by `countColleagueWaitingRequests` with `eq(jobs.company, viewerWorkEmailDomain)` — one exact domain — while the inbox waiting-pool count (`countWaitingPoolRequestsForReferrer`) and the admin corridor lists group the listed company's whole registered domain family (D-828). Waiting referral requests listed under another listed domain of the same company are invisible to the card: the employee sees 0 (the card hides the waiting line) or an undercount, while the inbox count and flow-health panel include them.

## Evidence (31 Dec 2026; origin/main `c622c205af`; code and tests read)

- **The colleague invite count uses one exact domain.** `server/colleagueInviteRoutes.ts:27` `countColleagueWaitingRequests(userId, companyDomain, databaseOverride?)` joins `referralRequests` → `jobs` (`:33`) and filters `eq(jobs.company, companyDomain)` (`:39`) beside the real-waiter scope (both block directions `:36-37,:45`, viewer/admin/suspended user `:41`, canonical person `:42,:44`, fixed sandbox seeker `:43`). The route reads `companyDomain = companyDomainSchema.parse(access.workEmailDomain)` (`:71`) and calls `loadCount(identity.account.id, companyDomain)` (`:72`); `getVerifiedWorkEmailAccess` returns `profile.workEmailDomain` (`server/db.ts:1982-1988`), which enrollment stores as the verified work email's exact lower-cased domain (`server/db.ts:2518`, `:2537`). It is never mapped to the company's primary domain.
- **The sibling waiting-pool count uses the whole listed family.** `server/db.ts:3922-3955` `countWaitingPoolRequestsForReferrer` resolves `resolveListedCompanyDomainFamily(db, profile.workEmailDomain)` (`:3928`) and counts `inArray(jobs.company, domains)` (`:3941`), with its own comment "Same real-waiter scope as the colleague invite count" (`:3929-3931`). `resolveListedCompanyDomainFamily` (`server/companyDomainRouting.ts:8-25`) returns the listed company's exact registered domains (`companyDomains` rows for the same `companyId`, primary first) and a singleton for an unlisted domain.
- **The admin supply lists already group the family (D-828).** `server/flowBaseline.ts:89-93` "D-828: a listed company's exact registered domains count as one company keyed by its primary domain"; `companyKey` (`:93`) is applied to waiting demand (`:108`) and verified coverage (`:125`). Row `1249-ADMIN-supply-domain-family` (D-828, done) grouped the corridor lists; row `1365-REFER-coverage-invite-domain-family` (done) fixed the same family rule on the coverage-invite landing (its title cites a `neutrinos.com` invitation with a `goneutrinos.com` work email).
- **What the undercount does to the card.** `client/src/components/referrer-home/ColleagueInviteCard.tsx:70-71` prints the count only when `waitingCount > 0`, otherwise the fallback "Share the review load with colleagues who choose to help." A verified employee on one listed domain of a multi-domain company whose waiting requests are listed under another listed domain sees 0 and never the waiting-demand line; a smaller count understates demand while the inbox waiting-pool count and the flow-health panel include the same requests.
- **Tests today.** `server/colleagueInviteRoutes.test.ts:17-26` seeds `users`, `canonicalPeople`, `jobs` (`lumen.example`, `other.example`), `referralRequests` and blocks but no `companyDomains` or `companies` rows; `:102` pins `waitingCount: 2` at `lumen.example`; `:114` pins `countColleagueWaitingRequests(7, "absent.example", data.db)` 0. No test exercises a multi-domain listed company.
- **Not covered** (31 Dec 2026, origin/main `c622c205af`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): `REFER-waiting-count-scope` (row `600000000`, D-600000000, done) changed only `countWaitingPoolRequestsForReferrer`'s real-waiter exclusions; `REFER-coverage-invite-domain-family` (row `1365`, done) changed the coverage-invite landing; `ADMIN-supply-domain-family` (row `1249`, D-828, done) changed the admin corridor lists; no row, decision or open PR names `countColleagueWaitingRequests` or `server/colleagueInviteRoutes.ts`. Open PR #7611 (`AGENT-ACT-referrer-colleague-invite`) wraps the same GET read for the agent surface and does not touch `server/colleagueInviteRoutes.ts`.

## What to build (`owns`)

`server/colleagueInviteRoutes.ts`, `server/colleagueInviteRoutes.test.ts`, this packet and its row file.

- **`server/colleagueInviteRoutes.ts`** — in `countColleagueWaitingRequests`, resolve the listed company domain family with `resolveListedCompanyDomainFamily(database, companyDomain)` (import from `./companyDomainRouting`, the same helper `server/db.ts:3928` uses) and replace `eq(jobs.company, companyDomain)` at `:39` with `inArray(jobs.company, domains)`. Keep the viewer/canonical/admin/suspended/sandbox/block exclusions, the pending + `waitingForCoverage` + `isNull(referrerId)` scope, the `colleagueInviteResponseSchema` `{ companyDomain, waitingCount }` response (the viewer's own verified domain stays `companyDomain`), the 401/403/404/503 paths and the fail-closed error behaviour unchanged; an unlisted domain resolves to a singleton `[domain]` and behaves exactly as today.
- **`server/colleagueInviteRoutes.test.ts`** — red-first pins: seed listed `companies` and `companyDomains` (primary + sibling) for a multi-domain company with pending waiting requests on both domains; assert `countColleagueWaitingRequests` for a viewer whose work domain is the primary counts both domains' waiting requests and one whose work domain is the sibling also counts both; assert the existing real-waiter exclusions (viewer, canonical person, admin, suspended, sandbox seeker, blocks) and the other company's isolation stay green; assert an unlisted domain matches only its exact domain.

**Not in scope:** `countWaitingPoolRequestsForReferrer`, `resolveListedCompanyDomainFamily`, the colleague invite URL/response shape, the card, `/api/agent/v1/referrer/colleague-invite` (PR #7611), flow-health, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new pins fail before the change: the fixture's `lumen.example` viewer does not count a pending waiting request whose `jobs.company` is the sibling listed domain, and the sibling-domain viewer sees 0 instead of the family total; the fix passes them. The existing count, isolation, real-waiter exclusion and 401/403/404/503 tests stay green.

## 10/10 precheck (D-437)

- **Any referrer, desk and phone:** the card's waiting count at their company includes waiting requests on the company's other listed domains, matching the inbox waiting-pool count and the admin supply panel.
- **Truth (D-153):** the "N referral requests are waiting at <Company>" line states the real count for the listed company, not one domain's slice; the card's zero fallback shows only when the company really has none.
- **Privacy:** the response shape is unchanged (`companyDomain` + `waitingCount`, no person, request or email); the existing real-waiter exclusions remain.
- **No new cost or risk:** one resolver read on the same database plus an `inArray` predicate; no schema, migration, switch, dependency or capture change.

## Acceptance

- Red-first pins fail before and pass after in `server/colleagueInviteRoutes.test.ts`; focused suite green; `pnpm check` and required CI on the exact head pass (D-082).
- A viewer on one listed domain of a multi-domain company counts waiting requests on every listed domain of that company, with the same real-waiter exclusions; an unlisted domain and another company are unchanged; the route response shape and card copy are unchanged.
- No change to any other count, service, admin panel, agent route, schema, migration, switch, environment key, dependency, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `c622c205af`: `server/colleagueInviteRoutes.ts:27-49,71-72`; `server/db.ts:1982-1988,2518,2537,3922-3955`; `server/companyDomainRouting.ts:8-25`; `server/flowBaseline.ts:89-93,108,125`; `client/src/components/referrer-home/ColleagueInviteCard.tsx:70-71`; `shared/colleagueInvite.ts:9-19`; `server/colleagueInviteRoutes.test.ts:17-26,102,114`.
- Rows: `1249-ADMIN-supply-domain-family` (D-828, done); `1365-REFER-coverage-invite-domain-family` (done); `600000000-REFER-waiting-count-scope` (D-600000000, done).
- Decisions: D-20000000000000000000000, D-064, D-828, D-600000000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-colleague-invite-count-family: done — DeepSeek-V4.1-Flash · 97b1 — 2026-12-31 — branch agent/queue/refer-colleague-invite-count-family — red-first 4 failed before the fix (primary and sibling viewers counted 1 instead of 2, family exclusion and route family-count pins), unlisted-suffix and isolation pins green; after: colleagueInviteRoutes.test.ts 16/16; `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with origin/main `03f69e6dbb`; required CI on PR pending.
