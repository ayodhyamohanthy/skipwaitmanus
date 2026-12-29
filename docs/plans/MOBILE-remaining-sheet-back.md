# MOBILE-remaining-sheet-back: the remaining phone sheets still leave the screen on Back (D-49501)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-49501.md) · `agent/queue/mobile-remaining-sheet-back` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on `/jobs` opens **Filters** on a phone and presses the phone's Back gesture expecting the filter sheet to close; today the sheet and the whole `/jobs` result list disappear and the previous page returns. The same happens on every other remaining modal sheet: an invite/share sheet, the both-roles verification sheet, feedback, cancel and suspend dialogs, and the profile dialogs. Back closes what is open; it should never throw away the screen underneath. [Mobile PWA Standard](../MOBILE-PWA-STANDARD.md) item 12.

## Evidence (30 Dec 2026; origin/main `42a627f5fd`; live web/API `34cca4dc2295a17091987afc499283e71cc8847b`)

- **Live, 393×852, signed out.** Started at `https://skipwait.me/explore?q=product+manager`; navigated to `https://skipwait.me/jobs?q=product+manager&loc=India` (`history.length` 2). Tapped **Filters**: the **Filter jobs** sheet opened (`[role="dialog"]` present, URL unchanged) while `history.length` stayed 2. Browser Back left `/jobs` entirely and returned to `https://skipwait.me/explore?q=product+manager&location=India` with the sheet and the result list gone — instead of closing the sheet on `/jobs`.
- **The rule.** `docs/MOBILE-PWA-STANDARD.md:77-81` item 12 ("Back closes what is open"): "the hardware back button and the back gesture close the open sheet, drawer, dialog or lightbox first, then step back inside the flow, and never exit mid-task or land on a blank page. Pass: every sheet has a history entry or an equivalent back handler. A sheet that only closes on its own close button fails, even when it looks right on screen."
- **D-23500 fixed two sheets only.** `MOBILE-sheet-back` (D-23500) added `client/src/components/goal/useSheetBackClose.ts` and adopted it in `client/src/components/goal/GoalSheet.tsx:10` and the phone job-detail history entry (`JobsResultsDetail.tsx:78`, `useJobsResultsNavigation`). Its decision explicitly leaves out: "Other raw Radix dialogs (`BothRolesSheet`, `AskInviteSheet`, `CoverageInviteSheet`, `RequestShareSheet`, `JobsFiltersSheet`, `GoalCancelDialog`, `GoalFeedbackModal`, `OpenToReferralsPrompt`, `GoalSuspendConfirm`, `ui/dialog`, `ui/sheet`) are not owned here." `GoalDrawer.tsx` / `AskDrawer.tsx` are owned by the Explore page entries (D-1163 root, D-19000 company page).
- **The remaining production sheets have no history entry or back handler.** `git grep -n "useSheetBackClose\|popstate\|pushState"` over these files returns nothing:
  - `client/src/pages/jobs/JobsFiltersSheet.tsx:23-38` — Radix `Dialog.Root`/`Dialog.Content`, opened from the phone branch of `JobsResultsFilters.tsx:297-309` only while `open` (public `/jobs`).
  - `client/src/components/requests/AskInviteSheet.tsx:121-186` — `Dialog.Root open={open} onOpenChange={setOpen}`.
  - `client/src/components/requests/CoverageInviteSheet.tsx:65-98` — same shape.
  - `client/src/components/requests/RequestShareSheet.tsx:165-232` — same shape.
  - `client/src/components/requests/BothRolesSheet.tsx:163-221` — modal `Dialog.Root` with email/code steps.
  - `client/src/components/requests/OpenToReferralsPrompt.tsx:476-492` — modal `Dialog.Root` editor.
  - `client/src/components/goal/GoalFeedbackModal.tsx:278-522` — `Dialog.Root` with its `handleClose` confirm-on-discard path.
  - `client/src/pages/goal/plans/GoalCancelDialog.tsx:24-52` — mounted modal `Dialog.Root open`.
  - `client/src/pages/goal/admin-people/GoalSuspendConfirm.tsx:22-39` — mounted modal `Dialog.Root open`.
  - `client/src/pages/goal/profile/profileParts.tsx:96-115` — shared `GoalDialog` phone bottom sheet (`Dialog.Root open`, `Dialog.Content` fixed bottom), the same sheet D-42000 names as a bottom sheet.
- **Why it matters.** Item 12 fails for a sheet that only closes on its own close button. On `JobsFiltersSheet` the failure is public and core: the filter sheet is opened from `/jobs` at phone width and Back drops the seeker out of the catalogue and its result list; on the signed-in invite/share and verification sheets it also loses what was typed (email/code, share message, request options); the dialogs drop the page underneath on Back.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' changed files checked): `MOBILE-sheet-back` (D-23500) names `GoalSheet` and `JobsResultsDetail` only and explicitly excludes the list above; `MOBILE-sheet-safe-area` (D-42000) owns only bottom safe-area padding; `MOBILE-press-feedback` (D-34000), `MOBILE-no-select-callout` (D-41000) and `REFER-queue-detail-back` (D-35000) are other properties/surfaces. No row, packet, decision or open pull request names Back for these remaining sheets.

## What to build (`owns`)

