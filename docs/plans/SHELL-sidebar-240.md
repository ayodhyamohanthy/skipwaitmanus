# Packet SHELL-sidebar-240: adopt the approved Vibecode UI/UX patterns into Goal UI (`D-477`)

> Read `docs/BRIEF.md`, `DESIGN.md`, `docs/MAGIC_GAUGE.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (`D-030`, `D-055`, `D-150`, `D-153`, `D-176`, `D-180`, `D-219`, `D-442`, `D-449`, `D-472`, `D-474`, `D-475`, `D-476`, `D-477`) first. Every slice uses Goal UI `--g-*` tokens, real WorkOS/Chargebee/server contracts and honest empty/loading/error states — never sample fixtures, demo auth or `D-176` availability tags.

## Why (`D-477`, owner instruction, Dec 5 2026)

The owner inspected the Vibecode `webapp/` prototype (`GoalShell.tsx`, `Index.tsx`, `Pricing.tsx`, `Network.tsx`, `Seeker.tsx`) and directed the team to adopt the high-clarity UI/UX structures onto SkipWait's real production backend:
1. Labeled `240px` desktop sidebar (`Find`, `Ask`, `Refer`, `My Referrals`, plus flagged `Warm Paths` / `Agents` when enabled; referrer `Queue` & `Inbox` preserved) with bottom-left utility slots (`Claim offer BETA`, `Give Feedback`, Account/Sign in) + mobile bottom bar.
2. Dual Universal Search + Location bar (`Job title, company or job link` + `City, country or Remote` + `Search`) and honest `Try:` chips under the `"Get referred by people who work there."` hero.
3. Four-column `/plans` grid (`Free` `$0` / `₹0` card + 3 frozen `PLAN_FAMILY` cards) with top `BETA · Early bird pricing` callout, inline `₹ INR / $ USD` toggle and elevated `Mid to Senior` highlight.
4. `"Private referral request"` / `"Ask a verified insider."` numbered 3-step `/ask` layout (`1. Official job posting link`, `2. Your resume (locked until accepted)`, `3. Why me` + `"Before you send:"` box), while `WARM-ui`, `CIRCLE-ui`, `DRIVE-ui`, `PITCH-ui` and `DM-KIT-*` adopt `Network.tsx` / `Seeker.tsx` card patterns behind their switches.

## 10/10 & Human Precheck

- **Human (`docs/PSYCHOLOGY.md`):** A first-time visitor or returning seeker understands every destination in 2 seconds without decoding icon-only rail glyphs (reducing cognitive load per Miller / Krug), compares the free tier side-by-side against paid bands without switching pages (`framing` + transparent `D-055`/`D-219` pricing), and sees clear numbered steps plus pre-accept resume privacy before committing a request.
- **30-second Gauge:** Must score >= 6/8 across `intent`, `win`, `trust`, `return`. Zero dead links (`D-153`: never show `/warm-paths` or `/agents` sidebar items while their feature switches are `false`), zero raw palette classes, zero `localStorage` auth or fake counts (`D-086`/`D-087`), `D-030` referrer work-email-only routing via `referrerSignInHref()`, and at most one `[data-g-primary]` CTA per screen (`DESIGN.md` rule 1).

## Tasks Registered Here

### 1. `SHELL-sidebar-240` (Tier 2, `todo`, dependsOn: `[]`)
- **Branch:** `agent/queue/shell-sidebar-240` · **Lane:** `shell-sidebar-240`
- **Owns:** `DESIGN.md`, `client/src/index.css`, `client/src/components/goal/GoalShell.tsx`, `client/src/components/goal/nav.ts`, `client/src/components/goal/nav.test.ts`, `client/src/components/goal/GoalMoreMenu.tsx`, `client/src/components/goal/goalComposites.test.tsx`, `client/src/components/goal/goalShell.focusClearance.test.tsx`, `client/src/components/goal/GoalAppShell.tsx`, `client/src/components/AppShell.tsx`, `client/src/components/appShell.test.tsx`, `client/src/components/shellParts.goal.test.tsx`, `client/src/components/goal/dev/GoalGallery.tsx`, `client/src/pages/explore.test.tsx`, `client/src/pages/ask.test.tsx`, `client/src/test/goalShellHarness.test.tsx`, `docs/plans/SHELL-sidebar-240.md`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/assignments.json`.
- **Delivers:**
  - Sets `--g-rail-w: 240px` (`15rem`) on `client/src/index.css` (`bg-g-surface-sunken`, right hairline) and renders `skipwait.me` wordmark + `BetaBadge` cleanly at the top of the desktop sidebar (`240px` accommodates both cleanly; remove `h1` from top bar if keeping single `h1`, or preserve existing topbar slot semantics).
  - Desktop Primary nav rows (`h-10 rounded-g-tile px-3 flex items-center gap-3`):
    - `Find` -> `/explore` (`Search` icon)
    - `Ask` -> `/ask` (`Send` icon)
    - `Refer` -> `verifiedReferrer ? "/queue" : referrerSignInHref()` (`Users` icon, keeping `data-testid="goal-give-referral"` when `!verifiedReferrer` so `loginRule.test.tsx` / `D-030` stay locked!)
    - `My Referrals` -> `/requests` (`LayoutGrid` icon, keeping active key `asks` and `D-180` referral terminology)
    - Verified referrer & Inbox access: keep `Referral queue` (`/queue` for `verifiedReferrer`, separated or alongside `Refer` with `data-testid`) and `Inbox` (`/inbox`, preserving existing `goalNavFor` / `AppShell` tests) cleanly in Primary nav.
    - Flagged routes (`D-153` zero dead links): show `Warm Paths` (`/warm-paths`) ONLY when its switch (`warmPathsEnabled`) is `true`; show `Agents` (`/agents`) ONLY when `agentsEnabled` is `true`. Keep active styling on `bg-g-ink text-g-surface` (never `data-g-primary`, preserving single `[data-g-primary]` per screen!).
  - Bottom-left utility stack directly above `<AccountSlot />`:
    - Optional `claimOfferSlot` (wired later by `OFFER-claim-button-shell` behind `EARLY_BIRD_OFFER_ENABLED`, hidden on referrer surfaces/`/plans`/`D-055`)
    - Optional `feedbackSlot` (wired later by `FEEDBACK-ui` behind `GIVE_FEEDBACK_ENABLED`) + `<GoalMoreMenu />` (`Help & safety`, `Terms`, `Privacy`, `Support`)
    - `<AccountSlot />`: full-width bordered Sign in link (`border border-g-hairline rounded-g-tile`) when signed out, or avatar + account trigger/menu when signed in.
  - Phone (`max-gdesk`): preserves `56px` fixed bottom bar (`data-goal-bottom-bar`), single-goal tab destinations + `More`, `hideBottomBar` on opened threads/sheets, `100dvh` & `env(safe-area-inset-bottom)` clearance.
