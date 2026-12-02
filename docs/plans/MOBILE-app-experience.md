# MOBILE-app-experience: on a phone, SkipWait feels like an app, not a website (D-435)

> Read `docs/BRIEF.md` and [MOBILE-app-flow](MOBILE-app-flow.md) first. Four rows, each claimed through the picker; every new behaviour ships behind a switch that starts off.

## Owner's words (Dec 1 2026)
"the mobile version should work like a app", "not a website opened in web browser", "app experience like ux", "use whatever we can use from phone".

## What a phone user sees today (skipwait.me, iPhone 13, Dec 1 2026)
| Screen | Today | App-like target |
|---|---|---|
| `/` signed out | 7,051 px marketing page; the role choice is built but `MOBILE_LANDING_V2` is off | One screen: role choice with search inline (already built) |
| `/sign-in` | 1,268 px (2 screens); `MOBILE_SIGNIN_V2` off | One screen (already built) |
| `/explore`, `/explore/:slug` | App shell with a bottom tab bar (Find, My referrals, Inbox, More) | Keep; this is the model |
| `/jobs` | Website header (Roles, Openings, Sign in), no tab bar | Same app shell and tab bar as every other screen |
| Cookie notice | A card covering the lower third | Slim one-line bar (MOBILE-app-flow rule 4) |
| Device features | Web Share on three surfaces, `one-time-code` on referrer codes | Used wherever they save a tap (below) |

## Rows
### MOBILE-v2-release (Tier 1, Base): flip `MOBILE_LANDING_V2` and `MOBILE_SIGNIN_V2`
Under D-435 (4), a measured comparison needs traffic that does not exist before launch. These switches flip once agents signed in as each audience (seeker, referrer, signed out) have completed landing → search → request and sign-in at 390x664 and 320x568, with no dead end, untrue sentence or element off-screen, and with captures. The comparison then runs after launch on real traffic, and the switches roll back if search-start or sign-in completion falls. Change only the two constants and their pins.

### MOBILE-app-shell (Tier 2, Base, switch `MOBILE_APP_SHELL`, off)
On phones, every app screen uses the one goal app shell (`client/src/components/goal/GoalShell.tsx`):
- **Navigation:** the bottom tab bar, plus a compact top bar with a back arrow on detail screens. `/jobs` and its results join the shell.
- **Layout:** no marketing footer inside app screens; `100dvh` layouts and safe-area insets; tap targets of at least 44 px.
- **Tab memory:** each tab keeps its scroll position and state when you leave and come back.
- **Transitions:** tab and detail moves use the View Transitions API where supported, at 150–250 ms under the animation rules, with no animation for users who prefer reduced motion.
- **Pull to refresh:** lists (My referrals, Inbox, Queue) refresh with the existing React Query refetch, and the page itself never jumps.
- **States:** loading states are skeletons, never blank screens.

Desktop is unchanged.

### MOBILE-install (Tier 2, Base, switch `MOBILE_INSTALL_PROMPT`, off)
- **Install prompt:** shown once, after a person's first successful action (a request sent, or a referral accepted), and dismissible.
  - Android Chrome: offer "Add SkipWait to your home screen" through `beforeinstallprompt`.
  - iOS Safari: a sheet with the two steps (Share, then Add to Home Screen).
- **Installed app:** opens the person's home (MOBILE-app-flow rule 2). It shows the app badge (Badging API) with the unread inbox count where supported, and status-bar colour and splash come from the manifest.
- **Dismissal:** never asked again after a dismissal; the choice is held in localStorage, wrapped in try/catch.

