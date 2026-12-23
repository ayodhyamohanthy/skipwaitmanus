# Mobile app and PWA standard

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything".
His reason, in his words: "Because mobile is one thing which most of the things break".

This is the checklist every mobile screen is held to. It is not a style guide: each item says what
passes and how it is seen on a real device. It applies to every screen a seeker or a referrer uses,
at 390 and 320 CSS px wide, in portrait, on a notched phone.

Where an item here disagrees with a frozen goal-focused rule (`DESIGN.md`, `design/goal-ui/DOCTRINE.md`,
D-477 and its addenda), the goal-focused rule wins and the disagreement is reported rather than
quietly resolved. The mobile rules constrain how a screen behaves; they do not add a second visual system.

## The checklist

1. **Thumb-sized tap targets.** Every control is at least 44x44 CSS px, with at least 8 px of dead
   space between neighbouring targets. Text links inside prose are exempt; icon-only buttons are not.
   Seen: tap each control with a thumb, not a cursor; no miss, no neighbour hit.

2. **The primary action sits in the thumb zone.** The one black commit on a screen is reachable
   one-handed: bottom third on a phone, never pinned under the top bar. Secondary and destructive
   actions are not in the thumb zone. Seen: hold the phone one-handed and reach the commit without
   shifting grip.

3. **Safe-area insets are respected.** Nothing tappable or readable sits under the home indicator or a
   notch. Sticky and fixed bars pad by `env(safe-area-inset-bottom)` / `-top`, and the page's own
   padding accounts for it. `viewport-fit=cover` is already set in `client/index.html:5`, so the insets
   are live and must be honoured. Seen: on a notched phone, the bottom bar's labels and the last row of
   every list clear the home bar; nothing hides behind it in landscape either.

4. **Nothing depends on hover.** Any action revealed by hover is also reachable by tap, or is always
   visible on touch. A hover-only affordance does not exist on a phone. Seen: on a real touch device,
   every action that a desktop user finds by hovering is found by tapping, with no gesture guessing.

5. **The keyboard never covers the field being typed into.** The focused field stays visible above the
   on-screen keyboard, and the form's submit stays reachable while the keyboard is open. Seen: tap into
   every field of the ask composer, the sign-in form and the message box, type, and check the field and
   the next action are both still on screen.

6. **Back behaves like an app.** The hardware back gesture closes the open sheet, drawer, dialog or
   lightbox first; from a screen it goes one step back inside the flow; it never jumps out of the app
   mid-task and never traps. Seen: open a sheet, swipe back, and the sheet closes and the screen stays.

7. **Installable PWA that opens offline with a real shell.** The manifest is installable
   (`client/public/manifest.webmanifest`: standalone, 192/512/maskable icons, `start_url`, `scope`),
   the service worker is registered at boot (`client/src/main.tsx:81`), and an offline navigation lands
   on `/offline` from cache with the branded shell and a retry, never the browser's error page. Seen:
   install to the home screen, open it with the network off, and get the app's own offline screen.

8. **No layout shift on load.** Nothing jumps as fonts, images or late state arrive: space is reserved
   for what is coming, and the boot reveal (`sw-boot` in `client/index.html`) does not become a flash of
   empty page. Seen: load a cold screen on a throttled device and watch the first two seconds; nothing
   moves under the thumb, and no control moves after it is aimed at.

9. **No double-tap zoom on controls.** Controls carry `touch-action: manipulation`, so a fast second tap
   is a second tap and not a zoom. Pinch-zoom for reading stays available: never `user-scalable=no`,
   never `maximum-scale=1`. Seen: double-tap a button and a list row on a real phone; no zoom, and the
   action fires once.

## Android native feel

Owner, 23 Dec 2026 (phone channel, 05:57 IST, `phonemsg-01MAG4PRY5V5B3H8AK66AFEKCP`): "If its loading in android mobile it should feel like a android native app". This is
the difference between a website in a box and an app, and it is what he judges first. Each item has a
pass condition; an item that looks slightly off is still a fail, because the person has a native app on
the same phone to compare with.

10. **No browser chrome.** From the launcher the app opens at its start URL with no address bar, no tab
    strip and no "running in Chrome" chip. The mechanism is Digital Asset Links at
    `/.well-known/assetlinks.json`, naming the package and both signing certificates (upload key and
    Play app signing key). Pass: the live URL returns the statement as JSON, not the site's HTML, and the
    installed build opens full screen. A visible address bar is a fail, not a cosmetic issue.

11. **A splash screen in our own theme colour.** Pass: a cold start shows the app icon on `#0a0a0a`, the
    manifest's `theme_color`, and never a white flash. The manifest's `background_color` must equal the
    theme colour: `#ffffff` is a fail, and so is a `theme-color` meta that disagrees with the brand.

12. **Back closes what is open.** This is item 6 seen through the wrapper: the hardware back button and
    the back gesture close the open sheet, drawer, dialog or lightbox first, then step back inside the
    flow, and never exit mid-task or land on a blank page. Pass: every sheet has a history entry or an
    equivalent back handler. A sheet that only closes on its own close button fails, even when it looks
    right on screen.

