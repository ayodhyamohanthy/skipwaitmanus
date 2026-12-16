# MOBILE-app-shell-release captures (D-459)

`MOBILE_APP_SHELL` is true on disk (`shared/mobileApp.ts`). The journeys ran the built bundle against a local MySQL 8 instance through the shared e2e server: `pnpm exec playwright test -c e2e/playwright.config.ts e2e/mobile-app-shell-release.e2e.ts`. CI runs the same file in its e2e job.

## `released/`: phones at 390x664 and 320x568
Every phone screen passes the same checks:
- The app shell is present, with no page footer landmark and no website header.
- The bottom bar sits on the first screen, and each of its targets is at least 44 px on both sides.
- `document.documentElement.scrollWidth` is no wider than the viewport.
- Each listed control lies inside the viewport. The `layout-*.json` receipts record this.

What each audience did:
- **Signed out:** started on the landing, searched and reached Find. Opened `/jobs` in the shell, with a back arrow and the page's own Sign in. The back arrow returned to Find without a reload. The My referrals tab led to a sign-in prompt, not a dead end.
- **Seeker:** sent a request from Find's company drawer. Then:
  - The My referrals tab opened in place, with no reload, at the top of the page.
  - Pull to refresh re-read the list. Offline, the list stayed readable; back online, the next pull re-read it.
  - Inbox and then Find opened by tab, and Find returned to its scroll position.
  - Alerts and Roles each had a back arrow that returned to Find. The conversation kept its own back link, with no second arrow.
- **Referrer:** started on the home screen. Then:
  - The Queue tab opened in place.
  - The referrer opened the test's own request and accepted it, and its conversation opened (own back link, no second arrow). That back link returned to the list in place.
  - Impact's back arrow returned to the Queue.
- **Keyboard:** Tab reached the bottom bar on Find and on the Queue, with the focus ring visible.

## `desktop-unchanged/`: 1280x800
`desktop-unchanged-1280.json` compares 15 routes across signed out, seeker and referrer. With the switch on (disk) and off (in memory only), each pair of PNGs is byte-identical. The script is `desktop-compare.e2e.ts.txt`; it runs locally only and is not committed as a test. The committed e2e also checks at 1280 that the rail shows and the phone bar and back arrow do not, and that `/jobs` keeps its website frame.

## Still unverified
- A physical phone: touch pull, safe-area insets and view transitions on real hardware.
- A slow network.
- Languages other than English.
- The live release and its 24-hour Sentry watch.

Rollback: set `MOBILE_APP_SHELL = false`.
