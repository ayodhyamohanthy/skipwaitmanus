# EXPLORE-sr-only-overflow: `GoalButton`'s `disabledReason` sr-only span puts `/explore` 1 px wider than the phone viewport

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6100.md) · `agent/queue/explore-sr-only-overflow` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/explore`. The page scrolls sideways by 1 px at 390 and 320 (Live QA issue #6605), because the hidden description text of the Search button sits 1 px past the right edge of the screen. Anchoring the hidden span at the top-left of its box removes the sideways scroll on every page that uses a `GoalButton` with a disabled reason.

## Evidence (28 Dec 2026; origin/main `04c05b5cb`; live https://skipwait.me/explore at 390x844, 320x568 and 1280x900, signed out; code read)

- **The issue.** #6605 (`Live QA: seeker /explore — scrolls sideways at 390`, `bug`, `automated`, opened 28 Dec 2026 14:23Z) reports the signed-in demo seeker on `/explore` at 390px and 320px: "scrolls sideways"; HTTP document 200; run 52311324475; release API/web `5e9b158b`. No row, packet, decision or open pull request names it (checked 28 Dec 2026 on origin/main `04c05b5cb`, 121 open PRs).
- **Live measurement.** Headless Chromium, signed out, 4 s after `domcontentloaded`: at 390x844 `document.documentElement.scrollWidth` 391 vs `innerWidth` 390, `body.scrollWidth` 390; at 320x568 `scrollWidth` 321 vs 320, `body.scrollWidth` 320; at 1280x900 `scrollWidth` 1280. The only element past the viewport is `<span class="sr-only">Enter a job title, company or job link.</span>`: at 390 `left` 390, `right` 391, width 1, `position: absolute`; at 320 `left` 320, `right` 321. Its ancestors: `DIV.border-t border-g-hairline p-2 @3xl:border-t-0 @3xl:border-l` → `DIV.flex flex-col rounded-g-control border border-g-control-edge` → `DIV.@container mt-3` → `SECTION.border border-g-hairline p-4 gdesk:p-5` (the `/explore` search form's Search `GoalButton`).
- **The cause.** `client/src/components/goal/GoalButton.tsx:81`: `{disabledReason !== undefined ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}` is a sibling after the button in a fragment. Tailwind `sr-only` is `position: absolute` with no `top`/`left`, so the span keeps its static position at the row's right edge; its 1 px width overflows by exactly 1 px. `Explore.tsx:550-575` passes `disabledReason` `"Enter a job title, company or job link."` when the query is empty.
- **The fix effect (measured).** Injecting `.sr-only{left:0!important;top:0!important}` on the live page and re-reading: `documentElement.scrollWidth` 390 at 390 and 320 at 320; the span measures `left` 0, `right` 1, `top` 0; the text is unchanged.
- **Existing pins.** `client/src/components/goal/goalAtoms.test.tsx:16-78` covers `GoalButton` (`disabledReason="Waiting for input"`, `aria-describedby`, inert styles); nothing pins the sr-only positioning or document width.

## What to build (`owns`)

`client/src/components/goal/GoalButton.tsx`, `client/src/components/goal/goalAtoms.test.tsx`, this packet and its row file.

- In `GoalButton.tsx:81`, anchor the `disabledReason` span at the top-left of its containing block so it cannot take the row's right edge as a static position: add `left-0 top-0` to the `sr-only` span's classes (keeping `id={reasonId}`, `aria-describedby`, the text and every other class/prop). Keep the `asChild` path and every other branch unchanged.
- Red-first test in `client/src/components/goal/goalAtoms.test.tsx`: render `<GoalButton variant="primary" disabledReason="Waiting for input">Continue</GoalButton>` and assert the `sr-only` reason span (`document.getElementById(button.getAttribute("aria-describedby")!)`) has `left-0` and `top-0` in its class list (fails before, passes after); the existing `aria-describedby`, inert and busy cases stay green.
- **Not in scope:** no change to copy, `Explore.tsx`, layout, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no `overflow-x-hidden` or other mask on a wrapper.

## 10/10 precheck (D-437)

- **Truth (D-153):** the hidden sentence is unchanged and still the button's accessible description; the page stops being 1 px wider than the screen.
- **Any entry path and device:** every `GoalButton` with a `disabledReason` on `/explore` and elsewhere; 390, 320 and 1280; signed in and signed out; the look, labels, boxes and click behaviour are unchanged.
- **Accessibility and screen reader:** the span keeps `sr-only` (1×1 px, clipped), its `id` and the button's `aria-describedby`; DOM order unchanged.
- **Empty, error, offline:** unchanged; the disabled reason is still shown/read in the empty and error states.

## Acceptance

- Red-first `client/src/components/goal/goalAtoms.test.tsx` case fails before (`left-0`/`top-0` absent) and passes after; the other GoalButton and goal atom cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/components/goal/goalAtoms.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: live `/explore` at 390 and 320 (`documentElement.scrollWidth === innerWidth`, no element's right edge past the viewport); issue #6605's live QA run passes and closes itself.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Issue #6605 (bug, automated; Live QA run 52311324475; release API/web `5e9b158b`).
- Live probe 28 Dec 2026 on `https://skipwait.me/explore` at 390x844, 320x568, 1280x900 (headless Chromium; `scrollWidth` 391/321/1280; sr-only span left 390/320; `.sr-only{left:0;top:0}` → 390/320).
- Code on origin/main `04c05b5cb`: `client/src/components/goal/GoalButton.tsx:40-100` (span at :81); `client/src/pages/Explore.tsx:520-575`; `client/src/components/goal/goalAtoms.test.tsx:16-78`.
- D-6100, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-sr-only-overflow: done — merged via PR #6635 (`5a76dfda5`, commit `eae158887`) — verified by DeepSeek V4.1 Flash 1214 · ea14 — 2026-12-28 — `GoalButton.tsx:81` renders `sr-only left-0 top-0` with the BUG-6605 comment; `goalAtoms.test.tsx:86` pins it; focused goalAtoms 30/30; local Vite probe on `/explore` at 390 and 320: scrollWidth == innerWidth (390/320); live build `6531094e7` still predates the fix, issue #6605 closes on the next passing live QA run.
