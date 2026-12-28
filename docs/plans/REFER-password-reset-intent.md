# REFER-password-reset-intent: the referrer password reset path loses the work-email intent

| Field | Value |
|---|---|
| Task / tier | `REFER-password-reset-intent` / Tier 2 |
| Lane / branch | `refer-password-reset-intent` / `agent/queue/refer-password-reset-intent` |
| Packet | `docs/plans/REFER-password-reset-intent.md` |
| Checked | main `392abb73a`, D-1078 |
| Depends on | none |

## Why

A referrer who signs in with a work-email password (D-494) and forgets it is sent through the shared
password-reset pages, which lose the referrer intent at every step:

- Live 22 Dec 2026 (web `d4bf1111f`, API `62eec4c47`), Playwright at 390 on
  `/sign-in?intent=referrer&returnTo=%2Fqueue`: **Sign in with password instead** → **Forgot password?**
  links to `/forgot-password` with no intent; the page's **Back to sign in** links to `/sign-in` (the
  seeker default: Find a referral, personal email or Google) and the field is labelled **Account email**
  with "Enter the email you use for SkipWait."
- The emailed reset link is `https://skipwait.me/reset-password?token=<token>` (`server/passwordLinks.ts:24-28`)
  with no intent; the reset page's **Go to sign in** (`client/src/pages/goal/sign-in/GoalResetPassword.tsx:138`)
  and **Back to sign in** (`:175`) both link to `/sign-in` (seeker default).
- The reset confirm response for a work-email account returns `redirectTo: "/sign-in"`
  (`server/passwordResetRoutes.ts:22,86-89`), and the client ignores `redirectTo` anyway
  (`GoalResetPassword.tsx:105-107` sets `done` only).

Code read (main `392abb73a`):

- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:67` — `<Link href="/forgot-password">Forgot password?</Link>` (no intent/returnTo).
- `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:55` — `back={{ href: "/sign-in", label: "Back to sign in" }}`; `:67` — sent state `<Link href="/sign-in">Back to sign in</Link>`; `:74` — label "Account email", reason "Enter the email you use for SkipWait."
- `client/src/pages/goal/sign-in/GoalResetPassword.tsx:130` — invalid state "Send a new link" → `/forgot-password` (no intent); `:138` — done state `<Link href="/sign-in">Go to sign in</Link>`; `:175` — back `/sign-in`.
- `server/passwordLinks.ts:24-28` — `passwordResetLink(origin, token)` builds `/reset-password?token=...` with no intent; `requestWorkosPasswordReset` knows `ctx.emailStanding(email) === "referrer_work_email"` (`:42`).
- `server/passwordResetRoutes.ts:22` — `sendResetDone` returns `redirectTo: signedIn ? "/explore" : "/sign-in"`; `:86-89` — the work-email reset branch calls `sendResetDone(res, false)`.

No open row or pull request covers this (board and open PRs checked 22 Dec 2026): `AUTH-reset-link-preflight`
(done) is the retired preflight; `AUTH-reset-two-emails` (owner) is the WorkOS dashboard URL; `D-048-p3-signin`
(done) is the goal pages; `REFER-password-signin-landing` (done) is the password sign-in landing; `REFER-otp-landing-repeat`
(D-990, PR #4526) is the code landing marker; `REFER-signin-dialog-phone-action` (D-1078) is the phone dialog fold;
`REFER-surface-signin-intent` (D-721) is the signed-out shell menu and Find-candidates gate. None carries the
referrer intent through forgot/reset password.

## The ruling

A referrer who starts the password reset from a referrer surface stays on the work-email path: the
forgot-password page and the emailed reset link carry the referrer intent, and the back / go-to-sign-in
links open the work-email sign-in (`referrerSignInHref`) instead of the seeker default. Rated 5/10
(changeable): the reset itself works and the sign-in page lets the person switch to Give a referral, so
this is friction on a recovery path, not a blocked journey; but the referrer password path is a D-494
surface and the shared pages currently drop the person on the seeker sign-in (personal email/Google)
right after they reset a work-email password.

Strongest counterargument: the forgot-password page is neutral by design (it must not reveal whether an
account exists or is a work email), so it must not say "work email" or change its answer based on the
address. The fix carries only the surface's intent (`intent=referrer` from the referrer form and from
the reset link built for a work-email account), never an account-existence hint; the neutral answer
stays word for word.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx`**: "Forgot password?" links to
  `/forgot-password?intent=referrer` (keep any returnTo if the form has one; the form does not today).
- **`client/src/pages/goal/sign-in/GoalForgotPassword.tsx`**: read `intent=referrer` from the query
  (`useSearch`); when set, the back link and the sent-state "Back to sign in" use
  `referrerSignInHref()` (work-email sign-in) and the field label/reason say "Work email" /
  "Enter the work email you use for SkipWait." The neutral answer stays unchanged; no account-existence
  hint. Without the intent the page is unchanged.
- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx`**: read `intent=referrer` from the query; when
  set, the done-state "Go to sign in" and the back link use `referrerSignInHref()`, and the invalid
  state's "Send a new link" keeps `?intent=referrer` on `/forgot-password`. Without the intent the page
  is unchanged.
- **`server/passwordLinks.ts`**: `passwordResetLink(origin, token, intent?)` adds `intent=referrer` to
  the reset URL when the address's standing is `referrer_work_email` (the same `ctx.emailStanding(email)`
  check `requestWorkosPasswordReset` already makes at `:42`); no other query param, no token change, no
  email copy change.
- **`server/passwordResetRoutes.ts`**: in the work-email reset branch (`:86-89`), `sendResetDone` returns
  `redirectTo: "/sign-in?intent=referrer"` when `passwordEveryoneOn()` (the reset-only work-email
  answer); keep the seeker `"/sign-in"` and signed-in `"/explore"` answers unchanged.
- **`client/src/pages/signInGoal.test.tsx`** and **`server/passwordReset.test.ts`**: red-first tests —
  the referrer password form's Forgot password link carries `intent=referrer`; `/forgot-password?intent=referrer`
  back and sent links are the work-email sign-in and the label says Work email; `/reset-password?intent=referrer`
  done and back links are the work-email sign-in and the invalid state's new-link keeps the intent;
  `passwordResetLink` adds `intent=referrer` only for a `referrer_work_email` standing; the reset
  confirm for a work-email account returns `redirectTo: "/sign-in?intent=referrer"` while a seeker
  reset keeps `"/sign-in"` and the neutral forgot answer is unchanged.
- **This packet**, **`docs/plans/tasks/1372-REFER-password-reset-intent.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No login method, password policy, WorkOS call, email copy, route path, API shape, schema, migration,
switch, environment key, dependency, price, money, identity, privacy or legal-text change. The
forgot-password page stays neutral (no account-existence hint).

## 10/10 precheck (D-437)

- **Any referrer, any device:** from `/sign-in?intent=referrer` (and the `/referrer` dialog) the
  password form's Forgot password link opens the work-email forgot page; after the reset link, the
  reset page's Go to sign in opens the work-email sign-in; the back links keep the referrer on the
  work-email path. A seeker's flow is unchanged.
- **Truth and privacy:** the forgot answer stays neutral and identical whether or not the account
  exists; no new field, no account-existence hint, no email copy change.
- **Failure stays honest:** expired/invalid reset link keeps the intent on "Send a new link"; offline
  and error states unchanged.
- **No new cost or risk:** query param and link targets only; no new dependency, provider, table, key
  or paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first tests in `client/src/pages/signInGoal.test.tsx` and `server/passwordReset.test.ts`; the
  affected sign-in and password-reset suites and `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- Live after deploy: `/sign-in?intent=referrer` → Sign in with password instead → Forgot password?
  lands on `/forgot-password?intent=referrer` with Back to sign in → `/sign-in?intent=referrer`; a
  work-email reset link opens `/reset-password?token=...&intent=referrer` and Go to sign in →
  `/sign-in?intent=referrer`; a seeker reset link has no intent and Go to sign in → `/sign-in`.

## Status

- REFER-password-reset-intent: review — new-provider-19/deepseekv4.1-flash-1214 · fef8 — 2026-12-22 — branch agent/queue/refer-password-reset-intent — built: `ReferrerPasswordForm`'s Forgot password link opens `/forgot-password?intent=referrer`; `GoalForgotPassword` reads `intent=referrer` (Work email label/reason, back and sent-state links use `referrerSignInHref()`, neutral answer unchanged); `GoalResetPassword` reads `intent=referrer` (done Go to sign in and back link use `referrerSignInHref()`, invalid Send a new link keeps `?intent=referrer`); `passwordResetLink(origin, token, intent?)` adds `intent=referrer` only for a `referrer_work_email` standing; the work-email reset confirm returns `redirectTo: "/sign-in?intent=referrer"` while seeker `"/sign-in"` and signed-in `"/explore"` answers are unchanged. Red-first tests in `client/src/pages/signInGoal.test.tsx` and `server/passwordReset.test.ts` (6 failed before, 66/66 with `loginRule.test.tsx` after); 21 related sign-in/password suites 461/461; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Also updated the referrer form's Forgot password href pin in `client/src/pages/loginRule.test.tsx` (the login rule itself is unchanged) and added `useSearch` to the wouter mock in `client/src/components/continuity/LinkPersonalPassword.test.tsx` (the reset page now reads the query).
