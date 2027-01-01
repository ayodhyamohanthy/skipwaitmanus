# REFER-signin-email-link-return: the referrer work-email sign-in email's one-click link returns the referrer to the page that sent them

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000.md) · `agent/queue/refer-signin-email-link-return` · no dependencies.

**Human:** a verified employee gets "A referral request is waiting for you" and taps it. The link opens the `/refer` door with arrival card, then `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D9`. They enter their work email and tap Send my code. The email that arrives has the six-digit code and, under it, "Or sign in with one click" — the easier path on a phone. Tapping it opens `/sign-in#email-link&e=…&c=…&p=r` in a new tab; pressing Sign in lands them on `/referrer-setup` (the setup wizard or the saved-ready screen), not the waiting request `/referrer?request=9`. The request they were just emailed about is gone from the screen; they have to find it again in `/queue`. Typing the code in the original tab keeps it, and the seeker plane has carried its `returnTo` in the link since D-1101.

## Evidence

The full evidence is in the decision, recorded on origin/main `e21370c0dd` (31 Dec 2026):
- `server/_core/otpLogin.ts:100-123` — `POST /api/auth/otp/send` reads only `req.body?.email` (`:102`) and calls `workEmailOtpService.sendCode(email, { ip: requestIp(req), plane: "r" })` (`:112`); no `returnTo` is read or passed.
- `server/workEmailOtp.ts:240,270,335` — `sendCode` forwards a returnTo only when `context.seeker` (`:270`) and `signInEmailMessage` puts it in `emailSignInLink` only when `input.seeker && input.returnTo` (`:335`); `workEmailOtpService.sendEmail` sends both planes through `signInEmailMessage` (`:363-366`), so every referrer sign-in code email has the bare `/sign-in#email-link&…&p=r` link.
- `shared/emailSignIn.ts:33-44` — `emailSignInLink` already validates and encodes an optional same-site `returnTo` as `?returnTo=<encoded>` (the fragment unchanged; absent or unsafe = today's link byte for byte).
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:49-50,72,85` — the form already computes `passwordReturnTo` from the URL, but `send` and `resend` post `{ email: normalizedEmail }` only.
- `server/_core/seekerEmailCode.ts:74-79` and `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:52-54,61,72` — the seeker twin reads, validates (`safeSignInReturnTo`), threads and sends `returnTo` on first send and resend.
- The referrer links that set the returnTo: `shared/referrerRequestEmail.ts:51-61,87` (`/refer?company=<company>&request=<id>&role=…`, "Open your referrer page to accept or pass"); `shared/referDoorArrival.ts:87-90` (`/referrer?request=<n>`); `client/src/components/refer/ReferralRequestCard.tsx:27,43,46`; `client/src/lib/referrerSignIn.ts:14,35,50-52`; `client/src/components/refer/PolicyCheck.tsx:34,82`; `client/src/pages/ReferDoor.tsx:39`.
- The one-click landing: `client/src/pages/goal/sign-in/GoalSignInPage.tsx:46,125,206,257` keeps `referrerReturnTo` (fallback `/referrer-setup`); `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:36-39` assigns `postSignInDestination({ plane: "referrer", method: "link", returnTo })`; `client/src/pages/goal/sign-in/postSignInCompletion.ts:48-49` passes a referrer returnTo through unchanged.
- Pins the row updates: `server/workEmailOtp.test.ts:86-93,102-107` (referrer link byte-identical; "never forwards a returnTo on the referrer plane"), `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx:79-88` (bare referrer link lands `/referrer-setup`). D-1101's out-of-scope line kept the referrer OTP link unchanged; this row moves that boundary for the referrer sign-in code email only (the D-494 confirm link `workEmailConfirmMessage`, `server/workEmailOtp.ts:350-362`, stays unchanged).
- Not covered: rows 1564, 1575, 1625, 1600, 1661, 1466 fix other hops; no row, decision or open pull request touches these files or carries the referrer email link returnTo.

## What to do (`owns`)

`server/_core/otpLogin.ts`, `server/_core/otpLogin.test.ts`, `server/workEmailOtp.ts`, `server/workEmailOtp.test.ts`, `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`, `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`, `client/src/pages/goal/sign-in/codeResend.test.tsx`, `client/src/pages/goal/sign-in/mobileSignIn.test.tsx` (the existing referrer send-body pin with `?returnTo=%2Fqueue`), this packet and its row file.

1. **Server send route (`server/_core/otpLogin.ts`).** In `POST /api/auth/otp/send`, read `req.body?.returnTo` and validate it with `safeSignInReturnTo(value, origin)` from `@shared/authReturnTo` (the same helper and origin the seeker route uses at `server/_core/seekerEmailCode.ts:76-77`); pass `...(returnTo ? { returnTo } : {})` to `workEmailOtpService.sendCode`. An absent, malformed or external value is ignored and never shown as an error.
2. **OTP service and message (`server/workEmailOtp.ts`).** Let `sendCode` forward a validated `returnTo` to `sendEmail` for the referrer plane too (`:270`), and let `signInEmailMessage` pass it to `emailSignInLink` for both planes (`:335`). `emailSignInLink` already validates and encodes it. Keep `workEmailConfirmMessage` (the D-494 day-25 / renewal confirm email) unchanged: no returnTo.
3. **Referrer code form (`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`).** Send the form's safe returnTo (`returnTo` prop or the query value `passwordReturnTo` already resolves at `:50`) with the first send and the resend (`:72`, `:85`), omitting it when it is the `/referrer-setup` default so the default email link stays byte-identical (the seeker twin at `GoalSeekerEmailCode.tsx:52-54`). No other client file needs a change: `GoalSignInPage` and `GoalEmailLinkConfirm` already read `?returnTo` from the emailed-link URL and land there.
4. **Red-first tests.**
   - `server/_core/otpLogin.test.ts`: `/api/auth/otp/send` with `returnTo: "/referrer?request=9"` passes that returnTo to `sendCode`; unsafe values (`https://evil.example/x`, `//evil.example/x`, `/sign-in`, `/pricing`, `/api/auth/workos/sign-in`) never reach `sendCode` and the send still answers 200 `{ sent: true }`.
   - `server/workEmailOtp.test.ts`: the referrer sign-in email carries `?returnTo=%2Freferrer%3Frequest%3D9` with the fragment unchanged; the referrer link without a returnTo and the D-494 confirm link stay byte-identical to today; `sendCode` on the referrer plane forwards a returnTo to the sender (replace the two D-1101 referrer pins that asserted the opposite).
   - `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`: a referrer emailed link with `?returnTo=%2Freferrer%3Frequest%3D9` verifies on `/api/auth/otp/verify` and assigns `/referrer?request=9`; a bare referrer link still assigns `/referrer-setup`; an external or malformed query returnTo assigns `/referrer-setup`.
   - `client/src/pages/goal/sign-in/codeResend.test.tsx`: the referrer code form's first send and resend carry the safe returnTo from the page URL; with no returnTo (or the `/referrer-setup` default) the body carries no returnTo.
5. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. No live dispatch is needed: the send route and message builder are covered by route/unit tests with a fake mail dep; the existing production send path is unchanged except the link query.

**Not in scope:**
- The seeker plane's link, the D-494 confirm link (`workEmailConfirmMessage`), `emailSignInLink`'s validation, the `/api/auth/otp/verify` route, the login rule, the door, `GoalSignInPage`'s `referrerReturnTo` computation or `GoalEmailLinkConfirm`'s behaviour.
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `REFER-door-arrival-return`, `REFER-request-verify-return`, `REFER-queue-request-return`, `REFER-password-reset-return`, `REFER-signin-existing-session` or `AUTH-email-link-return`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** the one-click link in the referrer sign-in email lands on the same page the form's own sign-in lands on (`/referrer?request=<id>`, `/queue?request=<id>`, `/verify?returnTo=…`, `/conversation/<id>?from=inbox`, `/email-review/<token>`); a default or unsafe value behaves exactly as today.
- **Privacy and consent:** the link carries only the same-site path the page's own URL already held; no name, email, token or account id is added; the fragment still carries only email, code and plane.
- **No surprise:** absent or unsafe returnTo = today's link byte for byte; an unsafe value is never an error; the D-494 confirm link is unchanged; the code still works once.

## Acceptance

- Red-first tests in `server/_core/otpLogin.test.ts`, `server/workEmailOtp.test.ts`, `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx` and `client/src/pages/goal/sign-in/codeResend.test.tsx` cover the carry, the default-identical link, the unsafe ignore and the landing.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-signin-email-link-return: done — DeepSeek-V4.1-Flash · 97b1 — 2026-12-31 — branch agent/queue/refer-signin-email-link-return — red-first 4 failed before the fix (otpLogin.test.ts returnTo carry; workEmailOtp.test.ts referrer link query and sendCode forwarding; codeResend.test.tsx returnTo), referrer-link landing tests pass on D-1101's existing path; after: otpLogin + workEmailOtp + emailLinkSignIn + codeResend + referrer.otp + seekerEmailCode + emailSignIn 229/229, mobileSignIn 31/31; `pnpm check`, `pnpm build`, design-token audit, lint-deploy-migrations, check-deploy-triggers pass on the branch merged with origin/main `43563646b9`; required CI on PR #7633 pending; no live dispatch needed per packet.
