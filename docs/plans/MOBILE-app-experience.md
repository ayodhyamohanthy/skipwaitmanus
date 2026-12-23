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

### MOBILE-app-shell (Tier 2, Base, switch `MOBILE_APP_SHELL`, on since MOBILE-app-shell-release, D-459; rollback is false)
On phones, every app screen uses the one goal app shell (`client/src/components/goal/GoalShell.tsx`):
- **Navigation:** the bottom tab bar, plus a compact top bar with a back arrow on detail screens. `/jobs` and its results join the shell.
- **Layout:** no marketing footer inside app screens; `100dvh` layouts and safe-area insets; tap targets of at least 44 px.
- **Tab memory:** each tab keeps its scroll position and state when you leave and come back.
- **Transitions:** tab and detail moves use the View Transitions API where supported, at 150–250 ms under the animation rules, with no animation for users who prefer reduced motion.
- **Pull to refresh:** lists (My referrals, Inbox, Queue) refresh with the existing React Query refetch, and the page itself never jumps.
- **States:** loading states are skeletons, never blank screens.

Desktop is unchanged.

### MOBILE-install (Tier 2, Base, switch `MOBILE_INSTALL_PROMPT`, true on release carrier; live activation unverified)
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
- **"Near me"** on job location filters asks for location only when tapped, uses it for the filter alone, and never stores or sends it anywhere else. Packet `docs/plans/MOBILE-near-me.md` (D-468): a "Use my location" button fills the location box with the nearest city from the bundled gazetteer (D-464), with the position rounded on the phone and never stored; build `MOBILE-near-me`, release `MOBILE-near-me-release`.
- **Haptic tick** (`navigator.vibrate(10)`, Android only) on the one commit per screen: send request, accept, refer.
- **Share target (Android installed app):** the manifest's `share_target` puts SkipWait in the share sheet, so a job link shared from LinkedIn or Chrome opens `/ask` prefilled (GET `/share-target?url=`, validated like any pasted link; `/share` is the existing share hub). iOS has no share target, so Paste is its path.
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

## MOBILE-install implementation precheck (D-437)

A seeker who has sent a request, or a referrer who has accepted one, can return
from the home screen without another marketing detour. Installation is optional;
no first-visit interruption, invented success, notification permission or outcome
promise. Offer it once per browser after a confirmed success, only on phones and
only with a usable Android prompt or Safari instructions. An existing dialog
finishes first. Keyboard focus, Escape, screen-reader labels, 44px controls,
reduced motion, safe areas and 320/390 fit are required. The English-only UI adds
no claim of translations; words wrap at narrow widths and zoom. Slow/offline or
unsupported devices retain the current flow. Blocked storage fails closed so a
choice that cannot be remembered never causes repeat prompts. An installed app
uses the existing `/` home routing and manifest. Badge counts come from existing
validated inbox reads, never notification totals or fabricated zeroes on failure;
sign-out clears them. No push permission or extra server state is introduced.

Scope adds small confirmed-success notifications in
`client/src/pages/explore/useAskComposer.tsx`, `client/src/lib/threadApi.ts`,
`client/src/pages/MyCompanyInbox.tsx` and
`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`. These are needed
because existing success paths do not share a mutation cache or event. Their
requests, responses and transitions stay unchanged. The install component owns
the event and default-off constant; `main.tsx` mounts it once and conditionally
mounts the badge reader. Existing GoalSheet/GoalButton primitives are reused;
the 21st.dev candidate search was inspected, with no remote code or dependency
adopted. Verify focused red/green tests, nearby flow regressions, typecheck,
build, token audit and phone/desktop captures before publishing. No migration,
environment key or manifest change; activation and canonical proof are separate.

## MOBILE-v2-release repair precheck (D-437)

