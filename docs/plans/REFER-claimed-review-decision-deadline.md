# REFER-claimed-review-decision-deadline: the claimed review page never shows the 48-hour decision deadline

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4700.md) · `agent/queue/refer-claimed-review-decision-deadline` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens the "A referral request is waiting for you" email (or the `/verify?returnTo=` gate) and lands on `/referrer?request=<id>` to decide. The request is held for them and lapses after 48 hours, returning to colleagues, but the page never says so — while the queue shows "Decide within N hours" for the same claim or allocation.

## Evidence (28 Dec 2026, origin/main `990435741`; code read and a vitest probe on the real `GoalReferrer`, `MyCompanyInbox` and `buildClaimedAskDetailView`)

- **The rule.** D-038 (a): "A claim ('I'm on it') lapses after 48 h without an accept or decline (reminder at 24 h): the ask returns to colleagues and that claim spends no credit." `shared/referral.ts:107-108` `CLAIM_LAPSE_HOURS = 48`, `claimLapseAtMs` (`:115-117`) and `allocationLapseAtMs` (`:121-125`) both add 48 h. The server enforces it in `lapseClaimTx` (`server/db.ts:5170-5195`, action `claim_lapse`) and `lapseAllocationTx` (`:5200-5215`, action `allocation_lapse`), swept at `:5488-5512`; the referrer is notified (`claimLapsedReferrerNotice` / `allocationLapsedReferrerNotice`).
- **The queue shows the deadline.** `server/db.ts:3934-3966` builds `decisionDueAtByRequest` for the viewer's own claimed or allocated pending ask and returns `decisionDueAt` at `:3986`; `client/src/pages/MyCompanyInbox.tsx:113-118` `decisionDue` renders "Decide within N hours" / "Decision due now", shown in the list row meta at `:492`. `client/src/pages/myCompanyInbox.pendingStates.test.tsx:326-336` pins "Decide within 30 hours" for the viewer's own claim and nothing for an unclaimed ask.
- **The claimed detail computes it too.** `getClaimedCompanyReferralDetail` sets `decisionDueAt` for a pending ask this referrer holds — `server/db.ts:5611` (claim: `claimLapseAtMs`) and `:5617` (allocation: `allocationLapseAtMs`) — and returns it at `:5623`.
- **The allow-list drops it.** `server/referrerAskView.ts:29-50` `detailRowSchema` has no `decisionDueAt`; `:53-70` `ClaimedAskDetailView` has no `decisionDueAt`; `:79-107` `buildClaimedAskDetailView` builds the view without it. `GET /api/company-referrals/:requestId` (`server/privateReferralRoutes.ts:2251-2270`) returns `{ request: { ...view, companyName, companyInitials } }`, so the field never reaches the client.
- **The client has no deadline line.** `client/src/components/referrer/ClaimedReview.tsx:27` `ClaimedCompanyRequest` is `{ id, status?, targetRoleUrl, companyDomain, candidateName, candidateMessage?, attachments }` — no `decisionDueAt`; the decision block (`:76-135`) renders the vouch choice, official-process tick, no-show consequence, Approve/Decline, note and handoff with no deadline. `GoalReferrer.tsx:463-467` reads the detail and `:529` renders `ClaimedReview`. Grep: zero occurrences of "due", "deadline" or "Decide within" in `GoalReferrer.tsx` and `ClaimedReview.tsx`.
- **The email link lands on this page.** `shared/referrerRequestEmail.ts:51-62` builds `/refer?company=…&request=<id>&role=…`; the door's commit link (`client/src/components/refer/PolicyCheck.tsx:30,78-79`) uses `referrerSignInHref(returnTo)` with `referDoorSignInReturnTo` (`client/src/lib/referrerSignIn.ts:50-55`), which returns `referDoorArrivalReturnTo` = `/referrer?request=<id>` (`shared/referDoorArrival.ts:87-90`); `GoalSignInPage.tsx:125,201,249` navigates to `referrerReturnTo`; `GoalReferrer.tsx:463-467,529` loads and renders `ClaimedReview`. The `/verify?returnTo=/referrer?request=<id>` gate (`GoalReferrer.tsx:346,530`; D-1281) lands there too.
- **Probe (28 Dec 2026, origin/main `990435741`, temporary vitest file, 3/3 passed):**
  1. `buildClaimedAskDetailView` on a pending row carrying `decisionDueAt` (30 h ahead) → `"decisionDueAt" in view === false`.
  2. `GoalReferrer` at `/referrer?request=901` with a pending detail payload carrying `decisionDueAt` (30 h ahead) → "Approve referral" renders, `queryByText(/Decide within/)` is `null` and `queryByText(/Decision due/)` is `null`.
  3. `MyCompanyInbox` with the same request's inbox row carrying `decisionDueAt` (30 h ahead) → "Decide within 30 hours" renders.
