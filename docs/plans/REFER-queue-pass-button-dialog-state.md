# REFER-queue-pass-button-dialog-state: the /queue Pass privately button opens a dialog without saying so

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-pass-button-dialog-state` / Tier 2 |
| Lane / branch | `refer-queue-pass-button-dialog-state` / `agent/queue/refer-queue-pass-button-dialog-state` |
| Packet | `docs/plans/REFER-queue-pass-button-dialog-state.md` |
| Checked | main `2b5aa0659`, D-PENDING |
| Depends on | none |

## Why

On `/queue` the referrer's primary review surface, the "Pass privately" button opens the pass
sheet (`GoalSheet`, a Radix Dialog) but the button never declares that it opens a dialog or
whether that dialog is open:

- `client/src/pages/MyCompanyInbox.tsx:540` renders the button as
  `<GoalButton variant="ghost" keys={["P"]} ... aria-keyshortcuts="p" onClick={() => onPassOpen(true)}>Pass privately</GoalButton>`
  with no `aria-haspopup="dialog"` and no `aria-expanded={passOpen}`.
- `client/src/pages/MyCompanyInbox.tsx:637` renders the sheet it opens:
  `<GoalSheet open={passOpen} onOpenChange={onPassOpen} title="Pass privately" ...>`.
- The same button on the conversation page already declares both:
  `client/src/pages/conversation/ReferrerConversation.tsx:252` has
  `aria-haspopup="dialog" aria-expanded={confirm === "pass"}`.
- The queue's own "Accept & connect" button declares its step:
  `client/src/pages/MyCompanyInbox.tsx:552-553` has `aria-expanded={acceptOpen}` and
  `aria-controls={acceptOpen ? "queue-accept-step" : undefined}`.

So a screen-reader user on `/queue` (desktop or phone — the same button opens the sheet at both
widths) hears "Pass privately, button" with no indication that it opens a dialog or whether it is
expanded, while the same action on `/conversation/:id` announces both. WAI-ARIA 1.2 defines
`aria-haspopup="dialog"` and `aria-expanded` for a button that opens a dialog.

Live read, 22 Dec 2026 (main `2b5aa0659`): `GET https://skipwait.me/queue` answers `200`.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-queue-pass-sheet-radiogroup` (D-1023, PR #4461) is the pass sheet's list role;
`REFER-queue-phone-decision` (D-1027, PR #4451) is the decision dock placement;
`REFER-conversation-accept-step-focus` (PR #4447) is the conversation accept step's focus, scroll
and `aria-expanded`; `REFER-pass-reason-stale-pick` (D-1021, PR #4456) is the desktop popover's
stale pick; `REFER-pass-reason-digit-shortcut` (D-1019) is the digit shortcut.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={passOpen}` to the "Pass privately" button (`:540`), matching the conversation
  page's button (`ReferrerConversation.tsx:252`) and the queue's own Accept button
  (`:552-553`). Keep the label, `keys={["P"]}`, `aria-keyshortcuts="p"`, `disabledReason`, the
  one-tap pass sheet, the accept step and every other behaviour unchanged.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (red first): open the pass sheet
  and assert the "Pass privately" button exposes `aria-haspopup="dialog"` and
  `aria-expanded="true"` while open and `"false"` after Cancel; keep the existing pass tests
  green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1361-REFER-queue-pass-button-dialog-state.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone, including screen-reader users:** the Pass privately button
  announces that it opens a dialog and whether it is expanded, matching the conversation page.
- **Truth:** the ARIA state matches the sheet's open state (`passOpen`).
- **Known behaviour unchanged:** one-tap pass, the numbers, rule-named decline choices, keyboard
  shortcuts and every other pass path stay as pinned.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** two attributes and test assertions.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.pendingStates.test.tsx` fails on the missing
  attributes and passes after; the other queue suites stay green; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, the `/queue` Pass privately button exposes `aria-haspopup="dialog"` and
  `aria-expanded` matching the sheet.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `2b5aa0659`): `client/src/pages/MyCompanyInbox.tsx:540,552-553,637`;
  `client/src/pages/conversation/ReferrerConversation.tsx:252,315`.
- Live read 22 Dec 2026: `GET https://skipwait.me/queue` 200.
- WAI-ARIA 1.2 `aria-haspopup` and `aria-expanded` for a button that opens a dialog.
- D-437, D-153, D-434, D-200, D-085; D-1019, D-1021, D-1023, D-1027.

## Status

- REFER-queue-pass-button-dialog-state: in progress — new-provider-18/deepseekv4.1-flash-1214 · 01e9 — 2026-12-22 — branch agent/queue/refer-queue-pass-button-dialog-state.
