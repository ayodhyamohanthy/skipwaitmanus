# REFER-email-review-post-accept: the private review link ends an accepted referral with no path to the conversation

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1366.md) · `agent/queue/refer-email-review-post-accept` · no dependencies. Implementation needs a separate assignment.

**Human:** The review-request email is how a verified employee first hears about a waiting referral request, and its link opens `/email-review/:linkToken`. After they answer "How do you know this person?", confirm the official-process line and press **Accept & connect**, the page says "Request accepted." and offers only **Open My Company Inbox**. The next thing they need is the private conversation with the job seeker — the claimed review's recorded state puts **Message Job Seeker** first (`ClaimedReview.tsx:263`) and the `/queue` accept callback opens the conversation directly (`MyCompanyInbox.tsx:262`). On this page the request id needed for that link is already in state from the review read, so the next step is one conditional button away.

## Evidence (27 Dec 2026; main `e3456f6f3`)

- **Where the review emails go.** `server/poolReviewEmail.ts:136`, `server/referralReviewDispatch.ts:39,52` and `server/reviewDeliveryRetry.ts:127` build `reviewUrl` as `${origin}/email-review/${encodeURIComponent(linkToken)}`; `client/src/App.tsx:213` routes `/email-review/:linkToken` to `client/src/pages/EmailReviewAction.tsx` → `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`.
- **What the accepted state renders today.** `GoalEmailReviewAction.tsx:463-486`: `accepted` is `state === "approved"`, the heading is `Request accepted.` (`:471`), the saved vouch answer prints at `:472-474`, and the only action is `<GoalButton variant="primary" className="w-full" onClick={() => go("/inbox")}>Open My Company Inbox</GoalButton>` (`:481-483`). No **Message Job Seeker** button, no conversation link, no sentence telling the referrer the next step is the conversation.
- **What the sibling accept surfaces do.** `client/src/components/referrer/ClaimedReview.tsx:252-265` `DecisionRecorded` renders "You can now continue privately with this Job Seeker." (`:261`), primary **Message Job Seeker** (`:263`) calling `onMessage(request.id)`, and ghost "Return to My Company Inbox" (`:264`); `GoalReferrer.tsx:453` maps `onMessage` to `go(`/conversation/${requestId}?from=inbox`)`. `client/src/pages/MyCompanyInbox.tsx:262` navigates straight to `go(`/conversation/${requestId}?from=inbox`)` after an accepted decision.
- **The request id is already on the page.** `server/privateReferralRoutes.ts:1995` answers `{ review: { ready: true, requestId: link.requestId, ... } }`; `GoalEmailReviewAction.tsx:41` parses `requestId` as an optional positive integer, `:172` stores it, and `:203` and `:232` set it from both review-load paths. The approved render at `:463-486` keeps the same state object, so `requestId` remains available when `decide("approved", ...)` (`:246-268`) returns.
- **The existing pin carries no id.** `client/src/pages/goal/email-review/goalEmailReview.test.tsx:110-136` mocks the review as `{ review: { ready: true } }` (`:113`), and at `:134-135` clicks `Open My Company Inbox` and expects `go` with `/inbox`; there is no case with a `requestId` and no conversation assertion.
- **Not covered (27 Dec 2026).** Board rows on `e3456f6f3` and open pull requests checked: `REFER-email-review-rules` (D-893), `REFER-email-review-evidence` (D-908), `REFER-email-review-no-show` (D-1344) and `REFER-review-link-dead-end` (D-952) are the other changes on this page and none touches the accepted state; `REFER-conversation-stepup` (D-923) and `REFER-conversation-touch-targets` (D-1311) cover the conversation page. No open pull request names an email-review post-accept next step.
- **Static proof only.** Reaching the accepted state needs a valid one-time review token, so the registration relies on the source lines above and the existing review-page test harness; no signed-in live readback was taken.

## What to build (`owns`)

- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`**
  - In the accepted branch (`:463-486`), when `accepted && requestId` is known, render the claimed review's recorded next step: the sentence "You can now continue privately with this Job Seeker." under `Request accepted.`; a primary `GoalButton` labelled **Message Job Seeker** that calls `go(`/conversation/${requestId}?from=inbox`)`; and the existing `Open My Company Inbox` control kept as the secondary ghost action with its `/inbox` target. Keep one `h1`, one primary/black commit, the "Recorded" status, the stored-vouch line and the page frame.
  - When `requestId` is absent, keep today's single primary `Open My Company Inbox` button and render no **Message Job Seeker** control, so an older API during a deploy never produces a dead button.
  - Leave the `passed` state, the decline path (`:436-446`), loading, code_required, error and missing-token states, the decision POST body, the review `GET`, the step-up island and every fetch unchanged.
- **`client/src/pages/goal/email-review/goalEmailReview.test.tsx`** (red first, same mocked-auth/wouter harness as today)
  - Give the acceptance test's mocked review payload `requestId: 42` (or the numeric id the test chooses); after `Request accepted.`, assert **Message Job Seeker** is present and clicking it calls `go("/conversation/42?from=inbox")`, and that `Open My Company Inbox` still calls `go("/inbox")`.
  - Add a companion case where the review payload has no `requestId` (the current `{ review: { ready: true } }` shape): after accepting, no **Message Job Seeker** button renders and `Open My Company Inbox` remains the only action.
  - Keep the decline test asserting no **Message Job Seeker** button, and keep the `assertGoalPage` calls green.
- **`docs/plans/REFER-email-review-post-accept.md`** and its row file **`docs/plans/rows/1627-REFER-email-review-post-accept.json`** — row state only.

**Not in scope:** no change to the server, `server/privateReferralRoutes.ts`, the review-link payload, the claimed review page, the queue, the conversation pages, copy outside the accepted state, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the accepted state names the real next step and the button opens exactly the conversation `/conversation/<id>?from=inbox` that the claimed review and queue already use; nothing is promised beyond it.
- **Any referrer, desktop and phone:** the accepted state shows the next step and both actions at 1280, 390 and 320 with one primary and one secondary; keyboard and screen-reader order reads the sentence before the actions; the existing `GoalFrame` keeps the page usable on a phone.
- **Failures stay honest:** no new request is added, so acceptance cannot be made more fragile; a missing `requestId` falls back to today's working inbox button rather than a dead action; the conversation route's own loading/error states stay unchanged.
- **Privacy:** the conversation opens only for this accepted request under the existing session and work-email rules; no name, email or other person's data is added to the page.

## Acceptance

- Red-first `client/src/pages/goal/email-review/goalEmailReview.test.tsx` fails before the change (no **Message Job Seeker** button; no `/conversation/42?from=inbox` navigation) and passes after; the existing `client/src/pages/goal/email-review/*.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/email-review/` and `pnpm build` pass, and required CI on the exact head is green (D-082).
- Live readback on a real one-time review token at 1280 and 390, or a plain statement that it is unverified live; real-device proof through the BrowserStack lane names its session id (AGENTS.md).
- No server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `e3456f6f3`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:41,172,203,232,246-268,463-486`; `client/src/components/referrer/ClaimedReview.tsx:252-265`; `client/src/pages/goal/referrer/GoalReferrer.tsx:453`; `client/src/pages/MyCompanyInbox.tsx:255-262`; `client/src/App.tsx:213`; `server/privateReferralRoutes.ts:1995`; `server/poolReviewEmail.ts:136`; `server/referralReviewDispatch.ts:39,52`; `server/reviewDeliveryRetry.ts:127`.
- Tests: `client/src/pages/goal/email-review/goalEmailReview.test.tsx:110-136`; the other files under `client/src/pages/goal/email-review/` (rules, evidence, no-show, step-up).
- Packets and decisions: `REFER-email-review-no-show` (D-1344), `REFER-email-review-evidence` (D-908), `REFER-email-review-rules` (D-893), `REFER-review-link-dead-end` (D-952), `REFER-conversation-stepup` (D-923), `REFER-queue-request-return` (D-1356); D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-email-review-post-accept: registered by a CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept) on `docs/ceo-review-refer-email-review-post-accept-20261227`; row `todo`, no implementation yet.
- REFER-email-review-post-accept: in progress — DeepSeek V4.1 Flash · 820e — 2026-12-27 — branch agent/queue/refer-email-review-post-accept
- REFER-email-review-post-accept: done — d3a6ec653 — DeepSeek V4.1 Flash · 820e — 27 Dec 2026. Accepted state in `GoalEmailReviewAction.tsx` now shows "You can now continue privately with this Job Seeker."; with `requestId` from the review payload it renders primary **Message Job Seeker** → `go(/conversation/${requestId}?from=inbox)` and keeps **Open My Company Inbox** as the secondary ghost `/inbox` action; without `requestId` the single primary inbox button stays. Red-first `goalEmailReview.test.tsx` (updated accept pin + new missing-id case failed before; after 6 files / 40 tests pass); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; fixture-harness browser readback of the built client at `/email-review/<token>` (stubbed signed-in session + `requestId: 42`) shows the sentence, primary Message Job Seeker (44px tall; 300px wide at 390, 230px at 320) and ghost inbox, overflow 0 at 1280/390/320, and the primary navigates to `/conversation/42?from=inbox`; live readback on a real one-time review token stays unverified.
