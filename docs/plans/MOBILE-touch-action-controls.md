# MOBILE-touch-action-controls: no double-tap zoom on the remaining controls

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 9
records the pass condition.

## Measured, 30 Dec 2026 (origin/main `f66a2a1cc3`; live web+API `508e36cb775b`)

- `docs/MOBILE-PWA-STANDARD.md:55-58` (item 9, "No double-tap zoom on controls"):

  > Controls carry `touch-action: manipulation`, so a fast second tap is a second tap and not a zoom.
  > Pinch-zoom for reading stays available: never `user-scalable=no`, never `maximum-scale=1`.
  > Seen: double-tap a button and a list row on a real phone; no zoom, and the action fires once.

  `:103-122` (where the build stands, 23 Dec 2026) lists items 10-16 only; item 9 is not listed as
  checked or failing.
- `client/src/index.css:37` is `button, a { touch-action: manipulation; }`. It is the only
  `touch-action` declaration in `client/src` and `client/index.html`, and there is no
  `touch-manipulation` utility anywhere. The live stylesheet
  `https://skipwait.me/assets/index-QEdP2OK4.css` (live build `508e36cb77`) carries
  `button,a{touch-action:manipulation}` and no other `manipulation` selector.
- `client/src/index.css:38-40` (D-41000, `MOBILE-no-select-callout`) names the product's control set
  for "controls and rows": `button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"],
  [role="option"], summary, .sw-landing :where(button, a, summary)`. `touch-action` was not extended
  to it.
- **12 `<summary>` tags across 11 non-test client files** carry no `touch-action`: the landing FAQ
  row (`client/src/pages/goal/home/LandingFaq.tsx:27`, `min-h-[44px] cursor-pointer`), the landing
  phone menu (`client/src/pages/goal/home/GlobalLandingHero.tsx:84`), the public "Menu" row
  (`client/src/components/nav/PublicNav.tsx:116`, `min-h-11`), `client/src/components/plans/PlansReference.tsx:35`,
  `client/src/pages/PlansV2.tsx:212`, `client/src/components/refer/ReferrerFears.tsx:33`,
  `client/src/pages/explore/CompanyJobs.tsx:258` (`min-h-11`), `client/src/pages/goal/home/FairRuleMarks.tsx:32`,
  `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:76,125`,
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:142` and
  `client/src/pages/goal/admin-ops/JobsCoverageTables.tsx:37`.
- **Two clickable `<li role="option">` suggestion rows** carry no `touch-action`:
  `client/src/components/location/LocationPicker.tsx:63` (`onClick={() => choose(option)}`, the
  location suggestions on `/explore` and `/jobs`) and `client/src/pages/Explore.tsx:757` (the
  `/explore` company-suggestion listbox). Neither is a `button` or `a`.
- `server/mobilePwaAudit.test.ts:28` asserts only that the stylesheet contains the string
  `touch-action: manipulation`; nothing asserts which selectors carry it.

## The change

- `client/src/index.css:37`: extend the one shared rule to the same control set the D-41000 rule
  uses — `button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"],
  summary, .sw-landing :where(button, a, summary) { touch-action: manipulation; }`. Keep the
  declaration, and leave `input`, `textarea`, `select`, every other rule and every other selector
  unchanged. `manipulation` disables only double-tap zoom; pinch-zoom stays available.
- Red-first pins in `server/mobilePwaAudit.test.ts`: the `touch-action: manipulation` rule covers
  `button`, `a`, `[role="button"]`, `[role="link"]`, `[role="tab"]`, `[role="menuitem"]`,
  `[role="option"]`, `summary` and the `.sw-landing :where(button, a, summary)` scope; and
  `client/index.html` carries neither `user-scalable=no` nor `maximum-scale=1`. The rule pin fails
  before (the rule holds only `button, a`) and passes after; the existing `:28` assertion stays green.

Rules:

- No other colour, token, copy, layout, route, API, server, schema, migration, switch, environment
  key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.
- Do not change the user-select (D-41000), press-feedback (D-34000), focus-ring or safe-area
  (D-42000) rules; do not add a `prefers-color-scheme` theme (the held D-048-dark-mode item).

## Acceptance

- A red-first test shows the old rule fails it and the extended rule passes it, with the existing
  `server/mobilePwaAudit.test.ts` assertions green.
- On a real phone, a fast double tap on a landing FAQ row, the phone menu, a plans FAQ row, a
  careers-source summary, a warm-paths summary and a location/company suggestion row fires once and
  does not zoom the page; pinch-zoom still works. Record the BrowserStack session id (D-1190); if the
  device pass cannot run, name the reason in the row's report.
- No layout shift or horizontal overflow at 320/390/1280.

## Out of scope

Every other `MOBILE-PWA-STANDARD.md` item (the `:active` press state is D-34000, safe areas D-42000,
sheet Back is D-49501/D-50000, theme colours D-17000, signing keys D-51000, system dark mode is the
held D-048-dark-mode item), and any markup, copy or behaviour change.

## Status

- MOBILE-touch-action-controls: registered by the CEO review (D-80000), 30 Dec 2026 — row
  `docs/plans/rows/80000-MOBILE-touch-action-controls.json`, `status: todo`, `syncedTo: D-80000`.
- MOBILE-touch-action-controls: done — 1d893d41a3 — DeepSeek V4.1 Flash 1214 Free · b710 — 2026-12-30 — branch `agent/queue/mobile-touch-action-controls`: shared `client/src/index.css` rule extends `touch-action: manipulation` to `button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], summary` and `.sw-landing :where(button, a, summary)`; red-first pin in `server/mobilePwaAudit.test.ts` failed before (`expected [ 'button', 'a' ] to include '[role="button"]'`) and passes after (8/8); `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass and the built CSS carries the rule; phone readback pending deploy.
