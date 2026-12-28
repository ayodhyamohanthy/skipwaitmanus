# AUTH-settings-password-reset-return: the /settings "Set or change password" link drops the page after the reset

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4251.md) · `agent/queue/auth-settings-password-reset-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/settings` > Account taps **Set or change password** to set or change their password. The reset flow sends them through the email link and signs every device out; when they sign in again they land on `/explore` instead of the Settings page they were on, because the link carries no `returnTo` while the sign-in form's own **Forgot password?** already carries one (D-1354).

## Evidence (28 Dec 2026, origin/main `6bc5106be`; code read)

- **The link.** `client/src/pages/goal/settings/AccountSection.tsx:84` (the `!REFERRER_CONTINUITY_ENABLED` branch) and `:168` (the continuity branch) both render `<GoalButton className="mt-4" variant="outline" asChild><Link href="/forgot-password">Set or change password</Link></GoalButton>` — a bare `/forgot-password` with no `returnTo`.
- **What the forgot/reset flow does with no returnTo.** `GoalForgotPassword.tsx:28-29` reads `returnTo = safeReturnTo(params.get("returnTo"))` (null) and `seekerReturnTo = seekerPasswordReturnTo(params.get("returnTo"))` (undefined), so `signInHref = seekerSignInHref(undefined)` is `/sign-in` and the POST body is `{ email }` only (`:48`); the reset email carries no `returnTo`; `GoalResetPassword.tsx:61-63` computes `signInHref = seekerSignInHref(undefined)` = `/sign-in`, and the done state's "Go to sign in" (`:146`) lands on bare `/sign-in`, so after signing in again the seeker lands on `/explore` instead of `/settings?section=account`.
- **The helpers already exist.** `client/src/lib/seekerPasswordReturn.ts:24-27` `seekerForgotPasswordHref(returnTo)` returns `/forgot-password?returnTo=%2Fsettings%3Fsection%3Daccount` for a safe same-origin destination, and the sign-in password form already uses it (`client/src/components/seeker-sign-in/PasswordForm.tsx:97` `seekerForgotPasswordHref(returnTo)`), as `AUTH-seeker-password-reset-return` (D-1354) fixed for the sign-in path. The settings link was not in that row's `owns` (`AccountSection.tsx` is not listed) and no row or decision names it.
- **Existing tests do not pin the link.** `client/src/pages/settingsGoal.test.tsx` renders the Account section (the signed-out gate at `:148-149`, the account deletion confirm at `:250-264`) but no assertion names "Set or change password" or its href.
- **Not covered** (28 Dec 2026, origin/main `6bc5106be`; `docs/plans/rows/` and the files of the open pull requests checked): `AUTH-seeker-password-reset-return` (D-1354, row 1624, done) owns `GoalSeekerForm.tsx`, `PasswordForm.tsx`, `GoalForgotPassword.tsx`, `GoalResetPassword.tsx`, `seekerPasswordReturn.ts` and `server/passwordLinks.ts`; `REFER-password-reset-return` (D-1316) and `REFER-password-reset-intent` (row 1452) are the referrer side; no row, packet, decision or open pull request names the `/settings` "Set or change password" link or `AccountSection.tsx:84,168`.

## What to build (`owns`)

`client/src/pages/goal/settings/AccountSection.tsx`, `client/src/pages/settingsGoal.test.tsx`, this packet and its row file.

- In `AccountSection.tsx:84` and `:168`, replace the bare `/forgot-password` href with `seekerForgotPasswordHref("/settings?section=account")` from `@/lib/seekerPasswordReturn`, keeping the label, button variant, placement and every other control unchanged.
- Red-first test in `client/src/pages/settingsGoal.test.tsx`: render the signed-in Account section and assert the "Set or change password" link's href is `/forgot-password?returnTo=%2Fsettings%3Fsection%3Daccount` (fails before: `/forgot-password`); keep every existing settings case green.
- **Not in scope:** no change to the forgot/reset pages, `seekerPasswordReturn.ts`, the server reset routes, copy, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the link simply carries the page the seeker was on.
- **Any entry path and account:** the signed-in `/settings?section=account` Account section on 390, 320 and 1280; the signed-out gate and every other section unchanged.
- **Accessibility and phone rules:** the same button and label; no new control or role.
- **Privacy:** no new read, link parameter or personal data; the destination is the same-origin settings path.

## Acceptance

- Red-first test in `client/src/pages/settingsGoal.test.tsx` fails before (the link is `/forgot-password`) and passes after; the other settings cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/settingsGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `6bc5106be`: `client/src/pages/goal/settings/AccountSection.tsx:84,168`; `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:28-29,48`; `client/src/pages/goal/sign-in/GoalResetPassword.tsx:61-63,146`; `client/src/lib/seekerPasswordReturn.ts:24-27`; `client/src/components/seeker-sign-in/PasswordForm.tsx:97`; `client/src/pages/settingsGoal.test.tsx:148-149,250-264`.
- D-1354, D-1316, D-494, D-049, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AUTH-settings-password-reset-return: in progress — ZCode DeepSeek · d243 — 2026-12-28 — branch agent/queue/auth-settings-password-reset-return
- AUTH-settings-password-reset-return: done — d20334cd9 — ZCode DeepSeek · d243 — 2026-12-28 — branch agent/queue/auth-settings-password-reset-return; `AccountSection.tsx:84,168` now link `seekerForgotPasswordHref("/settings?section=account")` (label, variant, placement unchanged); red-first `settingsGoal.test.tsx` failed before (the link was `/forgot-password`) and 22/22 pass after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; live readback after deploy unverified.