- **Verification:** `node scripts/design-token-audit.mjs`, `pnpm check`, `vitest run` on all shell/nav/page boundary & route suites (`nav.test.ts`, `goalComposites.test.tsx`, `appShell.test.tsx`, `goalShellHarness.test.tsx`, `shellParts.goal.test.tsx`, `explore.test.tsx`, `ask.test.tsx`, `loginRule.test.tsx`, `goalBoundary.test.ts`), `pnpm build`, 1280/390 viewport verification.

### 2. `PLANS-four-col-toggle` (Tier 1, `todo`, dependsOn: `[]`)
- **Branch:** `agent/queue/plans-four-col-toggle` · **Lane:** `plans-four-col-toggle`
- **Owns:** `client/src/pages/PlansV2.tsx`, `client/src/pages/PlansV2Connected.tsx`, `client/src/pages/PlansV2.test.tsx`, `client/src/pages/plansV2.config-guard.test.tsx`, `docs/plans/SHELL-sidebar-240.md`, `docs/plans/OFFER-early-bird-claim.md`, `docs/plans/assignments.json`.
- **Delivers:**
  - Top `BETA · Early bird pricing — Founding rates lock while your membership stays active` pill (`bg-g-surface`, `border-g-ink`).
  - Inline `₹ INR` / `$ USD` segmented currency switcher in `/plans` (`PlansV2` controlled/callback or state inside `PlansV2Connected` initialized from `?currency=` / `browserPaymentRoute()`, never overriding an explicit URL/test `book` prop unexpectedly and keeping referrer `D-055` read-only fetch-free behavior intact!).
  - Desktop `4-column` grid (`gdesk:grid-cols-4`): Column 1 is `Free` (`₹0` / `$0` `/ month`, `Always free to start`, `3 referral requests every month at any level`, `"No card charge while requests wait"`, `"Your name and resume stay hidden until accepted"`, `"Start with 3 free"` linking cleanly to `/explore` without pretending to open paid checkout), Columns 2–4 are `PLAN_FAMILY` (`early_to_mid`, highlighted `border-2 border-g-ink` `mid_to_senior`, `senior_to_executive`) preserving frozen `D-219` prices, `planFeeMinor`/`planExtraMinor` helpers (zero hardcoded price literals in UI), real `BandedPlanAction` checkout states, and phone selector covering Free + 3 plans cleanly. `/pricing` (`GoalPricing.tsx`) stays static/fetch-free.
