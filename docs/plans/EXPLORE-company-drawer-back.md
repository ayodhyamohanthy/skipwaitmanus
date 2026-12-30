# EXPLORE-company-drawer-back: Back on the company-page ask drawer leaves the page

On `/explore/:slug`, opening the ask drawer ("Request a referral") adds no browser history entry, so
the phone's back gesture leaves the company page for the previous page instead of closing the drawer.
The same drawer on `/explore` root already closes on Back and keeps the search (`EXPLORE-drawer-back`,
D-1163, `/explore` at 8/10).

## Measured, 29 Dec 2026

Live `https://skipwait.me` (web `afadb20a8`, API `354040c90`), Playwright Chromium, 390x844, signed
out, each run started from `https://skipwait.me/` so Back has a real previous page:

- **`/explore?q=designer&location=India`** — clicking the first "Ask for a referral" opens the drawer:
  `history.length` **3 -> 4**, URL `/explore?q=designer&location=India&company=oliver-apac`. Back
  closes the drawer and returns to `/explore?q=designer&location=India` with the same `h1`
  ("Get referred.") and 0 dialogs.
- **`/explore/stripe`** — clicking "Ask for a referral" opens the drawer ("Request a referral"):
  `history.length` **stays 3**, URL unchanged `/explore/stripe`. Back then lands on
  `https://skipwait.me/` (the homepage), 0 dialogs — the company page, its jobs and the drawer are
  gone.

## The rule

`docs/MOBILE-PWA-STANDARD.md:40-44` item 6 ("Back behaves like an app"):

> The hardware back gesture closes the open sheet, drawer, dialog or lightbox first; from a screen it
> goes one step back inside the flow; it never jumps out of the app mid-task and never traps.

`docs/MOBILE-PWA-STANDARD.md:77-81` item 12 ("Back closes what is open"):

> the hardware back button and the back gesture close the open sheet, drawer, dialog or lightbox
> first, then step back inside the flow, and never exit mid-task or land on a blank page. Pass: every
> sheet has a history entry or an equivalent back handler. A sheet that only closes on its own close
> button fails, even when it looks right on screen.

## Where the gap is

- `client/src/pages/ExploreCompany.tsx:126-132` — `initialDrawerOpen` reads `?open`/`?post` only.
- `:151-161` — `handleOpenChange` only strips `open`/`post` with `history.replaceState`.
- `:163-168` — `requestDrawer` sets `drawerRequest`, `drawerMounted` and `drawerOpen`; no history.
- `:170-179` — `openHeroAsk` deletes `post` in place; no history.
- `:217` — renders `CompanyAskDrawer` with `open`/`onOpenChange`.
- `client/src/pages/explore/CompanyAskDrawer.tsx:25-66` — wraps `AskDrawer` with `open`/`onOpenChange`
  and `useAskComposer(company, { companyDoor: true })`; no history handling.
- No `popstate` listener and no `history.pushState`/navigate on an in-page open in either file (only
  `replaceState` at `ExploreCompany.tsx:155,173`).

## The existing pattern (D-1163, `Explore.tsx`)

- `client/src/pages/Explore.tsx:96-102` — `DRAWER_ENTRY_FLAG = "exploreDrawer"`,
  `onPushedDrawerEntry()`, `pushedDrawerState()`.
- `:271-302` — `selectCompany` pushes one marked entry when opened from a list, reuses one on a
  direct entry.
- `:309-323` — `leaveDrawerEntry` clears `company` in place without calling Back.
- `:325-343` — `popstate` closes/reopens the drawer from the URL.
- `client/src/pages/explore.drawerBack.test.tsx:12,106-107,226` — red-first history tests for
  `Explore` only.

## The change

Mirror the `Explore.tsx` pattern in `ExploreCompany.tsx` for the company-page ask drawer:

- Push one history entry carrying a marker in `history.state` (e.g. `companyAskDrawer: true`) when
  the drawer is opened in-page (`requestDrawer`, `openHeroAsk`, `pickPublicJob`); a direct
  `?open`/`?post` link keeps today's entry and never pushes over unknown history.
