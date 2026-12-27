# REFER-password-reset-return: a referrer who forgets their work-email password loses the waiting request the email link carried

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP · P1 (named by its registration decision).** [Decision](../decisions/D-PENDING-ceo-review-refer-password-reset-return-20261227.md) · `agent/queue/refer-password-reset-return` · no dependencies · owns `client/src/lib/referrerSignIn.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`, `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`, `client/src/pages/goal/sign-in/GoalSignInPage.tsx`, `client/src/pages/goal/sign-in/GoalForgotPassword.tsx`, `client/src/pages/goal/sign-in/GoalResetPassword.tsx`, `client/src/pages/signInGoal.test.tsx`, `shared/passwordAuth.ts`, `server/passwordLinks.ts`, `server/passwordResetRoutes.ts`, `server/passwordReset.test.ts`, `server/passwordAuthContract.test.ts`, this packet, its task row file and `docs/plans/assignments.json`. Implementation needs a separate assignment.

**Human:** a referrer clicks the referral-request email link (`/refer?company=…&request=<id>&role=…`), answers the employer-policy question and continues with their work email. Sign-in opens on the work-email path with the request as its destination (`/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<id>`). They are a returning referrer who saved a password (D-494), they forgot it, and they take **Sign in with password instead → Forgot password?**. From that click on, the waiting request's destination is gone: the forgot page's **Back to sign in**, the reset page's **Back to sign in** and **Go to sign in**, and the emailed reset link all go to the default `/referrer-setup`, so after resetting and signing in they land on setup, not on the request the email named. Nothing tells them the request was left behind.

## Evidence (27 Dec 2026; main `90da9decb`, live web and API `b05c337c0d8c39d2d1516da14f3f086185b02011`)

Live reads (headless Chromium via Playwright 1.62.1, signed out, `https://skipwait.me`, 1280×840 and 390×844 — same result at both widths):

| Start | Action | Result |
|---|---|---|
| `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` | press **Sign in with password instead** | **Forgot password?** href = `/forgot-password?intent=referrer` — `returnTo` dropped |
| `/forgot-password?intent=referrer` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` |
| `/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` — supplied `returnTo` ignored |
| `/reset-password?intent=referrer&token=…&returnTo=%2Freferrer%3Frequest%3D123` | read **Back to sign in** | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` — supplied `returnTo` ignored |

Code read on main `90da9decb`:

- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:67` — `<Link href="/forgot-password?intent=referrer">Forgot password?</Link>`; the form has no `returnTo` prop.
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100` already computes `referrerReturnTo = safeReturnTo(requestedReturnTo, INTENT_RETURN_TO.referrer)` and uses it for every sign-in completion (`:119`, `:157`, `:205`); `GoalReferrerCodeForm.tsx:119` renders `ReferrerPasswordForm` with no destination.
- `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:25-26` — `signInHref = referrerIntent ? referrerSignInHref() : "/sign-in"` (no `returnTo`), used by the back link (`:58`) and the sent-state link (`:66`); `:47` posts only `{ email }`.
- `client/src/pages/goal/sign-in/GoalResetPassword.tsx:58-60` — `signInHref = referrerIntent ? referrerSignInHref() : "/sign-in"`, `newLinkHref = referrerIntent ? "/forgot-password?intent=referrer" : "/forgot-password"`; used by Send a new link (`:134`), Go to sign in (`:142`) and Back to sign in (`:179`). It never reads `returnTo`.
- `shared/passwordAuth.ts:28` — `passwordForgotRequestSchema = z.strictObject({ email: emailSchema })` takes no `returnTo`.
- `server/passwordResetRoutes.ts:35` — `ctx.defer(() => startPasswordReset(ctx, client, body.email))`.
- `server/passwordLinks.ts:25-30,55` — `passwordResetLink(origin, token, intent?)` adds `intent=referrer` for a work-email account (D-1081) and never a `returnTo`; the emailed link is `/reset-password?token=…&intent=referrer`.
- `server/passwordResetRoutes.ts:77` — the work-email reset confirm answers `redirectTo: "/sign-in?intent=referrer"` with no `returnTo` (the reset page ignores `redirectTo` and uses its own link).

