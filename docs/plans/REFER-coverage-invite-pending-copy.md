# REFER-coverage-invite-pending-copy: the invited employee is never told their first decision unlocks the inviter's reward

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1951.md) · `agent/queue/refer-coverage-invite-pending-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** A colleague opens a seeker's company-coverage invitation, verifies their work email at that company, and lands on `/verify` (or `/referrer` after the work-email sign-in). Under the live v2 supply reward the server answers `reward: { rewarded: false, reason: "pending_first_decision" }` — the inviter's 3 extra referral requests unlock on this employee's first decision — but the client drops `reason` and both surfaces gate on `rewarded`, so the new employee sees no join-from-invite line and is never told that their first decision is what unlocks the reward.

## Evidence (28 Dec 2026, origin/main `67a035f13`; code read and a tsx probe on the real `enrollWorkEmail`)

- **The live switch and rule.** `SUPPLY_REWARD_V2_ENABLED = true` (`shared/supplyReward.ts:6`); `SUPPLY_REWARD_RULES` is 3 extra referral requests per company, at most 3 companies a month, 90-day expiry, non-refundable, no cash value (`:8-15`). `docs/plans/FLYWHEEL.md:22,30` states the reward unlocks on the invited employee's first decision, never at verification alone.
- **The server already answers the pending state.** In `completeWorkEmailOtpEnrollment` (`server/db.ts:2390-2395`), when `SUPPLY_REWARD_V2_ENABLED` is true and the coverage invitation matches, `createPendingSupplyRewardTx` returns `outcome: "pending"` and the reward is `{ rewarded: false, reason: "pending_first_decision" }`; the route returns it unchanged (`server/privateReferralRoutes.ts:1040`). The already-verified path returns the same shape from `fulfillCompanyCoverageInvitation` (`server/db.ts:6324`). `server/reachInvites.test.ts:233,250` and `server/supplyReward.test.ts:92,110` pin the shape.
- **The client drops `reason`.** `client/src/components/verify/verifyApi.ts:15-18` parses `reward` as `z.object({ rewarded: z.boolean(), tokenCount: z.number().optional() })` — Zod strips the unknown `reason` key — and `enrollWorkEmail` (`:76-82`) returns only `{ rewarded: parsed.data.reward?.rewarded === true }`. A tsx probe on the real module with the server's v2 pending response printed `enrollWorkEmail(v2 pending) => {"rewarded":false}`.
- **Both invitee surfaces gate on `rewarded`, so nothing shows.** `client/src/pages/goal/verify/GoalVerify.tsx:296-299` calls `enrollWorkEmail(...)` and `if (enrolled.rewarded) setJoinedFromInvite(true)`; `VerifiedResult` renders `JOINED_FROM_INVITE_MESSAGE` only when `joinedFromInvite` (`:153`). `client/src/pages/goal/referrer/GoalReferrer.tsx:431` does `if (payload.reward?.rewarded) setCoverageRewardMessage(JOINED_FROM_INVITE_MESSAGE)` and `CompanyResponse.reward` is typed `{ rewarded?: boolean }` (`:39`). Under the live v2 path `rewarded` is always `false` for a pending grant, so the invited employee sees no acknowledgement that they joined from an invite and is never told that their first decision unlocks the inviter's 3 extra referral requests.
- **The only existing line is v1 wording.** `JOINED_FROM_INVITE_MESSAGE` (`verifyApi.ts:22`) says "The person who invited you gets one referral after their next referral request reaches a referrer." That is the legacy one-credit rule (`COMPANY_COVERAGE_REWARD_TOKENS = 1`, `FLYWHEEL.md:787`), not the live v2 rule; showing it for a pending v2 grant would be untrue (D-153).
- **Who is told today.** The inviter gets a "Supply reward pending" notification (`server/supplyReward.ts:42-45,165-167`) and the Share Hub summary shows `pendingFirstDecisionCount` (`client/src/pages/goal/seeker-small/GoalShareHub.tsx:57`). The invited employee — the supply whose first decision unlocks the reward — gets nothing. The existing tests pin only the v1 rewarded shape (`client/src/pages/goal/verify/verifyGoal.test.tsx:80,142`; `client/src/pages/referrer.otp.test.tsx:191,482`); no test covers `reason: "pending_first_decision"`.
- **Not covered** (28 Dec 2026, origin/main `67a035f13`; `docs/plans/rows/` and the files of the open pull requests checked): `REFER-coverage-invite-signed-in` (D-1002), `-goal-otp` (D-990), `-sender` (D-1004), `-domain-family` (D-956), `-header-return` (D-1340) and `ASK-sent-coverage-invite` (D-1450) cover the invite link, sender and landing; `FLYWHEEL-supply-reward` (D-473) built the v2 backend and the Share Hub summary; no row, packet, decision or open pull request names the invitee's pending-reward line or the client's dropped `reason`.

## What to build (`owns`)

`client/src/components/verify/verifyApi.ts`, `client/src/components/verify/verifyApi.test.ts`, `client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, `client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/referrer.otp.test.tsx`, this packet and its row file.

