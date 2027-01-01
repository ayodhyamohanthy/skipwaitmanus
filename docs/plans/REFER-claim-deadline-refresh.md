# REFER-claim-deadline-refresh: the post-claim decision deadline is missing on `/conversation/:id` and the claimed review until a reload

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-200000000000000000000.md) · `agent/queue/refer-claim-deadline-refresh` · no dependencies.

**Human:** A referrer opens a new referral request from their Inbox (`/inbox` → `/conversation/:id?from=inbox`) or a directly assigned request from the request email (`/referrer?request=<id>`). The page claims the ask on mount (REFER-clarify-claim-event, D-4600), which starts the 48-hour decision clock (D-038-A). On `/queue` the same claim opens a "Decide within N hours" line under the title, because the queue quietly re-reads the preview after the claim (D-50000000). On these two pages the request was read before the claim, when it carried no deadline, and is never re-read, so the referrer sees no "Decide within N hours" until they reload — the clock is running while the screen says nothing.

## Evidence

The full evidence is in the decision, recorded on origin/main `da07d5e686` (31 Dec 2026; code read only, no signed-in live probe):

- **Auto-claim on `/conversation/:id`.** `client/src/pages/conversation/ReferrerConversation.tsx:202` (`decidingPending`) and its effect `:204-216` call `onClaim`; `client/src/pages/ReferralConversation.tsx:118-120` `claimForReview` calls `claimReferralRequest(id, fetchToken)` (`POST /api/company-referrals/:requestId/claim`, `client/src/lib/threadApi.ts:295-297`). The effect then only sets local `claimState` (`ReferrerConversation.tsx:208-210`); the request is not re-read.
- **The pre-claim read has no deadline for a pool ask.** `loadThread` reads `GET /api/company-referrals/:requestId/preview` first (`client/src/lib/threadApi.ts:236-256`) and copies `decisionDueAt: request.decisionDueAt ?? null` (`:253`). `getUnclaimedCompanyReferralPreview` (`server/db.ts:4085`) computes the due time only when `holder` is true — `holder` requires `referrerId === userId` (`:4111-4112`) and `decisionDueAt` is computed only then (`:4113`). A pool ask has `referrerId === null`; `listCompanyReferralInboxByState` scope `"new"` includes `!row.referrerId` (`server/db.ts:4005`) and `/inbox` links it to `/conversation/${row.id}?from=inbox` (`client/src/components/inbox/inboxThreads.ts:142`).
- **The server has the deadline after the claim.** `claimCompanyReferralRequest` (`server/db.ts:5196`) writes the `claim` event (`:5246`); `decisionDueAtForHolder` (`:5275-5292`) returns `48 h` from the latest `claim`. The claim response (`claimResponseView`, `server/referrerAskView.ts:189-191`) carries no due time. The display reads only `request.decisionDueAt` (`ReferrerConversation.tsx:287,307`, `data-testid="conversation-decision-due"`).
- **`/queue` already does the re-read (D-50000000).** `client/src/pages/MyCompanyInbox.tsx:321-333`: after `claim` it quietly fetches `/preview` and sets `preview.decisionDueAt` (`:327-331`). The conversation page never got that step.
- **The claimed review has the same gap for a directly assigned ask.** `GoalReferrer.tsx:472-499` loads `GET /api/company-referrals/:id` (`getClaimedCompanyReferralDetail`, `server/db.ts:5737`; `decisionDueAt` at `:5792`). For a pending ask directly assigned by a personal link (`referrerId === userId`, no claim event, no allocated slot) `decisionDueAtForHolder` returns `null` (`:5277-5290`). The claim effect (`GoalReferrer.tsx:506-517`) claims it and only sets `claimState` (`:512`); `ClaimedReview` renders the deadline only from `request.decisionDueAt` (`client/src/components/referrer/ClaimedReview.tsx:33-36,83,108`). An allocated ask already carries the allocation deadline from the first read.
- **Covered elsewhere.** D-25000 carries `decisionDueAt` through the preview for the viewer's own claim/allocation and renders it on `/conversation/:id`; D-4700 added it to `/referrer?request=<id>`; D-50000000 added the queue detail line and the post-claim re-read; D-2100000000 added it to `/email-review/:linkToken`. None refreshes the request after the auto-claim on these two pages.
- **Not covered** (31 Dec 2026, origin/main `da07d5e686`; `docs/plans/rows/`, `docs/decisions/` and all 157 open pull requests' files checked): no row, packet, decision or open PR covers the post-claim refresh. The one open PR touching `GoalReferrer.tsx` (#4173) changes other lines.

## What to do (`owns`)

`client/src/pages/ReferralConversation.tsx`, `client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/conversation/referralConversation.claimDeadline.test.tsx` (new), `client/src/pages/goal/referrer/goalReferrer.claimDeadline.test.tsx` (new), this packet and its row file.

1. **`/conversation/:id`.** Once `claimReferralRequest` resolves in `claimForReview` (`ReferralConversation.tsx:118-120`), re-read `GET /api/company-referrals/:id/preview` through `authedFetch` and pass the answer's `decisionDueAt` back to `ReferrerConversation` so it updates the loaded `request` (for example an `onClaimed` callback that sets `decisionDueAt` on the current request, or lift the claim effect). Keep the claim idempotent (`claim:<userId>`), keep the `claimState` remount of `PreAcceptQuestionPanel`, and keep today's behaviour when the re-read has no due time or fails (no invented deadline, deciding is never blocked). The step-up reload path (`access.status === "verified"`) stays unchanged.
2. **`/referrer?request=<id>`.** In `GoalReferrer.tsx`'s claim effect (`:506-517`), after the claim resolves re-read `GET /api/company-referrals/${claimedRequestId}` via `companyFetch` and update `claimedRequest` with the answer (so `ClaimedReview` renders the server's `decisionDueAt`); keep `setClaimState("claimed")` and the refusal branch.
3. **Red-first tests.**
   - `client/src/pages/conversation/referralConversation.claimDeadline.test.tsx` (new; scaffold from `referralConversation.stepup.test.tsx`): an unclaimed pending preview with no `decisionDueAt`, a successful claim POST, and a post-claim preview carrying `decisionDueAt` renders `[data-testid="conversation-decision-due"]` with `Decide within 48 hours` without a reload; the claim posts once; a refused claim keeps the existing error and no deadline; an allocated preview that already carries a deadline still renders it.
   - `client/src/pages/goal/referrer/goalReferrer.claimDeadline.test.tsx` (new; scaffold from `goalReferrer.clarify.test.tsx`): `/referrer?request=<id>` with a pending direct-assigned detail with no `decisionDueAt`, claim POST success, and a detail re-read carrying `decisionDueAt` shows the line; the refusal path is unchanged.
