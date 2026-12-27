# REFER-claimed-review-revisit-state: reopening the referral-request email link (`/referrer?request=<id>`) after accepting shows the pending review form again

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1388.md) · `agent/queue/refer-claimed-review-revisit-state` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens the new-request email, signs in through the door, and lands on `/referrer?request=<id>` (the claimed review). They accept. Later they reload the page, press Back, or reopen the same email link on a phone mail client — and the page asks them to review the request all over again: "Maya Rao is requesting your referral" with **Approve referral**, **Decline respectfully** and **Hand off to a colleague**, showing the accepted person's name and resume inside a pending-decision frame, with no sign that they already accepted. If they pass instead, reopening the link says "This private request is not available to your verified employee account." — a sentence that blames the account for the referrer's own pass.

## Evidence (28 Dec 2026, main `ab414b366`; local dev-server fixture probe at 1280x900 and 390x844)

- **This page is where the new-request email lands.** `shared/referrerRequestEmail.ts:51-61, 88` builds `/refer?company=<company>&request=<id>&role=…`; the `/refer` door's commit (`client/src/components/refer/PolicyCheck.tsx:78`) opens `/sign-in?intent=referrer&returnTo=…`; `referDoorArrivalReturnTo` (`shared/referDoorArrival.ts:87-90`) returns `/referrer?request=<n>` and the sign-in returns there (D-1269, `REFER-door-arrival-return`).
- **What `/referrer?request=<id>` does on load.** `client/src/pages/goal/referrer/GoalReferrer.tsx:410-423` reads `GET /api/company-referrals/<id>`; `:416` stores `payload.request`; `:453-456` renders `DecisionRecorded` only when the local `decision` state was set by a press in the same page load (`:349`) and otherwise renders `<ClaimedReview request={claimedRequest} …>` for any loaded request. `ClaimedCompanyRequest` (`client/src/components/referrer/ClaimedReview.tsx:27`) carries no `status`.
- **The server returns accepted requests with their status and revealed fields.** `server/db.ts:5530` selects `pending`, every post-approval status and `closed`; `server/referrerAskView.ts:83` sets `accepted = isPostApprovalReferralStatus(status)` (`shared/referral.ts:28-34`: `approved`, `intro_made`, `interview`, `offer`, `closed`); `:97` adds `candidateName`; `:100` adds `vouchBasis`; `server/privateReferralRoutes.ts:2194-2218` answers `{ request: view }`.
- **Measured — accepted revisit renders the pending decision form.** Local Vite dev server from main `ab414b366`, mocked API, `/referrer?request=9` with `GET /api/company-referrals/9` answering the accepted view (`status: "approved"`, `revision: 2`, `candidateName: "Maya Rao"`, `vouchBasis: "known_work"`, `documentAccessActive: true`, open resume `id: 41`, `url: "/api/documents/41"`):
  - 1280x900 and 390x844: headings `Maya Rao is requesting your referral`, `Your next step`, `Reviewing costs you nothing.`, `Role and documents`; buttons `Approve referral`, `Decline respectfully`, `Hand off to a colleague`; no `Referral approved.`, no alert; the open resume is listed and selectable as a pending-review document.
  - The recorded state the person expects after accepting is `DecisionRecorded` (`ClaimedReview.tsx:252-265`): `Referral approved.`, `You can now continue privately with this Job Seeker.`, `Message Job Seeker` (`/conversation/<id>?from=inbox`, `GoalReferrer.tsx:453`) and `Return to My Company Inbox`.
