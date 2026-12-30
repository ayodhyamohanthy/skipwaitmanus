# MOBILE-custom-dialog-back: the remaining custom overlay dialogs add no history entry and no Back handler

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-217530.md) · `agent/queue/mobile-custom-dialog-back` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on a phone taps "Set up as a referrer" on `/referrer` (or lands on `?setup=work-email`) and swipes back expecting the dialog to close; instead the page leaves and the setup dialog goes with it. The same Back gap is still open on the employer Sponsor sheet and the two admin payment-review confirm dialogs.

## Evidence (30 Dec 2026, origin/main `2a10185ad6`; live web `75ea3e8b87`; live API `47b35c146b`; code read and a temporary vitest probe)

- **The rule.** `docs/MOBILE-PWA-STANDARD.md:40` item 6: "The hardware back gesture closes the open sheet, drawer, dialog or lightbox first; from a screen it goes one step back inside the flow; it never jumps out of the app mid-task and never traps." `docs/MOBILE-PWA-STANDARD.md:77-80` item 12: "Pass: every sheet has a history entry or an equivalent back handler. A sheet that only closes on its own close button fails, even when it looks right on screen."
- **The shared hook.** `client/src/components/goal/useSheetBackClose.ts:21` `useSheetBackClose(open, onClose)` pushes one marked history entry (`goalSheetBack` token, same URL) while `open` is true, closes through `onClose` when `popstate` moves off that entry, and consumes only the entry it pushed on an explicit close. It backs `GoalSheet` and the `/jobs` detail sheet (D-23500), the ten Radix sheets/dialogs adopted by D-49501 (`39f0b56983`), and the seeker subset registered by D-50000.
- **The remaining custom overlay dialogs (5 dialogs in 4 files, none mentions the hook or Back):**
  - `client/src/pages/goal/referrer/GoalReferrer.tsx:158-274` `GoalSetupDialog`: overlay `:199` `fixed inset-0 z-50 grid place-items-center bg-g-scrim p-5`, `role="dialog" aria-modal="true"` `:200`; opened by the signed-in "Set up as a referrer" button `:614` (`setSetupStep(0)`) and auto-opened at step 1 by `?setup=work-email` `:420`; closes through `onClose` (`:199`, `:201`) and Escape (`:187`).
  - `client/src/pages/goal/employer/GoalEmployerOpportunities.tsx:176-177` Sponsor dialog: `fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 gdesk:items-center` (a bottom sheet on a phone), `role="dialog" aria-modal="true"`; closed by `setSponsorFor(null)` (`:184`).
  - `client/src/pages/goal/admin-money/GoalAdminPayments.tsx:168-179` "Confirm credit revocation": `fixed inset-0 z-50 grid place-items-center`, `role="dialog" aria-modal="true"`; closed by `setRefundTarget(null)` (`:174`).
  - `client/src/pages/goal/admin-money/GoalPaymentReviewRow.tsx:81-93` "Take back unused credits?" and `:96-106` "Keep the credits and close?": each `fixed inset-0 z-50 grid place-items-center`, `role="dialog" aria-modal="true"`; closed by `setConfirm(null)` (`:89`, `:101`); `setConfirm` also calls `onConfirmingChange(next !== null)` (`:47`).
- **Probe (origin/main `2a10185ad6`, Node 22.21.1, vitest 4.1.12; temporary jsdom test on the real `GoalReferrer`, removed after the run).** Signed in with verified access at `/referrer` with a prior history entry, clicking "Set up as a referrer": `PROBE_RESULT {"before":2,"afterOpen":2,"stillOpenAfterPopstate":true,"path":"/referrer","dialogOpen":true}` — the dialog adds no history entry and a `popstate` leaves it open.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and open PR changed files checked): D-23500/D-49501/D-50000 own only their listed files; `REFER-dialog-background-inert` (D-1094) owns inert/focus only; `REFER-setup-dialog-gate`, `REFER-setup-dialog-capacity`, `REFER-setup-dialog-settings-error` are other properties; open PR #4173 touches `GoalReferrer.tsx` for D-973 persona fixes only; `accountPanels.tsx:89` is an inline `aria-modal="false"` alertdialog, `CookieConsent.tsx` is a non-blocking consent banner, and `JobsResultsDetail` has its own `?job=` entry.

## What to build (`owns`)

`client/src/pages/goal/referrer/GoalReferrer.tsx`, `client/src/pages/goal/employer/GoalEmployerOpportunities.tsx`, `client/src/pages/goal/admin-money/GoalAdminPayments.tsx`, `client/src/pages/goal/admin-money/GoalPaymentReviewRow.tsx`, new `client/src/components/goal/customDialogBack.test.tsx`, this packet and its row file.

