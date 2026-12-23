# REFER-dialog-background-inert: the /referrer sign-in and setup dialogs leave the page behind them in the accessibility tree

| Field | Value |
|---|---|
| Task / tier | `REFER-dialog-background-inert` / Tier 2 |
| Lane / branch | `refer-dialog-background-inert` / `agent/queue/refer-dialog-background-inert` |
| Packet | `docs/plans/REFER-dialog-background-inert.md` |
| Checked | main `f5e096b73`, D-1094 |
| Depends on | none |

## Why

`/referrer` renders two custom modals: `GoalSignInDialog` (`client/src/pages/goal/referrer/GoalReferrer.tsx:111-142`)
and `GoalSetupDialog` (`:145-256`). Each is a fixed overlay `<div className="fixed inset-0 z-50 ...">`
plus a `<section role="dialog" aria-modal="true">` with a Tab trap (`trapTab`, `:100-109`) and Escape
close. The background `<main>` (`:477`) and its header, the "Set up as a referrer" button (`:484`), the
workspace nav (`:487`), the "Your private impact" link (`:488`) and the workspace (`:490`) are not
`inert` or `aria-hidden` while either dialog is open, and on close (`:493-494`) focus is not returned to
the opener.

The sign-in dialog auto-opens on load for a signed-out visitor (`:374`), so this is the first surface a
signed-out referrer meets. A screen-reader user can still navigate to the background "Set up as a
referrer" button, the workspace nav links and the "Your private impact" link while the dialog is open; a
keyboard user who closes the dialog loses focus to the body instead of the opener. `aria-modal="true"`
is a hint, not a substitute for making the background inert (WAI-ARIA APG dialog pattern).

The repo's Radix-based `GoalDrawer` (`client/src/components/goal/GoalDrawer.tsx:54`) and `GoalSheet`
(`client/src/components/goal/GoalSheet.tsx:8`) use `Dialog.Root modal`, which marks the outside content
`aria-hidden`; the two custom dialogs do not.

Code read 22 Dec 2026 (main `f5e096b73`): `client/src/pages/goal/referrer/GoalReferrer.tsx:100-109`
(`trapTab`), `:111-142` (`GoalSignInDialog`), `:145-256` (`GoalSetupDialog`), `:374` (auto-open),
`:477-495` (the background and the two dialog mounts); `client/src/components/goal/GoalDrawer.tsx:54`;
`client/src/components/goal/GoalSheet.tsx:8`.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-signin-dialog-close-label` (D-1053, PR #4539) is the close button's aria-label;
`REFER-signin-dialog-phone-action` (D-1078) is the phone fold of Send my code;
`REFER-signin-touch-targets` (D-1084, PR #4594) is the 44x44 phone target rule;
`REFER-queue-pass-button-dialog-state` (D-1046, PR #4481) is the /queue Pass privately button's
aria-haspopup; `REFER-queue-pass-sheet-radiogroup` (D-1023, PR #4461) is the pass sheet's role.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: while `signInOpen` or `setupStep !== null`, make
  the background content inert (`inert` or `aria-hidden="true"` on the background wrapper, with the
  dialog outside that region so it stays reachable); on close, return focus to the opener — the "Set up
  as a referrer" button ref, or the page heading when the sign-in dialog auto-opened on load. Keep the
  dialog copy, the Tab trap, Escape close, the sign-in and setup flows and every other state unchanged.
- **`client/src/pages/referrerGoal.test.tsx`** and **`client/src/pages/referrer.otp.test.tsx`**
  (red first): assert the background is inert while the sign-in or setup dialog is open, the dialog is
  not inert, and closing the dialog returns focus to the opener (or the heading for the auto-opened
  dialog); keep the existing dialog tests green.
- **This packet**, **`docs/plans/tasks/1377-REFER-dialog-background-inert.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **A screen-reader or keyboard user on `/referrer`** with the sign-in or setup dialog open reaches only
  the dialog's own controls; closing it returns focus to the opener (or the heading when it auto-opened);
  the dialog's copy, Tab trap, Escape close and flows are unchanged.
- **Any entry path and audience:** `/referrer` signed out (auto-opened dialog), `/referrer?company=...`,
  `/referrer?setup=work-email`, `/referrer?request=:id`, the "Set up as a referrer" button, desktop and
  phone (1280, 390, 320); loading, error, offline and empty states still work.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; no personal data.
- **No new cost or risk:** inertness and focus restoration only; no schema, migration, route, filter,
  ranking-order, switch, key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix and pass after; affected referrer suites stay green; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on
  the exact head (D-082).
- Live check on desktop and phone after deploy: with the `/referrer` sign-in dialog open the background
  is inert, and closing it returns focus to the opener (D-547).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Code read 22 Dec 2026 (main `f5e096b73`): `client/src/pages/goal/referrer/GoalReferrer.tsx:100-109,111-142,145-256,374,477-495`;
  `client/src/components/goal/GoalDrawer.tsx:54`; `client/src/components/goal/GoalSheet.tsx:8`.
- D-437, D-153, D-434, D-200, D-085; `docs/design/DEVICE_PRINCIPLES.md`.

## Status

- REFER-dialog-background-inert: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/refer-dialog-background-inert.
