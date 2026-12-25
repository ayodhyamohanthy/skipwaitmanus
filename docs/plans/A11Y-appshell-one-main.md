# A11Y-appshell-one-main: 23 AppShell routes render two nested `<main>` landmarks

| Field | Value |
|---|---|
| Task / tier | `A11Y-appshell-one-main` / Tier 2 |
| Lane / branch | `a11y-appshell-one-main` / `agent/queue/a11y-appshell-one-main` |
| Packet | `docs/plans/A11Y-appshell-one-main.md` |
| Depends on | none |
| Checked | main `f735281b9`, D-1273, live web/API `bbebf31baa228f5434aba6f1fdb3cc93027d8c2f` |

## Why

`AppShell` and `GoalAppShell` render `GoalShell`, whose `<main id="main-content" tabIndex={-1}>`
(`client/src/components/goal/GoalShell.tsx:378`) is the skip-link target. Twenty-three routes wrapped
by that shell also render their own `<main data-skipwait-screen=...>` inside it, so the DOM holds two
`<main>` landmarks, the inner one is contained in another landmark, and neither has a distinguishing
label. Screen readers announce two "main" landmarks on every one of these pages.

Live 25 Dec 2026 (live web/API `bbebf31baa228f5434aba6f1fdb3cc93027d8c2f`, signed out, Playwright
Chromium, axe-core `best-practice` tag set, 1280x840 and 390x844, `https://skipwait.me`):

- **23 routes render two `<main>` elements at both widths** (46 route-viewports): `/verify`,
  `/referrer`, `/referrer-home`, `/referrer-setup`, `/referrer/impact`, `/referrer/find-candidates`,
  `/inbox`, `/verified-history`, `/settings`, `/profile`, `/work`, `/onboarding`, `/alerts`,
  `/invite`, `/requests`, `/billing`, `/landed`, `/radar`, `/suggest-company`,
  `/referral-proof`, `/approve`, `/assistants`, `/warm-paths`.
- The first is the shell's `<main id="main-content">`; the second is the page's own
  `<main data-skipwait-screen=...>`:
  - `/verify` — `GoalVerify.tsx:94` (`verify-signed-out`, and its signed-in states)
  - `/referrer` — `GoalReferrer.tsx:475` (`referrer-sign-in`, `referrer-overview`, `referrer-setup`)
  - `/referrer-home` — `GoalReferrerHome.tsx:238,271`
  - `/referrer-setup` — `GoalReferrerSetup.tsx:196,209,223,234,245,258`
  - `/referrer/impact` — `GoalReferrerImpact.tsx:44`
  - `/referrer/find-candidates` — `FindCandidates.tsx:310,313,321,329,337,345,353`
  - `/inbox` — `GoalInbox.tsx:131,140,170` and `GoalInboxChunkLoading.tsx:7`
  - `/verified-history` — `GoalVerifiedHistory.tsx:115`
  - `/settings` — `GoalSettings.tsx:87`
  - `/profile` — `GoalProfile.tsx:109`
  - `/work` — `GoalWork.tsx:117`
  - `/onboarding` — `GoalOnboarding.tsx:210`
  - `/alerts` — `GoalAlerts.tsx:143,147,159`
  - `/invite` — `GoalInvite.tsx:159`
  - `/requests` — `MyRequests.tsx:288,297,462` (inside its `GoalAppShell` at `:284`)
  - `/billing` — `GoalBilling.tsx:33`
  - `/landed` — `GoalLanded.tsx:55,66`
  - `/radar` — `GoalRadar.tsx:147,160,174,189`
  - `/suggest-company` — `GoalSuggestCompany.tsx:36,64,82`
  - `/referral-proof` — `GoalReferralProof.tsx:184,197,211,225`
  - `/approve` and `/assistants` — `AssistantLayout.tsx:6` (`screen="approve"`, default `screen="assistants"`)
  - `/warm-paths` — `GoalWarmPaths.tsx:236`
- axe `landmark-main-is-top-level`, `landmark-no-duplicate-main` and `landmark-unique` report on all
  23 at 1280 and on 21 of 23 at 390 (`/referrer` and `/settings` are not flagged at 390, though the
  DOM holds two `<main>` at that width too).
- The inner `<main>` is rendered in the components' signed-in states as well (`inbox`,
  `referrer-home`, `referrer-setup`, `referrer-overview`, `settings`, ...), so a signed-in referrer
  sees the same duplicate on those pages. The signed-in states were not captured live in this review
  (no credentials used); code read main `f735281b9` above.

This is the same class `A11Y-public-one-main` fixed for `/help`, `/safety` and `/report`
(`docs/plans/QUALITY-ten.md`, `supportGoal.test.tsx:950-985`), and `claimedReview.test.tsx:182-192`
already pins one main inside the app shell for `/referrer`. The live a11y QA runs the WCAG tag set
only (`scripts/liveQaA11y.mjs:1`), not `best-practice`, so these three landmark rules are not reported.

No open row or open pull request covers it (board 1,573 rows and open pull requests checked 25 Dec
2026). Two open rows own some of the affected files — `REFER-inbox-home-stepup` (`GoalInbox.tsx`,
`GoalReferrerHome.tsx`) and `REFER-otp-landing-repeat` (`GoalReferrer.tsx`) — for different behaviour;
this row touches only the element that wraps each page body.

