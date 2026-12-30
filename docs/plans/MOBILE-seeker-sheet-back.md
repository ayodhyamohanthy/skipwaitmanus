# MOBILE-seeker-sheet-back: Back closes the six remaining seeker bottom sheets, not the page

On a phone, six bottom-sheet dialogs opened by seeker surfaces add no browser history entry and
register no `popstate` handler, so the hardware back button and the back gesture leave the page
instead of closing the open sheet. Item 12 of [`docs/MOBILE-PWA-STANDARD.md`](../MOBILE-PWA-STANDARD.md)
requires every sheet to close on Back; D-23500 fixed `GoalSheet` and the `/jobs` job-detail sheet with
a shared hook, and these six are what remain.

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50000.md) · `agent/queue/mobile-seeker-sheet-back` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens "Share this request", "Invite someone you know" or the
company-colleague invite sheet on My requests, answers the "Where do you work now?" sheet after their
first request, opens "Let verified employees find me" from Settings, or edits their profile link or a
profile item. They tap the phone's back gesture expecting the sheet to close; today the page
disappears and the sheet is abandoned. [Fogg's Behavior Model](../PSYCHOLOGY.md): the back gesture is
already the familiar close action; it should not undo the flow.

## The rule

`docs/MOBILE-PWA-STANDARD.md:77-81` item 12 ("Back closes what is open"):

> the hardware back button and the back gesture close the open sheet, drawer, dialog or lightbox
> first, then step back inside the flow, and never exit mid-task or land on a blank page. Pass: every
> sheet has a history entry or an equivalent back handler. A sheet that only closes on its own close
> button fails, even when it looks right on screen.

## Where the gap is

Complete set: every `client/src` non-test file that imports a Radix dialog and renders a
`fixed … bottom-0` sheet is `GoalSheet.tsx` (uses `useSheetBackClose`), `GoalDrawer.tsx` (the Explore
drawer, handled by `Explore.tsx:341` and D-19000's company-page handler), the `/jobs` detail sheet
(D-23500), and these six — none of which mentions `useSheetBackClose`, `popstate` or `history.`:

- `client/src/components/requests/RequestShareSheet.tsx:165-168` — `Dialog.Root open={open}
  onOpenChange={setOpen}`; `Dialog.Content` is `fixed bottom-0 …`. Opened by "Share this request" on
  `/requests` (`client/src/pages/MyRequests.tsx:140`) and from the sent state of the ask drawer
  (`client/src/pages/explore/AskDrawer.tsx:261`).
- `client/src/components/requests/AskInviteSheet.tsx:121-124` — same `Dialog.Root` / `fixed bottom-0`
  `Dialog.Content`. Opened by "Invite someone you know" / "Link active · copy" on `/requests`
  (`MyRequests.tsx:142`) and on the sent invite offer
  (`client/src/pages/explore/SentInviteOffer.tsx:28`).
- `client/src/components/requests/CoverageInviteSheet.tsx:65-68` — same shape. Opened on `/requests`
  (`MyRequests.tsx:145`), `SentInviteOffer.tsx:40` and the seeker conversation
  (`client/src/pages/conversation/SeekerConversation.tsx:220`).
- `client/src/components/requests/BothRolesSheet.tsx:163-171` — `Dialog.Root open={open}
  onOpenChange={next => { if (!next) onClose(…) }}`; `Dialog.Content` is `fixed inset-x-0 bottom-0
  z-[70] …`. Mounted by `BothRolesPrompt` (`:31,92`) from the composed sent state
  (`client/src/pages/explore/useAskComposer.tsx:1288-1296`).
- `client/src/components/requests/OpenToReferralsPrompt.tsx:476-479` — `Dialog.Root open={editorOpen}
  onOpenChange…`; `Dialog.Content` is `fixed inset-x-0 bottom-0 z-[70] …`. The editor sheet opened
  from `/settings` (`client/src/pages/goal/settings/PrivacySection.tsx:56`) and after a request
  (`useAskComposer.tsx:1294`).
- `client/src/pages/goal/profile/profileParts.tsx:98-103` — the shared `GoalDialog`,
  `Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}`; `Dialog.Content` is `fixed
  inset-x-0 bottom-0 z-50 …`. Backs `ProfileLinkDialog` (`:120-124`, "Change your profile link") and
  `WorkDialog` (`:183-192`, add/edit a profile item), mounted on `/profile`
  (`client/src/pages/goal/profile/GoalProfile.tsx:177`).

Each sheet is opened by local React state only: no route or URL change, and Radix `Dialog.Root` writes
no history or listens to `popstate`. The browser's back button and the phone back gesture therefore
run normal history navigation and leave the page (or exit the installed app) with the sheet unresolved.

**Probe, 30 Dec 2026** (origin/main `3fa2638399`, Node 22.21.1, vitest 4.1.12; a temporary jsdom test
on the real `GoalDialog` with an `onClose` spy, removed after the run): `history.length` is `1` before
and `1` after the dialog mounts, and dispatching `PopStateEvent("popstate")` leaves the dialog open:
`{"before":1,"afterOpen":1,"onCloseAfterPopstate":0}`.

## What the build does

`client/src/components/goal/useSheetBackClose.ts:21` already exports `useSheetBackClose(open,
onClose)` — one marked history entry (`goalSheetBack` token, same URL) while open, close through
`onClose` when Back leaves that entry, and consume only its own entry on an explicit close (used by
`GoalSheet.tsx:7,10`; pinned by `goalSheetBack.test.tsx` and `jobsDetailBack.test.tsx`).

- **`RequestShareSheet.tsx`, `AskInviteSheet.tsx`, `CoverageInviteSheet.tsx`** — call
  `useSheetBackClose(open, () => setOpen(false))` in the sheet component, using the `open` state they
  already pass to `Dialog.Root`.
- **`BothRolesSheet.tsx`** — call `useSheetBackClose(open, onClose)` in `BothRolesSheet`, so Back
  dismisses through its existing `onClose` path.
- **`OpenToReferralsPrompt.tsx`** — call `useSheetBackClose(editorOpen, () => setEditorOpen(false))`
  at the top of the component that owns `editorOpen`, before any conditional return.
- **`profileParts.tsx`** — call `useSheetBackClose(true, onClose)` inside `GoalDialog` (mounted only
  while open), so Back closes the profile-link and work-item sheets through `onClose`.

**Red-first tests.** New `client/src/components/requests/seekerSheetBack.test.tsx`: a source pin that
each of the six files imports and calls `useSheetBackClose` (fails before: none mentions it), plus
behavioural jsdom pins on the real sheets where mountable without the server (for example
`GoalDialog`, `BothRolesSheet`, `OpenToReferralsPrompt`): opening adds one history entry with the URL
unchanged; Back/`popstate` closes the sheet in place and the page underneath stays; repeated
open/close cycles stay bounded; an explicit close consumes its own entry so the next Back leaves the
page. Keep `RequestShareSheet`, `coverageInviteSheet`, `myCompanyInbox.*`, `openToReferrals*`,
`profile*` and `goalComposites` suites green.

**Not in scope:** no copy, layout, colour, token, route, API, server, schema, migration, switch,
environment key, dependency, price, money, login rule, identity, privacy text, legal text or
ranking-order change; no change to `useSheetBackClose.ts` or `GoalSheet.tsx`; no new hook; the
safe-area padding rule stays with `MOBILE-sheet-safe-area` (D-42000, row 42000, `todo`, which shares
`AskInviteSheet.tsx`, `CoverageInviteSheet.tsx` and `RequestShareSheet.tsx` for a different rule) and
the press/no-select rules stay with D-34000 / D-41000.

## Why 6/10, and the case against

These sheets are where a seeker acts on a waiting request (share it, invite someone, invite a
company colleague, answer the "Where do you work now?" prompt, open "Let verified employees find me",
edit their profile). The back gesture is the expected close action on a phone and today it abandons
the page with the sheet open; the shared hook exists and two sibling sheets already use it, so the
fix is one hook call per file.

**Strongest counterargument:** these are secondary overlays with a visible X and a scrim, the primary
decision surfaces (`GoalSheet`, the queue detail, both Explore drawers) are already fixed, and the
sheets unmount cleanly when the user returns. **Answer:** the owner's standard makes item 12 a pass
condition for every sheet, and a shared hook now makes the remaining six cheap to bring in.

## Status

- MOBILE-seeker-sheet-back: in progress — Buffy · 0418 — 29 Dec 2026 — branch agent/queue/mobile-seeker-sheet-back — red-first `seekerSheetBack.test.tsx` (11 failing before the hook), hook adopted in the six sheets, focused suites green; Row owns also carries `bothRolesSheet.test.tsx` whose wouter mock now mirrors real navigate so the drawer URL exists for the Back-close popstate.
