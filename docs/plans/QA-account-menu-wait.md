# QA-account-menu-wait

**Row:** D-212 · **Tier:** 3 · **Lane:** qa-account-menu-wait · **Synced to:** D-430

## Why

The signed-in Live QA checks every page's account menu (`checkAccountMenu` in `scripts/live-qa-signed-in.mjs`). It
reads the button with an immediate `isVisible()` right after a `networkidle` wait whose timeout is swallowed, so a page
whose signed-in header renders a moment later fails as "button Account menu is not visible". The next run, seconds later,
passes. From Nov 30 to Dec 1 this filed and auto-closed four bug issues on four different pages, each closed within about
three minutes: #1771 seeker /plans, #1794 referrer /profile, #1830 seeker /inbox and #1866 seeker /connect-assistant
(Live QA run 186; run 187, 20 s later, passed). The real employer defect (#1798-#1800) was a different, persistent case.
Since PICKER-bug-issues, every such issue is handed to agents as fix work, so a flake costs agent time as well as noise.

## Change

- `@scripts/live-qa-signed-in.mjs`: `checkAccountMenu` waits up to the existing `ACCOUNT_MENU_TIMEOUT_MS` (5 s) for the
  button to become visible before judging it; a button that never appears still fails with the same message.
- `@scripts/liveQaSignedIn.test.ts`: the fake button gains `waitFor`; one test for a button that appears late (passes, no
  failure line) and one for a button that never appears (fails as before).

No route, role, viewport, issue-filing, workflow or product change.

## Acceptance

- Red first: the late-button test fails on the immediate check and passes with the wait.
- Required CI green. After release, signed-in Live QA files no "Account menu is not visible" issue for a page that passes
  on the next run.

## Status

- Dec 1 2026: registered by Claude Code · 77ec under the hourly supervision authorized in D-415 (1) and D-430 (3).
- Dec 1 2026: built by Claude Code · 77ec. Red first (late-button and call-order tests failed on the immediate check), then the five live QA suites passed, 305/305. Row registered by PR #1869; this pull request lands the fix. Release acceptance: no self-closing "Account menu is not visible" issue after it ships.
