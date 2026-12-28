# REFER-clarify-claim-event: the released pre-accept anonymous question panel never appears on the live queue or deciding conversation because no live surface claims the request

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4600.md) · `agent/queue/refer-clarify-claim-event` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens a pending request on `/queue` or `/conversation/:id` and wants to ask one factual question before deciding. The released panel (`PRE_ACCEPT_QUESTION_ENABLED = true`, D-475) is mounted there, but its read requires a current `claim` event and no live surface writes one — the goal queue and conversation go straight to `/one-click-review`, and the kit page's `/claim` call was removed with the kit layer (D-048-K-referrer). The panel's GET answers `unavailable` and renders nothing, so the "Decline or ask for context." promise (D-584) names an action no live surface offers.

## Evidence (28 Dec 2026, origin/main `c88f9e27d`; code read)

- **Released and mounted.** `shared/preAcceptQuestion.ts:7` `PRE_ACCEPT_QUESTION_ENABLED = true` (CLARIFY-release, D-475/D-497). `PreAcceptQuestionPanel` mounts on `client/src/pages/MyCompanyInbox.tsx:639` (`viewer="referrer"`), `client/src/pages/conversation/ReferrerConversation.tsx:295` (`deciding`) and `client/src/pages/conversation/SeekerConversation.tsx:271` (`request.status === "pending"`).
- **The read requires a claim event.** `server/preAcceptQuestionStore.ts:258-279` `read` → `loadPair` (`:212`) → `currentClaimOf` (`:129-145`): only the latest claim/release event with action `claim` and `resultingStatus === "pending"` (`:141`) counts. With no claim event, `read` answers `{ ok: true, state: { state: "unavailable" } }` (`:271`), and `PreAcceptQuestionPanel.tsx` returns `null` for `unavailable` (`:283`).
- **Only one function writes a claim event, and no live client calls it.** `server/db.ts:5119` is the only `transitionReferralRequestTx` call with `action: "claim"`, inside `claimCompanyReferralRequest` (`:5070`), exposed at `POST /api/company-referrals/:requestId/claim` (`server/privateReferralRoutes.ts:2274`). A grep of `client/src` for `/claim` finds only ask-invites, personal-invites, `/company/claim` and `/groups/claim`. The old kit `Referrer.tsx` called the route from its "Review candidate" button (`5ec8dd780:client/src/pages/Referrer.tsx:143,194`) and was removed with the kit layer (D-048-K-referrer, `76d8f09e6`). The goal surfaces post decisions directly: `MyCompanyInbox.tsx:285` `/one-click-review`; `client/src/lib/threadApi.ts:276` `decideReview` `/one-click-review`; `GoalReferrer.tsx:507` `/review`; `GoalEmailReviewAction.tsx` `/api/referrer-review-links/:token/decision`. None writes a claim event.
- **The proof called the claim route itself.** `e2e/pre-accept-question.e2e.ts:172-176` explicitly `POST`s `/api/company-referrals/${requestId}/claim` ("the panel needs the current claim") before reading `can_ask` (`:197`) and rendering the panel (`:199`).
- **Not covered** (28 Dec 2026, origin/main `c88f9e27d`; `docs/decisions/`, `docs/plans/rows/` and open pull requests checked): `CLARIFY-ui` (D-475, row 0902) mounted the panel; `REFER-pass-reason-digit-shortcut` (D-1019) fixed the digit shortcut beside it; `REFER-context-copy` (D-550) was retired by D-584; no row, packet, decision or open pull request names the missing claim event or the unreachable panel.

## What to build (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/ReferralConversation.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/lib/threadApi.ts`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx` (or a new `client/src/pages/myCompanyInbox.clarify.test.tsx` added to owns), `client/src/pages/referralConversation.test.tsx`, this packet and its row file.

- **Claim when the referrer opens the review.** In `MyCompanyInbox`, when a pending request is selected for review (the detail opens) and the viewer is verified, `POST /api/company-referrals/:id/claim` once per request (the existing idempotent `claim:${userId}` operation; a replay for an already-claimed or allocated request). In `ReferralConversation`, when a deciding pending referrer thread opens, the same claim. This is the old kit's "Review candidate" action, so a claim event exists and the panel's `can_ask` state is reachable.
- **Refetch the panel after the claim.** Remount or refetch `PreAcceptQuestionPanel` after the claim resolves so it reads `can_ask` instead of the earlier `unavailable`.
- **Keep the decision paths unchanged.** `one-click-review` (queue and conversation accept/decline) and `/review` (claimed review page) already accept a request whose `referrerId` is the viewer, and a pass releases the claim as before; no change to the accept/decline bodies, the claim's existing 48 h deadline, the 5-claim cap or the seeker's "claimed" notice (D-038-A). Show the claim's existing refusal (for example the 5-claim cap) in the surface's existing error area; a failed claim never blocks reading the request or deciding.
- **Red-first tests.** `myCompanyInbox.acceptStep.test.tsx` (or the new `myCompanyInbox.clarify.test.tsx`): selecting a pending request posts `/api/company-referrals/:id/claim` once, and the panel's GET after the claim renders the "Ask one anonymous question" control; a claim refusal shows its message and the request stays readable. `referralConversation.test.tsx`: opening a deciding pending referrer thread posts the claim once and the panel renders `can_ask`; an accepted thread posts no claim. Keep every existing queue, conversation, step-up and rules test green.
- **No change to** the pre-accept question store, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the released "Ask one anonymous question" control appears where the copy promises "Decline or ask for context."; the claim's existing deadline, cap and notice are unchanged and visible.
- **Any entry path and account:** queue detail select, `Read next request`, `/conversation/:id` from the inbox or a link, desktop and phone; a claim refusal leaves the request readable and decidable.
- **Accessibility and phone rules:** the panel's existing controls and 44 px targets are unchanged; the claim adds no new control.
- **Failure stays honest:** a failed claim shows its existing message; the panel's own unavailable/error states stay unchanged.

## Acceptance

- Red-first tests fail before the change and pass after; affected suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main; required CI green on the exact head (D-082).
- After deploy: on `/queue` and `/conversation/:id` a verified referrer opening a pending request sees "Ask one anonymous question" and can send one question; the seeker sees it in the conversation; the accept/decline paths and the claim deadline/cap behave as before.
- No server, API shape, schema, migration, route, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code read 28 Dec 2026 (origin/main `c88f9e27d`): `shared/preAcceptQuestion.ts:7`; `client/src/components/requests/PreAcceptQuestionPanel.tsx:168-283`; `client/src/pages/MyCompanyInbox.tsx:285,639`; `client/src/pages/conversation/ReferrerConversation.tsx:295`; `client/src/pages/conversation/SeekerConversation.tsx:271`; `client/src/pages/ReferralConversation.tsx`; `client/src/lib/threadApi.ts:275-305`; `client/src/pages/goal/referrer/GoalReferrer.tsx:507`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`; `server/preAcceptQuestionStore.ts:129-145,212,258-279`; `server/preAcceptQuestionRoutes.ts:107-135`; `server/db.ts:5070-5120`; `server/privateReferralRoutes.ts:2274-2285`; `e2e/pre-accept-question.e2e.ts:172-199`; `5ec8dd780:client/src/pages/Referrer.tsx:143,194`.
- Decisions and packets: D-4600, D-475, D-584, D-1019, D-038-A, D-048-K-referrer, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-clarify-claim-event: in progress — DeepSeek V4.1 Flash · 74a9 — 2026-12-28 — branch agent/queue/refer-clarify-claim-event
