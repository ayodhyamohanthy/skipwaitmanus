# CONSENT-ask-drawer-click: on a first desktop visit, answering the cookie notice beside the open Request-a-referral drawer closes the drawer and never stores the choice

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1600000.md) · `agent/queue/consent-ask-drawer-click` · no dependencies.

Registered by CEO review D-1600000 (D-085, D-515 stand-in — the seeker journey: search, request, pay), 30 Dec 2026, origin/main `72b567b5a9da58c834d23eb497bf6b4567f1f7f1`, live web and API `836c36f84880d3cc9050887347a81c6b8433a47c` (builtAt 2026-12-30T16:55:06.052Z). Tier 2, `syncedTo: D-1600000`, `dependsOn: []`.

**Human:** a first-time seeker on a laptop searches Stripe, opens `Ask for a referral` on a role, types the reasons they fit, then answers the cookie notice card sitting beside the open request form (`Essential only` or `Accept all`). The request form closes, `company=stripe` disappears from the address, the typed reasons are gone, and the cookie notice stays up with no choice stored — so even the answer they just tapped was not recorded, and the next visit repeats it.

## Evidence, 30 Dec 2026

- **The intent.** `client/src/components/CookieConsent.tsx:171-177` states the desktop rule: "a docked desktop drawer is not modal, so the card stays answerable in the column beside it", and shifts the card left of it while the drawer is open with `gdesk:[body:has([data-testid=goal-drawer][data-state=open])_&]:right-[calc(var(--g-drawer-w)+0.75rem)]`. On live `836c36f8` at 1280×800 the card measures left 112, top 630, 576×146, computed `right: 492px` — a 12px gap beside the 480px docked drawer. The card carries `data-cookie-consent="true"` (`:419`); its buttons call `onChoose("essential"|"all")` (`:84-85`) → `save` (`:392-395`) → `saveCookieConsent(choice)` (stores `localStorage["skipwait:cookie-consent"]`) then `setVisible(false)`.
- **Live reproduction on web `836c36f84880d3cc9050887347a81c6b8433a47c` (headless Chromium, 1280×800, fresh contexts, 3/3).** Open `https://skipwait.me/explore?q=Stripe&location=India`, wait for results, click the first `Ask for a referral` (drawer opens at `/explore?q=Stripe&location=India&company=stripe` with the three reason textareas), type "Reason one typed by the seeker." into Reason 1, then click `Essential only` (runs 1, 3) or `Accept all` (run 2):
  - before: `/explore?q=Stripe&location=India&company=stripe`; dialogs `Request a referral` and `Cookies, honestly…`; Reason 1 holds the typed text.
  - after: `/explore?q=Stripe&location=India`; `localStorage["skipwait:cookie-consent"]` is `null`; only the `Cookies, honestly…` dialog remains; the notice never went away.
  - reopening the drawer shows all three reason fields empty (the drawer clears after close; a control with consent already stored and the X behaves the same, so the close the notice caused is what lost them).
- **Company page, same build.** `/explore/stripe` at 1280×800, first visit: `Ask for a referral` → `/explore/stripe?open=1` with the drawer and notice; click `Essential only` → URL `/explore/stripe`, `localStorage["skipwait:cookie-consent"]` null, drawer gone, notice stays.
- **Keyboard focus alone.** With the drawer open, focusing the notice's `Essential only` button (no pointer) closes the drawer and drops `company` from the URL; pressing Enter then stores nothing (`localStorage` null). A keyboard user cannot answer the notice while the drawer is open either.
- **Event trace.** Real pointer click: `pointerdown` on the notice button → `history.replaceState` from `goal-common` (removing `company`) → `focusin`/`click` on the button, with no `Storage.setItem("skipwait:cookie-consent", …)` afterwards; a programmatic `btn.click()` (no pointerdown) stores `essential` and hides the banner. The pointerdown outside-dismiss closes the docked dialog before the button's click handler applies the choice.
- **The code path.**
  - `client/src/components/goal/GoalDrawer.tsx:15` `DOCKED_DRAWER_QUERY = "(min-width: 1024px)"`; `:43` `<Dialog.Root open={open} onOpenChange={onOpenChange} modal={!desktop}>`; the desktop branch (`:45-53`) renders the docked non-modal `Dialog.Content` (`data-testid="goal-drawer"`).
  - `client/src/pages/Explore.tsx:297-321`: `dismissDrawer` (`:297`) sets `drawerOpen=false` and calls `after`; `leaveDrawerEntry` (`:312`) removes `company` from the address; `closeDrawer` (`:317`) calls `dismissDrawer(leaveDrawerEntry)`; `Explore` passes `onOpenChange={closeDrawer}` to `ExploreAskDrawer` (`:506-514`) → `AskDrawer` → `GoalDrawer` (`client/src/pages/explore/AskDrawer.tsx:263`; `ExploreAskDrawer.tsx:60`).
  - `client/src/components/CookieConsent.tsx:221-232,419` hides the card only for a modal dialog (`[role="dialog"][aria-modal="true"]` or `body.dataset.scrollLocked === "1"`), which the non-modal desktop drawer is not.
