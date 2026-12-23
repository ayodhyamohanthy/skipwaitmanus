# Device guidelines: what each platform expects, and how it is checked

**Owner instruction, 23 Dec 2026:** "browserstack test all devices - maintain device specific guidelines, check where things are breaking whether ux and ui is as per their guidelines and principles or not".

This is the standard, written before the matrix was run so that testing has something to test against. It is held to by every change that touches a screen, and it is filled in against real devices rather than a resized window: a rule below is only "met" when a device session shows it.

Companion documents: [`MOBILE-PWA-STANDARD.md`](./MOBILE-PWA-STANDARD.md) is the checklist of what a mobile screen must do; `AGENTS.md` ("BrowserStack by default, and phones held to app standards") is the rule that a real-device pass is the default proof and that every UI report carries the session it was checked in. This file is the per-platform reading of those rules: Apple's Human Interface Guidelines on iOS, Material Design on Android, normal desktop conventions on the web.

## How a check is run

One real device per session, the journey driven by the repo's own Playwright tests (`e2e/devices/production-journeys.devices.ts`) against `https://skipwait.me`, dispatched through `.github/workflows/live-qa-devices-live.yml`. A deviation is recorded with the device, its OS version, the browser, the exact step, a screenshot and the BrowserStack session id (or the build name `skipwait-devices-<run id>`). A device that cannot load the page is a finding, not a skip.

Each rule below is written as **What** (the platform's own requirement, in one line) and **How it is checked** (the observable a device session can assert). Rules marked *(journey)* are asserted by the seeker and referrer journeys today; the rest are checked per device class when that class joins the matrix, and a rule with no check yet is listed as unverified rather than assumed.

## iOS (Safari, iPhone and iPad) - Apple Human Interface Guidelines

1. **Safe areas.** *What:* content and controls stay clear of the notch, the Dynamic Island and the home indicator; the page sets `viewport-fit=cover` and pads with `env(safe-area-inset-*)`. *How:* on a notched device, the header's last control and the footer's first control are fully visible with the page scrolled to each end; a bottom bar sits above the home indicator, not under it. *(journey: the ask composer's send control and the inbox row are both reachable and unobstructed.)*
2. **Tap targets.** *What:* 44x44 pt minimum, with spacing so neighbouring targets are not mis-tapped. *How:* measured bounding boxes of every interactive element on the screen are at least 44x44 CSS px and do not overlap within 8 px.
3. **Back.** *What:* the interactive-pop gesture returns to the previous screen, and the page never traps the user with no way back. *How:* swipe from the left edge returns to the previous route; a sheet closes before the route changes.
4. **Sheets and modals.** *What:* a modal is a sheet with a visible dismiss affordance (grabber, Done or Cancel), dismissible by swipe down where it is a sheet. *How:* the confirm dialogs in the journeys (accept, withdraw) can be dismissed without completing the action, and the underlying page is unchanged after dismissal.
5. **Keyboard and forms.** *What:* the on-screen keyboard never covers the field being typed into; each field asks for the right keyboard (email, URL, numeric) and autofill. *How:* focus the job-link field and the reason fields: the focused field stays visible above the keyboard, and the field's `inputmode`/`type` matches its content.
6. **Text scaling.** *What:* the layout survives the system text size (Dynamic Type) without clipping or overlapping. *How:* with a larger accessibility text size set on the device, headings and the primary action remain legible and untruncated.
7. **Dark mode.** *What:* the screen follows the system appearance, with readable contrast in both. *How:* with the device in dark appearance, the page renders the dark theme and no text falls below contrast.
8. **Native feel.** *What:* momentum scrolling, no rubber-band on fixed elements, no double-tap zoom on controls, pinch zoom still available, and no hover-only affordance. *How:* scroll a long list (the company directory, the inbox): scrolling is smooth and a control does not zoom the page on a double tap; every affordance is visible without hover.
9. **Installable PWA.** *What:* Add to Home Screen installs the app with its own icon and name, and it opens standalone, offline-safe, on the real shell. *How:* the manifest resolves (name, icons 192/512, maskable, `start_url`, `scope`, `display: standalone`), and a navigation with the network off lands on the offline shell rather than a browser error.

## Android (Chrome) - Material Design

1. **Tap targets.** *What:* 48x48 dp minimum with 8 dp spacing. *How:* the same bounding-box check as iOS at 48 dp.
2. **Back.** *What:* the system back gesture and the hardware/gesture back button behave like an app: they close the open sheet or dialog first, then leave the screen, and never dump the user out of the app unexpectedly. *How:* with the dialog open, back closes the dialog and leaves the page; with no dialog, back returns to the previous route.
3. **Touch feedback.** *What:* every tappable surface shows a state (ripple or pressed state) so the tap is acknowledged. *How:* pressing and holding a primary control shows a pressed state before release.
4. **Sheets.** *What:* bottom sheets for secondary tasks, dismissible by drag or scrim tap, with the primary action in reach. *How:* open the accept confirmation and the withdrawal confirmation: both are reachable one-handed, dismissible, and the primary action sits in the lower half of the screen.
5. **Safe areas and the address bar.** *What:* content is not hidden under the collapsing address bar or the gesture bar; `viewport-fit=cover` with insets. *How:* scroll to the top and the bottom: the first and last controls remain fully visible as the address bar collapses and returns.
6. **Keyboard and forms.** *What:* the keyboard does not cover the focused field, and inputs ask for the right keyboard. *How:* the same field checks as iOS, plus the viewport resizes rather than scrolling the field off-screen.
7. **System theme and font scale.** *What:* dark theme follows the system; layout survives the system font scale. *How:* the same checks as iOS 6 and 7 on a device with the setting changed.
8. **No double-tap zoom, pinch kept.** *What:* controls do not zoom on double tap; pinch zoom is not disabled. *How:* double-tap a control and confirm the page does not zoom; pinch and confirm it does.
9. **Installable PWA.** *What:* installs to the home screen, opens standalone, and its offline navigation lands on the real shell. *How:* the same check as iOS 9 on Android Chrome.

## Desktop web

1. **Pointer and hover.** *What:* hover states exist for pointer users and nothing depends on hover for discovery; targets are comfortably sized for a mouse. *How:* the journey runs at a desktop viewport, and every control is reachable without hover.
2. **Keyboard.** *What:* the whole journey is completable with the keyboard, with a visible focus ring on every stop and no focus trap. *How:* tab through the ask composer and the accept confirmation; every stop shows focus and the journey completes.
3. **Layout.** *What:* no horizontal scroll at 1280 and 1440, and the layout uses the width rather than a stretched phone column. *How:* the journey at 1280 asserts `scrollWidth <= innerWidth` and the content column is centred with its intended maximum width.
4. **Conventions.** *What:* links look like links, buttons like buttons, browser back works, and no mobile-only gesture is required for any step. *How:* the journey's navigation is plain links and buttons; browser back from the conversation returns to the list.

## Reporting a deviation

A deviation is a line in the run report, not a note in a thread: **device, OS version, browser, journey step, what was expected, what the device showed, the screenshot, and the session id or build name.** A rule that was not checked on a device class is reported as unverified for that class, never as met.
