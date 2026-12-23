# REFER-review-link-dead-end: an expired, used or invalid private review email link is a dead end

- **Row:** `REFER-review-link-dead-end` · Tier 2 · lane `refer-review-link-dead-end` · branch `agent/queue/refer-review-link-dead-end`
- **Registered by:** D-952 CEO review (Dec 19 2026), D-437, D-153, D-434, D-085
- **Owns:** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/goalEmailReview.test.tsx`, `client/src/pages/goal/email-review/goalEmailReview.stepUp.test.tsx`, `docs/plans/REFER-review-link-dead-end.md`, `docs/plans/assignments.json`

## Goal contribution

An employee who opens a SkipWait review email after the link expired or was already used must reach their decision queue or inbox in one tap, never retry a dead link (D-437 no dead ends, D-153 plain action and outcome).

## Named moment

An employee gets a SkipWait review email, opens it later (or clicks it a second time after deciding), signs in with their work email, and lands on "Review link unavailable" with only "Try again". They cannot tell whether the request is gone or what to do next; a retry re-fetches the same deterministic failure.

## Evidence (19 Dec 2026, live API/web `1341d952`)

- Live at 390 with a signed-in referrer session: `https://skipwait.me/email-review/invalid-token-xyz` renders the heading "Review link unavailable", the alert "This private review link is invalid", and one button "Try again" — no link to `/inbox`, `/queue`, `/referrer` or help.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`:
  - `:320-343` `state === "error"` shows "Review link unavailable", the error, "Try again", and "Open My Company Inbox" only when `decisionFailed` (a failed decision POST), so a link that fails to load has no next step; `:269` a missing token shows the heading alone.
  - `:107-117` the step-up panel's failed access read offers only Try again, and its unverified-work-email message gives no sign-in/verify route.
  - `:160` loads `GET /api/referrer-review-links/:linkToken` and shows `payload.error`.
- `server/privateReferralRoutes.ts:1820-1837`: a malformed token answers `400 { error: "This private review link is invalid" }`; other failures answer `409 { error }` from the store.
- `server/db.ts:3370-3375` `resolveReferrerReviewEmailLink` throws `"This private review link is unavailable"` for a consumed link, an expired link, a request no longer pending, a link assigned to another referrer, or a work email no longer verified for the company. A one-time review link reaches this error in ordinary use (a second click, a later visit from a mail app, a decision already made elsewhere).
- Existing tests: `client/src/pages/goal/email-review/goalEmailReview.test.tsx:205-247` pin Try again recovery and the server reason for an unavailable link; they do not require a next step for a link that cannot load.

## Required change

Client-only, on the goal email-review page (`GoalEmailReviewAction.tsx`):

- In `state === "error"`, always show a truthful next step beside Try again: a working link to My Company Inbox (`/inbox`), and for a signed-in reader whose work email is not verified in the session, a route to finish work-email verification (the existing referrer sign-in/verify path). Keep Try again for transient errors (network/offline, 5xx/503); never leave a deterministic invalid/unavailable link with only a dead retry.
- Give the `:269` missing-token state and the `:111/:116` step-up failure and unverified messages a plain next step too.
- Do not change the review decision POST or one-click rules, the step-up gate, the sign-in rule (D-030/D-057/D-245/D-494), any server route or message, or any privacy boundary.
- Red-first tests in `goalEmailReview.test.tsx`: an invalid/unavailable link error renders the exact server reason and a working link to `/inbox` (Try again still present for transient cases); the unverified step-up message offers the sign-in/verify route; the existing retry-recovery, offline and step-up cases stay green.

## Out of scope / unchanged

No server route, schema, migration, login rule, identity, privacy, legal text, price, money, switch, environment key or dependency change; no change to the review link token's lifetime, one-time use or server messages. Client-only copy and links on the goal email-review page.

## Acceptance and proof

Red-first `goalEmailReview.test.tsx` fails before and passes after; affected email-review component suites stay green; `pnpm check` and `pnpm build`; snapshots/captures at 390 and 1280 of the error state with the next step (D-547); required CI green and normal protected landing.

## Status

- REFER-review-link-dead-end: done — c0eb22719 — new-provider-19/deepseekv4.1-flash-1214 · 4b8b — 2026-12-21 — branch agent/queue/refer-review-link-dead-end. Client-only on `GoalEmailReviewAction.tsx`: the error state always shows **Open My Company Inbox** (`/inbox`) beside **Try again** with the exact server reason; the missing-token state gets the same next step; the step-up unverified message offers `referrerSignInHref(returnTo)` ("Verify your work email") and a failed access read offers `/inbox` beside Try again. Red-first tests in `goalEmailReview.test.tsx` and `goalEmailReview.stepUp.test.tsx` (6 new cases); 1280/390 captures and proof in `design/goal-ui/captures/refer-review-link-dead-end/`; `pnpm check`, `pnpm build` and required CI green; live readback pending.