- **Phone is not affected.** In a fresh Playwright iPhone 13 context, opening the drawer from `/explore?q=Stripe&location=India` sets `data-scroll-locked` / hides the notice (`data-cookie-consent` height 0, `hidden` class). The conflict is the desktop docked drawer (≥1024px).
- **Tests today.** `client/src/components/CookieConsent.test.tsx`, `CookieConsent.placement.test.tsx`, `CookieConsent.faceGate.test.tsx`, `client/src/components/goal/goalComposites.test.tsx:341-360` (GoalDrawer named by its title, Escape closes) and `client/src/pages/exploreDrawer.test.tsx` — none combines the notice with an open docked drawer or pins an outside interaction inside `[data-cookie-consent]`.
- **Not covered** (30 Dec 2026, origin/main `72b567b5a9`, `docs/plans/rows/`, `docs/decisions/` and every open PR's files checked): no row, packet or decision names this drawer/notice interaction; open PRs #5196, #4852, #4886 and #6519 touch `CookieConsent.tsx`, `AskDrawer.tsx` or `Explore.tsx` for other rows without this guard (shared-file overlap declared, D-314).

## What to build (`owns`)

`client/src/components/goal/GoalDrawer.tsx`, `client/src/components/goal/goalDrawerConsent.test.tsx`, this packet and its row file.

- **`client/src/components/goal/GoalDrawer.tsx`, desktop `Dialog.Content` (`:45-53`):** stop Radix's outside-interaction dismiss when the native target is inside the cookie notice. Add `onPointerDownOutside` and `onFocusOutside` (or one `onInteractOutside`) on the desktop `Dialog.Content`: when `(event.detail.originalEvent.target as Element | null)?.closest?.("[data-cookie-consent]")` is non-null, call `event.preventDefault()`; every other outside target must still call `onDismiss`/`onOpenChange(false)` as today. Do not disable outside-dismiss for the whole dialog, do not touch the phone modal branch (`:55-70`), the drawer's own Close button or Escape handling.
- **What the fixed live flow must do.** On a first visit at 1280×800, a seeker opening `Ask for a referral` on `/explore?q=Stripe&location=India` (and on `/explore/stripe`) can click `Essential only` or `Accept all` with the drawer open: the drawer stays open with the address keeping `company=stripe` / `open=1` and the typed reasons intact; `localStorage["skipwait:cookie-consent"]` records the choice; the notice disappears. Tabbing to a notice button and pressing Enter does the same (no focus-outside dismissal). A click on any other page area still closes the drawer as today.
- **Red-first pins in `client/src/components/goal/goalDrawerConsent.test.tsx`** (new file, `@vitest-environment jsdom`): render the desktop `GoalDrawer` (`matchMedia` stubbed desktop as `goalComposites.test.tsx:26-38` does) with a sibling `<div data-cookie-consent="true"><button>Essential only</button></div>`;
  - firing `pointerdown` on the notice button leaves `onOpenChange` uncalled and the dialog open;
  - firing `click` on the notice button runs the notice button's own handler (a mock recording the choice);
  - focusing the notice button leaves `onOpenChange` uncalled;
  - a `pointerdown` on `document.body` outside both still calls `onOpenChange(false)`;
  - a source pin that `GoalDrawer.tsx` carries the `[data-cookie-consent]` guard.
  If the builder proves an Explore-level case is needed, it may add one focused assertion in the new file (or an existing Explore drawer test), and report if `CookieConsent.tsx`, `Explore.tsx` or `AskDrawer.tsx` needed any edit so the row's `owns` is updated on its branch.
- **Keep every existing pin green:** `client/src/components/goal/goalComposites.test.tsx`, `client/src/components/CookieConsent.test.tsx`, `client/src/components/goal/sheetSafeArea.test.tsx`, `client/src/pages/exploreDrawer.test.tsx`, `client/src/pages/explore.drawerBack.test.tsx`, and required CI on the exact head (D-082).

## Red-first test (fails before the change)

`client/src/components/goal/goalDrawerConsent.test.tsx` (new; `@vitest-environment jsdom`): on current `GoalDrawer.tsx`, Radix `Dialog.Root modal={false}` calls `onOpenChange(false)` when the notice button's `pointerdown` or `focus` is dispatched outside the docked content, so the "drawer stays open when a notice control is pressed or focused" assertions fail before the guard and pass after it; the outside-page pointerdown assertion passes before and after and pins that public behaviour unchanged.

## 10/10 precheck (D-437)

- **Any seeker on desktop, first visit:** a notice choice beside the open Ask drawer keeps the drawer, the address and the typed reasons, and stores the choice; after the notice closes, the drawer behaves as today.
- **Keyboard and screen-reader:** tabbing from the drawer to the cookie notice and answering it works without dismissing the drawer; Escape still closes the drawer; focus returns to the opener as today.
- **Phone / tablet under 1024px:** unchanged — the modal sheet hides the notice while open (`CONSENT-modal`), and the notice returns after the sheet closes.
- **Every other outside click:** still closes the docked drawer and drops `company`, as today.
- **Truth and failure states:** the notice stores the choice it renders ("Accept all" → `all`, "Essential only" → `essential`) and hides; no new message, promise or network call.
- **Rollback:** revert one `GoalDrawer.tsx` guard; no flag, schema, data or money change.

## Acceptance

- Red-first pins above pass, and the existing drawer/consent tests stay green.
- Live readback after deploy (web and API `/build-info.json` and `/api/health/ready` on the release SHA), 1280×800 and phone 390: first visit `/explore?q=Stripe&location=India`, open the drawer, type a reason, click `Essential only` and (fresh context) `Accept all` — drawer stays open, `company=stripe` stays in the address, the reason text stays, `localStorage["skipwait:cookie-consent"]` is `essential` / `all`, the notice disappears; a later click on the page outside the drawer still closes it; `/explore/stripe` `Ask for a referral` keeps `open=1` after answering the notice; a keyboard focus-on-notice check does not close it.
- `pnpm check`, the focused tests above, and required CI on the exact head (D-082).

## Out of scope

No change to the notice copy, button labels, storage key, styling or placement, the consent analytics/config (`shared/cookieCopy.ts`, `client/src/lib/cookieConsent.ts`), the phone modal path, the Explore drawer's Close/Back/another behaviour, any route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking.

## Status

- CONSENT-ask-drawer-click: done — fd6730bd85 — ZCode DeepSeek · 16f2 — 2026-12-30 — branch agent/queue/consent-ask-drawer-click; `GoalDrawer` desktop `Dialog.Content` now passes `onPointerDownOutside`/`onFocusOutside` to a `[data-cookie-consent]` guard that prevents outside-dismiss for pointer, click and focus inside the cookie notice and leaves every other outside target, the phone modal sheet, Close and Escape unchanged; red-first pins in `client/src/components/goal/goalDrawerConsent.test.tsx` failed before (2: notice pointerdown closed the drawer; source guard absent) and pass after (3/3; 134/134 across goalComposites, CookieConsent*, sheetSafeArea, exploreDrawer and drawerBack); `pnpm check`, design-token audit, deploy-trigger check, migration lint and `pnpm build` pass on the branch merged with origin/main; full vitest 36,599 passed with 8 environment-sensitive failures (4 server rate-limit/timing files pass 52/52 sequentially; 4 script tests fail on this sandbox's macOS `/var` vs `/private/var` temp paths and git merge-base environment); `CookieConsent.tsx`, `Explore.tsx` and `AskDrawer.tsx` needed no edit; live readback after deploy recorded in the PR.
