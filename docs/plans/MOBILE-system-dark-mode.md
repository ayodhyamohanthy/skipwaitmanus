# MOBILE-system-dark-mode: the device colour scheme is the theme default

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 14
records the pass condition, and its 23 Dec 2026 build check records this item as failing by design.

## Measured, 30 Dec 2026 (origin/main `50c365c480`)

- `docs/MOBILE-PWA-STANDARD.md:89-92` (item 14, "System dark mode, no manual toggle"):

  > Pass: with the phone in dark mode the app renders dark on first load without touching anything,
  > and light when the phone is light. A stored manual preference may override the device, but the
  > device setting is the default. A theme that only reads a stored preference fails, and so does a
  > stylesheet that never asks the system.

  `:116-117` records item 14 failing by design on 23 Dec 2026: "`client/src/components/goal/goalTheme.test.tsx:154`
  asserts that no theme source reads `prefers-color-scheme`; the theme is a manual toggle stored in
  `sw-theme`."

- `client/src/contexts/ThemeContext.tsx:24-31` `readStoredTheme()` reads only `localStorage` key
  `sw-theme` and returns `"light"`, `"dark"` or `null`. `:43` defaults `defaultTheme = "light"` and
  `:48-51` resolves `switchable ? readStoredTheme() ?? defaultTheme : defaultTheme`, forcing
  `"light"` outside the dark-ready routes; the provider never reads `prefers-color-scheme` and never
  listens for a device-theme change.
- `client/index.html:7-18` (the pre-paint script before `<div id="root">` and the module script)
  computes `dark = ready && localStorage.getItem("sw-theme") === "dark"` (`:14`), where `ready` is
  the same five route names (`:13`). It never asks the system either.
- `client/src/components/goal/goalTheme.test.tsx:187-192` is `describe("the default never follows
  the system setting")`, asserting that `themeSource`, `html` and `indexCss` do not contain
  `prefers-color-scheme`. `client/src/contexts/themeContext.test.tsx:113-120` asserts
  `pre-paint and provider default light for stored %s` including `null` (no stored choice); `:122-146`
  pins the route containment (`DARK_ROUTES` admit a stored dark, `LIGHT_ROUTES` stay light).
- The dark counterpart itself is built and pinned: `client/src/styles/goalDark.css` redefines the 27
  goal colour tokens on `html.dark` (including `--g-canvas: #0b0b0c`, `--g-ink: #f4f4f5`) and
  `goalTheme.test.tsx` pins its coverage and AA contrast. `ThemeContext.tsx:65-70` stores the manual
  toggle choice in `sw-theme`; `GoalMoreMenu` carries the Appearance control; `DARK_READY_ROUTES`
  (`ThemeContext.tsx:8`) keeps `/`, `/explore`, `/ask`, `/requests` and `/request` dark-ready and
  every other route light.
- The older D-048-dark-mode packet (`docs/plans/D-048-dark-mode.md:27`, Oct 25/28 2026) scoped that
  row to a manual toggle and said "The default stays light. Following the system setting is not
  approved: never read `prefers-color-scheme` to choose the default." Its row
  `docs/plans/rows/0434-D-048-dark-mode.json` is `done`. The owner's 23 Dec 2026 mobile standard
  item 14 is newer and explicitly makes the device setting the default; this packet follows the
  newer rule while keeping the D-230 containment (dark only on the proven dark-ready routes) and the
  stored-choice override the standard allows.

## The change

- `client/index.html`: resolve the pre-paint `dark` flag from the stored `sw-theme` choice first;
  when no valid stored choice exists (`null`, `"system"` or any other value that is not `"light"` or
  `"dark"`), use `window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches`,
  still gated by the unchanged `ready` route list. Keep the pre-paint script before `<div id="root">`
  and the module script, and keep its exact route policy in sync with `ThemeContext.tsx`.
- `client/src/contexts/ThemeContext.tsx`: with no stored choice, default the preference from
  `prefers-color-scheme` and follow a change of the device setting while no stored choice exists; a
  stored `sw-theme` choice keeps overriding the device and is not overwritten by a device change; a
  missing `matchMedia` or denied storage resolves light without throwing; `defaultTheme = "light"`,
  `switchable = false`, the `DARK_READY_ROUTES` containment, and the toggle storing `sw-theme` stay
  as they are.
- `DESIGN.md:12`: replace "Light by default" with the device setting as the default (dark
  counterpart values in `client/src/styles/goalDark.css`, owner, Oct 25; device default per the
  23 Dec 2026 mobile standard item 14); keep the binding rules unchanged.

### Red-first tests

- `client/src/contexts/themeContext.test.tsx`: no stored choice + `(prefers-color-scheme: dark)`
  matches → pre-paint and provider render dark on `/explore` (fails before: light); no stored choice
  + no dark match → light; stored `light` + device dark → light; stored `dark` + device light →
  dark; an invalid stored value behaves as no choice (device decides); a `matchMedia` change updates
  the theme while no stored choice exists and does not while a stored choice exists. The existing
  toggle, denied-storage and route-containment cases stay green.
- `client/src/components/goal/goalTheme.test.tsx`: replace the "the default never follows the
  system setting" block with pins that `client/index.html` and `ThemeContext.tsx` read
  `prefers-color-scheme`, and that `client/src/index.css` does not (tokens stay static); keep the
  pre-paint order pin.

## Acceptance

- On a phone in dark mode with no stored `sw-theme`, `/`, `/explore`, `/ask`, `/requests` and
  `/request` render dark on first load with no flash of light (1280 and 390 captures in both device
  modes on the pull request, per D-437); a phone in light mode renders light.
- A stored `light` or `dark` choice still overrides the device; the appearance toggle and every
  other route (still forced light until its own D-048 captures) are unchanged.
- Red-first test fails before and passes after; no token, layout, copy or route change.

## Out of scope

Adding a dark-ready route (needs its 1280/390 both-mode captures, D-230/D-437); the dark token
values; the Appearance control's place or labels; every other `MOBILE-PWA-STANDARD.md` item.

## Status

- MOBILE-system-dark-mode: registered by the CEO review (D-70000), 30 Dec 2026 — row
  `docs/plans/rows/70000-MOBILE-system-dark-mode.json`, `status: todo`, `syncedTo: D-70000`.
- MOBILE-system-dark-mode: in progress — DeepSeek · 0d4e — 2026-12-30 — branch agent/queue/mobile-system-dark-mode
- MOBILE-system-dark-mode: done — 403d081ff2 — DeepSeek · 0d4e — 2026-12-30 — branch `agent/queue/mobile-system-dark-mode`: `client/index.html` pre-paint and `client/src/contexts/ThemeContext.tsx` use a stored `sw-theme` choice first and `prefers-color-scheme: dark` when no valid stored choice exists, follow device changes while no choice is stored, keep a stored choice overriding and the dark-ready route containment unchanged; `DESIGN.md:12` records the device default; red-first tests in `themeContext.test.tsx` and `goalTheme.test.tsx` failed before and pass after (100/100); `pnpm check` and `pnpm build` pass; local Chromium 390/1280 dark+light captures on `/`, `/explore`, `/ask`, `/requests`, `/request` show the dark canvas `rgb(11, 11, 12)` / light white with 0 overflow and stored-choice overrides working (no real-device pass; live check pending deploy).
