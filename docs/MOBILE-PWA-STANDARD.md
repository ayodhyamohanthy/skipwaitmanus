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

## Measurable thresholds (owner, 23 Dec 2026: "Experience should match google's all quantitative tests")

A number turns an argument into a defect, so these are numbers, measured on the production URL rather
than a local build, with the mobile form factor. Each line has a pass condition:

1. **Lighthouse, mobile, production URL:** performance, accessibility, best practices and SEO each
   **90 or above**, measured with `--form-factor=mobile --screenEmulation.mobile`, one run per surface.
2. **Core Web Vitals:** LCP **under 2.5 s**, CLS **under 0.1**, INP **under 200 ms**. INP is a field
   metric: a lab run reports TBT as its proxy and a lane must say "TBT" rather than label TBT as INP.
   Field INP comes from the CrUX report for the origin, not from the lab.
3. **Accessibility:** an automated scan with **zero violations**, and the keyboard focus path reaching
   every control in order with the ring visible at 320 px.
4. **Tap targets:** the 44x44 px rule holds **by measurement** of the rendered boxes, not by eye.
5. **Play pre-launch report:** clean before any submission, once the wrapper exists.

Report the value you measured even when it fails. A failing number is the point of this section.

### Baseline, 23 Dec 2026 06:00 IST (Lighthouse 12, mobile, simulated 4G, production)

| Surface | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | **63** | 100 | 96 | 100 | **7.3 s** | 0.001 | 120 ms |
| `/explore` | **57** | 96 | 96 | 100 | **8.6 s** | 0 | 180 ms |

Failing: performance on both surfaces, and LCP on both by a wide margin (2.5 s is the pass line).
Passing: accessibility, best practices, SEO and CLS.

What the same run says the LCP time is spent on, so the next change is aimed rather than guessed: the
LCP element is text (`.sw-hero-grid h1#landing-heading span.sw-heading-line`), the root document
answers in 20 ms so the server is not the cause, one render-blocking stylesheet (`/assets/index-*.css`,
43 KB) costs about 530 ms, main-thread work is 2.3 s and script bootup 0.9 s. A single lab run from a
datacenter is a floor and a shape, not a field measurement: confirm on the device pass before calling a
fix done.

## Quality bar the stores actually judge (owner, 23 Dec 2026)

Owner: "measure with top tests google and apple do for their best awarding app... maintain those
standards". These are the published numbers the stores use, each with our pass condition. They are
measured, not estimated, and a lane reports the value it got even when it fails.

| What | What the store does with it | Our bar | How it is measured |
| --- | --- | --- | --- |
| Crash-free sessions | Google penalises an app whose user-perceived crash rate exceeds **1.09 %**; Apple surfaces crashes in Xcode Organizer with no published line | **above 99.5 % crash-free**, and **zero** unresponsive (ANR) sessions | Play Console vitals and Xcode Organizer, per release |
| Unresponsive sessions (ANR) | Google's bad-behaviour line is **0.47 %** | **zero** | Play Console vitals |
| Cold launch | Feeds perceived quality and retention, not a published gate | **under 1 s** on a mid-range Android device | measured on a real device, per release |
| App size and startup time | No gate; a regression is invisible until users complain | tracked **per release**, so a regression is a number in the release note rather than a feeling | artifact size and cold-launch timing recorded together |
| Accessibility | Both stores weigh it; Apple rejects some categories outright | **100** on the automated scan **and** a real screen-reader pass (TalkBack on Android, VoiceOver on iOS) | automated scan plus a manual pass on a device |
| Play pre-launch report | Runs automatically on real devices for every submission | **clean** before any submission | Play Console pre-launch report |
| Rating | Drives install conversion and store placement | **above 4.5**, with the prompt shown only after a person has received value, never at launch | store listing |

Only the accessibility row can be measured today, because the rest need a store listing: the automated
scan is at 100 on `/` and 96 on `/explore` (one `target-size` finding, fixed and awaiting a re-measure
after deploy). Every other row is a target with no measurement behind it yet, and no lane may report it
as met until it has one.

### What these numbers do and do not buy

They make an app **eligible** and keep it from being **suppressed**: they are the lines below which a
store demotes, hides or refuses, and holding tighter than them is how an app avoids being filtered out
of recommendations. They are not a ranking mechanism. Category position is driven by installs,
retention and engagement, which no quality score substitutes for and which we cannot fake. So a clean
scorecard is reported as "eligible and not suppressed", never as "top of the free chart" or "pushed to
the top organically".

## How it is proven

The device pass is the proof of record for anything user-facing, and it is the default rather than a
final step. It runs the repo's own device job (`.github/workflows/live-qa-devices.yml` ->
`scripts/live-qa-devices.mjs`, journeys `requests`, `native`, `passkeys`, `all`) on Android Chrome and
iOS Safari, and its artifacts are what a lane attaches instead of hand-taken desktop and phone captures.
The how-to, the provider entitlement rules and the remaining minutes live in the device-pass instructions
owned by the BrowserStack lane; this file does not restate them.

A lane that cannot run the device pass says so and names the reason in its report. Falling back to a
resized browser window without saying so is the failure this standard exists to stop.

## Journeys this covers

Seeker: sign-in, home, explore and a company page, a role page, the ask composer, my requests and a
request's status, settings.
Referrer: sign-in, verification, inbox, a claimed request, the private preview and approve, messages.
Every one of them, on both platforms, against all nine items.
