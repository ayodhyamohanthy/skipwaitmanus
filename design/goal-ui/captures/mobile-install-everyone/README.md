# MOBILE-install-everyone: the phone install bar, released (D-488)

`MOBILE_INSTALL_BAR` is `true` in `client/src/components/install/installSupport.ts` (re-exported from `InstallBar.tsx`). Rollback is setting the constant back to `false`; the after-success sheet (`MOBILE_INSTALL_PROMPT`) stays unchanged.

These captures come from `e2e/mobile-install-everyone.e2e.ts`. It runs the built bundle with the released switch (no transform) against MySQL 8 at 390x664 and 320x568. Headless Chromium never fires `beforeinstallprompt`, so the Android journey dispatches the same event an installable Android Chrome fires and counts each `prompt()` call. The iPhone journeys use Safari's user agent.

| Capture | What it proves |
|---|---|
| `android-search-390.png`, `android-search-320.png` | After a signed-out search that shows results, the 44px bar sits above the phone tab bar, clear of the primary commit, and its Add / Close controls are present. Add opens the browser prompt exactly once. |
| `android-second-visit-390.png`, `android-second-visit-320.png` | At the start of the second visit the bar shows without a search. Close stores the 30-day dismissal (the phone menu's permanent "Add to home screen" item remains). |
| `ios-bar-390.png`, `ios-bar-320.png` | iPhone Safari gets the same bar after a search that shows results. |
| `ios-steps-390.png`, `ios-steps-320.png` | Add opens the existing two-step sheet (Share, then Add to Home Screen) with Safari's own box-and-arrow Share glyph. There is no install button, since Safari has nothing to open. Done closes the sheet and the bar does not return on that page. |
| `desktop-1280x800.png`, `desktop-receipt.json` | At 1280 a search that shows results offers no bar, `beforeinstallprompt` is left alone and no dismissal is remembered. |
| `layout-*.json` | Every phone capture has 0 px horizontal overflow at its exact viewport, and records the Add and Close control boxes. |

Every phone journey also proves:

- The bar never appears on the first visit before results, on a first paint, or for a search with no results.
- The bar is at most 44 px tall, sits above the bottom tab bar and never overlaps a `[data-g-primary="true"]` commit button.
- Close keeps the bar away for 30 days; sign-in (`/sign-in`) and checkout (`/plans`) never carry it.
- The phone menu's "Add to home screen" item stays available after the bar is closed and opens the browser's prompt once on Android, or the two Safari steps on iOS.
- Events tracked (consent-respecting, `trackClarityEvent`): `install_bar_shown`, `install_bar_add_tapped`, `install_bar_installed`, `install_bar_closed`. Review install and landing-to-search numbers after 14 days (D-457).

Still unverified: a real Android `beforeinstallprompt` delivery and a physical phone install, other languages, and the canonical live check on skipwait.me.
