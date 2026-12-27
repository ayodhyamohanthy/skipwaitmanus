# Device guidelines: what each platform expects, and how it is checked

**Owner instruction, 23 Dec 2026:** "browserstack test all devices - maintain device specific guidelines, check where things are breaking whether ux and ui is as per their guidelines and principles or not".

This is the standard, written before the matrix was run so that testing has something to test against. It is held to by every change that touches a screen, and it is filled in against real devices rather than a resized window: a rule below is only "met" when a device session shows it.

Companion documents: [`MOBILE-PWA-STANDARD.md`](./MOBILE-PWA-STANDARD.md) is the checklist of what a mobile screen must do; `AGENTS.md` ("BrowserStack by default, and phones held to app standards") is the rule that a real-device pass is the default proof and that every UI report carries the session it was checked in. This file is the per-platform reading of those rules: Apple's Human Interface Guidelines on iOS, Material Design on Android, normal desktop conventions on the web.

## How a check is run

One real device per session, the journey driven by the repo's own Playwright tests (`e2e/devices/production-journeys.devices.ts`) against `https://skipwait.me`, dispatched through `.github/workflows/live-qa-devices-live.yml`. A deviation is recorded with the device, its OS version, the browser, the exact step, a screenshot and the BrowserStack session id (or the build name `skipwait-devices-<run id>`). A device that cannot load the page is a finding, not a skip.

