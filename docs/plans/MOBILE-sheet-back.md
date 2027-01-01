# MOBILE-sheet-back: Back closes an open goal sheet and the job-detail sheet, not the page

On a phone, opening a `GoalSheet` (for example "More ways to sign in" on `/sign-in`) or the
job-detail sheet on `/jobs` adds no browser history entry, so the hardware back button and the back
gesture leave the screen instead of closing the open sheet. Item 12 of
[`docs/MOBILE-PWA-STANDARD.md`](../MOBILE-PWA-STANDARD.md) requires every sheet to have a history
entry or an equivalent back handler; its 23 Dec 2026 build check records the goal primitives as
failing.

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-23500.md) · `agent/queue/mobile-sheet-back` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-out seeker on a phone opens "More ways to sign in" to pick a passkey, Google,
email or password. They tap the phone's back gesture expecting the sheet to close; today the sign-in
screen disappears and they land on the landing page. On `/jobs`, opening a role and pressing back
throws away the result list and their place. [Fogg's Behavior Model](../PSYCHOLOGY.md): the back
gesture is already the familiar close action; it should not undo the flow.

## Measured, 29 Dec 2026

Live `https://skipwait.me` (web and API at the probe `d234c8b52f999b84a7a2007dc069b45a15822563`;
live at write `8fc5693cbd652b9a50ccf1e32961cfbee1c17948`; the three sheet files are unchanged between
the two commits), Playwright Chromium 390x844, signed out, each run started at
`https://skipwait.me/` and then navigated to the route so Back has a real previous page:

- **`/sign-in`** — tap "I want a referral", then "More ways to sign in": the GoalSheet opens
  (`[data-testid="goal-sheet"]` count 1) with `history.length` still 3 and the URL unchanged; Back
  lands on `https://skipwait.me/` with 0 goal sheets — the sheet is left and the sign-in screen is
  lost.
- **`/jobs?q=software+engineer`** (lands on `?q=software+engineer&loc=India`) — click the first of
  the 55 job row buttons: the job detail sheet opens (`role=dialog` count 1) with `history.length`
  still 3 and the URL unchanged; Back lands on `https://skipwait.me/` — the job sheet and the result
  list are gone.

## The rule

`docs/MOBILE-PWA-STANDARD.md:77-81` item 12 ("Back closes what is open"):

> the hardware back button and the back gesture close the open sheet, drawer, dialog or lightbox
> first, then step back inside the flow, and never exit mid-task or land on a blank page. Pass: every
> sheet has a history entry or an equivalent back handler. A sheet that only closes on its own close
> button fails, even when it looks right on screen.

`docs/MOBILE-PWA-STANDARD.md:112-113` records: "**12 fails.** `client/src/components/goal/GoalSheet.tsx`
and `GoalDrawer.tsx` carry no history, `popstate` or back handling, so back leaves the screen with
the sheet open."

## Where the gap is

- `client/src/components/goal/GoalSheet.tsx:6-27` — wraps `Dialog.Root` with `open`/`onOpenChange`
  only (`:8`); no history push, no `popstate`.
- `client/src/components/goal/GoalDrawer.tsx:40-68` — the same (`:43`, phone modal
  `modal={!desktop}`).
- `client/src/pages/jobs/JobsResultsDetail.tsx:78-99` — its own Radix dialog sheet (`open` fixed
  true, `onOpenChange` only closes); no history.
- `git grep -n popstate client/src` finds handlers in `Explore.tsx:341`, `SearchJobsPaged.tsx:64`
  and `useJobsResultsNavigation.ts:8` only, none in the goal primitives or the job detail sheet.
- GoalSheet mounts that inherit the gap: `client/src/pages/goal/sign-in/GoalSeekerForm.tsx:116,147`
  ("More ways to sign in"), `MyCompanyInbox.tsx:751` and `ReferrerConversation.tsx:387` ("Pass
  privately"), `InstallPrompt.tsx:44`, `OutcomePanel.tsx:306`, `EmploymentSheet.tsx:157`,
  `PersonalLoginSheet.tsx:176`, `GoalReachPanel.tsx:111`.
- GoalDrawer's production caller is `AskDrawer.tsx:254`; the `/explore` root drawer (`Explore.tsx`,
  D-1163) and the company-page drawer (`ExploreCompany.tsx`, D-19000, registered 29 Dec 2026) manage
  their own page-level history entries and are not touched by this row.

## The existing pattern (D-1163)

- `client/src/pages/Explore.tsx:96-102` — `DRAWER_ENTRY_FLAG = "exploreDrawer"`,
  `onPushedDrawerEntry()`, `pushedDrawerState()`.
- `:271-302` — one marked entry pushed when opened from a list, reused on a direct entry.
- `:309-323` — `leaveDrawerEntry` clears `company` in place without calling Back.
- `:325-343` — `popstate` closes or reopens the drawer from the URL.
- `client/src/pages/explore.drawerBack.test.tsx` — red-first history tests for `Explore` only.

## The change

- **New `client/src/components/goal/useSheetBackClose.ts`** (shared hook): while a modal sheet is
  open on the client, push one marked history entry; a `popstate` (hardware or gesture back) closes
  the sheet through its `onOpenChange(false)`/`onClose()` without navigating; explicit Close, Escape
  and scrim close consume the entry in place instead of calling Back on unknown history; repeated
  open/close cycles stay bounded (one entry reused or removed); an entry already marked is never
  pushed twice; cleanup on unmount.
- **`client/src/components/goal/GoalSheet.tsx`** — use the hook for every GoalSheet mount.
- **`client/src/pages/jobs/JobsResultsDetail.tsx`** — use the hook on the phone dialog (`:78-99`);
  the desktop dock stays non-modal and adds no entry. Back closes the job sheet and keeps
  `/jobs?...` with the same results, scroll and focus.
- **Red-first pins.** `client/src/components/goal/goalSheetBack.test.tsx`: GoalSheet open pushes one
  history entry, Back closes it (`onOpenChange(false)`), explicit close adds no entry and leaves
  history bounded, repeated cycles stay bounded; `client/src/pages/jobs/jobsDetailBack.test.tsx`:
  opening a job pushes one entry and `popstate` closes it keeping the list URL and rows. Keep
  `goalComposites.test.tsx`, `firstVisitSpeedA11y.test.tsx`, `explore.drawerBack.test.tsx` and the
  existing jobs tests green.

## Acceptance

- Red-first tests fail before and pass after: one history entry on open, Back closes the sheet and
  leaves the page beneath intact, explicit close and repeated cycles leave history bounded.
- Live readback after deploy at 390x844 signed out: on `/sign-in` choose "I want a referral", open
  "More ways to sign in": history grows by one on open, and Back closes the sheet while `/sign-in`
  and the seeker form stay (not `/`); on `/jobs?q=software+engineer` open the first job: history
  grows by one, and Back closes the job sheet while the same results URL and rows stay.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, focused vitest on the named files, `pnpm build` and
  required CI on the exact head pass (D-082).
- No copy, layout, route, API, server, schema, migration, switch, environment key, dependency,
  price, money, login rule, identity, privacy, legal text or ranking-order change; desktop docked
  layout unchanged.

## Out of scope

- No change to `GoalDrawer.tsx` or `AskDrawer.tsx`: `Explore.tsx` (D-1163) and `ExploreCompany.tsx`
  (D-19000) own the `/explore` root and company-page ask drawer history entries. If the hook is later
  added to `GoalDrawer.tsx`, `AskDrawer.tsx` must opt out to avoid a double entry.
- Other raw Radix dialogs (`BothRolesSheet`, `AskInviteSheet`, `CoverageInviteSheet`,
  `RequestShareSheet`, `JobsFiltersSheet`, `GoalCancelDialog`, `GoalFeedbackModal`,
  `OpenToReferralsPrompt`, `GoalSuspendConfirm`, `ui/dialog`, `ui/sheet`) keep their current
  behaviour and are not in this row's `owns`.
- No real-device run is included here; the hardware back gesture on a phone stays owed after the
  build under the BrowserStack rule.

## Sources

- `docs/MOBILE-PWA-STANDARD.md:77-81` item 12; `:112-113` the 23 Dec 2026 build check.
- Live `https://skipwait.me`, 29 Dec 2026, Playwright Chromium 390x844 signed out, web/API at probe
  `d234c8b52f999b84a7a2007dc069b45a15822563`, live at write
  `8fc5693cbd652b9a50ccf1e32961cfbee1c17948`.
- Code on origin/main `f6cc4d1adb`: `client/src/components/goal/GoalSheet.tsx`, `GoalDrawer.tsx`,
  `client/src/pages/jobs/JobsResultsDetail.tsx`, `client/src/pages/Explore.tsx`,
  `client/src/pages/explore.drawerBack.test.tsx`, and the GoalSheet mounts listed above.
- D-23500, D-1163, D-19000, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Build note (29 Dec 2026)

The phone job-detail sheet already closes on Back on current main: `useJobsResultsNavigation.select`
pushes one URL entry (`?job=<id>`, `writeUrl(next, false)`) and `popstate` clears the selection, which
unmounts the dialog and leaves `/jobs?q=...` with its rows. Measured live 390x844 signed out on build
`04973527d5` (started at `/`, then `/jobs?q=software+engineer` → `&loc=India`): clicking `Details`
changed the URL to `...&job=837304` with `history.length` 3 → 4, and Back returned to the results URL
with `Back to results` gone. The row therefore adds the shared hook to `GoalSheet` only (every mount)
and pins the `/jobs` behaviour in `jobsDetailBack.test.tsx`; adding the hook to `JobsResultsDetail`
would double-push (one URL entry plus one marked entry), so that file only gains an explanatory
comment.

## Status

- MOBILE-sheet-back: done — 09eecb11c — DeepSeek V4.1 Flash · 96e9 — 2026-12-29 — branch
  agent/queue/mobile-sheet-back: new `client/src/components/goal/useSheetBackClose.ts` keeps one marked
  `history.state` entry while a `GoalSheet` is open (Back/`popstate` closes through `onOpenChange(false)`
  without navigating; explicit Close/Escape/scrim/unmount steps out of that one entry, cycles stay
  bounded, StrictMode-safe microtask guard), wired into `GoalSheet.tsx` for all mounts;
  `goalSheetBack.test.tsx` (4 tests; 3 red before) and `jobsDetailBack.test.tsx` (2 tests pinning the
  existing URL-entry Back close on `/jobs`). Focused runs: 6/6 new tests, 246 across goalComposites,
  explore.drawerBack, JobsResultsPage/Layout, ReferrerConversation.rules and goalPagesBoundary, 161
  across conversation + myCompanyInbox acceptStep/pendingStates, firstVisitSpeedA11y 4/4; `pnpm check`,
  design-token-audit, migration lint, deploy triggers and `pnpm build` pass. Remaining to verify after
  landing: exact-head required CI, the live post-deploy readback at 390x844 on `/sign-in` (open "More
  ways to sign in": history grows by one, Back closes the sheet and `/sign-in` stays), and the real-device
  hardware back gesture on BrowserStack (owed under the device rule).