`client/src/components/goal/useSheetBackClose.ts` (reuse as is; extend only if a mounted-`open` caller needs it), `client/src/pages/jobs/JobsFiltersSheet.tsx`, `client/src/components/requests/AskInviteSheet.tsx`, `client/src/components/requests/CoverageInviteSheet.tsx`, `client/src/components/requests/RequestShareSheet.tsx`, `client/src/components/requests/BothRolesSheet.tsx`, `client/src/components/requests/OpenToReferralsPrompt.tsx`, `client/src/components/goal/GoalFeedbackModal.tsx`, `client/src/pages/goal/plans/GoalCancelDialog.tsx`, `client/src/pages/goal/admin-people/GoalSuspendConfirm.tsx`, `client/src/pages/goal/profile/profileParts.tsx`, a new test `client/src/components/goal/remainingSheetBack.test.tsx`, the existing touched suite files (`client/src/components/requests/coverageInviteSheet.test.tsx`, `client/src/components/requests/RequestShareSheet.test.tsx`, `client/src/components/requests/bothRolesSheet.test.tsx`, `client/src/components/requests/openToReferralsPrompt.test.tsx`, `client/src/components/goal/goalFeedbackModal.test.tsx`, `client/src/pages/jobs/jobsFiltersSheetBoundary.test.ts`), this packet and its row file.

- **Adopt `useSheetBackClose` in each remaining sheet:** call `useSheetBackClose(open, onClose)` with the sheet's existing open state and close path (`onOpenChange(false)`, `setOpen(false)`, or the component's own guarded close such as `GoalFeedbackModal`'s `handleClose` so discard/confirm semantics are preserved), and `useSheetBackClose(true, onClose)` for the always-mounted `Dialog.Root open` dialogs (`GoalCancelDialog`, `GoalSuspendConfirm`, `profileParts.GoalDialog`). Keep focus return, animations, labels, destinations and the single history entry per open sheet. Do not touch `GoalDrawer.tsx` / `AskDrawer.tsx` (Explore page entries own them, D-1163/D-19000), `GoalSheet.tsx` or `JobsResultsDetail.tsx` (D-23500).
- **Red-first tests:** a new `client/src/components/goal/remainingSheetBack.test.tsx` pins that each of the ten files adopts the hook and exercises Back-close behaviour on at least `JobsFiltersSheet` (open pushes one marked entry, `popstate` closes the sheet and keeps `/jobs`, explicit close consumes the entry, repeated cycles stay bounded) and one mounted dialog (`GoalCancelDialog` or `profileParts.GoalDialog`); existing sheet tests stay green (a component that now writes history in jsdom must clean up without leaking entries).
- **No behaviour change beyond Back:** no copy, layout, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; `mobilePwaAudit.test.ts` stays green.

## Acceptance

- Red-first tests fail before the change and pass after; focused suites (`remainingSheetBack.test.tsx`, `jobsFiltersSheetBoundary.test.ts`, `coverageInviteSheet.test.tsx`, `RequestShareSheet.test.tsx`, `bothRolesSheet.test.tsx`, `openToReferralsPrompt.test.tsx`, `goalFeedbackModal.test.tsx`, `goalComposites.test.tsx`) pass; `pnpm check`, token audit, migration lint, deploy triggers and required CI on the exact head pass (D-082).
- Live readback after release at 390: `/jobs?q=...` → Filters opens the sheet, Back closes it and stays on `/jobs` with the result list; a second Back returns to the previous page; at least one signed-in sheet (e.g. the invite/share sheet when reachable, or the profile dialog) closes on Back without losing the page.
- No change to any sheet's copy, layout, routes, API or money/login/identity/privacy/legal/ranking rules.

## Sources

- Live probe 30 Dec 2026, `https://skipwait.me` (web/API `34cca4dc2295a17091987afc499283e71cc8847b`), chat browser 393×852 signed out, `/explore?q=product+manager` → `/jobs?q=product+manager&loc=India` → Filters → Back.
- `docs/MOBILE-PWA-STANDARD.md:77-81,112-113`; `docs/decisions/D-23500.md`, `D-42000.md`, `D-35000.md`, `D-1163.md`, `D-19000.md`; `client/src/components/goal/useSheetBackClose.ts`; `client/src/pages/jobs/JobsFiltersSheet.tsx:23-38`; `client/src/pages/jobs/JobsResultsFilters.tsx:297-309`; the ten sheet files above.
- Read receipt: origin/main `42a627f5fd`; read `AGENTS.md`, `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`, `docs/MOBILE-PWA-STANDARD.md`, `docs/decisions/` D-47000, D-46000, D-45001, D-45000, D-43000, D-42000, D-41001, D-41000, D-40000, D-35000, D-34000, D-33000, D-32000, D-31000, D-30000, D-23500, D-19000, D-1163, the row register and open pull requests. Previous outcome: no build row was takeable; picker assigned `CEO REVIEW (D-085)`. Goal contribution: phone PWA standard item 12 across the remaining modal sheets, including the public `/jobs` filter sheet.


## Status

- MOBILE-remaining-sheet-back: in progress — GPT-6 Astra · 5399 — 2026-12-30 — branch agent/queue/mobile-remaining-sheet-back