**Why it matters now.** D-1269 (`REFER-door-arrival-return`, PR #5682) and D-1281 (`REFER-request-verify-return`, PR #5745) carry `/referrer?request=<id>` from the referral-request email through `/refer`, the header Sign in and the `/verify` gate. D-1081 (`REFER-password-reset-intent`) carried `intent=referrer` through the Forgot/Reset pages and explicitly left `returnTo` out ("keep any returnTo if the form has one; the form does not today"). The password-recovery path is the remaining hop on the same sign-in page that drops the destination.

**Not covered.** Board (1,600+ rows), decisions and open pull requests checked 27 Dec 2026: no open row or PR touches forgot/reset password or `ReferrerPasswordForm`; owner `AUTH-reset-two-emails` is the WorkOS dashboard URL; `REFER-password-reset-intent` (D-1081) and `REFER-password-form-touch-targets` (D-1229) are done and scope only intent and touch targets; `REFER-request-verify-return` (D-1281) owns the shell Sign in, `referrerPageReturnTo` and the verify gate, not the password form or the forgot/reset pages.

## What to build (`owns`)

- **`client/src/lib/referrerSignIn.ts`** — add `referrerForgotPasswordHref(returnTo?)`: `safeReturnTo(returnTo)` (already in this file), `intent=referrer` always, and `returnTo` only when the safe value is not the `/referrer-setup` default, so a form with no destination renders exactly today's `/forgot-password?intent=referrer`. Reuse `safeReturnTo`; no second rule.
- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`** — optional `returnTo?: string` prop; the Forgot password? link uses `referrerForgotPasswordHref(returnTo)` in place of the literal `/forgot-password?intent=referrer`. Keep the touch-target classes, labels and behaviour unchanged.
- **`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`** — optional `returnTo?: string` prop forwarded to `ReferrerPasswordForm` (`:119`).
- **`client/src/pages/goal/sign-in/GoalSignInPage.tsx`** — pass `returnTo={referrerReturnTo}` to both `GoalReferrerCodeForm` renders (`:157` compact and `:205` desktop). No change to the code, passkey, email-link or seeker forms.
- **`client/src/pages/goal/sign-in/GoalForgotPassword.tsx`** — read `returnTo` from the query through `safeReturnTo`; when `intent=referrer`, `signInHref = referrerSignInHref(returnTo)` (Back to sign in `:58` and the sent-state link `:66`), and `send()` posts `{ email, returnTo }` when `intent=referrer` (`{ email }` unchanged otherwise). The neutral answer, the copy and the Work email label stay as they are.
- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx`** — read `returnTo` from the query through `safeReturnTo`; when `intent=referrer`, `signInHref = referrerSignInHref(returnTo)` (`:142`, `:179`) and `newLinkHref = referrerForgotPasswordHref(returnTo)` (`:134`). Absent or unsafe `returnTo` keeps today's behaviour.
- **`shared/passwordAuth.ts`** — `passwordForgotRequestSchema = z.strictObject({ email: emailSchema, returnTo: returnToSchema })` (the `returnToSchema` the sign-in request already uses: optional string, max 2048). Nothing else changes; the server validates it with `safeSignInReturnTo`.
- **`server/passwordResetRoutes.ts`** — pass `body.returnTo` to `startPasswordReset(ctx, client, body.email, body.returnTo)` (`:35`).
- **`server/passwordLinks.ts`** — `startPasswordReset(ctx, client, email, returnTo?)` and `requestWorkosPasswordReset(ctx, client, email, purpose, returnTo?)` thread it; `passwordResetLink(origin, token, intent?, returnTo?)` adds `returnTo` only when `intent === "referrer"` and `safeSignInReturnTo(returnTo, origin)` accepts it (`@shared/authReturnTo`: same origin, no `/api/`, no auth pages). `startPasswordSetup` and `passwordSteps.ts` callers keep their current arguments.
- **Red-first tests:**
  - `client/src/lib/referrerSignIn.test.ts` — `referrerForgotPasswordHref("/referrer?request=123")` is `/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123`; `referrerForgotPasswordHref()` and `("/referrer-setup")` are `/forgot-password?intent=referrer`; `//host`, `https://evil.example` and whitespace fall back to the default link.
  - `client/src/pages/signInGoal.test.tsx` — at `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123`, Sign in with password instead → Forgot password? keeps the `returnTo`; `/forgot-password?intent=referrer&returnTo=…` Back to sign in (and the sent state) and its POST body carry it; `/reset-password?intent=referrer&token=…&returnTo=…` Back to sign in, done-state Go to sign in and invalid-state Send a new link carry it; unsafe values fall back to `/referrer-setup`; deep links with no `returnTo` render exactly today's hrefs (existing pins stay green).
  - `server/passwordReset.test.ts` — `passwordResetLink("https://skipwait.me", TOKEN, "referrer", "/referrer?request=123")` appends `returnTo=%2Freferrer%3Frequest%3D123`; `passwordResetLink(origin, TOKEN, undefined, "/referrer?request=123")` and a seeker reset email never carry it; `//evil.example`, `https://evil.example`, `/api/health` and `/sign-in` are dropped; the forgot route with `{ email: workEmail, returnTo: "/referrer?request=123" }` emails a link carrying `intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` (and a neutral `{ ok: true }` answer unchanged).
  - `server/passwordAuthContract.test.ts` — `passwordForgotRequestSchema` accepts an optional `returnTo` of at most 2048 characters and still refuses `intent=referrer`, unknown fields and oversized values; update the "forgot takes only an email" test to state the new optional field.
- **`docs/plans/REFER-password-reset-return.md`**, **`docs/plans/tasks/1490-REFER-password-reset-return.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: the sign-in, code, passkey, email-link or seeker forms; the `/referrer` dialog form (`GoalOtpSignIn`); the WorkOS call, reset token, password policy, neutral forgot answer, email copy, `sendResetDone`'s `redirectTo`, routes, login rule, schema or migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, desktop and phone:** a referrer who arrives from the request email, forgets the password and recovers it keeps the waiting request on every link and after the reset email; a referrer with no destination sees the same pages as today.
- **Seekers and other accounts:** the seeker forgot/reset flow, the seeker reset link and every `{ email }`-only caller are byte-identical; the forgot answer stays neutral and reveals nothing about whether an account exists.
- **Safety:** `returnTo` is validated by `safeReturnTo` on the client and `safeSignInReturnTo` on the server (same origin, no `/api/`, no auth pages, bounded length); an off-origin or looping value is dropped, never followed.
- **Failure stays honest:** an expired/invalid reset link keeps `returnTo` on Send a new link; offline and error states unchanged; no new dependency, key, table, cost or paid service.

## Acceptance

- Red-first tests in the four test files above fail before the change and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the affected vitest files (`client/src/lib/referrerSignIn.test.ts`, `client/src/pages/signInGoal.test.tsx`, `client/src/pages/loginRule.test.tsx`, `server/passwordReset.test.ts`, `server/passwordAuthContract.test.ts`), `pnpm build` and required CI green on the exact head (D-082).
- Live readback after release at 1280 and 390, signed out: `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` → password form → Forgot password? keeps `returnTo`; `/forgot-password?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123` Back to sign in → `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123`; a work-email reset email link carries `intent=referrer&returnTo=…`; `/reset-password?intent=referrer&token=…&returnTo=…` Go to sign in keeps it; a seeker reset link is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 27 Dec 2026 (web and API `b05c337c0d8c39d2d1516da14f3f086185b02011`): the four rows in the table above at 1280×840 and 390×844.
- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:67`; `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:119`; `client/src/pages/goal/sign-in/GoalSignInPage.tsx:100,119,157,205`; `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:25-26,47,58,66`; `client/src/pages/goal/sign-in/GoalResetPassword.tsx:58-60,134,142,179`; `shared/passwordAuth.ts:28`; `server/passwordResetRoutes.ts:35,77`; `server/passwordLinks.ts:25-30,55`; `client/src/lib/referrerSignIn.ts`.
- D-1269, D-1281, D-1081, D-1229, D-494, D-437, D-153, D-434, D-200.

## Status

- REFER-password-reset-return: todo — registered by CEO review (decision file `D-PENDING-ceo-review-refer-password-reset-return-20261227`, 27 Dec 2026) — ZCode DeepSeek V4.1 Flash 1214 — no implementation yet.
- REFER-password-reset-return: done — 81be156966 — DeepSeek V4.1 Flash · d1e3 — 2026-12-27 — branch agent/queue/refer-password-reset-return — `referrerForgotPasswordHref(returnTo)` keeps a safe destination with intent=referrer (the `/referrer-setup` default is omitted); `ReferrerPasswordForm`/`GoalReferrerCodeForm`/`GoalSignInPage` pass `referrerReturnTo`; `GoalForgotPassword` and `GoalResetPassword` read the safe `returnTo` for Back/Go to sign in, the sent state, Send a new link and the forgot POST body; `passwordForgotRequestSchema` takes an optional bounded `returnTo`, threaded through `startPasswordReset`/`requestWorkosPasswordReset`/`passwordResetLink` (referrer resets only, validated by `safeSignInReturnTo`). Red first: 15 failed in `referrerSignIn.test.ts`, `signInGoal.test.tsx`, `passwordReset.test.ts` and `passwordAuthContract.test.ts`, 129/129 after; 6 related suites 90/90; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local suite 33,413 passed (9 environment/pre-existing failures: 5 server files pass in isolation; 4 script tests hit local hook/path/pending-decision state); live readback pending deploy.
