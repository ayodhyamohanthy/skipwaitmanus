# MOBILE-splash-theme-colour: the installed splash and browser chrome colours disagree with the brand

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 11
records the pass condition, and its 23 Dec 2026 build check records this item as failing.

## Measured, 29 Dec 2026

- `GET https://skipwait.me/` (live web `afadb20a8`; `/api/health` API `354040c90`) returns
  `<meta name="theme-color" content="#0000ff" />`, and the Pages-function-rendered
  `GET https://skipwait.me/explore?q=stripe` returns the same tag, so the built shell carries it on
  every route.
- `GET https://skipwait.me/manifest.webmanifest` returns `theme_color: "#0a0a0a"`,
  `background_color: "#ffffff"`, `display: "standalone"`, `start_url: "/"`, `scope: "/"`.
- The brand ink is `#0a0a0a`: `--g-ink` (`client/src/index.css:408`), `--g-primary` (`:410`),
  `--sw-ink` (`:118`), `--g-mark-3` (`:415`).

So three surfaces say three things: the `<meta name="theme-color">` is pure blue `#0000ff`, the
manifest theme is black `#0a0a0a`, and the manifest launch background is white `#ffffff`. On Android
Chrome the meta tints the toolbar blue; on an installed cold start the splash paints white before
the `#0a0a0a` theme.

## The rule

`docs/MOBILE-PWA-STANDARD.md:73-75` (item 11, "A splash screen in our own theme colour"):

> Pass: a cold start shows the app icon on `#0a0a0a`, the manifest's `theme_color`, and never a white
> flash. The manifest's `background_color` must equal the theme colour: `#ffffff` is a fail, and so
> is a `theme-color` meta that disagrees with the brand.

`docs/DESIGN-BENCHMARK-AUDIT.md:120` records the mismatch ("fails: three different colours") and
`:299-300` lists it among the five highest-leverage fixes ("a white splash, a blue omnibox, a black
app. One commit.").

## Where the colours come from

- `client/index.html:6` — `<meta name="theme-color" content="#0000ff" />`; the only theme-color
  source in `client/`, `scripts/`, `server/`, `shared/` and `functions/`, with no runtime update.
- `client/public/manifest.webmanifest:1` — `"background_color":"#ffffff"` beside
  `"theme_color":"#0a0a0a"`.
- `#0000ff` is the retired Moving Parts/kit-v4 blue (`efacfa75e`, `1d49504e0`; documented as retired
  in `docs/DESIGN_SCREEN_COVERAGE.md:82-84`); the only other use is the synthetic smoke banner
  (`client/src/contexts/SmokeContext.tsx:3`).

## The change

- `client/index.html:6`: `<meta name="theme-color" content="#0a0a0a" />`.
- `client/public/manifest.webmanifest:1`: `"background_color":"#0a0a0a"` (leave
  `"theme_color":"#0a0a0a"` and every other key as is).
- Red-first pins in `server/mobilePwaAudit.test.ts`: the HTML theme-color meta is `#0a0a0a`; the
  parsed manifest's `theme_color` is `#0a0a0a`; `background_color` equals `theme_color`; the meta
  equals the manifest `theme_color`. (Before the change: meta `#0000ff` and background `#ffffff`
  fail these.)

Rules:

- No other colour, token, icon, logo, copy, layout, route, API, server, schema, migration, switch,
  environment key, dependency, price, money, login rule, identity, privacy, legal text or
  ranking-order change.
- Keep every existing assertion in `server/mobilePwaAudit.test.ts` and
  `client/src/lib/deviceNative.test.ts` green.

## Acceptance

- `client/index.html` and `client/public/manifest.webmanifest` carry `#0a0a0a` for both the meta
  theme-color and the manifest `background_color`/`theme_color`.
- Red-first test fails before and passes after.
- Live readback after deploy: `GET https://skipwait.me/` carries
  `<meta name="theme-color" content="#0a0a0a" />` and
  `GET https://skipwait.me/manifest.webmanifest` carries
  `"theme_color":"#0a0a0a","background_color":"#0a0a0a"`.
- No visual, copy or behaviour change on any page; no horizontal overflow or layout change at
  320/390/1280.

## Out of scope

`apple-mobile-web-app-status-bar-style`, the service worker cache headers
(`DEPLOY-sw-cache-header-middleware`), icon artwork, and any dark-theme work (frozen hold).

## Status

- MOBILE-splash-theme-colour: done — b6f1c4c7d7 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7723 — 2026-12-29 — branch agent/queue/mobile-splash-theme-colour: `client/index.html:6` meta and `client/public/manifest.webmanifest` `background_color`/`theme_color` all `#0a0a0a`; red-first pin in `server/mobilePwaAudit.test.ts` failed before (meta `#0000ff`) and passes 5/5 after; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green (built `dist/public/index.html` and `dist/public/manifest.webmanifest` carry `#0a0a0a`); local full Vitest 1906 files passed with 5 unrelated environment flakes (3 script tests fail identically on main; 2 route-limiter tests pass isolated); required CI, landing and live readback pending.
