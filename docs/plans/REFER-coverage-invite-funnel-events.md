# REFER-coverage-invite-funnel-events: the supply channel's own steps are unmeasured — the coverage-invite sheet, banner and verify outcome emit no events

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3500.md) · `agent/queue/refer-coverage-invite-funnel-events` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker waiting for a referral at a company with no verified employee (today Sigmoid) opens "Invite a colleague at Sigmoid", copies the company invitation link and sends it to a colleague there. The product can count the outcome in the database (a pending supply-reward grant, later an unlocked grant), but nothing counts that the sheet was opened, that the link was copied or shared, that a colleague saw the invitation page, or that a colleague verified from an invitation. Every sibling invite card already reports its copy/share step (`journey_colleague_invite_copied`, `referral_link_copied`, `referral_link_shared`), so the one channel that actually brings an employee into an uncovered company is the one we cannot measure — and the owner's rule is that every channel is counted per step, with a stated zero rather than "unmeasured".

**Gauge (D-442):** no user-visible change; the events are silent. Trust 2 (no identifier, no code, no email, no domain in any event; consent-respecting by construction through `trackClarityEvent`). Intent 2, win 2, return 2 are satisfied by the existing flow this row only measures.

## Evidence (28 Dec 2026, origin/main `ea1cbdf5e`; code read; live reads)