## What to build (`owns`)

- Make every listed page's inner `<main ...>` a non-landmark container (for example `<div>`) that
  keeps its class names, layout, `data-skipwait-screen`, `data-goal-page`, `data-testid`, `aria-*`
  and all behaviour. The shell's `<main id="main-content">` stays the only main and the skip-link
  target. Use the same fix `A11Y-public-one-main` made for the support pages.
- Files: the 23 component files named above
  (`GoalVerify.tsx`, `GoalReferrer.tsx`, `GoalReferrerHome.tsx`, `GoalReferrerSetup.tsx`,
  `GoalReferrerImpact.tsx`, `FindCandidates.tsx`, `GoalInbox.tsx`, `GoalInboxChunkLoading.tsx`,
  `GoalVerifiedHistory.tsx`, `GoalSettings.tsx`, `GoalProfile.tsx`, `GoalWork.tsx`,
  `GoalOnboarding.tsx`, `GoalAlerts.tsx`, `GoalInvite.tsx`, `MyRequests.tsx`, `GoalBilling.tsx`,
  `GoalLanded.tsx`, `GoalRadar.tsx`, `GoalSuggestCompany.tsx`, `GoalReferralProof.tsx`,
  `AssistantLayout.tsx`, `GoalWarmPaths.tsx`).
- New test `client/src/components/goal/appShellOneMain.test.tsx`: red-first, renders each affected
  page (or its signed-out/signed-in states) inside `GoalShell` and asserts exactly one `<main>` with
  id `main-content`, it contains the page `h1`, and the page's own `data-skipwait-screen` container
  is not a `<main>` and keeps its attributes. Follow `supportGoal.test.tsx:950-985`.
- Update an existing test only if it pins the page's own `<main>`; keep every other assertion.
  The live QA and e2e harnesses that pinned the page container as `main[data-skipwait-screen]` /
  `main[data-goal-page]` are updated to the same data-attribute selector without the `main` element:
  `scripts/liveQaJourneyBrowser.mjs`, `scripts/liveQaJourneyBrowser.test.ts`,
  `scripts/live-qa-referrer-prefs.mjs`, `scripts/live-qa-signed-in.mjs`,
  `scripts/liveQaSignedIn.test.ts`, `e2e/referrer-width.e2e.ts`, `e2e/devices/journeys.ts`,
  `client/src/pages/goal/profile/retirement/capture.mjs` (they would otherwise find no page
  container once the inner `<main>` becomes a `<div>`).
- `design/goal-ui/captures/a11y-appshell-one-main/`: captures of the 23 routes at 1280 and 390
  showing no visible change, and the axe result with zero landmark violations.
- `docs/plans/A11Y-appshell-one-main.md`, `docs/plans/tasks/1474-A11Y-appshell-one-main.json`,
  `docs/plans/assignments.json`.

## Never

- Do not remove or rename `data-skipwait-screen`, `data-goal-page`, `data-testid` or `aria-*`; do not
  change layout, styles, copy, heading levels, routes, APIs or behaviour.
- Do not touch the shell's own `<main id="main-content">`, the skip link, or single-main public pages
  (`GoalHowItWorks`, `GoalHelp`, `GoalSafety`, `GoalReport`, `GoalStart`, `GoalReferralProofPublic`,
  `GoalVerifiedHistoryPublic`).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Acceptance

- Red-first test fails before the change and passes after; focused Vitest files, `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- Live readback after deploy: all 23 routes render exactly one `<main>` (`#main-content`) at 1280
  and 390, the page's `data-skipwait-screen` container is present and not a `<main>`, and axe
  `best-practice` reports zero landmark violations on them at both widths.
- Captures at 1280 and 390 in `design/goal-ui/captures/a11y-appshell-one-main/`.

## Status

- A11Y-appshell-one-main: landed — new-provider-20/deepseekv4.1-flash-1214 · c007 — 25 Dec 2026 —
  PR #5638 merged `47379a90a`; required CI green on the PR head and main; Deploy Web live on
  `2737201df` (includes `47379a90a`); live readback on https://skipwait.me at 1280 and 390 (46 views,
  23 routes × 2 widths): every route renders exactly one `main#main-content` holding the `h1`, the
  page's `data-skipwait-screen` container is a `DIV` keeping its attributes, axe `best-practice`
  reports 0 landmark violations, 0 px horizontal overflow and 0 page errors.
- A11Y-appshell-one-main: built — new-provider-20/deepseekv4.1-flash-1214 · c007 — 25 Dec 2026 —
  branch `agent/queue/a11y-appshell-one-main` — all 23 pages' inner `<main>` is now a `<div>` keeping
  its class names, layout, `data-skipwait-screen`, `data-goal-page`, `data-testid` and `aria-*`;
  red-first `appShellOneMain.test.tsx` 23/23 fail before and 23/23 pass after; MyRequests tests read
  the page's own container; `pnpm check`, `pnpm build`, design-token audit, deploy-trigger check and
  migration lint pass; captures and axe best-practice zero landmark violations at 1280/390 in
  `design/goal-ui/captures/a11y-appshell-one-main/` (46 views); required CI, landing and live
  readback pending.
- A11Y-appshell-one-main: todo — registered by CEO review D-1273 (D-515 stand-in, referrer journey
  focus; D-085), 25 Dec 2026. Implementation and live proof pending.
