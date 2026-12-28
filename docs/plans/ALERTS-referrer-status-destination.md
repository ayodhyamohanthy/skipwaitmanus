# ALERTS-referrer-status-destination: a referrer's "status" alert opens `/requests` (the seeker's My requests page) instead of their request

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6000.md) · `agent/queue/alerts-referrer-status-destination` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer claimed a request, and the 48-hour decision clock is running. The morning before it lapses the D-038 reminder arrives: **"A referral request is waiting for your decision"** — "You have a referral request from a … candidate. Accept or pass when you can. After 48 hours it goes back to your colleagues." They open `/alerts` and press **Open it**. They land on `/requests`: **"Get your referral requests answered."** with **"No referral requests yet. / Pick a company, find a verified referrer, and write a referral request."** and an "Explore companies" button. The request they were being reminded about is not on that page. The same wrong landing hits "Did you submit the referral?" (after accepting), the claim/allocation/referred lapse notices, the step-back notice, the seeker-confirmed notice, the outcome prompt, the Find-candidates weekly note and the claim-invite-expired notice.

## Evidence (28 Dec 2026, origin/main `0df35cc52`; code read)

- **The routing rule.** `/alerts` is the live route (`client/src/App.tsx:233-235`; `/notifications` redirects to it, `:236`) and renders `GoalAlerts` (`client/src/pages/Alerts.tsx:3-6`). `GoalAlerts.tsx:86-87`:
  `const destinationFor = (item: NotificationItem) => item.category === "status" ? "/requests" : item.category === "system" ? "/settings" : access.status === "unverified" ? "/requests" : "/inbox";`
  `openNotification` marks the alert read and then calls `go(destinationFor(item))` (`:111`). So `category: "status"` goes to `/requests` for every reader, whatever their role or verdict. The category enum is `["referral", "message", "status", "system"]` (`client/src/components/alerts/notifications.ts:10`); `kind` and `refId` are in the payload (`:19-20`).
- **What `/requests` is.** `MyRequestsView` (`client/src/pages/MyRequests.tsx:262`) is the seeker's page: heading "Get your referral requests answered." (`:157`), data `GET /api/company-referrals/mine` — the viewer's own sent asks (`:271`) — and, with none, "No referral requests yet. / Pick a company, find a verified referrer, and write a referral request." + "Explore companies" → `/explore` (`:449`). It has no referrer listing. A referrer's requests are on `/inbox` (`listCompanyReferralInboxByState`, `server/db.ts:3910-3912`: `new` = pending assigned/allocatable, otherwise `referrerId === userId && status !== "pending"`) and `/queue`.
- **Referrer alerts written as `status`:**
  - `server/referralTimers.ts:48-52` `remindClaim` and `:55-60` `remindAllocation`: `userId: candidate.referrerId, category: "status", kind: "ask_update", refId: candidate.id`, copy `decisionReminderNotice` (`shared/alertCopy.ts:144-148`); `:63-67` `remindReferred`: "Did you submit the referral?" with "…tap Referred so they know." Timers are live: `REFERRED_DEADLINE_ENABLED = true` (`shared/referral.ts:104`), job `referral-timers` registered in `server/scheduledJobRegistry.ts`.
  - `server/db.ts:5774` writes every `transitionReferralRequestTx` notification as `category: "status"`, `kind: transitionNotificationKind(...)` (`server/notificationKinds.ts:6-12`), `refId: input.requestId`. Referrer recipients: `claim_lapse` (`:5183`, `userId: referrerId`), `allocation_lapse` (`:5208`), `referred_lapse` (`:5238`), `step_back` (`:5395`), `seeker_confirmed_referred` (`:5444`, `userId: current.referrerId!`, "The seeker confirmed the referral email") and `progress` (`:5861`, `recipientId` is the other participant, the referrer when the seeker moved the stage).
  - Claim-invite expiry: `server/db.ts:4095` (`userId: link.claimedByUserId, category: "status", kind: "ask_invite_expired", refId: requestId`) and `server/askInviteSweep.ts:51-54` `writeInviteNotice`, called for the claimer at `:92,95` and the seeker at `:87,91` — all `category: "status"`.
  - `server/outcomeCapture.ts:72-75` both participants (seeker `:73`, referrer `:74`), `:104-109` writes `category: "status", kind: OUTCOME_CAPTURE_KIND, refId: prompt.requestId` for each; the prompt renders on the conversation page.
  - `server/referrerSearch.ts:1443-1449` weekly Find-candidates note to a verified referrer (`:1039-1053` filters to `accountType === "referrer"`), `category: "status", kind: REFERRER_SEARCH_WEEKLY_NOTE_KIND` (`:53`), no `refId`; its body says "Open Find candidates in your referrer home to review them anonymously".
  - `server/referrerEmploymentHandBack.ts:228` `employment_handback_summary` to the referrer `input.userId`, `category: "status"`.
