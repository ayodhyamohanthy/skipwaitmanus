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
