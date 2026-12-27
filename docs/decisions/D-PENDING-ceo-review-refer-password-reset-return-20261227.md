---
id: D-PENDING
date: 2026-12-27
status: active
affects: REFER-password-reset-return
---
**Register `REFER-password-reset-return`: a referrer who forgets their work-email password loses the waiting request the email link carried — the password form's Forgot password? link, the forgot page's links and the reset page's Go to sign in drop the safe `returnTo`, and the emailed reset link carries only `intent=referrer` — so the recovery path ends on `/referrer-setup` instead of `/referrer?request=<id>` (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, referrer journey focus), D-1269, D-1281, D-1081, D-153, D-434, D-437 and D-200. Registers [REFER-password-reset-return](../plans/REFER-password-reset-return.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `90da9decb`, live web and API `b05c337c0d8c39d2d1516da14f3f086185b02011`)

Live reads (headless Chromium via Playwright 1.62.1 against `https://skipwait.me`, signed out, at 1280×840 and 390×844 — identical at both widths):

| Start | Action | Result |
|---|---|---|
| `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` | press **Sign in with password instead** | **Forgot password?** href = `/forgot-password?intent=referrer` — the `returnTo` is dropped |
| `/forgot-password?intent=referrer` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` — the supplied `returnTo` is ignored |
| `/reset-password?intent=referrer&token=…&returnTo=%2Freferrer%3Frequest%3D123` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` — the supplied `returnTo` is ignored |

Code read on main `90da9decb`:

- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:67` — `<Link href="/forgot-password?intent=referrer">Forgot password?</Link>`; the form takes no `returnTo`.
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100` already computes `referrerReturnTo = safeReturnTo(requestedReturnTo, INTENT_RETURN_TO.referrer)` and uses it for every sign-in completion (`:119`, `:157`, `:205`), but `GoalReferrerCodeForm.tsx:119` renders `ReferrerPasswordForm` with no destination.
- `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:25-26` — `signInHref = referrerIntent ? referrerSignInHref() : "/sign-in"` (no `returnTo`); used by the back link (`:58`) and the sent-state link (`:66`); the POST body carries only `{ email }` (`:47`).
- `client/src/pages/goal/sign-in/GoalResetPassword.tsx:58-60` — `signInHref = referrerIntent ? referrerSignInHref() : "/sign-in"` and `newLinkHref = referrerIntent ? "/forgot-password?intent=referrer" : "/forgot-password"`; used by Back to sign in (`:179`), Go to sign in (`:142`) and Send a new link (`:134`). It never reads `returnTo`.
- `shared/passwordAuth.ts:28` — `passwordForgotRequestSchema = z.strictObject({ email: emailSchema })` takes no `returnTo`.
- `server/passwordResetRoutes.ts:35` — `ctx.defer(() => startPasswordReset(ctx, client, body.email))` forwards only the email.
- `server/passwordLinks.ts:25-30,55` — `passwordResetLink(origin, token, intent?)` adds `intent=referrer` for a work email (`D-1081`, `REFER-password-reset-intent`) and never a `returnTo`; the emailed reset link is `/reset-password?token=…&intent=referrer`.
- `server/passwordResetRoutes.ts:77` — the work-email reset confirm answers `redirectTo: "/sign-in?intent=referrer"` with no `returnTo`.