- Add a `popstate` handler that closes the drawer (same 200 ms exit/mount cleanup as `Explore.tsx`)
  and keeps the seeker on the company page at the same URL, scroll and focus on the opener; a second
  Back follows normal history; Forward reopens when the address names the open state.
- Explicit Close, Escape and "another" clear in place (`replaceState`); repeated open/close cycles
  stay bounded (one entry reused).
- Red-first test `client/src/pages/exploreCompany.drawerBack.test.tsx`: mount `ExploreCompany` with
  a prior history entry, open the drawer from the hero ask, assert one entry was pushed, dispatch
  `popstate`/Back and assert the drawer closes while the company page stays and focus returns to the
  opener. Keep `client/src/pages/explore.drawerBack.test.tsx` and every existing explore/company test
  green.

Rules:

- No copy, layout, route, API, server, schema, migration, switch, environment key, dependency,
  price, money, login rule, identity, privacy, legal text or ranking-order change.
- No change to `Explore.tsx`'s root drawer, the composer, draft retention or the `?open`/`?post`
  contract.

## Acceptance

- On `/explore/:slug` at 390x844 with a prior history entry: opening the ask drawer pushes one
  history entry; Back closes the drawer and leaves the company page at the same URL, scroll and
  focus; a second Back follows normal history; Forward reopens; direct `?open`/`?post` links dismiss
  in place and never call Back; repeated open/close cycles stay bounded.
- Red-first test fails before and passes after; existing explore/company tests stay green.
- Live readback after deploy: the same Playwright probe that showed `history.length` 3 -> 3 and Back
  leaving to `/` now shows 3 -> 4, drawer closed, URL still `/explore/stripe`.
- No visual, copy or behaviour change elsewhere; no horizontal overflow or layout change at
  320/390/1280.

## Out of scope

`ExploreDiscoveredCompany` (`/companies/:domain`, no drawer), the `/explore` root drawer
(`EXPLORE-drawer-back`), any other sheet/drawer's history, and real-device hardware-back proof
(device pass owed).

## Status

- EXPLORE-company-drawer-back: done — a161a78431 — Kimi k3.1 pro · 50ee — 2026-12-30 — verification re-sync (D-986) on live web+API `e0a90093f8` (PR #6922 merge `a161a7843` is an ancestor): phone browse viewport 393×852, `/explore/stripe` from a prior page — opening "Ask for a referral" pushed one marked entry (history.length 2→3, URL `/explore/stripe?open=1`, state `companyAskDrawer: true`), Back closed the drawer and kept `/explore/stripe`, its h1 and focus on the opener, Forward reopened the drawer, a second Back followed normal history to `/`; explicit Close cleared `?open` in place (history.length 3 kept) and reopening reused the entry (bounded); a direct `?open=1` link opened the drawer (len 1, state null) and Close cleared it in place (len 1); no horizontal overflow at phone 393 or desktop 1280; not separately measured: exact 390×844 and 320 widths; real-device hardware-back proof stays out of scope (device pass owed).
- EXPLORE-company-drawer-back: built — DeepSeek · 7f73 — 2026-12-29 — commit 97bbf8be94 merged main 4f61eb3b3c — `client/src/pages/ExploreCompany.tsx` pushes one marked `open=1`/`post=<id>` history entry on an in-page open, closes on `popstate` keeping the page/URL/scroll and restores focus after the 200 ms exit, dismisses in place and reopens on Forward; `client/src/pages/explore.test.tsx` resets the jsdom URL per test; red-first `client/src/pages/exploreCompany.drawerBack.test.tsx` failed 4/5 before and passes 5/5 now; focused explore/company suites 325 passed, `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and full vitest 35,480 passed (3 macOS `/private/var` script tests fail on main too; 2 server tests pass alone); PR https://github.com/ayodhyamohanthy/skipwaitmanus/pull/6922; live readback pending deploy.
- EXPLORE-company-drawer-back: in progress — DeepSeek · 7f73 — 2026-12-29 — branch agent/queue/explore-company-drawer-back
- EXPLORE-company-drawer-back: registered by the CEO review (D-19000), 29 Dec 2026 — row
  `docs/plans/rows/19000-EXPLORE-company-drawer-back.json`, `status: todo`, `syncedTo: D-19000`.
