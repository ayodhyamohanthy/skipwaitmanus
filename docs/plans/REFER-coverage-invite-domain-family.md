# REFER-coverage-invite-domain-family: a coverage invitation at one listed company domain rejects a colleague who verifies another listed domain of the same company ("neutrinos.com" invited, "goneutrinos.com" verified is marked ineligible)

| Field | Value |
|---|---|
| Task / tier | `REFER-coverage-invite-domain-family` / Tier 2 |
| Lane / branch | `refer-coverage-invite-domain-family` / `agent/queue/refer-coverage-invite-domain-family` |
| Depends on | none (shares `server/db.ts` and `server/supplyReward.ts` with the open rows that touch company domain families; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (fixture on main `cb156940c`, 20 Dec 2026; D-363, D-828, D-043, D-473, D-064, D-055) |
| Checked | main `cb156940c` (20 Dec 2026), D-956 |

## Why

A referral request that waits for coverage writes one `companyCoverageInvitations` row at the request's exact
`jobs.company` domain (`server/db.ts:3208`), and the seeker's invite link carries that code
(`client/src/pages/ReferralRequest.tsx:291` → `/referrer?company=<domain>&source=coverage&invite=<code>`). A
colleague who proves a work email completes the invitation in one of two server paths:
`completeWorkEmailOtpEnrollment` (`server/db.ts:2090`; check at `:2114`) or `fulfillCompanyCoverageInvitation`
(`server/db.ts:5905`; check at `:5912`) for an already-verified email. Both compare the joiner's work-email
domain with `invitation.companyDomain` by exact string equality.

Every other path treats a listed company's registered domains as one company:
`resolveListedCompanyDomainFamily` (`server/companyDomainRouting.ts:8-24`) is used at `server/db.ts:3028` for
request routing, `:3514`/`:3538` for the referrer's waiting pool and inbox, and `:4402` for the enrollment
hand-off; `shared/flowBaseline.ts` `companyDomainFamily` groups the admin baseline and coverage gaps (D-828,
D-363). The D-064 outreach kit states the rule plainly: "A referrer counts for a company when their verified
work email domain is one of that company's listed directory domains (the primary domain or another domain
listed for the company)" (`docs/SUPPLY_SPRINT.md:40`). The coverage invitation is the one join path that still
requires the exact domain.

This is reachable at a D-064 shortlist company: Neutrinos (`go-neutrinos`, corridor shortlist #4,
`docs/SUPPLY_SPRINT.md:47`) has two listed domains, `neutrinos.com` (primary) and `goneutrinos.com`
(`shared/companyDirectorySeed.ts:32`). A request can carry either one: a pasted job link on either listed
domain passes the selected-company check (`server/db.ts:2765-2771`) and keeps that resolved domain (`:2772`);
only the linkless open request takes the primary (`:2747`). A colleague invited for a `neutrinos.com` request
who verifies `@goneutrinos.com` (or the reverse) fails the exact compare.

Fixture on main `cb156940c` (a listed company with `neutrinos.com` primary and `goneutrinos.com` sibling; an
active invitation at `neutrinos.com`; `SUPPLY_REWARD_V2_ENABLED` as on main, `shared/supplyReward.ts:6` true):

| Call | Result | Invitation status |
|---|---|---|
| `fulfillCompanyCoverageInvitation(joiner, { inviteCode, workEmailDomain: "goneutrinos.com" })` | `{"rewarded":false,"reason":"ineligible"}` | `ineligible` |
| `completeWorkEmailOtpEnrollment({ receipt, email: "joiner@goneutrinos.com", userId, inviteCode })` | `{"workEmailDomain":"goneutrinos.com","reward":{"rewarded":false},"replayed":false}` | `active` |
| control: same invitation, `workEmailDomain: "neutrinos.com"` | `{"rewarded":false,"reason":"pending_first_decision"}` (D-473 v2 pending grant) | `completed` |