13. **Touch feedback on everything tappable.** Android expects a press response. Pass: every button,
    list row and chip shows a press state within about 100 ms of touch-down, gone on release, and
    disabled controls still look disabled. Globally disabling `-webkit-tap-highlight-color` without
    providing an active state of our own is a fail, because a control that looks tappable and gives
    nothing back reads as broken.

14. **System dark mode, no manual toggle.** Pass: with the phone in dark mode the app renders dark on
    first load without touching anything, and light when the phone is light. A stored manual preference
    may override the device, but the device setting is the default. A theme that only reads a stored
    preference fails, and so does a stylesheet that never asks the system.

15. **Screen changes, not document loads.** Pass: moving between screens keeps the shell, the transition
    is a short screen change (a view transition or an equivalent), there is no white flash between
    pages and no flash of empty page, and reduced-motion users get the change without animation.

16. **No web-page tells.** Pass: no text selection or long-press callout on controls and rows
    (`user-select` off on chrome, prose stays selectable), no hover-only affordance, no 300 ms tap
    delay, and no rubber-band scroll that reveals the page background. A long-press that pops the
    browser's selection menu on a row is the clearest tell that this is a page and not an app.

### Where the build stands, 23 Dec 2026

Checked against main `e7970a98b` from code and the live URL. These are facts, not a device pass, and
the device pass is still owed for every one of them.

- **10 fails.** `https://skipwait.me/.well-known/assetlinks.json` answers 200 with the site's HTML
  (the SPA fallback), so there is no statement at all.
- **11 fails.** `client/public/manifest.webmanifest` has `background_color: #ffffff`, and
  `client/index.html:6` sets `theme-color: #0000ff`.
- **12 fails.** `client/src/components/goal/GoalSheet.tsx` and `GoalDrawer.tsx` carry no history,
  `popstate` or back handling, so back leaves the screen with the sheet open.
- **13 fails.** `client/src/index.css:40` disables the tap highlight globally, and the whole client has
  eight `active:` utilities, so most controls have no press state.
- **14 fails by design.** `client/src/components/goal/goalTheme.test.tsx:154` asserts that no theme
  source reads `prefers-color-scheme`; the theme is a manual toggle stored in `sw-theme`.
- **15 passes at code level.** `client/src/components/goal/mobileAppShell.ts` uses
  `startViewTransition` with a 200 ms duration and honours reduced motion; the no-flash part is
  unverified on a device.
- **16 partly.** `overscroll-behavior-y: contain` is set (`index.css:35`); `user-select` and callout
  behaviour are set nowhere, so long-press selection on rows is unverified and probably present.

## Measured baseline, mobile (dated; re-measured after every deploy)

Every shared threshold has one home: `docs/DESIGN-BENCHMARKS.md`. This file does not restate a
threshold, so the two cannot drift; what follows is only what is specific to a phone and measured on
this site.

Widths to check: 320, 360, 390 and 430 CSS px in portrait, plus landscape on the notched device. 320 is
the width that finds the class of defect where an 8 px gap meets a 7 px focus ring.

| Surface | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | 63 | 100 | 96 | 100 | 7.3 s | 0.001 | 120 ms |
| `/explore` | 57 | 96 | 96 | 100 | 8.6 s | 0 | 180 ms |

**This is lab data, not field data.** Tool: Lighthouse 12, mobile form factor, simulated 4G. Date:
23 Dec 2026 06:00 IST. Sample: one run per surface. Build: the production marker at that time was
`a4f3ebfa` as reported by the deploy lane. There is **no field data** for this origin yet, so nothing
here may be reported as a Core Web Vitals pass; LCP and CLS above are lab values and TBT is the lab
proxy for INP, not INP. Re-measure after every deploy and replace the row rather than adding a second
reading, so the table always describes the build that is live.

## How it is proven

The device pass is the proof of record for anything user-facing, and it is the default rather than a
final step. It runs the repo's own device job (`.github/workflows/live-qa-devices.yml` ->
`scripts/live-qa-devices.mjs`, journeys `requests`, `native`, `passkeys`, `all`) on Android Chrome and
iOS Safari, and its artifacts are what a lane attaches instead of hand-taken desktop and phone captures.
The how-to, the provider entitlement rules and the remaining minutes live in the device-pass instructions
owned by the BrowserStack lane; this file does not restate them.

Every width that matters is checked, not just the one the captures happen to use: 320, 360, 390 and
430 CSS px, portrait, plus landscape on the notched device. 320 is the width where a layout with 8px
gaps and a 7px focus ring starts to touch, so it is the width that finds this class of defect.

A lane that cannot run the device pass says so and names the reason in its report. Falling back to a
resized browser window without saying so is the failure this standard exists to stop.

## Journeys this covers

Seeker: sign-in, home, explore and a company page, a role page, the ask composer, my requests and a
request's status, settings.
Referrer: sign-in, verification, inbox, a claimed request, the private preview and approve, messages.
Every one of them, on both platforms, against all nine items.