### MOBILE-device-native (Tier 2, Base, switch `MOBILE_DEVICE_NATIVE`, off)
Use what the phone already offers, each with a working fallback:
- **Native share sheet** (`navigator.share`) on every share: the request share link (D-427 SHARE rows), the BYOR invite, the referrer's fast-track link and company pages. Copy-link is the fallback.
- **Paste a job link** in one tap: the clipboard is read only when the person taps Paste, then goes to the existing job-link preview.
- **Resume from the phone:** the file picker opens Files, iCloud Drive and Google Drive (`accept` PDF/DOCX), with progress shown.
- **Code autofill:** every six-digit code field uses `autocomplete="one-time-code"` and `inputmode="numeric"`, so the keyboard offers the code from Mail or Messages. This covers the D-406 email-link code, the referrer work-email code and step-up.
- **"Near me"** on job location filters asks for location only when tapped, uses it for the filter alone, and never stores or sends it anywhere else.
- **Haptic tick** (`navigator.vibrate(10)`, Android only) on the one commit per screen: send request, accept, refer.
- **Share target (Android installed app):** the manifest's `share_target` puts SkipWait in the share sheet, so a job link shared from LinkedIn or Chrome opens `/ask` prefilled (GET `/share?url=`, validated like any pasted link). iOS has no share target, so Paste is its path.
- **Passkeys and Face ID** are `DEVICE-SIGNIN-seeker-release` (on with the owner present).
- **Push notifications** are `PUSH-notifications`, moved to v1 by D-435 (5).

**Not used:** the Contacts API. It reads people's address books, and the share sheet already reaches contacts without SkipWait seeing them.

## Acceptance (every row)
- Red-first tests for the switch-off and switch-on behaviour.
- Captures at 390 and 320, plus 1280 to show desktop is unchanged.
- An agent journey on a phone viewport.
- Required CI.

Each release flips its switch only after an agent signed in as that audience completes the journey on a phone viewport.

## Unchanged
- No native store apps: the Apple and Google developer fees are spending, reserved for the founder (D-031, D-434 (3)).
- No price, money, login-method or legal-text change. The cookie wording is unchanged.

## MOBILE-app-shell implementation receipt and precheck

Cline GPT-6 · 0f91 read main `8df3358a6`, instructions/BRIEF/PRD/AGENTS,
continuity/collaboration/gate, D-430/D-434/D-435/D-437, this packet and
MOBILE-app-flow. Official claim `37ad5cf10` followed five live-lock waits of
25 seconds. No previous implementation exists on this carrier.

The seeker returning from Inbox expects their search and place in the list to
remain; the referrer returning from a decision expects the same queue. A 10/10
result preserves those states without retaining another account's private UI,
keeps keyboard/screen-reader navigation, 44px targets and existing translations,
fits 320/390 phones and safe areas, and preserves desktop and switch-off output.
Slow loading has skeletons; offline and refresh errors retain readable content
with an explicit retry. Unsupported motion APIs navigate immediately; reduced
motion stays instant. No charging, auth method, API, migration or dependency change.

Targets: shared/mobileApp.ts and tests; GoalShell.tsx, nav.ts and shell metadata;
new goal/MobileAppRoutes.tsx and goal/GoalPullToRefresh.tsx; hooks/usePullToRefresh.ts
and tests; App.tsx (retained route wrapper); JobExplorer.tsx and
pages/goal/discovery/DiscoveryFrame.tsx (phone frame); MyRequests.tsx,
MyCompanyInbox.tsx and pages/goal/inbox/GoalInbox.tsx (existing-loader refresh
adapters); index.css (scoped phone geometry/motion); focused shell tests and
captures, this packet and GOAL_UI_COVERAGE. The route wrapper and Queue adapter
are necessary: links currently reload documents and Queue is not a React Query
loader. Preserve that loader rather than inventing an ineffective refetch.

Verify red-first focused contracts/interaction tests, typecheck, token/migration/
deploy guards, full Vitest and production build, then 320/390/1280 captures and
phone navigation/refresh journeys. Live-release light 4 is red at dispatch:
preparation may be pushed, but no landing or activation until its registered
repair restores release health. `MOBILE_APP_SHELL` remains false.

## Status
- Dec 1 2026: registered by Claude Code · cb1d (D-435).
- MOBILE-app-shell: in progress — Cline GPT-6 · 0f91 — 2026-12-02 — branch agent/queue/mobile-app-shell; claim `37ad5cf10`, isolated worktree; implementation and release proof pending.
