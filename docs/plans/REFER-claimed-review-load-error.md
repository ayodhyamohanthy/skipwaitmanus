# REFER-claimed-review-load-error: a failed request read on /referrer?request=<id> says the request is not available and offers no retry

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1345.md) · `agent/queue/refer-claimed-review-load-error` · no dependencies. Implementation needs a separate assignment.

**Human:** A verified referrer opens the referral-request email link (or the `/verify` "Review the request" link), which lands on `/referrer?request=<id>` — the claimed-review screen. One transient 500, timeout or dropped connection on `GET /api/company-referrals/<id>` replaces the server's own message with the fixed sentence "This private request is not available to your verified employee account." and leaves only the Back link to `/inbox`: no Try again, and a false statement about their verification at the moment they are trying to help. The sibling `/email-review` page, `/queue`'s preview error and `GoalReferrer`'s own verification error all show an honest message with a retry.

## Evidence (27 Dec 2026; main `aeb2d774ab7d25b13bc8f9ab9a2df5864e4f0e45`)

- **Where the page is reached.** `/referrer?request=<id>` renders `GoalReferrer` (`client/src/App.tsx:347` → `client/src/pages/Referrer.tsx` → `client/src/pages/goal/referrer/GoalReferrer.tsx:455-463`). The referral-request email link carries the request through sign-in (`referDoorSignInReturnTo` → `referDoorArrivalReturnTo`, `client/src/lib/referrerSignIn.ts:46-51`; D-1269 `REFER-door-arrival-return`) and the `/verify` done panel links "Review the request" to the same path (`client/src/pages/goal/verify/GoalVerify.tsx:134-136,173`; D-1281 `REFER-request-verify-return`).
- **The read and its failure branch.** For a verified session with `request=<id>`, `GoalReferrer.tsx:410-423` reads `GET /api/company-referrals/<id>` through `companyFetch` (`:383-389`). Any rejection runs the catch at `:417-420`: `if (hasClaimedRequestId) setInboxError("This private request is not available to your verified employee account.");` (`:419`), then `finally` sets `inboxReady` true (`:421`).
- **What the page shows.** `:455-463`: with no `claimedRequest`, it renders `ReviewFrame` (`client/src/components/referrer/ClaimedReview.tsx:37-48`; one Back link to `/inbox`) and one `<p role="alert">{inboxError || "This private request is not available to your verified employee account."}</p>` (`:461`). There is no Try again control and the effect (`:423` dependencies) never re-runs after a failure.
- **What the server actually answers.** `GET /api/company-referrals/:requestId` (`server/privateReferralRoutes.ts:2178-2201`): `400` invalid, `401` sign in, `403 work_email_code_required` from the session gate (`server/referrerSessionGate.ts:112` lists this GET), `404` `"This private request is not assigned to your verified employee account"` (`:2186`), `500` `"We could not load this private referral request"` (`:2189`, `:2198`), and the block-check 503. The catch replaces the 500's message and every network failure with the 404-flavoured sentence.
- **Pinned by a temporary probe** (27 Dec 2026, main `aeb2d774a`): rendering `GoalReferrer` with `/api/company-referrals/77` answering 500 `{"error":"We could not load this private referral request"}` shows alert `"This private request is not available to your verified employee account."`, zero buttons and only the link `/inbox`; the same happens when the fetch rejects with `TypeError: Failed to fetch` (2/2 assertions passed). No test in `client/src/pages/goal/referrer/` pins the claimed-review unavailable state; `referrer-review-unavailable` occurs only at `GoalReferrer.tsx:458`.
- **The sibling shape.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:63-76` distinguishes offline, network and server messages and `:357-379` renders the message with a `Try again` button that calls `loadReview()`; `client/src/pages/MyCompanyInbox.tsx:618-619` renders `GoalErrorState` "We could not load this request" with `Try preview again`, and `:403` the queue load error with `Try again`; `GoalReferrer.tsx:473` renders its own verification error with `GoalErrorState` and a retry.
- **Not covered.** Row register `docs/plans/rows/` (1,630 JSON files, 1,629 rows, on main `aeb2d774a`) and 110 open pull requests checked 27 Dec 2026: no row, packet or decision names this claimed-review load error; the open pull requests touching `GoalReferrer.tsx` are the stale unrelated #4173 (D-973). `REFER-claimed-review-zero-files` (D-1282) changed `ClaimedReview.tsx`'s zero-file copy and approve block; `REFER-invite-share-stepup-dead-end` (D-1333) covers `/request-share/:token` and `/r/:token`.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**
  - In the claimed-request read (`:410-423`), separate a 404 from a failed read. On a 404 (and only a 404) keep the request-not-available sentence (the server's `"This private request is not assigned to your verified employee account"` or the current sentence). On any other failure — 500, 503, a rejected fetch, an unreadable body — show an honest sentence: the server's own message when it answered one (`companyFetch`'s thrown `Error.message`), otherwise an offline/network sentence in the same pattern as `GoalEmailReviewAction.tsx:63-76` — never "not available to your verified employee account".
  - Render a `Try again` button beside that alert (`GoalButton`), which resets the error/ready state and re-runs the same request read (e.g. a retry counter in the effect deps, clearing `inboxReady` and `inboxError` before the read).
  - If the read answers `403 work_email_code_required`, call `notifyWorkEmailCodeRequired()` from `@/lib/referrerStepUpApi` (the pattern at `MyCompanyInbox.tsx:174`; `useReferrerAccess` listens and flips the page to the step-up) instead of showing an error.
  - Keep the loading skeleton, the claimed-review happy path, `ClaimedReview`, the `decide()` error handling (which also uses `inboxError`), and the overview/setup branches unchanged.
- **`client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx`** (red first) — reuse the harness in `goalReferrer.vouch.test.tsx` (mocked `useReferrerAccess`, `useAuth`, `wouter` with `request=77`, stubbed `fetch`): 500 on `GET /api/company-referrals/77` renders the server's message (or the honest network sentence) and a `Try again` button, not the not-available sentence; clicking `Try again` calls the read again and renders the claimed review on success; a 404 renders the not-available sentence; a rejected fetch renders the honest offline/network sentence with `Try again`.
- **`docs/plans/REFER-claimed-review-load-error.md`** and its row file **`docs/plans/rows/1621-REFER-claimed-review-load-error.json`** — row state only.

**Not in scope:** no change to the login rule, the session gate, the API contract, any server route, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order; no change to `ClaimedReview.tsx`, the queue, `/email-review`, the decision error handling or the overview/setup branches.

## 10/10 precheck (D-437)

- **Truth (D-153):** a failed read never claims the request is not available to the referrer's account; the server's own message appears when there is one, and a network failure says so.
- **Any referrer, desktop and phone:** the failed state shows the alert and a real `Try again` (`GoalButton`, 44px on phones); retrying in place recovers to the claimed review; a 404 still reads as not available; keyboard and screen-reader focus reach `Try again` after the alert.
- **Failures stay honest:** loading keeps the skeleton; the error state has a retry; no false success; nothing new is sent to the server on the retry except the same GET.

## Acceptance

- Red-first `client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx` fails before the change (the not-available sentence on a 500 and no `Try again`) and passes after; existing `client/src/pages/goal/referrer/*.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/referrer/goalReferrer.loadError.test.tsx client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390 where a signed-in credential exists (otherwise state it is unverified live and give the component test): the 500/network failed state shows the honest sentence and `Try again`; `Try again` recovers.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `aeb2d774a`: `client/src/pages/goal/referrer/GoalReferrer.tsx:383-389,410-423,455-463,473`; `client/src/components/referrer/ClaimedReview.tsx:37-48`; `client/src/lib/referrerSignIn.ts:46-51`; `client/src/pages/goal/verify/GoalVerify.tsx:134-136,173`; `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:63-76,357-379`; `client/src/pages/MyCompanyInbox.tsx:174,403,618-619`; `server/privateReferralRoutes.ts:2178-2201`; `server/referrerSessionGate.ts:112`; `client/src/lib/referrerStepUpApi.ts`.
- Tests: `client/src/pages/goal/referrer/goalReferrer.vouch.test.tsx` (harness), `client/src/pages/goal/referrer/goalReferrer.stepUp.test.tsx`, `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx`.
- Packets and rows: `REFER-door-arrival-return` (D-1269), `REFER-request-verify-return` (D-1281), `D-057-stepup-access-error` (done), `REFER-claimed-review-zero-files` (D-1282), `REFER-invite-share-stepup-dead-end` (D-1333); D-057, D-437, D-153, D-434, D-085, D-515, D-200.

## Status

- REFER-claimed-review-load-error: registered by CEO review (D-085, D-515 stand-in, referrer journey focus: sign-in, review, accept) on `docs/ceo-review-refer-claimed-review-load-error-20261227`; `todo`, no implementation yet.
- REFER-claimed-review-load-error: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 1533 — 2026-12-27 — branch agent/queue/refer-claimed-review-load-error