**Why it matters now.** D-1269 (`REFER-door-arrival-return`, PR #5682) and D-1281 (`REFER-request-verify-return`, PR #5745) carry the waiting request (`/referrer?request=<id>`) from the referral-request email through `/refer`, the header Sign in and the `/verify` gate. D-1081 (`REFER-password-reset-intent`) carried `intent=referrer` through the Forgot/Reset pages and explicitly left `returnTo` out ("keep any returnTo if the form has one; the form does not today"). The password-recovery route is the one remaining hop on the same sign-in page that drops the destination: a returning referrer (password-first, D-494) who forgot the password presses Forgot password? on the sign-in page the request email sent them to, resets, and lands on `/referrer-setup` rather than the waiting request.

**Not covered.** Board (1,600+ rows on main `90da9decb`), decisions and open pull requests checked 27 Dec 2026: no open row or pull request touches forgot/reset password or `ReferrerPasswordForm`; the only open row that mentions reset email is owner `AUTH-reset-two-emails` (WorkOS dashboard URL); `REFER-password-reset-intent` (D-1081) and `REFER-password-form-touch-targets` (D-1229) are done and scope only intent and touch targets; `REFER-request-verify-return` (D-1281) owns the shell Sign in, `referrerPageReturnTo` and the verify gate, not the password form or the forgot/reset pages.

## (2) Ruling

Register Tier 2 row `REFER-password-reset-return` (lane `refer-password-reset-return`, branch `agent/queue/refer-password-reset-return`, packet `docs/plans/REFER-password-reset-return.md`, task row `docs/plans/tasks/1490-REFER-password-reset-return.json`, `syncedTo: D-1295`, `dependsOn: []`, owns `client/src/lib/referrerSignIn.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`, `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`, `client/src/pages/goal/sign-in/GoalSignInPage.tsx`, `client/src/pages/goal/sign-in/GoalForgotPassword.tsx`, `client/src/pages/goal/sign-in/GoalResetPassword.tsx`, `client/src/pages/signInGoal.test.tsx`, `shared/passwordAuth.ts`, `server/passwordLinks.ts`, `server/passwordResetRoutes.ts`, `server/passwordReset.test.ts`, `server/passwordAuthContract.test.ts`, the packet, its task row file and `docs/plans/assignments.json`). It becomes P1 because this decision names it under `Affects tasks:`.

- **One helper carries the destination.** `client/src/lib/referrerSignIn.ts` gains `referrerForgotPasswordHref(returnTo?)`: `safeReturnTo(returnTo)` (already in the file), `intent=referrer` always, and `returnTo` only when it is a safe same-origin path other than the `/referrer-setup` default — so a form with no destination renders exactly today's `/forgot-password?intent=referrer` and no existing pin changes.
- **The password form carries the sign-in page's returnTo.** `ReferrerPasswordForm` takes an optional `returnTo?: string` and builds its Forgot password? link through the helper; `GoalReferrerCodeForm` takes and forwards it; `GoalSignInPage` passes `referrerReturnTo` to both `GoalReferrerCodeForm` renders (`:157`, `:205`).
- **Forgot and reset pages read the safe returnTo and keep it on their links and on the reset email.** `GoalForgotPassword` and `GoalResetPassword` read `returnTo` from the query through `safeReturnTo`; with `intent=referrer`, `signInHref = referrerSignInHref(returnTo)` (Back to sign in, Go to sign in, and the forgot sent state), and the invalid reset state's Send a new link uses `referrerForgotPasswordHref(returnTo)`. `GoalForgotPassword` posts `returnTo` beside the email when the intent is referrer.
- **The reset email's link carries the destination for a work-email account.** `shared/passwordAuth.ts` makes `returnTo` optional on `passwordForgotRequestSchema` (`returnToSchema`, the same field `passwordSignInRequestSchema` already has); `server/passwordResetRoutes.ts` passes `body.returnTo` into `startPasswordReset`; `server/passwordLinks.ts` threads it through `requestWorkosPasswordReset` and `passwordResetLink(origin, token, intent?, returnTo?)`, validated with `safeSignInReturnTo(value, origin)` (`@shared/authReturnTo`, which drops off-origin, `/api/` and auth pages). `intent=referrer` and `returnTo` are added only for a `referrer_work_email` reset; a seeker's reset link and every seeker link stay byte-identical to today.
- **Red-first tests.** `client/src/lib/referrerSignIn.test.ts` — helper keeps `/referrer?request=123`, drops the default and rejects `//host`, `https://evil` and whitespace. `client/src/pages/signInGoal.test.tsx` — password-mode Forgot password? keeps the sign-in page's `returnTo`; `/forgot-password?intent=referrer&returnTo=…` back/sent links and the POST body carry it; `/reset-password?intent=referrer&token=…&returnTo=…` back/Go to sign in/Send a new link carry it; unsafe values fall back to `/referrer-setup`. `server/passwordReset.test.ts` — `passwordResetLink(origin, token, "referrer", "/referrer?request=123")` appends the encoded `returnTo`; a seeker link (no intent) never carries it; an unsafe value is dropped; the forgot route with `returnTo` emails a work-email reset link carrying `intent=referrer&returnTo=%2Freferrer%3Frequest%3D123`. `server/passwordAuthContract.test.ts` — `passwordForgotRequestSchema` accepts an optional `returnTo` and still refuses `intent=referrer`, unknown fields and oversized values; update the "forgot takes only an email" test accordingly.
- **Docs in the same PR:** the packet, its task row file and `docs/plans/assignments.json` — row state only.
- No change to the neutral forgot answer, the password policy, the WorkOS call, the reset token, email copy, routes, login rule, any schema or migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## (3) Why 7/10, and the case against

The waiting request is the one thing the referral-request email and D-1269/D-1281 spent two rows protecting, and D-494's password-first returning referrer is the audience most likely to take this path; the fix is one helper, one optional prop and one optional request field, all validated by the existing `safeReturnTo`/`safeSignInReturnTo` rules. **Strongest counterargument:** the request is not lost — it stays in the referrer's queue and `/inbox`, and the landing on `/referrer-setup` is one click from the queue; the reset path is a rare recovery flow and the fix touches a shared API contract (`passwordForgotRequestSchema`). Rated 7 not higher because it is friction on a recovery path rather than a blocked journey, the failed reset link's `returnTo` still needs care so it is never a loop target, and the shape of the profile is the same as the one D-1281 rated 8 on an active arrival.

## (4) Unchanged

No scope, status, runtime, switch, schema, migration, price, money, login, identity, privacy, legal-text or ranking-order change beyond registering the row. No report is rewritten; no block is lifted.

Affects tasks: REFER-password-reset-return
