# A11Y-developers-code-region — proof

Row: `A11Y-developers-code-region` (Tier 3, P2; packet [QUALITY-ten.md](../../../plans/QUALITY-ten.md#a11y-developers-code-region-tier-3-p2)).

## Defect

Live axe WCAG 2.2 AA scan of 53 public routes on web `ab353dd8` (17 Dec 2026, [`quality-public/PROOF.md`](../quality-public/PROOF.md#r-developers), run 50125857206) reported one serious violation: `/developers` at 390, axe `scrollable-region-focusable` on the quick-start `<pre>` in `client/src/pages/goal/developers/GoalDevelopers.tsx` (`overflow-x-auto`, no `tabindex`, no accessible name). At 1280 the code fits (`scrollWidth == clientWidth`) and the rule passes. Two things were missing for a keyboard and screen-reader user: the sideways-scrolling region could not be reached or named, and `GoalStaticFrame` does not carry `.g-scope`, so a focused `[tabindex]` there had no visible focus ring either.

## Change

`client/src/pages/goal/developers/GoalDevelopers.tsx`: the quick-start `<pre>` keeps its text and gains `role="region" aria-label="Quick start code" tabIndex={0}` and the goal focus-ring token classes `focus-visible:shadow-g-focus focus-visible:outline-none` (`--g-focus-ring`).

`client/src/pages/goal/developers/developersGoal.test.tsx`: red-first component test `makes the sideways-scrolling quick-start code reachable by keyboard and names it` asserts the named `region` is the `<pre>`, has `tabindex="0"` and the focus-ring class, and keeps the code text.

## Evidence

- **Red first:** on unchanged source the new test failed (`Unable to find an accessible element with the role "region" and name "Quick start code"`), 1 failed / 20 passed. With the fix: 21/21 pass.
- **Local axe pass** (built app, `dist/public`, Pages clean-URL `/developers` → `developers.html`, headless Chromium, `@axe-core/playwright` with the `scripts/liveQaA11y.mjs` `WCAG_TAGS`, [`capture.mjs`](./capture.mjs), [`evidence.json`](./evidence.json)): **0 violations at 390 and 0 at 1280**.
- **Keyboard and focus (§ region facts in `evidence.json`):**
  - 390: `PRE`, `role="region"`, `aria-label="Quick start code"`, `tabindex="0"`, content `452px` in a `348px` box; reached by real Tab presses at stop 9; `:focus-visible` box-shadow `0 0 0 2px #fff, 0 0 0 4px #0a0a0a`; 6× ArrowRight scrolls `scrollLeft` to `104px`.
  - 1280: same role/label/tabindex, content fits (`726px == 726px`), reached at Tab stop 10, focus ring present.
- **Captures:** [390 unfocused](./developers-390.png) · [390 focused and scrolled](./developers-390-focus.png) · [1280 unfocused](./developers-1280.png) · [1280 focused](./developers-1280-focus.png).
- **Reproduce:** `pnpm build && node design/goal-ui/captures/a11y-developers-code-region/capture.mjs`.

This is local build proof on the branch head; the live axe re-scan and exact-release verification follow the deploy.
