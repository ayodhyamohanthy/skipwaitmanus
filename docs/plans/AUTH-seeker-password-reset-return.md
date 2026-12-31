# AUTH-seeker-password-reset-return: a seeker who forgets their password loses the page that asked for sign-in

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1354.md) · `agent/queue/auth-seeker-password-reset-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker signs in on the way to `/ask?jobUrl=…` (or a filtered `/explore?q=…`) and taps `Forgot password?` after entering the wrong password. The link is bare `/forgot-password`; the reset email carries no destination; after setting a new password the "Go to sign in" link is bare `/sign-in` — so the recovery ends on `/explore`, and the job link or search they started from is gone. Referrers already keep their waiting request through the same path (D-1316); the seeker half was explicitly left out.

## Evidence (27 Dec 2026; main `668bb2f3c`)

- **Sign-in knows the destination and passes it to both seeker password forms.** `client/src/pages/goal/sign-in/GoalSignInPage.tsx:103` computes `seekerReturnTo = seekerSignInReturnTo(requestedReturnTo, origin)` (`seekerReturnTo.ts:5,16-20`, default `/explore`) and passes it to `GoalSeekerForm` (`:158`, `:206`) and `GoalSeekerSignIn` (`:174`).
- **Both password forms drop it at Forgot password?** `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:318` — `<Link href="/forgot-password">Forgot password?</Link>` (the form has `returnTo` at `:93,185`); `client/src/components/seeker-sign-in/PasswordForm.tsx:96` — the same bare link (the component takes `returnTo` at `:20`).
- **`/forgot-password` drops it for seekers.** `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:28-29` — `returnTo = safeReturnTo(params.get("returnTo"))` (referrer default `/referrer-setup`) and `signInHref = referrerIntent ? referrerSignInHref(returnTo) : "/sign-in"`; Back (`:61`) and sent-state (`:69`) links are bare `/sign-in`; the POST at `:48` sends `{ email }` only for a seeker.
- **`/reset-password` drops it for seekers.** `client/src/pages/goal/sign-in/GoalResetPassword.tsx:61-63` — `signInHref = referrerIntent ? referrerSignInHref(returnTo) : "/sign-in"` and `newLinkHref = referrerIntent ? referrerForgotPasswordHref(returnTo) : "/forgot-password"`, used by Send a new link (`:137`), Go to sign in (`:145`), Back to sign in (`:182`). The done state links to `signInHref` and never reads the response `redirectTo` (`server/passwordResetRoutes.ts:21-22`).
- **The reset email drops it for a seeker account.** `server/passwordLinks.ts:26-34` attaches `returnTo` only inside `if (intent === "referrer")`; `:60` passes `intent = standing === "referrer_work_email" ? "referrer" : undefined, returnTo`. `shared/passwordAuth.ts:28` already admits optional `returnTo`, and `server/passwordResetRoutes.ts:35` already forwards `body.returnTo` to `startPasswordReset` (`server/passwordLinks.ts:97-107`).
- **D-1316 left the seeker side out by name.** `docs/plans/REFER-password-reset-return.md`: "Not in scope: the sign-in, code, passkey, email-link or seeker forms" and "the seeker reset link and every `{ email }`-only caller are byte-identical". Its helper `referrerForgotPasswordHref` is at `client/src/lib/referrerSignIn.ts:20-24`.
- **Pins to update red-first:** `client/src/components/seekerSignIn.test.tsx:52`, `client/src/pages/goal/sign-in/mobileSignIn.test.tsx:177` (`href === "/forgot-password"`), `server/passwordReset.test.ts:275-285` ("a seeker reset email never carries it").
- **Not covered:** no row, packet, decision or open pull request on 27 Dec 2026 names the seeker forgot/reset destination; `AUTH-password-outage-capture` (D-1341) covers raw-fetch error capture only.

## What to build (`owns`)

- **`client/src/lib/seekerPasswordReturn.ts`** (new) — `seekerForgotPasswordHref(returnTo?, origin?)` and `seekerSignInHref(returnTo?, origin?)` built on `safeSignInReturnTo`/`signInPagePath` (`shared/authReturnTo.ts`): a safe same-origin non-auth, non-`/pricing` destination other than `/explore` is kept as encoded `returnTo`; missing, `/explore` and unsafe values fall back to `/forgot-password` and `/sign-in` exactly as today. **`client/src/lib/seekerPasswordReturn.test.ts`** (new, red first): keeps `/ask?jobUrl=…` and `/explore?q=…`; drops `/explore`, `null`, `//evil.example`, `https://evil.example`, `/api/health`, `/sign-in`, `/pricing`, `/`.
- **`client/src/pages/goal/sign-in/GoalSeekerForm.tsx`** — `:318` link uses `seekerForgotPasswordHref(returnTo)`; no other change. **`client/src/components/seeker-sign-in/PasswordForm.tsx`** — `:96` link uses `seekerForgotPasswordHref(returnTo)`.
- **`client/src/pages/goal/sign-in/GoalForgotPassword.tsx`** — for non-referrer intent, read the safe `returnTo` from the query, set `signInHref = seekerSignInHref(returnTo)`, and send `returnTo` in the seeker POST body (`:48`); referrer-intent lines and copy unchanged.
- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx`** — the same seeker `returnTo` read; `signInHref = seekerSignInHref(returnTo)`, `newLinkHref = seekerForgotPasswordHref(returnTo)`; referrer-intent lines unchanged.
- **`server/passwordLinks.ts`** — in `passwordResetLink`, move the safe `returnTo` attach out of `if (intent === "referrer")` so any account's reset email carries it; `intent=referrer` stays work-email only; unsafe destinations are still dropped by `safeSignInReturnTo`.
- **Tests:** update `client/src/components/seekerSignIn.test.tsx:52` and `client/src/pages/goal/sign-in/mobileSignIn.test.tsx:177`; add seeker cases in `client/src/pages/signInGoal.test.tsx` (forgot Back/Sent links and POST body carry the encoded `returnTo`; reset Send a new link, Go to sign in and Back carry it; referrer-intent pins stay green); update `server/passwordReset.test.ts:275` so a seeker reset email with a safe `returnTo` carries it and unsafe values are dropped; keep `server/passwordAuthContract.test.ts` green.
- **`docs/plans/AUTH-seeker-password-reset-return.md`** and its row file **`docs/plans/rows/1624-AUTH-seeker-password-reset-return.json`** — row state only.

Not in scope: the neutral forgot answer, password policy, WorkOS call, reset token, email copy, routes, the login rule, the referrer forms/helpers, any schema or migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any seeker, any device:** a seeker who starts at `/sign-in?returnTo=%2Fask%3FjobUrl%3D…` keeps the destination through Forgot password?, the emailed reset link, and Go to sign in; a seeker with no destination sees exactly today's links; desktop and phone are identical.
- **Keyboard and screen reader:** the same links, names and order; only hrefs change.
- **Truth (D-153):** no copy change; the neutral forgot answer still reveals nothing about whether an account exists.
- **Failures stay honest:** offline/error/expired-link states keep their existing messages and links; unsafe returnTo values are dropped, never followed.

## Acceptance

- Red-first: the new helper tests and updated pins fail before the change and pass after; `pnpm vitest run client/src/lib/seekerPasswordReturn.test.ts client/src/components/seekerSignIn.test.tsx client/src/pages/goal/sign-in/mobileSignIn.test.tsx client/src/pages/signInGoal.test.tsx server/passwordReset.test.ts server/passwordAuthContract.test.ts` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- A seeker reset email built for `returnTo=/ask?jobUrl=https%3A%2F%2F…` carries the encoded `returnTo`; a referrer work-email reset email keeps `intent=referrer` plus `returnTo`; `//host`, `https://…`, `/api/…`, `/sign-in` and `/pricing` are never carried.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:103,158,174,206`; `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:93,185,318`; `client/src/components/seeker-sign-in/PasswordForm.tsx:20,96`; `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:28-29,48,61,69`; `client/src/pages/goal/sign-in/GoalResetPassword.tsx:61-63,137,145,182`; `client/src/pages/goal/sign-in/seekerReturnTo.ts:5,16-20`; `client/src/lib/referrerSignIn.ts:20-24`; `shared/authReturnTo.ts`; `shared/passwordAuth.ts:28`; `server/passwordLinks.ts:26-34,60,97-107`; `server/passwordResetRoutes.ts:21-22,35`.
- Tests: `client/src/components/seekerSignIn.test.tsx:52`; `client/src/pages/goal/sign-in/mobileSignIn.test.tsx:177`; `server/passwordReset.test.ts:275-285`.
- D-1354, D-1316, D-049, D-494, D-095, D-1322, D-1341, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- AUTH-seeker-password-reset-return: todo — registered by CEO review (decision file `D-1354`, 27 Dec 2026) — DeepSeek V4.1 Flash 1214 · 50a3 — no implementation yet.
- AUTH-seeker-password-reset-return: in progress — DeepSeek V4.1 Flash 1214 · afa8 — 2026-12-27 — branch agent/queue/auth-seeker-password-reset-return
