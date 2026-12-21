# REFER-claimed-review-ethics: the claimed review page approves without the official-process confirmation every other accept path requires

| Field | Value |
|---|---|
| Task / tier | `REFER-claimed-review-ethics` / Tier 2 |
| Lane / branch | `refer-claimed-review-ethics` / `agent/queue/refer-claimed-review-ethics` |
| Packet | `docs/plans/REFER-claimed-review-ethics.md` |
| Checked | main `d9d5eb90d`, D-970 |
| Depends on | none |

## Why

Every other accept path asks the referrer to confirm the official-process line before accepting:
the queue (`client/src/pages/MyCompanyInbox.tsx:219,527-531`), the conversation
(`client/src/pages/conversation/ReferrerConversation.tsx:279-290`,
`client/src/lib/threadApi.ts:264-271`) and the email review
(`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:405-430`) show the checkbox
"I'll refer only through {company}'s official process and won't accept anything in return." and
send `ethicsConfirmed: true`. The server's `/one-click-review` route refuses an approve without
`ethicsConfirmed === true` (`server/privateReferralRoutes.ts:1798-1805`).

The claimed review page (`/referrer?request=:id`) does not:

- `client/src/components/referrer/ClaimedReview.tsx:55-100` renders the vouch choice and the
  "Approve referral" button, but no official-process checkbox.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:399` posts
  `{ decision, message, vouchBasis }` to `/api/company-referrals/:id/review` with no
  `ethicsConfirmed`.
- `server/privateReferralRoutes.ts:1782-1796` `/review` accepts an approve with only `vouchBasis`
  and no `ethicsConfirmed` check.

Live 21 Dec 2026 (API `0b9d70002`): `/referrer?request=501` with a mocked signed-in verified
referrer renders "Approve referral" with no official-process checkbox.

No open row or pull request covers it: `FIRSTVISIT-accept-confirm` (D-480) covered the queue's
confirm step; `REFER-honest-vouch` (D-511) added the vouch choice to all accept paths;
`REFER-review-phone-decision` (D-585) set the phone reading order; `REFER-conversation-rules`
(D-886) and `REFER-email-review-rules` (D-893) are rules declines; `REFER-setup-dialog-gate`
(D-969, open PR #4136) is the `/referrer` setup dialog; open PRs checked 21 Dec 2026.

## What to build (`owns`)

- **`client/src/components/referrer/ClaimedReview.tsx`**: add the official-process checkbox
  (unchecked by default, same copy as the other accept steps: "I'll refer only through
  {company}'s official process and won't accept anything in return."), pass the ticked state to
  `onDecide(true)` (or a new `onApprove(ethicsConfirmed)` prop), and include the reason in
  `approveBlocked` ("Confirm the official process first") so "Approve referral" stays disabled
  until both the vouch choice and the tick are present. Keep the vouch choice, the D-585 phone
  reading order, the optional note, the handoff and the decline button unchanged; decline stays
  one step and needs no tick.
- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: send `ethicsConfirmed: true` in the
  `/review` approve body; reset the tick when the request changes or the decision fails, like the
  queue and conversation accept steps.
- **`server/privateReferralRoutes.ts`**: in `/api/company-referrals/:requestId/review`, refuse an
  approve without `ethicsConfirmed === true` with the same 400 message as `/one-click-review`
  ("Confirm you will refer only through the company's official process before accepting"),
  before any state change. Decline stays unchanged.
- **Red-first tests**: `client/src/components/referrer/claimedReview.test.tsx` (approve disabled
  until vouch and tick; tick resets on request change; decline needs no tick; phone reading order
  kept) and `server/privateReferralRoutes.review.test.ts` (approve without `ethicsConfirmed`
  refused 400 before any write; approve with it succeeds; decline without it still succeeds).
- **Proof**: focused Vitest files, `pnpm check`, `pnpm build`, 1280/390 captures of
  `/referrer?request=501` showing the checkbox and the disabled approve, and a live readback after
  deploy.

## Never

- Change the vouch choice, the D-585 phone order, the D-019(e) privacy rules, the D-511 vouch
  rules, the decline path, the handoff or the decision-recorded screen.
- Add a schema, migration, route, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Status

- `REFER-claimed-review-ethics`: registered by CEO review D-970 on 21 Dec 2026 (main `d9d5eb90d`);
  build not started.
- REFER-claimed-review-ethics: done — 79399b43d — DeepSeek V4.1 Flash · 8ae5 — 2026-12-21 — branch agent/queue/refer-claimed-review-ethics. Built: the claimed review (`/referrer?request=:id`) now shows the unchecked official-process checkbox “I’ll refer only through {companyDomain}’s official process and won’t accept anything in return.” under the vouch choice; ClaimedReview keeps Approve disabled ("Confirm the official process first") until both the vouch answer and the tick are given, and resets the tick on a request change or a failed decision; GoalReferrer.tsx sends `ethicsConfirmed: true` on approve; `/api/company-referrals/:requestId/review` refuses an approve without `ethicsConfirmed === true` with the one-click 400 message before any block check or write, decline unchanged. Red-first tests: claimedReview.test.tsx (tick required with vouch, unchecked default, resets on request change and error, decline needs none, D-585 order kept), privateReferralRoutes.review.test.ts (no/false/string/numeric confirmation refused 400 before any write; approve succeeds; decline without it succeeds), goalReferrer.vouch.test.tsx sends ethicsConfirmed; related server tests updated to send it (referralVouch, documentAccessLifecycle, referralBlockAvailability, referralOperatingSystemRoutes, blockEnforcement). Focused suites 43 files 552/552; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` OK; captures at 1280/390 with 0 overflow and 0 page errors in design/goal-ui/captures/refer-claimed-review-ethics/ (PROOF.md, results.json). Required CI and live readback pending.