- **`verifyApi.ts`** — add `reason: z.string().optional()` to the `reward` object in `enrolledPayload`; add `JOINED_FROM_INVITE_PENDING_MESSAGE` with the truthful v2 sentence (for example "You joined from an invite. Your first decision on a referral request unlocks 3 extra referral requests for the person who invited you. skipwait.me never pays referrers."), keeping `JOINED_FROM_INVITE_MESSAGE` unchanged for the v1 rollback path; return `{ rewarded: boolean; pendingFirstDecision: boolean }` from `enrollWorkEmail` where `pendingFirstDecision` is `parsed.data.reward?.reason === "pending_first_decision"`.
- **`GoalVerify.tsx`** — track the invite outcome (`"rewarded" | "pending" | null`) instead of a boolean; show `JOINED_FROM_INVITE_MESSAGE` when `rewarded`, `JOINED_FROM_INVITE_PENDING_MESSAGE` when `pendingFirstDecision`, and nothing for ineligible, unavailable or absent.
- **`GoalReferrer.tsx`** — widen `CompanyResponse.reward` to `{ rewarded?: boolean; reason?: string }`; set `coverageRewardMessage` to `JOINED_FROM_INVITE_MESSAGE` when `rewarded`, to `JOINED_FROM_INVITE_PENDING_MESSAGE` when `reason === "pending_first_decision"`, and to nothing otherwise.
- **Red-first tests** — `client/src/components/verify/verifyApi.test.ts` (new): a v2 pending response returns `{ rewarded: false, pendingFirstDecision: true }`; a v1 rewarded response returns `{ rewarded: true, pendingFirstDecision: false }`; ineligible, unavailable and absent rewards return both false. `verifyGoal.test.tsx`: a pending response shows the v2 pending line and not the v1 line; a rewarded response keeps the v1 line; an ineligible response shows neither. `referrer.otp.test.tsx`: the enrollment effect shows the v2 pending line for a pending response, the v1 line for a rewarded response, and no line for an ineligible response; keep every existing invite, banner and no-invite case green.
- **Not in scope:** no change to the server, response shape, routes, schema, migration, switches, environment keys, dependencies, prices, money or credits, the supply-reward rules, the inviter's notification copy, the Share Hub summary, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the v2 pending line states the live rule exactly (3 extra referral requests, unlocked by the invited employee's first decision, employees are never paid); the v1 line stays only for the rollback path where it is true.
- **Any entry path and account:** the invitee reaches the line on `/verify` after the work-email code and on `/referrer` after the work-email sign-in enrollment; ineligible, unavailable and no-invite cases show nothing.
- **Accessibility and phone rules:** the line is a plain `role="status"` paragraph, no new control or target.
- **Privacy:** no new link, parameter, read or stored field; the server already sends `reason`.

## Acceptance

- Red-first tests in `client/src/components/verify/verifyApi.test.ts`, `client/src/pages/goal/verify/verifyGoal.test.tsx` and `client/src/pages/referrer.otp.test.tsx` fail before (the pending response shows no line) and pass after; the existing rewarded, no-invite and ineligible cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the three test files, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `67a035f13`: `client/src/components/verify/verifyApi.ts:15-22,76-82`; `client/src/pages/goal/verify/GoalVerify.tsx:153,296-299,341`; `client/src/pages/goal/referrer/GoalReferrer.tsx:39,431`; `server/db.ts:2390-2395,6324`; `server/privateReferralRoutes.ts:1040`; `server/supplyReward.ts:42-45,165-167`; `shared/supplyReward.ts:6-15`; `docs/plans/FLYWHEEL.md:22,30,787`.
- tsx probe 28 Dec 2026 on the real `enrollWorkEmail` with `{ verified: true, workEmailDomain: "acme.com", reward: { rewarded: false, reason: "pending_first_decision" } }` → `{"rewarded":false}`.
- D-064, D-473, D-457, D-055, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-coverage-invite-pending-copy: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 92fb — 2026-12-28 — branch agent/queue/refer-coverage-invite-pending-copy