- **`GoalReferrer.tsx`** — call `useSheetBackClose(true, onClose)` inside `GoalSetupDialog` (mounted only while `setupDialogOpen`; `onClose` is `() => setSetupStep(null)`), so opening the setup dialog owns one marked history entry and Back closes it in place with `/referrer` staying.
- **`GoalEmployerOpportunities.tsx`** — call `useSheetBackClose(sponsorFor !== null, () => setSponsorFor(null))` at the top of the component (after the state hooks, before the single return).
- **`GoalAdminPayments.tsx`** — call `useSheetBackClose(refundTarget !== null, () => setRefundTarget(null))` at the top of the component, before the `if (!isSignedIn)` early return.
- **`GoalPaymentReviewRow.tsx`** — call `useSheetBackClose(confirming !== null, () => setConfirm(null))` at the top of the component, so Back closes either confirm dialog through `setConfirm(null)` and keeps the page's `rowDialogOpen` / `onConfirmingChange(false)` in step.
- **Red-first tests in `client/src/components/goal/customDialogBack.test.tsx`:**
  - source pins that all four files import and call `useSheetBackClose` (fails on origin/main `2a10185ad6`, where none mentions it);
  - behavioural jsdom pins on the real `GoalReferrer` setup dialog (signed in, verified access, fetch stubbed for `/access`, `/referrer-preferences` and the empty inbox): opening adds one history entry with the URL unchanged; `popstate`/Back closes the dialog in place and `/referrer` stays; explicit Close consumes only its entry;
  - a mounted `GoalPaymentReviewRow` "Take back unused credits?" confirm closes through `setConfirm(null)` on `popstate` and calls `onConfirmingChange(false)`.
- **Not in scope:** no copy, layout, colour, token, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change; no change to `useSheetBackClose.ts` or `GoalSheet.tsx`; no new hook; no change to any dialog's existing close/confirm semantics.

## 10/10 precheck (D-437)

- **Truth (D-153):** no sentence changes; Back closes the open dialog the way the rest of the app already does.
- **Any phone / accessibility:** phone Back closes the dialog in place instead of leaving the screen; the dialogs' existing roles, labels, focus and Escape handling stay unchanged.
- **Empty, error, offline:** no new fetch or state; an explicit Close, Escape and scrim still consume the entry in place and repeated cycles stay bounded by the hook.

## Acceptance

- Red-first `client/src/components/goal/customDialogBack.test.tsx` fails on origin/main `2a10185ad6` and passes after; the tapped files' existing suites (`referrerGoal.test.tsx`, `referrer.otp.test.tsx`, employer/admin money tests) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest and `pnpm build` pass; required CI on the exact head is green (D-082). No deploy or live readback is owed for a client-only change beyond the normal deploy.
- No change to any route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy or legal text.

## Sources

- Code at origin/main `2a10185ad6`: `client/src/pages/goal/referrer/GoalReferrer.tsx:158-274,199-201,420,614`; `client/src/pages/goal/employer/GoalEmployerOpportunities.tsx:176-184`; `client/src/pages/goal/admin-money/GoalAdminPayments.tsx:168-179`; `client/src/pages/goal/admin-money/GoalPaymentReviewRow.tsx:47,81-106`; `client/src/components/goal/useSheetBackClose.ts:21`; `docs/MOBILE-PWA-STANDARD.md:40,77-80`.
- Prior sweeps: D-23500 (`MOBILE-sheet-back`, row 23500), D-49501 (`MOBILE-remaining-sheet-back`, row 49501, commit `39f0b56983`), D-50000 (`MOBILE-seeker-sheet-back`, row 50000).
- Live readback 30 Dec 2026: `https://skipwait.me/` meta `git-commit` `75ea3e8b8788567f8403bae4b958ccea388c4e39`; `GET /api/health` `200` `commitSha` `47b35c146b6ee8bc4aa3826d7c1bb50a2096684f`.
- D-23500, D-49501, D-50000, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- MOBILE-custom-dialog-back: done — ef5690090b — DeepSeek V4.1 Flash · bb75 — 2026-12-30 — branch agent/queue/mobile-custom-dialog-back — useSheetBackClose adopted in GoalSetupDialog, the employer Sponsor sheet, the admin credit-revocation confirm and both payment-review confirm dialogs; red-first customDialogBack.test.tsx (4 failed on main's source, 4 pass after); focused suites 449/449 pass; `pnpm check`, design-token-audit, migration lint, deploy triggers and `pnpm build` pass; exact-head CI and the live Back readback remain.