- **The link format and the reward.** `client/src/components/requests/CoverageInviteSheet.tsx:16-18` `coverageInviteUrl(origin, companyDomain, code)` → `${origin}/referrer?company=<encoded domain>&source=coverage&invite=<encoded code>`; under live `SUPPLY_REWARD_V2_ENABLED = true` (`shared/supplyReward.ts:6`) the invitee's first decision unlocks `SUPPLY_REWARD_RULES.requestsPerCompany = 3` extra referral requests for the inviter (once per company, 3 companies a month, 90 days, non-refundable; `shared/supplyReward.ts:7-13`).
- **Where the sheet is mounted.** `client/src/pages/MyRequests.tsx:145` (a waiting request with an active code) and `client/src/pages/explore/SentInviteOffer.tsx:15,37-40` (both waiting sent screens, D-1450).
- **Live demand is one company, Sigmoid.** `GET https://skipwait.me/api/company-demand` → `{"companies":[{"slug":"sigmoid","name":"Sigmoid","demand":{"state":"few"}}]}`; live `/explore/sigmoid` carries `Request now · goes to Sigmoid employees as they join` and `A few people are asking for a referral at Sigmoid.`; live `/explore` lists the same demand line.
- **The sheet sends no event.** `CoverageInviteSheet.tsx:1-6` has no analytics import; `copy()` (`:35-45`) sets `copied` on a successful clipboard write (`:40`) with no `trackClarityEvent`; `share()` (`:47-57`) awaits `navigator.share` (`:49-53`) with no event; the open control (`:63`) and the Copy link / Share buttons (`:91-92`) send none. `data-clarity-mask="true"` at `:87` masks the link in replays only.
- **Every sibling surface emits.** `ColleagueInviteCard.tsx:52` (`journey_colleague_invite_copied`), `GoalReferralLinkPanel.tsx:125-126` (`referral_link_copied` / `referral_link_shared`) and `:234` (`referral_link_name_opened`), `GoalShareHub.tsx:44` (`journey_supply_rewards_viewed`), `GoalImpactCard.tsx:54,75` (`journey_impact_card_viewed` / `journey_impact_card_copied`), `CompanyDemandLine.tsx:31` and `CompanyDemandList.tsx:31` (`demand_help_clicked`), `useAskComposer.tsx:1090` (`journey_request_sent_pool` / `journey_request_sent_delivered`). `trackClarityEvent` is a no-op until `initClarity` succeeds (`client/src/lib/clarity.ts:73,92-99`; `client/src/main.tsx:90`), so events respect consent and record nothing before it.
- **The invitee's arrival write is skipped on live.** `recordReachInviteArrivalSafely(..., channel: "company_coverage_invite")` is called from `server/db.ts:2432` (OTP enrollment, `if (inviteCompleted)`), `:6347` (`fulfillCompanyCoverageInvitation`, v2 pending path) and `:6367` (legacy reward path); `server/reachInviteStore.ts:158-165` returns `"skipped"` while `REACH_TELEMETRY_ENABLED` is `false` (`shared/reach.ts:6`), and the `REACH-dashboard` row is at `owner` in `docs/plans/rows/`. Turning that on is not this row.
- **The banner and the verify outcome send nothing.** `client/src/components/referrer/CoverageInviteBanner.tsx:8-22` renders the invitation sentence with no event; it is mounted at `GoalReferrer.tsx:135` (signed-in unverified gate) and `:545` (signed-out landing, D-2200). `client/src/pages/goal/verify/GoalVerify.tsx:204` holds `inviteOutcome`, `:306-310` sets it from `enrollWorkEmail`, and `:159` renders `JOINED_FROM_INVITE_MESSAGE` / `JOINED_FROM_INVITE_PENDING_MESSAGE` (`client/src/components/verify/verifyApi.ts:24-27`) with no event.
- **What is counted today.** Only outcomes: the pending grant notice (`server/supplyReward.ts:166-167`), the unlock ledger row (`invite_reward_granted`, `source: "banded:supply_reward"`, `:213-216`) and unlocked notice (`:218-219`), and `GET /api/supply-rewards/me` rendered on `/share` (`GoalShareHub.tsx:33-70`). `server/flowBaselineEmail.ts:16-45` (the D-064 Monday supply reading) has no invitation line because there is no counter to read.
- **Not covered** (rows on main `ea1cbdf5e` and the files of the 119 open pull requests checked 28 Dec 2026): D-1004, D-1002, D-990, D-956, D-1340, D-1362, D-1450, D-1951, D-2200, D-1295, D-2400 (PR #6512) and open PRs #6525 (D-2900), #6531 (D-2901), #6478 (D-2201) cover the link, sender, landings, copy and the join notice — none adds a funnel event.

## What to build (`owns`)

`client/src/components/requests/CoverageInviteSheet.tsx`, `client/src/components/requests/coverageInviteSheet.test.tsx`, `client/src/components/referrer/CoverageInviteBanner.tsx`, `client/src/components/referrer/coverageInviteBanner.test.tsx`, `client/src/pages/goal/verify/GoalVerify.tsx`, `client/src/pages/goal/verify/verifyGoal.test.tsx`, this packet and its row file.

- **`CoverageInviteSheet.tsx`** — import `trackClarityEvent` from `@/lib/clarity`.
  - Emit `journey_coverage_invite_opened` when the sheet is opened through its button (`:63`).
  - Emit `journey_coverage_invite_copied` after `navigator.clipboard.writeText(link)` resolves (`:40`); no event on the rejection path (the error message stays as is).
  - Emit `journey_coverage_invite_shared` after `navigator.share(...)` resolves (`:49-53`); no event when the share sheet is dismissed (the existing catch).
  - No change to the link format, copy, terms, buttons or the `data-clarity-mask` block.
- **`CoverageInviteBanner.tsx`** — emit `journey_coverage_invite_landed` once per mount when the banner renders (a colleague saw a coverage invitation). Keep the component's visual output and the existing `OneTapShareActions` exactly as they are; no event carries the invite code or domain.
- **`GoalVerify.tsx`** — emit `journey_coverage_invite_verified` once when `enrollWorkEmail` returns an invite outcome (`rewarded` or `pendingFirstDecision`; `:306-310`) using the existing `inviteOutcome` values; emit nothing when there is no invite outcome. No data beyond the outcome label and no change to the rendered lines.
- **Event rules:** every event name is a fixed string; no code, email, domain, person id, request id, company name or free text is passed; `trackClarityEvent` is called only after the user action succeeds; no new dependency and no new environment key.
- **Red-first tests:**
  - `client/src/components/requests/coverageInviteSheet.test.tsx` (mock `@/lib/clarity` with `vi.mock`): open button → `journey_coverage_invite_opened`; resolved `writeText` → `journey_coverage_invite_copied`; rejected `writeText` → no copied event and the existing error sentence; resolved `navigator.share` → `journey_coverage_invite_shared`; rejected `navigator.share` → no shared event. The existing link, terms and no-code cases stay green.
  - `client/src/components/referrer/coverageInviteBanner.test.tsx` (new, mock `@/lib/clarity` and `OneTapShareActions` as needed): the banner renders the existing sentence naming the domain and emits `journey_coverage_invite_landed` once, with and without an invite code.
  - `client/src/pages/goal/verify/verifyGoal.test.tsx` (mock `@/lib/clarity`): a pending-first-decision enrollment emits `journey_coverage_invite_verified` with no identifiers; the legacy rewarded outcome emits it too; a non-invite enrollment emits nothing; the existing verification and outcome-text pins stay green.
- **Verification:** `pnpm check`, the three touched Vitest files plus `client/src/pages/referrer.otp.test.tsx`, and required CI on the exact head. No live readback is needed beyond the touched tests (client-side events; no server route).
- **Not in scope:** no change to the server, API shape, routes, schema, migration, switches, environment keys, dependencies, prices, money or credits, the supply-reward rules, the invite link format, copy, login rule, identity, privacy, legal text or ranking order. Do not touch `REACH_TELEMETRY_ENABLED`, `REACH-dashboard`, the Monday reading, or any row held by another lane.

## 10/10 precheck (D-437)

- **Truth (D-153):** only the existing actions emit events; nothing new is said to any user; the error copy and outcome lines are unchanged.
- **Any user, any device, any path:** the events fire from the existing components on desktop and phone, from both `/requests` and the waiting sent screens (they mount the same sheet) and from both the signed-out and signed-in invite landing (the same banner).
- **Accessibility / motion:** no visual, focus, label or motion change.
- **Empty, error, offline:** the sheet's clipboard error and share cancellation emit no success event; when `initClarity` has not run (no consent, no project id, sensitive path) `trackClarityEvent` is a no-op; nothing blocks on analytics.
- **Privacy (D-019(e), D-090):** no identifier, code, email, domain, person or request is in any event; the invite link block keeps `data-clarity-mask="true"`.

## Acceptance

- Red-first tests fail before the change and pass after: `coverageInviteSheet.test.tsx`, `coverageInviteBanner.test.tsx`, `verifyGoal.test.tsx`; the existing pins in those files stay green.
- `pnpm check` clean; affected Vitest files pass; required CI green on the exact head.
- The row file is set `done` with the commit and test evidence in the same PR that lands the change (D-373).

## Unchanged

No user-visible change beyond the analytics events; no server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Status

- REFER-coverage-invite-funnel-events: in progress — DeepSeek · 54c8 — 2026-12-30 — branch agent/queue/refer-coverage-invite-funnel-events