- **Not covered** (28 Dec 2026, origin/main `990435741`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open PR names the claimed review page missing the decision deadline. Sibling claimed-review rows cover other defects (`REFER-claimed-review-note` D-1820 done, `REFER-claimed-review-passed-state` D-4250 row 4260, `REFER-claimed-review-load-error` D-1345, `REFER-claimed-review-revisit-state` D-1388, `REFER-claimed-review-zero-files` D-1282, `REFER-claimed-review-ethics` D-970); `#831 F1` is the conversation page's deadline line (the pending conversation reads the preview, which carries no `decisionDueAt`, and deliberately promises no deadline there); `D-038-A` is the queue's deadline line; open PRs #6588, #6586, #6582, #6581, #6577, #6576, #6566, #6561, #6557, #6549, #6545, #6544, #6542, #6539, #6538, #6532, #6529, #6523, #6522, #6521, #6519, #6508, #6504, #6501, #6500, #6497, #6491, #6487, #6482, #6479, #6476, #6473, #6472, #6468, #6458, #6450, #6449, #6439, #6437, #6436, #6430, #6428, #6426 touch none of these files for this defect.

## What to build (`owns`)

`server/referrerAskView.ts`, `server/referrerAskView.test.ts`, `client/src/components/referrer/ClaimedReview.tsx`, `client/src/components/referrer/claimedReview.test.tsx`, this packet and its row file.

- In `server/referrerAskView.ts`, add `decisionDueAt: z.string().nullish()` to `detailRowSchema` and `decisionDueAt?: string | null` to `ClaimedAskDetailView`, and carry it through `buildClaimedAskDetailView` only for a pending request (the store already computes it for the viewer's own claim/allocation and returns null once accepted; omit it when absent or not pending).
- In `client/src/components/referrer/ClaimedReview.tsx`, add `decisionDueAt?: string | null` to `ClaimedCompanyRequest` and render the queue's own deadline line (`MyCompanyInbox.tsx:113-118`: "Decision due now" / "Decide within N hours") in the decision block, only when the request is pending and the value parses to a valid timestamp; render nothing when absent, null or invalid (no invented deadline).
- Red-first tests: `server/referrerAskView.test.ts` (a pending row with `decisionDueAt` keeps it; an accepted row does not carry it) and `client/src/components/referrer/claimedReview.test.tsx` (a pending request with `decisionDueAt` 30 h ahead shows "Decide within 30 hours"; absent, null and invalid values show nothing; the existing privacy, approve, decline, handoff and zero-file cases stay green).
- **Not in scope:** no change to the queue, the conversation page, the email-review page, the API route shape beyond the allow-listed field, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the deadline line is the queue's own words for the same claim/allocation; absent, null or invalid values render nothing, never a guessed deadline.
- **Any referrer, any device:** 390, 320 and 1280 on `/referrer?request=<id>` with a pending detail payload; the line sits in the decision block and adds no control.
- **Accessibility and phone rules:** plain text in the existing decision block; no new target, no new dialog, no layout shift.
- **Empty, error, offline:** the loading, load-error, accepted, passed and zero-file states are unchanged; an accepted request carries no deadline.

## Acceptance

- Red-first pins in `server/referrerAskView.test.ts` and `client/src/components/referrer/claimedReview.test.tsx`: fail before (the view drops `decisionDueAt`; the page shows no deadline) and pass after; both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/referrerAskView.test.ts client/src/components/referrer/claimedReview.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/referrer?request=<id>` with a pending detail payload carrying `decisionDueAt` 30 h ahead: the decision block shows "Decide within 30 hours"; with `decisionDueAt` absent or null it shows nothing; 0 horizontal overflow.
- No server route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `990435741`: `shared/referral.ts:107-125`; `server/db.ts:3934-3966,3986,5170-5215,5488-5512,5611,5617,5623`; `server/referrerAskView.ts:29-107`; `server/privateReferralRoutes.ts:2251-2270`; `client/src/components/referrer/ClaimedReview.tsx:27,76-135`; `client/src/pages/goal/referrer/GoalReferrer.tsx:346,463-467,529-530`; `client/src/pages/MyCompanyInbox.tsx:113-118,492`; `client/src/pages/myCompanyInbox.pendingStates.test.tsx:326-336`; `shared/referrerRequestEmail.ts:51-62`; `client/src/components/refer/PolicyCheck.tsx:30,78-79`; `client/src/lib/referrerSignIn.ts:50-55`; `shared/referDoorArrival.ts:87-90`; `client/src/pages/goal/sign-in/GoalSignInPage.tsx:125,201,249`.
- Vitest probe: real `buildClaimedAskDetailView`, `GoalReferrer` and `MyCompanyInbox`, 28 Dec 2026.
- Related rows: D-038, D-038-A, D-1115, D-1269, D-1281, D-019, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-claimed-review-decision-deadline: in progress — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-28 — branch agent/queue/refer-claimed-review-decision-deadline.