- **The pinned test keeps the rule.** `client/src/pages/alerts.referrerRouting.test.tsx:107-116` ("keeps status and system alerts on their own pages whatever the verdict") opens a `status` alert under `VERIFIED_ACCESS` and expects `go("/requests")`; the `referral`/`message` cases (`:81-105`) already expect `/inbox` for a verified reader.
- **Not covered** (28 Dec 2026, origin/main `0df35cc52`; `docs/decisions/`, `docs/plans/rows/` and every open PR's files checked): no row, packet, decision or open PR names this routing. `ALERTS-referrer-joins` (0854) is new-referrer alerts; `ALERTS-inline-buttons-target` is a touch-target row; `ALERTS-jobs-return`, `ALERTS-save-signin-return`, `ALERTS-badge-error-overwrite` and the `ALERTS-channels-*` chain are other surfaces; the `REFER-*` rows do not touch `/alerts` routing.

## What to build (`owns`)

`server/referralTimers.ts`, `server/db.ts`, `server/askInviteSweep.ts`, `server/outcomeCapture.ts`, `server/referrerSearch.ts`, `server/referrerEmploymentHandBack.ts`, `server/notificationRoutes.test.ts`, `server/db.referralTimers.test.ts`, `server/db.referralTimerLapses.test.ts`, `server/askInviteSweep.test.ts`, `server/outcomeCapture.test.ts`, `server/referrerSearch.test.ts`, `server/referrerEmploymentHandBack.test.ts`, `client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/alerts.referrerRouting.test.tsx`, this packet and its row file.

- **Server classification.** Every notification addressed to a referrer is written with `category: "referral"` (keeping its `kind`, `refId`, `eventKey`, copy and recipient); every seeker-addressed notice keeps `category: "status"`:
  - `server/referralTimers.ts:52,60,66` → `"referral"`.
  - `server/db.ts:5774` → derive from the recipient: `input.notification.userId === current.jobSeekerId ? "status" : "referral"` — the referrer recipients at `:5183,5208,5238,5395,5444,5861` become `referral`, every seeker transition stays `status`.
  - `server/db.ts:4095` (claim-invite expiry to `link.claimedByUserId`) → `"referral"`.
  - `server/askInviteSweep.ts:51-54` `writeInviteNotice` → a category argument or derived from the recipient: claimer calls `:92,95` → `"referral"`, seeker calls `:87,91` → `"status"`.
  - `server/outcomeCapture.ts:106` → `candidate.role === "referrer" ? "referral" : "status"`.
  - `server/referrerSearch.ts:1446` → `"referral"`.
  - `server/referrerEmploymentHandBack.ts:228` → `"referral"`.
- **Client.** Keep `GoalAlerts.destinationFor` truthful: a `referral`/`message` alert opens `/inbox` for a verified referrer (today's rule) and a `status` alert stays `/requests` for the seeker. Add one kind rule: `kind === "referrer_search_weekly_note"` → `/referrer/find-candidates`. Never route a referrer-addressed alert to `/requests`.
- **Red-first tests.** `client/src/pages/alerts.referrerRouting.test.tsx` — keep the `status` pin as the seeker's own notice; add: a verified referrer's referral-category reminder opens `/inbox` (fails before because the same row was `status` → `/requests`), the weekly-note kind opens `/referrer/find-candidates`, a seeker `status` notice stays `/requests`. Server tests: assert the category — referrer recipient `"referral"`, seeker recipient `"status"` — in the timer (`db.referralTimers.test.ts`, `db.referralTimerLapses.test.ts`), transition (claim/allocation/referred lapse, step back, seeker-confirmed, progress), invite-expiry (`askInviteSweep.test.ts`), outcome-capture (`outcomeCapture.test.ts`), weekly-note (`referrerSearch.test.ts`) and hand-back (`referrerEmploymentHandBack.test.ts`) tests; `server/notificationRoutes.test.ts` keeps passing with the corrected category.
- **Not in scope:** no change to notification copy, kinds, recipients, event keys, read state, request state, D-038 timers, `/inbox`, `/queue`, `/requests` or `/alerts` layout, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a referrer's alert opens a page that lists or shows the request the alert names; nothing claims the seeker page for a referrer.
- **Any referrer, desktop and phone:** the fixed alert destinations (`/inbox`, `/conversation/<id>?from=inbox` via the inbox row, `/referrer/find-candidates`) are existing pages with 44px targets; no new control is added.
- **Empty, error, offline:** the existing `/inbox`, `/requests` and `/alerts` states are unchanged; no new fetch is added.
- **Trust:** a seeker's own status alerts keep opening `/requests`; no alert is hidden, dropped or re-addressed.

## Acceptance

- Red-first pins in `alerts.referrerRouting.test.tsx` and the named server test files: fail before (referrer reminder row is `status` → `/requests`; weekly note kind lands on `/requests`) and pass after; the seeker status and existing referral-routing cases stay green.
- `pnpm check`, the focused Vitest files, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: a referrer's decision reminder / "Did you submit the referral?" alert opens `/inbox` (then the request's conversation) and never `/requests`; a seeker's status alert still opens `/requests`.
- No copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-6000, D-153, D-437, D-038, D-019(e), D-200, D-085, D-515.
- `docs/decisions/D-6000.md`; the code paths and line numbers named above on origin/main `0df35cc52`.

## Status

- ALERTS-referrer-status-destination: in progress — ZCode DeepSeek · 4ed4 — 2026-12-29 — took over the branch (no code commits before this); implementing the packet.
- ALERTS-referrer-status-destination: done — 81efc8a65 — ZCode DeepSeek · 4ed4 — 2026-12-29 — branch agent/queue/alerts-referrer-status-destination; referrer-addressed notifications now write category `referral` (referralTimers reminders, transition recipient in db.ts, invite expiry in db.ts and askInviteSweep, outcomeCapture by role, referrerSearch weekly note, referrerEmploymentHandBack) while seeker notices stay `status`; GoalAlerts routes kind `referrer_search_weekly_note` to `/referrer/find-candidates`; red-first 13 failed then focused 92/92 and related 217/217; pnpm check, design-token-audit, migration lint and deploy-triggers pass; live readback pending.