The invited colleague still verifies and is handed the waiting requests (`server/db.ts:2149` →
`deliverWaitingAsksToReferrer` expands the domain family), but the invitation itself never completes: the
inviter's pending reward is never created, the legacy path marks the invitation `ineligible` (so it can never
complete), the OTP path leaves it `active` forever and reports no reason, and `recordReachInviteArrivalSafely`
never records the arrival (`server/db.ts:2139`, `:5939`). The same exact compare gates the D-473 v2 pending
grant inside `createPendingSupplyRewardTx` (`server/supplyReward.ts:147`).

No open row or pull request covers this: `REFER-coverage-invite-claim` (D-855) is the invite landing copy;
`FLYWHEEL-supply-reward` (D-473) built the pending grant and its duplicate limits; `COMPANY-presence-freshness`
(D-840) is public presence freshness; `ADMIN-baseline-weekly-scope` / `ADMIN-supply-counts` (D-800/D-805) are
admin numbers; none changes the invitation's company match.

## What to build (`owns`)

- **`server/db.ts`**: in `completeWorkEmailOtpEnrollment` (`:2113-2114`) and
  `fulfillCompanyCoverageInvitation` (`:5911-5913`), resolve the invitation's company domain family inside the
  transaction (`resolveListedCompanyDomainFamily(tx as LedgerTx, invitation.companyDomain)`) and compare the
  joiner's normalised work-email domain with `family.domains` instead of exact equality. Keep the active-status
  check, the self-invite check, the legacy `companyCoverageRewards` limits, D-055's no-referrer reward, the
  D-473 v2 pending grant, and today's behaviour for a domain that is not listed for the invitation's company
  (`resolveListedCompanyDomainFamily` returns a singleton for an unlisted domain, and a different company's
  domain stays ineligible / does not complete). Do not change any other path: delivery, routing and presence
  already use the family.
- **`server/supplyReward.ts`**: replace the exact compare at `:147` in `createPendingSupplyRewardTx` with the
  same listed-family check; keep its own-employer, sandbox, duplicate-company and joiner checks, the pending
  grant, the notification and the company key unchanged.
- **Red-first tests**:
  - `server/reachInvites.test.ts`: a listed company with `acme.com` (primary) and `acme.io` (sibling) completes
    an active `acme.com` invitation for a colleague verifying `acme.io` through both
    `fulfillCompanyCoverageInvitation` (legacy switch off: `{ rewarded: true, tokenCount: 1 }`, status
    `completed`, one reach arrival recorded) and `completeWorkEmailOtpEnrollment` (status `completed`, arrival
    recorded; v2 on: `pending_first_decision`, arrival recorded); another company's domain (`other.com`) still
    answers `ineligible` and records no arrival; exact-domain and unmatched-domain behaviour stay as today.
  - `server/supplyReward.test.ts`: the v2 pending grant is created for a listed sibling domain of the same
    company and refused (`ineligible`) for a domain not listed for the company.
- **This packet**: Status line, evidence.

No schema, migration, switch, environment key, dependency, price, money-rule, login, identity, privacy, legal,
ranking or copy change: the D-043/D-473 reward amounts, D-055 no-referrer reward and duplicate limits are
unchanged; only whether a listed sibling domain counts as the same company.

## 10/10 precheck (D-437)

- **An invited colleague at a multi-domain listed company** (Go Neutrinos) completes the invitation when they
  verify any listed domain of that company, so the inviter's pending reward and the reach arrival record.
- **Truth:** only the company's own listed registered domains match (`resolveListedCompanyDomainFamily`,
  `companies.status = "listed"`); an unlisted domain, subdomain or another company's domain is still refused
  and marked ineligible exactly as today.
- **Existing limits:** one invite per inviter and joiner, self-invite, sandbox, own-employer and the D-473 v2
  pending/unlock rules are untouched.
- **Failure stays honest:** unmatched domains behave as today; no new notification, count or claim is invented.
- **No new cost or schema:** no new table, key, provider or dependency.

## Acceptance

- Red-first tests in `server/reachInvites.test.ts` and `server/supplyReward.test.ts`; focused suites plus
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head (D-082).
- Evidence in the row report: the sibling-domain completion through both paths, the v2 pending grant, and the
  exact-domain and other-company controls.

