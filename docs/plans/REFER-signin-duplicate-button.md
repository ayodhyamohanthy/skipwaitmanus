# REFER-signin-duplicate-button: /reviewer-sign-in renders two live "Sign in to review" buttons

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1197](../decisions/D-1197.md) · `agent/queue/refer-signin-duplicate-button` · no dependencies. Implementation needs a separate assignment.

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

## Status

- REFER-signin-duplicate-button: todo — registered by CEO review (D-1197) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — no implementation yet.