- **Verification:** `node scripts/design-token-audit.mjs`, `pnpm check`, `vitest run client/src/pages/PlansV2.test.tsx client/src/pages/plansV2.config-guard.test.tsx client/src/pages/pricingGoal.test.tsx client/src/components/plans/bandedSales.test.tsx client/src/components/goal/goalBoundary.test.ts`, `pnpm build`.

### 3. `ASK-insider-layout` (Tier 2, `todo`, dependsOn: `[]`)
- **Branch:** `agent/queue/ask-insider-layout` · **Lane:** `ask-insider-layout`
- **Owns:** `client/src/pages/Ask.tsx`, `client/src/pages/ask.test.tsx`, `docs/plans/SHELL-sidebar-240.md`, `docs/plans/assignments.json`.
- **Delivers:**
  - Enhances `Ask.tsx` visual hierarchy to match `Seeker.tsx`: crisp `"PRIVATE REFERRAL REQUEST"` mono eyebrow above the `h1` goal line (`"Get referred."` / `"Get referred at {Company}."` preserved for `ask.test.tsx` & `GOAL_PAGE`), structured bordered composer card (`border border-g-hairline rounded-g-popover bg-g-surface p-5`) grouping `1. Job link` / `2. Resume` / `3. Why me` clearly, dashed resume dropzone card when signed in with no profile resume (`"Upload PDF or Word document"` while keeping signed-out message `"You’ll add your resume after you sign in."`, `Lock` privacy hint `"Shared after a referrer accepts"`, and attached filename readout `"Attached resume: ..."` intact), plus calm `"Before you send:"` callout wrapping `goal-ask-cost` and `MONEY_SENTENCE` above the single `[data-g-primary]` send button inside `GoalNextStep`. Never adds fake/sample PDF demo buttons (`D-086`).
- **Verification:** `node scripts/design-token-audit.mjs`, `pnpm check`, `vitest run client/src/pages/ask.test.tsx client/src/components/goal/goalBoundary.test.ts`, `pnpm build`.

### 4. `SEARCH-dual-bar-chips` (Tier 2, `todo`, dependsOn: `["SEARCH-universal"]`)
- **Packet:** `docs/plans/SEARCH-universal.md` (see `SEARCH-dual-bar-chips` addendum there).

## Status

- Packet written and `SHELL-sidebar-240`, `PLANS-four-col-toggle`, `ASK-insider-layout` registered (`D-477`) — Antigravity — 2026-12-05.
- `PLANS-four-col-toggle`: done — landed on `main` via [PR #2180](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2180) (`2026-12-06`).
- `SHELL-sidebar-240`: done — landed on `main` via [PR #2181](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2181) (`2026-12-06`).
- `ASK-insider-layout`: done — landed on `main` via [PR #2182](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2182) (`2026-12-06`).


- **Addendum, 23 Dec 2026 — Alerts becomes the centre tab, and the phone bar is four tabs plus More
  (`DAILY-RETURN-alerts-centre`).** Owner direction: "we should design this for trending everyday using
  app like linkedin mobile app". The mechanic copied is LinkedIn mobile's: the tab that brings a person
  back sits in the middle of the bar, not the largest content surface. Alerts was missing from the
  navigation entirely, so `/alerts` and its working feed (`GET /api/notifications`) could only be reached
  by knowing the URL, which is a defect rather than a preference. `client/src/components/goal/nav.ts`
  therefore carries `alerts` and orders the bar `Find · My referrals · Alerts · Inbox · More` for a
  seeker and `Find · My referrals · Alerts · Queue · More` for a verified referrer. **Referrals offered
  moves into More for seekers**: the bar already appends `GoalMoreMenu`, so keeping the wall in the bar
  made six slots at 390 px (about 65 px each) for a 17-character label, which is a measurement rather
  than a taste argument. `nav.test.ts` pins Alerts as the centre tab, four navigation items plus More,
  and the wall reachable from More, so this cannot be reverted by restoring an older order. No other
  shell rule changes: the 240px sidebar, the one-black-commit rule and the dot-and-text status language
  are untouched.