Cline GPT-6 · cd50 continued PR #1932 from claim `53ef32d64`, checked
main `a6e060f44`, instructions/BRIEF/PRD/AGENTS, continuity, collaboration,
this packet, MOBILE-app-flow and D-426–D-438. Six live-lock retries waited
25 seconds each; the final retry claimed normally. Prior candidate CI
46823854398 passed 145 journeys and failed the 320px composer capture.
Its retained PNG and layout receipt show the underlying signed-in shell
expanding to 365px, rather than an oversized drawer.

The returning seeker expects Account, Give a referral, their truthful balance
and Alerts to remain reachable while composing on a narrow phone. A 10/10
repair has no horizontal scrolling in ready/loading/error states at 320/390,
keeps Retry and keyboard/screen-reader labels, preserves desktop pixels and
existing English copy, and neither clips controls nor changes auth or charging.
Slow/offline balance failures keep the existing honest error and retry action.
No new language, physical-device, assistive-technology or live-release pass is
claimed from viewport proof.

Repair targets: `client/src/components/goal/GoalShell.tsx`, its existing
`goalComposites.test.tsx`, `client/src/components/appShell.test.tsx`, the
focused `design/goal-ui/captures/mobile-v2-release/shell-layout.mjs` runner,
bounded before/after PNGs and receipts, and this packet/proof README. Public
exports, APIs, data, migrations, dependencies and switches are unchanged.
The phone grid is bounded to its viewport; decorative beta metadata stays on
desktop, and the failed-balance text wraps above Retry within an 88px phone
header. Existing mobile-shell main changes are preserved. Verify red-first
component/browser evidence, unchanged desktop pixels, affected auth/shell
suites, typecheck/build/full Vitest, and both existing real-API candidate
journeys against an isolated local MySQL 8 instance before release acceptance.

## MOBILE-device-native-release precheck (D-437)

The seeker pasting a job from another app and the referrer sharing their own link
or committing a decision want fewer taps without accidental actions or false
completion. Human: Fogg B=MAP effort reduction ([principle](../PSYCHOLOGY.md)),
never pressure. A 10/10 repair preserves DESIGN.md controls, keyboard focus and
screen-reader names, 44px phone targets, existing English copy and slow/offline
recovery. Phone-only controls must follow resizing at 320/390 and leave capable
1280 desktops and switch-off behaviour unchanged. Empty, denied, cancelled or
unsupported native actions retain manual paste/copy and honest recovery; haptics
mark only the final commit tap, never completion. The retained
[native-on desktop capture](../../design/goal-ui/captures/mobile-device-native/ask-paste-1280.png)
and [switch-off capture](../../design/goal-ui/captures/mobile-device-native/switch-off-ask-1280.png)
show the baseline Paste regression in `client/src/components/goal/GoalPasteButton.tsx`.

## MOBILE-install-release continuation (D-459, D-434, D-486, D-497)

