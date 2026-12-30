# MOBILE-press-feedback: touch feedback on the controls a phone user taps

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 13
records the pass condition, and its 23 Dec 2026 build check records this item as failing.

## Measured, 30 Dec 2026 (origin/main `b23d661cb`)

- `docs/MOBILE-PWA-STANDARD.md:83-87` (item 13, "Touch feedback on everything tappable"):

  > Pass: every button, list row and chip shows a press state within about 100 ms of touch-down, gone
  > on release, and disabled controls still look disabled. Globally disabling
  > `-webkit-tap-highlight-color` without providing an active state of our own is a fail, because a
  > control that looks tappable and gives nothing back reads as broken.

  `:114-115` records the item failing on 23 Dec 2026: "`client/src/index.css:40` disables the tap
  highlight globally, and the whole client has eight `active:` utilities, so most controls have no
  press state."
- `client/src/index.css:36`: `button, a, input, textarea, select { -webkit-tap-highlight-color:
  transparent; }` removes the browser's own tap highlight globally; `client/src/index.css:122`
  repeats it for the landing (`.sw-landing :where(button,a,summary){-webkit-tap-highlight-color:
  transparent}`).
- No `:active` CSS rule exists anywhere in `client/src` (`git grep -nE "(:active)"` matches nothing
  outside the Tailwind utilities). The only Tailwind `active:` utilities are six occurrences in four
  non-test files: `client/src/components/OneTapShareActions.tsx:15` (`active:scale-[.97]`),
  `client/src/components/goal/GoalButton.tsx:57` (primary variant only; ghost `:58` and outline `:59`
  have none), `client/src/components/plans/BandedPlanAction.tsx:26` and
  `client/src/components/referrer-review/Handoff.tsx:24`; the inert states (`GoalButton.tsx:60`,
  `Handoff.tsx:26`) only cancel the press.
- Client non-test files contain 246 `<button` and 235 `<a ` openings (`git grep -o`), so most
  buttons, links, list rows and chips give no press feedback on touch-down.

## The change

- `client/src/index.css`: add a shared press state for every tappable control — buttons, links, list
  rows and chips (`button:not(:disabled):active`, `a:active`, `[role="button"]:active`,
  `[role="link"]:active`) using the existing `--g-*` tokens, within the founder's 100-150 ms
  micro-interaction budget (`transition-duration: 100-150ms`), and with no press transition under
  `prefers-reduced-motion: reduce` (the state still shows instantly). Disabled controls keep their
  disabled look on press (`button:disabled` unchanged), and the existing primary `active:` utilities
  (`GoalButton`, `BandedPlanAction`, `Handoff`, `OneTapShareActions`) remain.
- Keep `-webkit-tap-highlight-color: transparent`: a grey native flash is not our press state; the
  shared rule supplies the press state the standard asks for.
- Red-first pins in `server/mobilePwaAudit.test.ts`: the stylesheet carries an `:active` press-state
  rule for enabled buttons and links; disabled buttons are excluded from it; the landing scope gets
  the press state; the press transition is dropped under `prefers-reduced-motion: reduce`. (Before
  the change: no `:active` rule exists in `client/src/index.css`, so these fail.)

Rules:

- No other colour, token, copy, layout, route, API, server, schema, migration, switch, environment
  key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.
- Keep every existing assertion in `server/mobilePwaAudit.test.ts` green.

## Acceptance

- On a phone (390 width, touch), tapping a button, a link, a list row and a chip across `/`,
  `/explore`, `/ask`, `/referrer` and `/settings` shows a press state on touch-down that is gone on
  release; disabled buttons look disabled and do not press.
- The press state lands within about 100 ms of touch-down, honours `prefers-reduced-motion: reduce`,
  and causes no layout shift or horizontal overflow at 320/390/1280.
- Red-first test fails before and passes after; no visual, copy or behaviour change on any page
  beyond the press state.

## Out of scope

Native app wrapper press effects, hover-only affordances, the `-webkit-tap-highlight-color` value
itself, the dark-mode hold, and every other `MOBILE-PWA-STANDARD.md` item.

## Status

- MOBILE-press-feedback: done — 66720de815 — ZCode DeepSeek Flash · 4638 — 2026-12-30 — branch agent/queue/mobile-press-feedback — shared `:active` press state (`opacity: 0.72`) for enabled buttons, links, `[role="button"]`, `[role="link"]` and the `.sw-landing` scope including `summary`, with `transition: opacity var(--g-dur-hover) var(--g-ease-out)` only under `prefers-reduced-motion: no-preference`; disabled buttons excluded and unchanged; existing primary `active:` utilities kept; red-first pin in `server/mobilePwaAudit.test.ts` fails before (no `:active` rule) and passes after (6/6); `pnpm check`, design-token-audit, migration lint, deploy-trigger check and `pnpm build` pass; live phone readback pending deploy.