- **Measured — passed revisit shows "not available".** With `GET /api/company-referrals/9` answering 404 (what `server/db.ts:5532` does once a pass row exists: `if (!row || (row.passId ?? null) !== null) return undefined`), the page shows heading `Private request` and the alert `This private request is not available to your verified employee account.` at 1280x900 and 390x844 — no next step.
- **What a stale form does if pressed.** Approve replays the earlier acceptance (`server/db.ts:5685-5690`, the same `review:<userId>:approved` operation key) but only after the person re-answers "How do you know this person?" and re-ticks the ethics line; Decline runs `passReferralRequestTx` with `allowedFrom: ["pending"]` (`server/db.ts:3806`) and gets `409 This referral action conflicts with the current state` (`server/db.ts:5695`) as the page alert.
- **Not covered** (28 Dec 2026, main `ab414b366`; board rows and 111 open pull requests checked): `REFER-claimed-review-load-error` (D-1345, PR #6103 open) covers a failed read's honest sentence and `Try again` on the same read and keeps the 404 sentence; `REFER-request-verify-return` (D-1281, done) is the `/verify` return; `REFER-email-review-post-accept` (D-1366, done) is the `/email-review/:linkToken` accept screen; `REFER-verify-invite-header-return` (D-1362, done) is the `/verify` header return. No row, packet or open pull request names the accepted or passed revisit state of `/referrer?request=<id>`.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`** — when the claimed read loads a request whose `status` is a post-approval status (`isPostApprovalReferralStatus`, `shared/referral.ts:31`), render the recorded accepted state: `DecisionRecorded decision="approved"` with the loaded request (`ClaimedReview.tsx:252-265`: `Referral approved.`, `Message Job Seeker` → `/conversation/<id>?from=inbox`, `Return to My Company Inbox`) instead of `ClaimedReview` (for example derive the recorded state at `:416`/`:453-456`). A `pending` status or a missing status keeps today's `ClaimedReview` path; every existing read, error and step-up path is unchanged.
- **`client/src/components/referrer/ClaimedReview.tsx`** — extend `ClaimedCompanyRequest` (`:27`) with the optional `status` the server already sends; no change to `ClaimedReview`'s layout, copy or `DecisionRecorded`.
- **`client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx`** — red-first tests: with `GET /api/company-referrals/77` answering the accepted view (`status: "approved"`, `candidateName: "Maya Rao"`, `vouchBasis: "known_work"`, an open resume), the page shows `Referral approved.`, `Message Job Seeker` and `Return to My Company Inbox` and renders none of `is requesting your referral`, `Approve referral`, `Decline respectfully` or `Hand off to a colleague`; a later post-approval status (`intro_made`, `interview`) behaves the same; the existing pending, vouch, conflict and error cases stay green (and `goalReferrer.loadError.test.tsx` from PR #6103, if landed first, stays green).
- **`docs/plans/REFER-claimed-review-revisit-state.md`**, **its row file** — row state only.

**Known remaining limit (named, not fixed here):** the passed revisit answers 404 (`server/db.ts:5532`) and keeps its sentence; this row does not touch the read route, its status filter or the 404 copy. The failed-read and 404 handling belongs to `REFER-claimed-review-load-error` (PR #6103); whoever lands second merges current main and keeps both.

**Not in scope:** no server, API, schema, migration, switch, environment key, dependency, price, money, login-rule, identity, privacy, legal-text or ranking-order change; no new copy beyond reusing `DecisionRecorded`; no change to the pending review form or to `Message Job Seeker`'s destination.

## 10/10 precheck (D-437)

- **Truth (D-153):** a request this account already accepted says `Referral approved.` with its real next step; a pending request reads exactly as today; no sentence claims anything about the passed state that the server does not return.
- **Any entry path:** reload, browser Back, bookmark and reopening the email link on another device all reach the recorded state after acceptance; pending, code_required, unverified and 404 paths keep their current states.
- **Phone rules:** no layout change; `DecisionRecorded` already renders at 390 and 1280 (`REFER-review-phone-decision`), and the mandatory controls are its two existing `GoalButton`s.
- **Privacy:** the loaded view is the same account's own accepted view (D-019(e)); nothing new is stored, sent or shared, and the passed state is not probed by this row.

## Acceptance

- Red-first tests in `client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx` fail before the change (the accepted view renders `Approve referral`) and pass after; existing pins in the file stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Fixture probe after the change at 1280 and 390: an accepted `GET /api/company-referrals/<id>` renders `Referral approved.`, `Message Job Seeker` and `Return to My Company Inbox` and no decision form; a pending payload renders the unchanged review form. Live signed-in readback is verified where an accepted live request is available; otherwise the fixture probe plus the component tests are the proof and that limit is stated.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `ab414b366`: `client/src/pages/goal/referrer/GoalReferrer.tsx:343,349,410-423,453-456`; `client/src/components/referrer/ClaimedReview.tsx:27,79,99,101,252-265`; `server/db.ts:5530-5532,5541-5547,5685-5690,5695,3806,5748-5805`; `server/referrerAskView.ts:56-100`; `server/privateReferralRoutes.ts:2194-2218`; `shared/referral.ts:28-34`; `shared/referrerRequestEmail.ts:51-61,88`; `shared/referDoorArrival.ts:87-90`; `client/src/components/refer/PolicyCheck.tsx:78`.
- Tests: `client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx`.
- Probe: local Vite dev server from main `ab414b366`, mocked API fixtures (pending + accepted + 404/passed), `/referrer?request=9` at 1280x900 and 390x844.
- Rows and packets: `REFER-claimed-review-load-error` (D-1345, PR #6103), `REFER-request-verify-return` (D-1281), `REFER-email-review-post-accept` (D-1366), `REFER-verify-invite-header-return` (D-1362), `REFER-door-arrival-return` (D-1269); D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-claimed-review-revisit-state: registered by CEO review (D-085, D-515 stand-in, referrer journey: review, accept) on `docs/ceo-review-refer-claimed-revisit-20261228`; `todo`, no implementation yet.
- REFER-claimed-review-revisit-state: in progress — DeepSeek V4.1 Flash 1214 · 05bd — 2026-12-28 — branch agent/queue/refer-claimed-review-revisit-state
