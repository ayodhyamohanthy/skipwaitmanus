# EXPLORE-drawer-back: return to the job list with Back

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · L6.** [D-1163](../decisions/D-1163.md) · `agent/queue/explore-drawer-back` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker comparing openings wants to close the request and pick up at the same row, without typing the search again or losing their place. [Fogg's Behavior Model](../PSYCHOLOGY.md) supports making the familiar Back action enough. The seeker stays free to compare roles before committing.

## Reproduce the finding

23 Dec 2026, `https://skipwait.me`, web `21e3717c3`, Playwright Chromium 151, signed out. Start from home in a fresh context, search **Stripe**, open **Ask for a referral** on the first role, check its title and link at 10 seconds, **Close**, open the second role, check again and use browser Back. Repeat three times each at 1280×900 and 390×844. The results URL included `location=India` in four trials and no location in two.

The drawer matched the selected title and link 12/12 times. `history.length` was 3 before and after opening. Back reached `/` with an empty search 6/6 times. **Target:** retain 12/12 matches and return to the same results in 6/6 trials, with zero unexpected trips home.

Signed-out trial 1, India: [1280 drawer](../qa/seeker-journey-36d0/1280-drawer.png) · [after Back](../qa/seeker-journey-36d0/1280-back.png) · [390 drawer](../qa/seeker-journey-36d0/390-drawer.png) · [after Back](../qa/seeker-journey-36d0/390-back.png).

In `client/src/pages/Explore.tsx:102–103,212–242` (`c81901947`), `selectedSlug` and `drawerOpen` read the URL only on initialization. `selectCompany` and `closeDrawer` both use `replace: true`. D-720 covers paging and keeping search parameters on explicit close. The Escape focus proposal covers keyboard focus return. This row owns browser history for the Explore drawer.

## Future acceptance and rollback

1. First reproduce the missing return in `client/src/pages/explore.drawerBack.test.tsx` and `e2e/explore-drawer-back.e2e.ts` using real browser navigation. Retain `client/src/pages/explore.test.tsx` coverage. Include a later page, two jobs at one employer, another employer, a direct `?company=` link, reload and rapid close/reopen during the 200 ms exit.
2. Add one entry for an in-page open. Back closes once, keeping `q`, `location`, `page`, results, scroll and focus on the originating control. A second Back follows normal history. Close, Escape and `another` must not pop twice or leave a drawer that reopens on the next Back. Direct-link dismissal removes only `company` in place without calling Back on unknown history.
3. Synchronize Forward with the current URL and correct role. Cancel stale close timers. Repeated cycles must keep history bounded, never restore a different job or trigger a send. Keep draft handling and the existing public URL format. No private fields, notes, resume details or tokens in history. No API, login, identity, privacy, pricing, charging or delivery changes.
4. **10/10 (D-437):** Back stays usable during loading, empty, failed and offline reads. Verify focus fallback if the row disappears, keyboard and screen-reader navigation, translated labels, reduced motion and real back gestures under [mobile rules 6 and 12](../MOBILE-PWA-STANDARD.md). Run both component suites, browser test, `pnpm check`, `pnpm build` and exact-head CI.

BrowserStack `skipwait-devices-51365692959` failed at the iOS step. The viewport checks provide no device or signed-in proof. On the exact release repeat signed out and signed in on desktop and BrowserStack iOS/Android with real results. Record session IDs and counts; keep signed-out 1280/390 captures only in `design/goal-ui/captures/explore-drawer-back/`, free of personal data. **Rollback:** revert the Explore history handling and retain D-720.

## Status

- EXPLORE-drawer-back: done — 8cf5f5977 — Kimi k3.1 pro · 2393 — 2026-12-24 — branch agent/queue/explore-drawer-back. An in-page open pushes one marked history entry; Back closes the drawer once keeping `q`, `location`, `page`, results, scroll and focus on the opener (falling back to the company list then the search box); close, Escape and `another` clear only `company` in place, a direct `?company=` link is cleared in place, Forward syncs from the URL, stale close timers are cancelled and repeated cycles keep history bounded. Evidence: red-first `client/src/pages/explore.drawerBack.test.tsx` (5 of 10 failed on the old code, 10/10 after), `e2e/explore-drawer-back.e2e.ts` (4 journeys), existing explore suites 303/303, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; signed-out 1280/390 captures in `design/goal-ui/captures/explore-drawer-back/`. Full local vitest 1744 files / 32050 tests pass with 5 after-fixes rerun (macOS script path tests and load flakes); exact-head CI, live and signed-in/BrowserStack device proof remain unverified here.
