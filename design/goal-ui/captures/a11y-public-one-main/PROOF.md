# A11Y-public-one-main — one main landmark on four public routes (2026-12-18)

Task `A11Y-public-one-main` (D-200, D-528), branch `agent/queue/a11y-public-one-main`,
session `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · ca5e`.

## What changed

- `client/src/pages/goal/how-it-works/GoalHowItWorks.tsx`: the standalone public page had no `<main>`, so the
  skip link (`href="#main-content"` in `client/index.html`) was the first Tab stop and did nothing
  (WCAG 2.4.1). Its hero, `<PublicProof />` and `<LandingProofSections />` now sit inside
  `<main id="main-content" tabIndex={-1} className="outline-none">`, matching `GoalStaticFrame` and
  `GoalShell`; the header, footer and cookie consent stay outside it.
- `client/src/pages/goal/support/GoalHelp.tsx`, `GoalSafety.tsx`, `GoalReport.tsx`: these pages render
  inside `AppShell -> GoalShell`, whose `<main id="main-content">` is the skip-link target. Each page's
  own inner `<main data-skipwait-screen data-goal-page>` was a nested second landmark (axe
  `landmark-no-duplicate-main`, `landmark-main-is-top-level`); it is now a `<div>` keeping the same
  `data-skipwait-screen`, `data-goal-page` and class names. All three `GoalReport` branches (loading,
  signed-out, signed-in) are included.
- No visible change: only the landmark tag changed; classes, copy, data attributes and layout are
  unchanged, and a `<main>` and a `<div>` are both block boxes with no styles attached.

## Red-first and automated proof

- New `client/src/pages/goal/how-it-works/howItWorksLandmark.test.tsx`: `/how-it-works` renders exactly
  one `main`, id `main-content`, `tabindex="-1"`, holding the page `h1`.
- `client/src/pages/goal/support/supportGoal.test.tsx`: three cases render `/help`, `/safety` and
  `/report` inside `GoalShell` and require exactly one `main#main-content` holding the page `h1`, and
  that the `[data-goal-page]` element is not `MAIN` and keeps `data-skipwait-screen`.
- Before the fix the four landmark tests failed for the reported reasons: `how-it-works` rendered 0
  `<main>` and each support page rendered 2 nested `<main>`. After the fix:
  - `LANG=en_US.UTF-8 pnpm vitest run` on the two focused files + `landingMobileChoice.test.tsx`,
    `publicProof.test.tsx`, `firstVisitSpeedA11y.test.tsx`: 5 files, 84 tests pass.
  - `GoalLandingV9.test.tsx` and `scripts/prerenderPublicPages.test.ts`: 2 files, 32 tests pass.
  - `pnpm check`: clean.
  - `pnpm build`: clean; 57 pages prerendered including `dist/public/how-it-works.html`.

## Captures at 1280 and 390

`node design/goal-ui/captures/a11y-public-one-main/capture.mjs http://127.0.0.1:4173` drives Chromium
(Playwright) against a local static server serving `dist/public` with SPA fallback (the throwaway server
is not committed); cookie choice pre-set to `essential`, external requests blocked and `/api/*`
intercepted with a local 404. Every view asserts one `main#main-content` holding the `h1`, zero
horizontal overflow and zero page errors, then saves a full-page PNG. Data: `receipt.json`.

| Route | Width | `main` count / id | Holds `h1` | Overflow | Page errors | Capture |
| --- | --- | --- | --- | --- | --- | --- |
| `/how-it-works` | 1280 | 1 · `main-content` | yes (`How a referral request works.`) | 0 px | 0 | `how-it-works-1280.png` |
| `/help` | 1280 | 1 · `main-content` | yes (`Get help.`) | 0 px | 0 | `help-1280.png` |
| `/safety` | 1280 | 1 · `main-content` | yes (`Stay safe on SkipWait.`) | 0 px | 0 | `safety-1280.png` |
| `/report` | 1280 | 1 · `main-content` | yes (`Report a problem.`) | 0 px | 0 | `report-1280.png` |
| `/how-it-works` | 390 | 1 · `main-content` | yes (`How a referral request works.`) | 0 px | 0 | `how-it-works-390.png` |
| `/help` | 390 | 1 · `main-content` | yes (`Get help.`) | 0 px | 0 | `help-390.png` |
| `/safety` | 390 | 1 · `main-content` | yes (`Stay safe on SkipWait.`) | 0 px | 0 | `safety-390.png` |
| `/report` | 390 | 1 · `main-content` | yes (`Report a problem.`) | 0 px | 0 | `report-390.png` |

The local server has no signed-in session, so `/report` captures the signed-out branch
(`data-skipwait-screen="report-sign-in"`); the signed-in branch's single `<main>` is covered by
`supportGoal.test.tsx`. No price, money, login, identity, privacy or legal-text change.
