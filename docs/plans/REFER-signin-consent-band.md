# REFER-signin-consent-band: the goal sign-in routes clear the consent card on their commit

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/refer-signin-consent-band` · no dependencies.

**Human:** a verified employee opens a waiting-request email or the `/refer` door on a phone they have not used SkipWait on before, and lands on `/sign-in?intent=referrer` with the safe `returnTo`. On a first visit the cookie notice's pinned card sits over the one black button the page asks them to press: at 320x568 `Send my code` (email step), `Verify & sign in` (code step) and `Sign in` (password step); at 360x640 `Verify & sign in` and `Sign in`; on `/forgot-password?intent=referrer` at 320x568 `Send reset link`; and on `/reset-password` at 375x667, 360x640 and 320x568 `Update password`. The notice publishes this band as `--sw-consent-height`, and `/explore`, `/pricing`, `/queue`, `/conversation/:id` and the landing pay it; the goal sign-in routes do not.

## Evidence

The full evidence is in the decision, recorded on origin/main `f08c89345b` (1 Jan 2027), measured on local Vite at `9683ebdb8a` (measured files unchanged at `f08c89345b`):
- `client/src/pages/goal/sign-in/GoalAuthFrame.tsx:21-56` — the shared frame for `/sign-in`, `/forgot-password`, `/reset-password` and `/reviewer-sign-in`; its compact `main` (`:49`) is `mx-auto flex min-h-[calc(100svh-57px)] w-full max-w-[480px] flex-col px-4 py-4`, its regular `main` (`:49`) is `mx-auto w-full max-w-[480px] px-4 pb-16 pt-8 gdesk:pt-14`; neither reads `--sw-consent-height` or carries `scroll-mb`/`pb` band.
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:32` (`MOBILE_SIGNIN_V2 = true`), `:116-117`, `:174-217` compact phone render, `:207-209` `GoalReferrerCodeForm compact`, `:258-259` desktop.
- `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:143-167` email stage (`:158` `ReferrerFearsLines`, `:162` primary `Send my code`, `:164` password link), `:169-188` code stage (`:184` primary `Verify & sign in`, `:185` `Change email`).
- `client/src/pages/goal/sign-in/ReferrerPasswordForm.tsx:54-81` (`:70` `Forgot password?`, `:77` primary `Sign in`, `:78` `Email me a code instead`).
- `client/src/pages/goal/sign-in/GoalForgotPassword.tsx:77-90` (primary `Send reset link` `:88-89`); `client/src/pages/goal/sign-in/GoalResetPassword.tsx:152-178` (primary `Update password` `:176`), inside `GoalAuthFrame` at `:183-185`.
- `client/src/App.tsx:444` mounts `<CookieConsent/>` on every route; `client/src/components/CookieConsent.tsx:177` fixed phone sheet, `:284` body `paddingBottom`, `:289-290` publishes `--sw-consent-height`, `:326` wide-window yield only.
- Probe measurements (headless Chromium, no `skipwait:cookie-consent`, `document.fonts.ready` + 800 ms, `data-g-primary="true"`, `elementFromPoint` at the control's centre at `scrollY 0`):
  - 320x568: card y 455–568 — `Send my code` y 477–521, `Verify & sign in` y 506–550, `Sign in` y 514–558, `Send reset link` y 450–494, `Update password` y 558–602 all covered; `Change email` 558–602, `Email support` 472–488, `Forgot password?` 454–498 and `Email me a code instead` 514–558 covered too.
  - 360x640: card y 527–640 — `Verify & sign in` y 506–550, `Sign in` y 514–558 and `Update password` y 558–602 covered; `Send my code` 477–521 and `Send reset link` 430–474 free.
  - 375x667: card y 554–667 — `Update password` y 538–582 covered; the sign-in and forgot primaries free.
  - 390x844: card y 731–844 — all five primaries free; 1280x900 floating card y 730–876 clear.
  - `scrollIntoView({ block: "center" })` clears every covered control; stored choice (`essential`) renders today's rects with no card.
- Siblings: `/explore` (`Explore.tsx:518,529`), `/pricing` (`GoalPricing.tsx:101-103`, `D-10002`), `/queue` (`MyCompanyInbox.tsx:757-776`, D-1331), `/conversation/:id` (`ReferrerConversation.tsx:150,334,345`, D-1304/D-1331); claimed review and email review have open rows `REFER-claimed-review-consent-band` and `REFER-email-review-consent-band`.
- Not covered: no row, packet, decision or open PR names the consent band on the goal sign-in routes; open PR #4173 edits `GoalAuthFrame.tsx` only to add `id="main-content"` (keep both on merge, D-314); no open PR touches the other five source files.

## What to do (`owns`)

`client/src/pages/goal/sign-in/GoalAuthFrame.tsx`, `GoalSignInPage.tsx`, `GoalReferrerCodeForm.tsx`, `ReferrerPasswordForm.tsx`, `GoalForgotPassword.tsx`, `GoalResetPassword.tsx`, `client/src/pages/goal/sign-in/useConsentBand.ts` (new, added during the build — see the shapes below), `client/src/pages/goal/sign-in/signInConsentBand.test.tsx` (new), this packet and its row file.

1. **Pay the band on the compact phone layout.** Collapse the frame's and forms' vertical spacing by `var(--sw-consent-height,0px)` at `max-gdesk:` (the pattern `Explore.tsx:518,529` and `GoalPricing.tsx:101-103` use) and/or pin the commit row above the band with `sticky bottom-[var(--sw-consent-height,0px)]`, and give the commit row/controls `scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]`. On `/sign-in?intent=referrer` (email, code and password states), `/forgot-password?intent=referrer` and `/reset-password?token=…&intent=referrer` the primary `data-g-primary` control's bottom must sit at or above the card top at first paint at 390x844, 375x667, 360x640 and 320x568, with `elementFromPoint` at its centre returning the control. Keep `ReferrerFearsLines`, disclosures, the passkey button, the `Switch`/`Change email`/`Forgot password?` links and every `returnTo`/`invite` parameter in place; with no card (`--sw-consent-height` 0) or a stored choice the layout is today's exactly; 0 horizontal overflow at 320x568.

### What the build did, and the two shapes that failed first

Built 1 Jan 2027. The collapse alone cannot clear the card on the smallest screen: at 320x568 the header ends at 57, the goal line and role row take the next 152, and the card top is 455, so `Send my code` at 521 needs 110px that do not exist. So the commit row is pinned above the card while it is up, and the frame column pays the band as scroll room. Two intermediate shapes were measured and rejected before the one that works:

- **Rejected — band padding on the pinned box itself.** `position: sticky` resolves `bottom` against the *border* box, so a dock carrying `pb-[var(--sw-consent-height)]` grew to 157px and its own button rendered at **y −61, off the top of a 320x568 screen**.
- **Rejected — a sticky row inside a padded static wrapper.** `sticky` confines the element to its containing block, and the wrapper was only the row's own 44px, so the row could not shift at all and the commit stayed under the card.
- **Kept — the reserve on the tall frame column, the pin on the commit row.** `GoalAuthFrame`'s `main` carries the band as bottom padding and scroll margin; as the tall ancestor it is both the scroll room the card needs and the containing block the pin can move within. Each commit row carries only the pin plus its own scroll clearance. Measured 16/16 at 390x844, 375x667, 360x640 and 320x568 across the five states.
- **`useConsentBand.ts`, and why it is a new file.** A length collapses to today's value at a 0px band; `position: sticky` does not. Measured with a stored choice at 320x568 on `/reset-password`, a plain `sticky bottom-0` moved the commit from 558-602 to **524-568**, which is a returning visitor's page changing. The hook reads the same published property and reports true only while a notice is actually there, so the pin exists only then and the zero-band layout is identical to before.

2. **Red-first tests.** `client/src/pages/goal/sign-in/signInConsentBand.test.tsx` (follow the sibling band tests): the frame and the referrer sign-in forms (email, code, password), `GoalForgotPassword` and `GoalResetPassword` render with the band classes (or the band-aware commit-row placement); it fails on current main (no band expression in `GoalAuthFrame.tsx` or the forms) and passes after. Existing `mobileSignIn.test.tsx`, `signInGoal.test.tsx`, `passwordEveryone.test.tsx`, `passwordEveryoneSignIn.test.tsx`, `referrerPasswordFormTouchTargets.test.tsx`, `firstSignInStep.test.tsx`, `signedInSession.test.tsx`, `emailLinkSignIn.test.tsx` and `referrerFears.test.tsx` stay green.
3. **Validate.** `pnpm check`, the affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`. First-visit phone readback at 390x844, 375x667, 360x640 and 320x568 on the five states with the numbers recorded in the packet Status.

**Not in scope:**
- `CookieConsent.tsx`, `GoalButton.tsx`, `App.tsx`, the login rule (D-030/D-049/D-057/D-494/D-495), copy, the `returnTo`/`invite` carriers, the routes, the sign-in API handlers, `GoalOtpSignIn.tsx`, `GoalReviewerSignIn.tsx`.
- Any change to schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.
- Re-opening `CONSENT-first-step-band` (D-10002), `REFER-claimed-review-consent-band` or `REFER-email-review-consent-band`; their cells stand.

## 10/10 precheck (D-437)

- **Truth:** every sign-in and password-recovery commit is tappable on a first-visit phone; copy, disclosures and the work-email-only rule are unchanged.
- **Privacy and consent:** the cookie notice itself is unchanged; it just no longer sits over the commit.
- **No surprise:** with no consent card (a returning visitor) the layout is today's exactly; the band collapses when the choice is made.

## Acceptance

- Red-first `signInConsentBand.test.tsx` asserts the band on the frame and forms and the existing sign-in suites stay green.
- `pnpm check`, affected Vitest files, `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`.
- First-visit phone readback at 390x844, 375x667, 360x640 and 320x568: `elementFromPoint` at the centre of each primary control returns the control, not the cookie card; stored-choice rects identical to today; 0 horizontal overflow at 320x568.
- Required CI is green on the exact head.

## Status

- REFER-signin-consent-band: registered by CEO review (D-085, D-515 stand-in, the referrer journey sign-in/review/accept focus) on `docs/ceo-review-refer-signin-consent-band-20270101`. `todo`, no claim or build yet.
- REFER-signin-consent-band: in progress — ZCode DeepSeek V4 · 15ca — 2027-01-01 — branch `agent/queue/refer-signin-consent-band`.
  - Cause: the collapse alone cannot clear the card at 320x568 (only 110px of headroom above `Send my code` at 521 against a card top of 455), so each commit row is pinned above the notice while it is up and the frame column pays the band as scroll room. Shapes that failed and why: band padding on the pinned box → `sticky` resolves `bottom` against the border box, the box grew to 157px and the button went to y −61; a sticky row inside a padded wrapper → `sticky` cannot leave its containing block, which was the row's own 44px, so nothing moved.
  - Zero-band safety: `position: sticky` cannot collapse to today's value at a 0px band (measured 558-602 → 524-568 at 320x568 on `/reset-password`), so the new `useConsentBand.ts` gates the pin on the notice actually being there; a stored choice renders the same rects as the pre-fix baseline at all 12 route/size pairs.
  - Readback: 16/16 primary controls clear the card, every `elementFromPoint` returned the control, 0 horizontal overflow at 320x568. Primary bottom / card top — 390x844: 492/731, 438/731, 582/731, 507/731; 375x667: 528/554, 474/554, 554/554, 195/554; 360x640: 527/527, 474/527, 527/527, 168/527; 320x568: 455/455, 455/455, 455/455, 96/455.
  - Checks: red-first `signInConsentBand.test.tsx` 10/10 (8 of 9 red before the fix); sign-in suite 18 files / 314 tests; login-rule + sign-in + consent-placement 49 tests; `tsc --noEmit` clean (a first run caught `TS2802` on a `NodeListOf` spread, fixed with `Array.from`); `vite build` ok; design-token audit OK. Unverified: live skipwait.me readback and required CI on the exact head.
- REFER-signin-consent-band: landing — DeepSeek V4.1 Flash 1214 · 0223 — 2027-01-01 — merged origin/main `96a4c5f87f` (one conflict, the import block in `GoalReferrerCodeForm.tsx`: kept the band imports and main's `rememberGoalWorkEmail`), re-ran the gate on the merged head: `tsc --noEmit` clean, sign-in/login-rule/consent-placement 21 files / 367 tests green, `vite build` ok, design-token audit OK, lint-deploy-migrations and check-deploy-triggers clean; PR #7760. Unverified: required CI on the push head and the live readback after deploy.