4. **Validate.** `pnpm check`, the new suites and the existing suites (`referralConversation*.test.tsx`, `goalReferrer*.test.tsx`, `referrerConversation*.test.tsx`), `pnpm build`, and required CI on the exact head.

**Not in scope:** the server's deadline computation, `decisionDueAtForHolder`, `getUnclaimedCompanyReferralPreview`, `getClaimedCompanyReferralDetail`, `claimCompanyReferralRequest`, the claim route and response shape, `/queue` (already re-reads), `/email-review/:linkToken`, copy, the 48-hour rule, schema, migrations, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`referralConversation.claimDeadline.test.tsx` and `goalReferrer.claimDeadline.test.tsx`: on origin/main `da07d5e686` the post-claim preview/detail read never happens and no `conversation-decision-due` / `Decide within` line renders, so the assertions fail; after the change they pass and the refusal and pre-existing-deadline cases stay green.

## 10/10 precheck (D-437)

- **Any referrer, any device:** the deadline appears on the page right after the claim on desktop and phone, from the server's own value; a failed re-read leaves the page exactly as today (no invented number, deciding still works).
- **Truth:** the line is the same `Decide within N hours` wording and the same server `decisionDueAt` `/queue` and the sibling surfaces use.
- **Privacy and consent:** the same gated preview/detail read the page already makes; no new field or actor.
- **Failure stays honest:** a refused claim keeps the existing error; a failed re-read shows no deadline rather than a guess; the claim remains idempotent.

## Acceptance

- Red-first tests fail on origin/main `da07d5e686` and pass after; `referralConversation*.test.tsx`, `goalReferrer*.test.tsx` and `referrerConversation*.test.tsx` stay green.
- `pnpm check`, the affected suites and `pnpm build` pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- No change to the server deadline computation, claim route/response, `/queue`, schema, migration, switch, environment key, dependency, price, money, privacy, legal text or ranking order.

## Sources

- `client/src/pages/conversation/ReferrerConversation.tsx:202,204-216,287,307`; `client/src/pages/ReferralConversation.tsx:118-120`; `client/src/lib/threadApi.ts:236-256,295-297`; `client/src/pages/goal/referrer/GoalReferrer.tsx:472-499,506-517`; `client/src/components/referrer/ClaimedReview.tsx:33-36,83,108`; `client/src/components/inbox/inboxThreads.ts:142`; `client/src/pages/MyCompanyInbox.tsx:321-333`.
- `server/db.ts:4005,4085,4111-4113,5196,5246,5275-5292,5737,5792`; `server/privateReferralRoutes.ts:2324-2334`; `server/referrerAskView.ts:189-191`.
- `docs/plans/REFER-conversation-decision-deadline.md` (D-25000), `REFER-claimed-review-decision-deadline` (D-4700), `REFER-queue-detail-decision-deadline` (D-50000000), `REFER-email-review-decision-deadline` (D-2100000000), `REFER-clarify-claim-event` (D-4600); `shared/referral.ts` (`claimLapseAtMs`).
- D-038-A, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-claim-deadline-refresh: registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept) on `docs/ceo-review-refer-claim-refresh-deadline-20261231`. `todo`, no claim or build yet.
- REFER-claim-deadline-refresh: in progress — DeepSeek · 591d — 2026-12-31 — branch agent/queue/refer-claim-deadline-refresh
- REFER-claim-deadline-refresh: done — PR #7651 merged into main as `941542e04`, 31 Dec 2026; row marked done by RESYNC after the landed report (D-942, D-200000000000000000000).