## Sources

- `server/db.ts:2090-2150`, `:2747`, `:2765-2772`, `:3028`, `:3208`, `:3514`, `:3538`, `:4402`, `:5905-5945`;
- `server/supplyReward.ts:135-160`; `server/companyDomainRouting.ts:8-24`;
  `shared/companyDirectorySeed.ts:32`; `docs/SUPPLY_SPRINT.md:40,47`; `shared/supplyReward.ts:6`;
- Fixture on main `cb156940c`, 20 Dec 2026 (`FIXTURE legacy/otp/control` lines above).

## Status

- REFER-coverage-invite-domain-family: built — new-provider-18/deepseekv4.1-flash-1214 · a6c4 — 2026-12-21 — branch agent/queue/refer-coverage-invite-domain-family — PR #4143: `completeWorkEmailOtpEnrollment` and `fulfillCompanyCoverageInvitation` (`server/db.ts`) and `createPendingSupplyRewardTx` (`server/supplyReward.ts`) now match the joiner's normalised work-email domain against `resolveListedCompanyDomainFamily(tx, invitation.companyDomain).domains`; red-first tests in `server/reachInvites.test.ts` (sibling `acme.io` completes an `acme.com` invitation through the legacy already-verified path `{ rewarded: true, tokenCount: 1 }` and OTP path, v2 pending outcome + arrival, `other.com` and unlisted `sub.acme.com` still `ineligible` with no arrival) and `server/supplyReward.test.ts` (v2 pending grant for listed sibling `us.acme.com`, refusal for `other.com`, fulfill controls) — 55 focused tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 28,268 passed with 7 unrelated environment-flaky failures (branchHygiene/syncClone/syncTidy/workosAuth/jobExplorerRoutes/warmPathDomains, reproduced on main and in isolation); required CI and live verification pending.
- REFER-coverage-invite-domain-family: done — eee84b3e0 — Kimi k3.1 pro · 4000 — 2026-12-23 — verification re-sync (D-986), branch agent/architect/refer-coverage-invite-domain-family. PR #4143 merged as `eee84b3e0` (2026-12-20T23:33:28Z) from head `0fa373a1b`, whose 18 required checks all read SUCCESS on that exact head (typecheck, unit shards 1-3, unit + component + route tests, production build, e2e journeys shards 1-4 and combined, CodeQL, queue gate, release captures plan). On main `45c596f6c` the fix sits where the packet puts it and nowhere else: `server/db.ts:2296-2302` resolves `resolveListedCompanyDomainFamily(tx, invitation.companyDomain)` in the work-email-code enrollment and `:6135-6140` in the already-verified fulfillment, both comparing `family.domains.includes(domain)`; `server/supplyReward.ts:150` does the same inside `createPendingSupplyRewardTx`, with the active, self, sandbox, own-employer and duplicate checks, D-055 and the D-473 pending grant unchanged. Re-run on current main: `server/reachInvites.test.ts` + `server/supplyReward.test.ts` 55/55 (listed sibling `acme.io`/`us.acme.com` completes an `acme.com` invitation through both paths, records the v2 pending grant and the reach arrival, while `other.com`, unlisted `sub.acme.com` and the reward-limit cases still refuse with no arrival); `pnpm check`, design-token audit (750 files, 256 approved tokens), migration lint, deploy-trigger check and `pnpm build` exit 0. Live readback: `/api/health` answers `commitSha 45c596f6c`, `eee84b3e0` is an ancestor of it, so the deployed API carries the fix, and `https://skipwait.me/referrer?company=neutrinos.com&source=coverage&invite=<code>` answers 200. Not run, and not runnable by any session: a real two-account completion (an inviter waiting at a listed multi-domain company, then a colleague verifying the sibling domain) needs two real work-email inboxes at that company's own domains, and no invented production account may stand in for them (D-086, D-087). That observation belongs to live traffic rather than to a build step; the packet's own acceptance — the red-first tests, the gates above and required CI on the exact head (D-082) — is what this line verifies.