Each rule below is written as **What** (the platform's own requirement, in one line) and **How it is checked** (the observable a device session can assert). Rules marked *(journey)* are asserted by the seeker and referrer journeys today; the rest are checked per device class when that class joins the matrix, and a rule with no check yet is listed as unverified rather than assumed.

**What the device does, and what the runner does (owner, 24 Dec 2026).** Every step a person can take is
driven on the device: navigation, taps, typing, and the form's own submit. Three HTTP calls that the journey
makes as the signed-in account - the `auth.me` identity readback, and minting and revoking the invite link -
are executed by the runner through the browser context's own request, which carries that device session's
cookie jar. It is the same session against the same endpoint, and the assertions are unchanged, but the device
did not make the call: a reading of these rows says so rather than assuming the device did. The alternative was
running them inside the device, where BrowserStack's WebKit answers the async script with Selenium status 13
UnknownError while the device is demonstrably signed in (/plans, "Welcome, Demo. You're signed in.").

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

## Conformance on a real device: the rows, and how each one is measured

**Baseline: the first journey that completed.** Run 51924956855 (26 Dec 2026, page build 96cc0309f) completed the whole seeker-asks-and-referrer-accepts journey on ios-large in **5.7 minutes** - sign-in, search, the sheet, the composer, the send, the invite row, the referrer queue and the accept. That is the first end-to-end real-device completion this lane has had, and every other reading in this table is compared against it: a device that does not reach the same end state is behind it, and a row with no reading is a gap beside a working baseline rather than an unknown.

Each row names the bar, the measurement behind it, and the reading on the devices we have run. A row with no reading
says so; a number without a sample size is not a reading either. All readings below are from 23 Dec 2026, production
https://skipwait.me, on BrowserStack real devices.

| Rule | Bar | Measured by | iOS reading | Android reading |
| --- | --- | --- | --- | --- |
| Tap targets | 44pt (HIG) / 48dp (Material) | `measure.ts tapTargets` -> `tap_targets_checked`, `tap_targets_under_<min>`, `tap_targets_worst` | /plans: 16 targets checked, 4 under 44: "3 referrals left. Open plan details" 91x36, "Dismiss welcome" 32x32, "How plans work" 118x24, "Try again" 102x26. /explore: 55 targets checked, 28 under 44: "Add your title and city" 135x17, "Privacy" 40x15, "Wipro" 67x32, "Stripe" 66x32, "Engineer in Bengaluru" 173x32, "Remote roles" 113x32. Ask sheet: 40 targets checked, 21 under 44: "2 referrals left. Open plan details" 91x36, "Dismiss welcome" 32x32, "Add your title and city" 135x17. All from run 51299348666, page build 597bd3963 | /plans: 15 targets checked, 10 under 48: "Skip to main content" 167x44, "Account menu" 44x44, "Give a referral" 93x44, "3 referrals left. Open plan details" 91x36, "Dismiss welcome" 32x32, "How plans work" 118x24, "Start with 3 free" 147x44, "Claim Early to Mid" 147x44 (run 51516528704, page build 0aaf60b55). /explore: 54 targets checked, 34 under 48, same names plus "Add your title and city" 135x16, "Wipro" 67x32, "Stripe" 66x32, "Engineer in Bengaluru" 172x32 (run 51517354454, page build 499db23b6) |
| Spacing between targets | 8dp between neighbours | `measure.ts tapSpacing` -> `tap_spacing_under_8`, `tap_spacing_worst` | not yet read | not yet read |
| Safe-area insets | a bar pinned to the bottom clears the home-indicator inset | `measure.ts safeArea` -> `safe_area_inset_px`, `safe_area_bars_ignoring_inset` | not yet read | not yet read |
| Largest contentful paint | 2.5s | `measure.ts performance` -> `lcp_ms` | /plans: 110ms, 131ms, 187ms, 242ms over four runs. Run 51253847389 reported 0 - that is the instrument failing, not a fast page: the largest-contentful-paint observer recorded no entry at all, so 0 is read as no measurement and never as a pass . /explore on the same profile read 17,635 ms (run 51299348666), 18,496 ms (51302020077) and 18,418 ms (51307930060) - three of three in the same place, and in each the largest paint is a paragraph, 'Referrers see your job link and reasons.', not an image. That paragraph is the ask composer, which exists only after the journey's scripted search and taps: the observer had no first-input cut-off and WebKit kept reporting after those taps, so these readings were the journey's elapsed time (Android Chrome stops at the input itself and read 552-644 ms). Since #5249 the reading stops at the first input, as the specification does, and `lcp_cut_at_input_ms` records when that was. The request counts say where the weight is: /explore makes 199 requests with 162 to our own /assets, 21 to our API, 13 third-party and 1 image (commons.wikimedia.org: one request, so the hotlinked logo is not the cause), slowest `/api/company-referrals/access` at 3,244-4,795 ms; /plans on the same phone in the same run makes 64 with none over a second. Issue #4994 carries the readings and the direction. Still open: Safari on this profile reports neither its network type nor the element's load time, so how much of the 18s is the connection is unmeasured, not assumed | /plans: 680 ms (run 51516528704), 1,048 ms (51517354454, S23 Ultra), 756 ms (same run, smaller S23), 724 ms (51563101519) - the largest paint is the h1 "Choose your referrers.". /explore: 616 ms (51516528704), 576 ms and 552 ms (51517354454), 580 ms (51563101519) - the largest paint is the lead paragraph. **These are the numbers that retired the iOS 17.6-18.5 s reading**: same builds, same page, same request shape (199 vs 204 requests, 20 vs 14 over a second, the same slowest call at 3.2-3.4 s), and Android Chrome paints it in 552-616 ms. A platform's reading is never carried across to the other platform |
| Layout shift | 0.1 | `measure.ts performance` -> `cls` | /plans: 0 on every run | /plans: 0.094 (51516528704), 0.006 and 0.108 (51517354454, the two Android devices); /explore: 0.161 (51516528704), 0.139 and 0.463 (51517354454). The /explore shifts are real and worth their own row: the page moves as the results mount |
| Keyboard focus ring and tab order | focus visible on every stop | `measure.ts focusWalk` -> `focus_visible_ring`, `focus_order` | not yet read | not applicable (touch-first, still recorded) |
| Deep link under an active service worker | the URL asked for is the page rendered | `journeys.ts` sign-in capture: headings, inputs, email-field presence, spinner count, readyState, script list, redirects, broken requests | No confirmed product failure. One capture (run 51255750130) showed a document, path and mounted component that did not agree - the home document at /reviewer-sign-in - and it was subsequently traced to the harness carrying session state between runs, not to the app: the service worker is network-first for navigations and caches no shell, the CDN serves the reviewer document with `max-age=0, must-revalidate` and the reviewer copy in its body, and no guard in ReviewerSignIn or GoalAuthFrame bounces a session. Re-measure on a cold profile before recording a failure here | same capture available; not yet read |
| Referral link `/r/<token>` and `/refer/<companySlug>`, signed out and cold | the landing page renders and the token or slug is still in the app's state | `journeys.ts` capture plus the state the app holds after the landing (the request the page makes, the slug in the URL it keeps) | not yet read | not yet read |
| Referral link, signed in and warm | same, with the session's own state not replacing the link's | as above, with a warm session | not yet read | not yet read |
| Suspended-account notice | a suspended reviewer is told the rule, the call and the appeal date, and holds no session | `journeys.ts runSuspendedSignIn` - parked, with no caller while this row is unmeasured | unmeasured | unmeasured |
| Referral link, no network at the click | the link does not render a page that looks right and has lost the token | as above, with the network cut at the click | unmeasured, and not for want of trying: BrowserStack's iOS driver rejects the command (Unsupported Playwright command on iOS: setOffline, run 51924956855), so the harness cannot cut the network on Safari. A tool limitation, recorded as unmeasured and never as a pass | not yet read (the run stops at the accept step before this row) |

**The suspended-account notice is unmeasured, and the reason is a chain of three states the product can produce and the harness cannot reach.** Run 52106385097 (27 Dec 2026, Galaxy S23 Ultra, page build 66149d85) signed in as `suspended@reviewer.skipwait.me` and landed signed in as an ordinary job seeker: the identity was never suspended, so the notice never rendered, and the same text was there on the 26 Dec tablet. Behind that: a provisional suspension lapses only after `PROVISIONAL_HOLD_LAPSE_DAYS = 7` (shared/noShowPolicy.ts), and both exits from it - an admin decision and the hourly lapse sweep - require an account role of admin, which this lane does not carry. Behind that: shared/sandboxRequests.ts defines a sandbox request as one whose seeker is `seeker@reviewer.skipwait.me` and sends it to `referrer@reviewer.skipwait.me` alone, so the QA identity can be neither party of a sandbox request, and a request it opened would reach real verified employees at a real company - the thing D-393 exists to prevent.

Bringing the row back takes all three of these, and no fewer: the suspended identity is suspended through the product's own no-show flow rather than by hand; a supported way to lift that hold exists that does not hand CI an admin credential; and the sandbox admits the QA identity as a party so the request that suspends it notifies nobody real. Until then the row stays empty and the journey code stays parked with no caller - removed from the matrix rather than skipped, because a skip reads as a pass in every summary we produce.

**A red test can be reporting the harness's inability to construct a state, and the first layer you find is rarely the last.** The suspended-account journey was red in twenty device tests across four nights and five devices. The first cause found was real and was not the cause: the sign-in tap was intercepted by `<main id="main-content">`, and fixing it exposed an unsuspended demo identity, which exposed a restore door the lane cannot open, which exposed a sandbox that admits two fixed addresses. Each layer was invisible until the one in front of it was cleared, and each looked like the whole answer when it was found. So: when a test cannot be made green by any change inside its own lane, stop fixing it and enumerate the state it needs, working backwards from the assertion.

**A reading belongs to the platform it was taken on.** The same page and the same request shape read 17,635-18,418 ms on iOS Safari (runs 51299348666, 51302020077 and 51307930060 - the three readings in the LCP row) against 552-616 ms on Android Chrome (runs 51516528704, 51517354454 and 51563101519). The iOS figure was traced to the observer having no first-input cut-off, not to the page. Recording one platform's number as the page's number would have sent the owner after a performance problem Android did not have. Every row above carries a separate iOS and Android cell, and an empty cell means unmeasured, never shared.

The two link shapes are `/r/<token>` (AskInviteLink) and `/refer/<companySlug>/<vanityAlias>` (VanityFastTrackLink). A
reading needs a live token or vanity alias, and the device harness does not hold one: until it can mint or be given one,
these rows stay unread here and the build lane's end-to-end matrix owns the case. A row that says why it has no number is
worth keeping; a row filled in from a page that never had a token would be worse than empty.
| Screen-reader traversal | every control announced in order | not measurable from a Playwright device session - recorded as unverified, never as a pass | unverified | unverified |
| Bottom sheet and menu patterns | the platform's own pattern for a sheet and a menu | not yet instrumented | unverified | unverified |

The deep-link row is a UX property, not only a bug: a returning visitor whose service worker is active must get the page
they asked for. It stays in this table whether or not it has ever failed, and a stated zero is worth more than a failure
we cannot reproduce. Its acceptance test is the capture shape above, run three times in a row, because an intermittent
failure is not fixed by one green run - and any reading taken with state carried over from an earlier run in the same
session is not a reading at all.

The referral rows extend the same rule to the links the product is built on: a correct-looking page that has dropped the
token or the slug looks like success in a screenshot, and it is the failure this table exists to catch.

### What minting an invite link costs, and how it is cleaned up

The invite-link rows are measured by minting the link the product itself mints, through `POST
/api/company-referrals/<id>/invite-link` as the signed-in QA seeker whose ask the same run just sent. Nothing is minted
against a live referrer and no one else's credit is touched: the link belongs to that run's own ask.

What a run writes, and where:

- one row in `askInviteLinks`, carrying the hashed token, the request id and the seeker's id;
- the ask itself, in `referralRequests`, which the journey already sends and withdraws (one free referral, refunded on
  withdrawal);
- two `operationalActivityLogs` entries, `ask_invite.created` and `ask_invite.revoked`, which are the audit trail and
  are not deleted by the run.

Cleanup is automatic: the link is revoked with `POST /api/company-referrals/<id>/invite-link/revoke` in the same step
that measures it, and the ask is withdrawn at the end of the journey, which is the existing sandbox restore. A run that
dies between the mint and the revoke leaves one active link that expires with `ASK_INVITE_TTL_MS`; the journey records
that as a leftover rather than pretending it did not happen.

After the on-screen withdraw, every run that tapped Send also sweeps (`scripts/deviceJourneyCleanup.mjs`, #5226). The
first reason starts with `QA device <uuid>`, so the sweep finds the run's own ask in the demo seeker's list even when the
send's answer never reached the device. It steps back an acceptance the device never confirmed, withdraws through the
same routes the buttons call, then reads the list again. Only what is still open after that is a leftover; a failed
on-screen step that the sweep repaired is still logged. The same sweep also withdraws an earlier device run's request
(same marker shape, sandbox company) once it is more than two hours old, past the 60-minute device job limit, and
logs how many ([D-1192](decisions/D-1192.md)).

### Assert the intended outcome, not a navigation

A tap that does not change the URL is not a failure until you know what the control is meant to do. On a phone, the
explore result row opens a sheet with "Request a referral" in it; on a wide screen the same row navigates to the company
page. A journey that asserts the URL therefore fails on a correct product and sends everyone hunting a defect that is not
there - which is exactly what happened on 23 Dec 2026, and it cost a morning across three lanes.

So a journey asserts the outcome the product intends for that surface - a sheet opening with its action, or a URL - and
never "a navigation happened" as a stand-in for "the thing worked". When a tap does nothing at all, check the overlays
first: a cookie bar or a consent sheet that is present until dismissed is the most common thing between a finger and a
control.
