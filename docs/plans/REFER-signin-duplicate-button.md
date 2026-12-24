# REFER-signin-duplicate-button: /reviewer-sign-in renders two live "Sign in to review" buttons

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1203](../decisions/D-1203.md) · `agent/queue/refer-signin-duplicate-button` · no dependencies. Implementation needs a separate assignment.

**Human:** A screen-reader or keyboard user on `/reviewer-sign-in` hears and tabs through the same button twice; a reviewer may press the wrong one. One accessible control per action.

## Reproduce the finding

24 Dec 2026, issue [#5212](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5212): captured on a real device (BrowserStack, Samsung Galaxy S23 Ultra, Chrome 13.0) in probe run 51284223795, reading the topmost element at the click point:

- `button` "Sign in to review" — box x=33 y=542 w=374 h=44, pointer-events auto, position static, not disabled, and the element `document.elementFromPoint` returns (`isHit: true`).
- a second `button` with the same text at **318.58 x 44** — also live, also pointer-events auto, also position static.

The source has one `Sign in to review` (`client/src/pages/goal/sign-in/GoalReviewerSignIn.tsx:81`, rendered by `client/src/pages/ReviewerSignIn.tsx`), so the duplicate is not explained by the source and must be reproduced before changing code.

## Future acceptance and rollback

1. Reproduce the duplicate on the real route (DOM and accessibility tree) and name the cause.
2. One live "Sign in to review" button in the accessibility tree and tab order; the form still signs in with the same POST and landing.
3. Tests pinning one accessible control; `pnpm check`; exact-head CI.
4. If the Android `locator.click` timeout persists after the duplicate is removed, record it as a separate finding with a capture at the moment of failure (PR #5213 owns the capture).
5. No login-rule, identity, privacy or legal-text change.

**Rollback:** revert the client change.

## Resolution (24 Dec 2026)

**Not reproducible: the route renders one "Sign in to review" button, not two.** The reported 374x44 and 318.58x44 boxes are the same single button measured in two different device jobs of probe run 51284223795:

- `ios-large` (440 px viewport) logged the button at x=33 y=542 w=374 h=44.
- `chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile` (384 px viewport) logged the same button at x=32.71 y=541.42 w=318.58 h=44.
- The probe script used `[...document.querySelectorAll("button")].find(...)`, which returns only the first match and never counted buttons; the issue compared the two jobs' payloads as if they were on one page.

Verified on the real route with Playwright: one `button` named "Sign in to review" in the DOM and accessibility tree, one tab stop, at 390 and 1280 locally and on the live site at 440 px (box 374x44) and 384 px (box 318x44). The source has one button (`GoalReviewerSignIn.tsx:81`), the form still posts to `/api/auth/reviewer/sign-in` and follows the same landing.

Added a regression test in `client/src/pages/ReviewerSignIn.test.tsx` pinning one accessible "Sign in to review" control, one button on the page, one primary commit and no nested interactive elements. No product change. The Android `locator.click` timeout is separate and stays with #5199 / PR #5213.

## Status

- REFER-signin-duplicate-button: done — bb0131ba1 — DeepSeek V4.1 Flash 1214 · b98e — 2026-12-24 — not reproducible: one button in DOM and accessibility tree at 390/1280 and live at 440/384; the 374x44 and 318.58x44 boxes are the same button on the iOS (440 px) and Android (384 px) jobs of run 51284223795; regression test added in `ReviewerSignIn.test.tsx`; no product change.