D-486 records the owner's "phone checks done" and meets this row's real-phone
home-screen install gate, superseding D-473's `owner` hold. The existing
[PR #2099](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2099) and its
carrier `agent/queue/mobile-install-release` are preserved. GPT-6.1 Sol · f275
continues MAKE GREEN on 2026-12-09, integrating `origin/main`
`096e08deebdaeee162e4905de76fee601181342b` into carrier head
`b84f99f9c313a723b8023c23fefa4055564fd3e1` with a two-parent merge.
`MOBILE_INSTALL_PROMPT` stays true on this carrier; false is the rollback.
This source state does not establish live activation.

Current merge-result required CI, browser journeys/captures and canonical
signed-in seeker/referrer release verification remain unverified. The retained
candidate proof below does not certify this integration. D-497 makes the
24-hour Sentry watch post-release monitoring: it holds no row, session, lane or
dependent open and requires no second release word from the owner. The row is
not done; its own exact-commit proof and verified live flip still apply.

### Preserved install candidate proof (Dec 4 2026)

Claude Code · db76 built and journeyed the candidate in PR #2099 at head
`d336d8d1d9c9674cbd5df754d31f4b6e9fb62a19`.
Its [CI run 47295037299](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47295037299)
passed typecheck, all three unit shards, build and 201 journeys, including all
seven install scenarios at 320/390 and the desktop control. The switch pin failed
red first. A capture-found defect was also fixed red first: the iPhone step now
shows Safari's box-and-arrow Share glyph instead of Android's three-node mark.
`e2e/mobile-install-release.e2e.ts` ran the built bundle with the switch true
against MySQL 8 at 390x664 and 320x568 and passed locally:

- an Android seeker's request waited behind the request drawer and unanswered
  cookie notice, then got the sheet; one tap opened the browser prompt once;
- an Android referrer's acceptance got the sheet over the conversation, and
  "Not now" opened nothing;
- an iPhone Safari seeker got the two steps and no install button, and Escape
  closed them;
- nobody was offered it again on a later success;
- at 1280 a request offered nothing and the browser's own install offer was
  left alone.

Every phone capture had 0 px horizontal overflow and 48 px controls, with keyboard
focus moving into the sheet. The app-shell journeys and full 201-journey suite
passed with the switch on. [Captures](../../design/goal-ui/captures/mobile-install-release/).
The Android event was simulated in headless Chromium. Real Android
`beforeinstallprompt` delivery, the installed badge, slow network and other
languages remain unverified; D-486's owner phone confirmation supplies no extra
OS/browser or capability-specific proof.

## MOBILE-install-everyone (Tier 2, v1, D-488)

Owner, Dec 9 2026: "whoever visits skipwait.me encourage them to save on their homescreen if its mobile users". This widens `MOBILE-install`, which asks only after a first success, so every phone visitor is offered it, without taking the first screen from the search.

**The person:** a phone visitor, often arriving from a shared link, who wants to know in seconds whether anyone can refer them. They fear spam, and an "install our app" wall before they have seen anything reads as spam. Behavioural principle: the reciprocity of value first. Ask after the person has had a win, with an easy no (`docs/PSYCHOLOGY.md`). An ask on first paint is the classic install anti-pattern, and it would break the D-414 one-goal screen and the D-442 30-second win.

**What every phone visitor gets** (not on desktop, not when the app is already installed, i.e. `display-mode: standalone` or `navigator.standalone`):
1. **A slim, dismissible one-line bar**, "Save SkipWait to your home screen" with an Add button and a close button.
   - **When it appears:** after the visitor's first search that shows results, or at the start of their second visit, whichever comes first. Signed in or not.
   - **Where it never appears:** on first paint, over the primary action, during sign-in, a code entry, checkout or an open dialog (the cookie notice finishes first).
   - **Add:** on Android Chrome it calls the saved `beforeinstallprompt`. On iOS Safari it opens the existing two-step sheet (Share, then Add to Home Screen). On browsers with neither, the bar is never shown.
   - **Close:** the bar stays away for 30 days on that browser. Blocked storage fails closed, so the bar is never shown rather than repeated.
2. **The existing once-only sheet after a first success** (a request sent or a referral accepted) stays as built, unless the bar was dismissed in the last 30 days.
3. **A permanent "Add to home screen" item** in the phone menu or account menu, so a person who closed the bar can still find it.

**Fit:** at most 44px tall, inside the safe area, above the bottom bar, never covering a commit button. 320 and 390 captures. Screen-reader label, keyboard focus and Escape. Reduced motion means no slide.

**Measure (D-457, consent-respecting):** events `install_bar_shown`, `install_bar_add_tapped`, `install_bar_installed` (`appinstalled`) and `install_bar_closed` through `trackClarityEvent`. Review after 14 days. If landing-to-search on phones drops by more than 2 percentage points against the 7 days before, go back to after-success only.

**Rollback:** the bar sits behind its own constant, `MOBILE_INSTALL_BAR`, which ships true only in the release PR after captures and journeys. Setting it to false leaves the after-success sheet unchanged.

## Status

- MOBILE-install-everyone: done — PR https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2725 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2ad4 took over 2026-12-16 (after new-provider-8/deepseek-v4.1-flash-1214-free · 19f5) — branch `agent/queue/mobile-install-everyone`. Slim 44px phone bar, 30-day Close and permanent phone-menu item behind `MOBILE_INSTALL_BAR` (true with false rollback); focused install 16/16 + prompt 17/17 and boundary/coverage/menu 113 passed; `e2e/mobile-install-everyone.e2e.ts` 7/7, `mobile-install-release.e2e.ts` 7/7 and `mobile-app-shell-release.e2e.ts` 7/7 on the built bundle; 320/390 captures [captures/mobile-install-everyone](../../design/goal-ui/captures/mobile-install-everyone/); exact-head CI and live check recorded in the PR report note; unverified: physical phone install/real `beforeinstallprompt`, other languages. MAKE GREEN takeover DeepSeek v4.1 Flash · 0543 2026-12-17: merged origin/main `14deeb1f4` into the branch, `pnpm check`, token audit, migration lint, deploy triggers, build and focused 117 tests pass; `e2e/mobile-app-shell-release.e2e.ts` referrer 320x568 passed locally and in CI on `5a4ec05af`; exact-head CI, auto-merge and live check pending.
- MOBILE-device-native-release: done — 0aaefeecf — DeepSeek V4.1 Flash · c9a0 (MAKE GREEN takeover from Claude Code agent's D-538 flip) — 2026-12-17 — D-538 (owner: turn on what is built); `MOBILE_DEVICE_NATIVE = true` in `client/src/lib/deviceNative.ts` and `share_target` (GET `/share-target`, title/text/url, equal to `SHARE_TARGET_MANIFEST_ENTRY`) in `client/public/manifest.webmanifest`; rollback is the constant back to false with `share_target` removed (the pin fails if only one moves). The off-path tests (switch-off copy, clipboard, haptic, `/share-target` not-found) pin the rollback through `setDeviceNativeForTests(false)`. Takeover merged origin/main `467adab08` (brings the VAPID fixed-clock test repair #2753); focused 3 files / 37 tests, `scope-check` and `pnpm check` pass, and PR #2762 carries the Gauge 8/8 and Agent 4/4 evidence links. Live 1280/390 captures, BrowserStack real Android + iPhone proof (D-486), the owner's real-phone share-into-SkipWait check and the 24 h Sentry watch follow the deploy (D-538).
- Dec 9 2026 (D-488): registered `MOBILE-install-everyone` after `MOBILE-install-release`. Every phone visitor is offered the home-screen save, after their first search with results or on their second visit, never on first paint (Claude Code).
- MOBILE-install-release: MAKE GREEN in progress — GPT-6.1 Sol · f275 — 2026-12-09 — branch `agent/queue/mobile-install-release`; preserved [PR #2099](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2099). Two-parent integration target: `origin/main` `096e08deebdaeee162e4905de76fee601181342b`; `MOBILE_INSTALL_PROMPT=true` (rollback false). D-486 phone gate met; current merge-result required CI, browser/capture proof and canonical release verification remain unverified; not done. The 24-hour Sentry watch follows release as monitoring only (D-497).
- MOBILE-install-release: done — 3ff5b9db2 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `f65a4b1b5` — [PR #2099](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2099) (head `0e0907778`, merged 2026-12-09T18:42:25Z) is merged as `3ff5b9db2`, an ancestor of main. On main `client/src/components/install/installFlags.ts` has `MOBILE_INSTALL_PROMPT = true` (false is the rollback); `client/src/components/install/InstallPrompt.tsx`, `InstallBar.tsx`, `InstalledAppBadge.tsx`, `installSupport.ts` and `installPrompt.test.tsx` are present; `e2e/mobile-install-release.e2e.ts` and `e2e/mobile-install-everyone.e2e.ts` exist; `design/goal-ui/captures/mobile-install-release/` holds the Android/iOS 320/390 and desktop 1280 captures and receipts. Focused suites `client/src/components/install/installPrompt.test.tsx` and `installBar.test.tsx` pass 39/39 on main. Live: the live `InstallPrompt-CCV0xJlt.js` chunk (HTTP 200) carries "Keep SkipWait one tap away", "Add SkipWait to your home screen", "Add to Home Screen" and "Not now"; `InstallBar-BypTfzqG.js` (HTTP 200) carries "Save SkipWait to your home screen"; `InstalledAppBadge-BSvTRToq.js` answers 200. D-486 records the owner phone checks that meet the real-phone install gate. The candidate proof notes real Android `beforeinstallprompt` delivery, the installed badge, slow network and other languages remain unverified capability-specific caveats, not this release row's gate. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- MOBILE-device-native-release: in progress — GPT-6.1 Sol · 6873 — 2026-12-04 — dormant phone-only/share/haptic repairs and local 320/390/1280 fixture proof in draft PR https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2101; focused143/neighbors74/typecheck green; full gate pending; switch+manifest off; founder Android, canonical journeys and 24h Sentry unverified.
- MOBILE-app-shell-release: done — Claude Code · 331c took over 2026-12-03 (after Claude Code · fd49 and Cline · 885a) — branch agent/queue/mobile-app-shell-release. `MOBILE_APP_SHELL` is true in `shared/mobileApp.ts`, with false as the rollback; the pins failed red first (2 failing with the switch off). Two defects the journeys found are fixed, each red first: (1) on a phone, a tab restored its scroll through the page's smooth scrolling, so returning to Find glided several hundred pixels on every switch; it is now instant (`mobileAppShell.ts`); (2) signed-out `/jobs` in the shell lost the website header's Sign in (the `company-jobs` e2e caught it at 320/360/390); the page's own account slot now sits beside Roles and Openings (`DiscoveryFrame.tsx`). On detail screens the phone top bar trades the Give a referral door for the back arrow so it fits 320 px (`GoalShell.tsx`, from Claude Code · fd49). `e2e/mobile-app-shell-release.e2e.ts` runs the built bundle with the released switch against MySQL 8 at 390x664 and 320x568, and passed locally: signed out (landing → search → Find; `/jobs` back to Find; My referrals asks to sign in), seeker (request from Find → My referrals by tab with no reload; pull to refresh online and offline; Inbox; Find returns to its scroll; Alerts and Roles back arrows; the conversation keeps its own back link), and referrer (home → Queue by tab → accept → conversation → its own back link; Impact back to Queue). Every phone screen has 0 px horizontal overflow, bottom-bar targets of at least 44 px, no footer landmark, and a visible keyboard focus ring on the tabs. At 1280, 15 routes (signed out, seeker, referrer) are byte-identical with the switch on and off. `e2e/mobile-v2-release.e2e.ts` also passes with the shell on. [Captures](../../design/goal-ui/captures/mobile-app-shell-release/). Still unverified: a physical phone (touch pull, safe areas, view transitions), a slow network, other languages, the live demo-account journeys on skipwait.me, and the 24-hour Sentry watch after release. Known and unchanged: at 320 px a verified referrer's five bottom-bar items wrap "My referrals" onto two lines.
- Dec 3 2026: the owner repeated "the mobile site design should be like a mobile app not a desktop compressed version". D-459 registers `MOBILE-app-shell-release`, `MOBILE-device-native-release` and `MOBILE-install-release` ahead of other new work: the shell had no release row and every switch is still off (Claude Code · a746).
- MOBILE-install: built behind `MOBILE_INSTALL_PROMPT` (off) — Cline GPT-6 · e0bf and GPT-6.1 Sol · 875d built it; Claude Code · e451 took over 2026-12-02 on `agent/queue/mobile-install`, merged main, listed the sheet in the goal boundary and coverage catalogue, and captured it. Real Chromium with the switch on locally: after a confirmed success the sheet shows once on phones (Safari steps at 390/320, Android prompt at 390/320), never again after a dismissal, never on desktop (1280), and waits while another dialog (the cookie notice) is open. [Captures](../../design/goal-ui/captures/mobile-install/). Still unverified: a physical Android install and iOS Add to Home Screen, and the app badge on an installed app; those are the release check.
- Dec 1 2026: registered by Claude Code · cb1d (D-435).
- MOBILE-v2-release: done — PR #2054 — Claude Code · ebd5 took over 2026-12-03 (after Claude Code · 60ec and Codex GPT-6 · 0f38) — branch agent/queue/mobile-v2-flip. `MOBILE_LANDING_V2` and `MOBILE_SIGNIN_V2` are true; pins red first (7 failing before the flip). The flip also showed the sitemap list missing `/how-it-works`, which `shared/publicRoutes.ts` adds with the landing switch; `shared/sitemap.ts` now follows the switch. `e2e/mobile-v2-release.e2e.ts` runs the released switches with no transform and passed locally against MySQL 8 at 390x664 and 320x568: signed out (landing → search → company; role choice on `/sign-in`), seeker (email link + code → request sent), referrer (work-email code sign-in completed from the landing; queue → accept → conversation). Every phone receipt shows 0 px horizontal overflow, including the 320 composer that read 45 px before #1932's shell repair. Desktop 1280 is pixel-identical with the switches on and off. [Captures](../../design/goal-ui/captures/mobile-v2-release/released/). Still unverified: a physical phone (founder, D-434), a slow network, other languages, and the live release with its 24-hour Sentry watch. The landing-to-search and sign-in-completion comparison runs after launch; rollback is both constants false (earlier candidate proof: PR #1932, Cline GPT-6 · cd50 and GPT-6.1 Sol · bf61).
- MOBILE-app-shell: built behind `MOBILE_APP_SHELL` (off), phone-only — Claude Code · e451 took over 2026-12-02 (Cline GPT-6 · 0f91 and GPT-6.1 Sol · 8ad6 left a plan only) — branch agent/queue/mobile-app-shell. Bottom-bar tabs switch in place with `history.pushState` (no reload, so React Query lists survive) inside a 200 ms view transition (none for reduced motion); each tab restores its scroll; a back arrow on detail screens with no back link of their own (`/jobs`, `/alerts`, `/referrer/impact`; the company page, composer and conversations keep their own, so never two); pull to refresh re-reads a screen's active React Query data with a one-line status, and is off where nothing can be re-read (the Queue loads its own way); the bottom bar clears the home indicator; `/jobs` joins the shell with Find active. Real Chromium, switch on locally: no reload on a tab switch, scroll 200 → 200 on return, the other tab opens at the top, `/jobs` in the shell at 390/320, desktop 1280 unchanged. [Captures](../../design/goal-ui/captures/mobile-app-shell/). Not changed here: per-page skeletons (pages already use `GoalSkeletonRows`) and in-page state such as a typed search, which survives only where the page keeps it in the URL. Still unverified: a physical phone (touch pull, safe area, view transitions).

- MOBILE-device-native: built behind `MOBILE_DEVICE_NATIVE` (off) — Claude Code · e451 — 2026-12-02 — branch agent/queue/mobile-device-native. Share: `GoalShareButton` on the company page (switch off is the same copy button word for word); BYOR already used the share sheet; SHARE rows reuse the control. Paste: `GoalPasteButton` on `/ask` and the company drawer while the link field is empty. Share target: `/share-target` (because `/share` is the share hub); the manifest gets `share_target` only with the switch (pinned). Haptic: Send in both composers, Accept and Mark referred in the thread, Accept in the email review. Code autofill: already on all seven code fields, now pinned. Resume: the existing pickers already open Files and Drive (`accept` PDF/DOC/DOCX). [Captures](../../design/goal-ui/captures/mobile-device-native/) at 390/320/1280 with the switch on locally and switch-off controls; real Chromium journey: share → `/ask` prefilled, Paste fills the field. **Not built: "near me"**: matching a location to job locations needs a third-party geocoder (forbidden here) or a bundled city list, so it moves to `MOBILE-near-me` (architect). Still unverified: a physical Android phone (share sheet, share target, vibrate); that is the release check.
