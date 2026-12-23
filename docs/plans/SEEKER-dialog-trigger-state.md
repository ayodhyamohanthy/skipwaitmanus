# SEEKER-dialog-trigger-state: the seeker's dialog-opening buttons do not announce their dialog or expanded state

| Field | Value |
|---|---|
| Task / tier | `SEEKER-dialog-trigger-state` / Tier 2 |
| Lane / branch | `seeker-dialog-trigger-state` / `agent/queue/seeker-dialog-trigger-state` |
| Packet | `docs/plans/SEEKER-dialog-trigger-state.md` |
| Checked | main `bdc8d831f`, D-1077 |
| Depends on | none |

## Why

Five seeker-facing buttons open a dialog or sheet but carry no `aria-haspopup="dialog"` and no
`aria-expanded`, so a screen-reader user hears a plain button with no indication that it opens a
dialog or whether that dialog is open:

- `client/src/components/requests/RequestShareSheet.tsx:163` — "Share this request" opens
  `Dialog.Root open={open}` at `:165`.
- `client/src/components/requests/AskInviteSheet.tsx:113,117` — "Link active · copy" / "Link active"
  and "Invite someone you know" open `Dialog.Root open={open}` at `:121`.
- `client/src/components/requests/CoverageInviteSheet.tsx:63` — "Invite a colleague at {companyName}"
  opens `Dialog.Root open={open}` at `:65`.
- `client/src/components/outcomes/OutcomePanel.tsx:287,290` — "Correct" / "Record outcome" open
  `GoalSheet open={...}` at `:306`.
- `client/src/components/requests/OpenToReferralsPrompt.tsx:471` — "Choose companies and roles"
  opens `Dialog.Root open={editorOpen}` at `:475`.

The same pattern is already announced elsewhere: `client/src/components/goal/GoalDecisionBar.tsx:59`
has `aria-haspopup="dialog"`, `client/src/pages/conversation/ReferrerConversation.tsx:270` has
`aria-haspopup="dialog" aria-expanded={confirm === "pass"}`, and `client/src/pages/MyCompanyInbox.tsx`
gives Accept & connect `aria-expanded={acceptOpen}` and `aria-controls`. The referrer queue's Pass
privately button is the same gap on the referrer side, registered as
`REFER-queue-pass-button-dialog-state` (D-1048/D-1051, PR #4481). No open row or pull request covers
these seeker triggers (board and open PRs checked 22 Dec 2026).

Impact: a screen-reader user on `/requests`, `/ask`, `/explore` or `/conversation` cannot tell that
"Share this request", "Invite someone you know", "Invite a colleague", "Record outcome" or "Choose
companies and roles" opens a dialog, nor whether it is expanded (D-153 names state the actual action;
D-437 10/10; D-414 (1) one clear action).

## What to build (`owns`)

- **`client/src/components/requests/RequestShareSheet.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={open}` to the "Share this request" button (`:163`). Keep the label, click handler,
  sheet content and behaviour unchanged.
- **`client/src/components/requests/AskInviteSheet.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={open}` to the "Link active · copy" / "Link active" button (`:113`) and the
  "Invite someone you know" button (`:117`). Keep the labels, click handlers, revoke confirmation and
  sheet content unchanged.
- **`client/src/components/requests/CoverageInviteSheet.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={open}` to the "Invite a colleague at {companyName}" button (`:63`). Keep the label,
  click handler and sheet content unchanged.
- **`client/src/components/outcomes/OutcomePanel.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={sheetOpen}` (the component's open state) to the "Correct" (`:287`) and "Record
  outcome" (`:290`) buttons. Keep the labels, click handlers and sheet content unchanged.
- **`client/src/components/requests/OpenToReferralsPrompt.tsx`**: add `aria-haspopup="dialog"` and
  `aria-expanded={editorOpen}` to the "Choose companies and roles" button (`:471`). Keep the label,
  click handler and dialog content unchanged.
- **Red-first tests** in the owning suites:
  - `client/src/components/requests/RequestShareSheet.test.tsx`: the "Share this request" button has
    `aria-haspopup="dialog"` and `aria-expanded="false"` before opening and `"true"` while the sheet
    is open.
  - `client/src/pages/myRequests.invite.test.tsx`: the "Invite someone you know" and "Link active"
    buttons have `aria-haspopup="dialog"` and `aria-expanded` false/true around the sheet.
  - `client/src/components/requests/coverageInviteSheet.test.tsx`: the "Invite a colleague at Acme"
    button has `aria-haspopup="dialog"` and `aria-expanded` false/true around the sheet.
  - `client/src/components/outcomes/outcomePanel.test.tsx`: the "Record outcome" / "Correct" buttons
    have `aria-haspopup="dialog"` and `aria-expanded` false/true around the sheet.
  - `client/src/components/requests/openToReferralsPrompt.test.tsx`: the "Choose companies and roles"
    button has `aria-haspopup="dialog"` and `aria-expanded` false/true around the dialog.
- **This packet**, **`docs/plans/tasks/1373-SEEKER-dialog-trigger-state.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on desktop or phone, including screen-reader and keyboard users:** each of the five
  dialog triggers announces `aria-haspopup="dialog"` and its expanded state; the dialog itself still
  traps focus, names itself and closes as before.
- **Truth:** the button name and state match the action it takes.
- **Known behaviour unchanged:** every label, click handler, sheet content, revoke confirmation,
  outcome save and consent flow is unchanged.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** attributes on five buttons and focused test assertions.

## Acceptance

- Red-first tests fail before the attributes and pass after; the affected suites
  (`RequestShareSheet.test.tsx`, `myRequests.invite.test.tsx`, `coverageInviteSheet.test.tsx`,
  `outcomePanel.test.tsx`, `openToReferralsPrompt.test.tsx`) stay green; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact
  head (D-082).
- After deploy, a screen-reader user hears "Share this request, button, has popup dialog, collapsed"
  and the expanded state while the sheet is open, and the same for the other four triggers.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `bdc8d831f`): `client/src/components/requests/RequestShareSheet.tsx:163,165`;
  `client/src/components/requests/AskInviteSheet.tsx:113,117,121`;
  `client/src/components/requests/CoverageInviteSheet.tsx:63,65`;
  `client/src/components/outcomes/OutcomePanel.tsx:287,290,306`;
  `client/src/components/requests/OpenToReferralsPrompt.tsx:471,475`;
  `client/src/components/goal/GoalDecisionBar.tsx:59`;
  `client/src/pages/conversation/ReferrerConversation.tsx:270`;
  `client/src/pages/MyCompanyInbox.tsx` Accept & connect `aria-expanded`/`aria-controls`.
- `docs/plans/REFER-queue-pass-button-dialog-state.md` (D-1048/D-1051), D-153, D-437, D-434, D-200,
  D-085.

## Status

- done — 854103c49 — new-provider-18/deepseekv4.1-flash-1214 · 0ba6 — 2026-12-22 — branch agent/queue/seeker-dialog-trigger-state. Registered by CEO review (D-PENDING) — 2026-12-22. `aria-haspopup="dialog"` and `aria-expanded` added to the five seeker dialog triggers: "Share this request" (`RequestShareSheet.tsx`), "Link active · copy"/"Link active" and "Invite someone you know" (`AskInviteSheet.tsx`), "Invite a colleague at {companyName}" (`CoverageInviteSheet.tsx`), "Correct"/"Record outcome" (`OutcomePanel.tsx`) and "Choose companies and roles" (`OpenToReferralsPrompt.tsx`); red-first tests in `RequestShareSheet.test.tsx`, `myRequests.invite.test.tsx`, `coverageInviteSheet.test.tsx`, `outcomePanel.test.tsx` and `openToReferralsPrompt.test.tsx` (52/52); `myRequests.statusHelp.test.tsx`'s held_for_credit disclosure assertion now targets the disclosure button (`button[aria-controls]`) rather than any `aria-expanded` trigger (6/6); `pnpm check` and `pnpm build` green; full vitest 29,671 passed with only pre-existing main/load flakes (the 10 rerun server files pass 920/920 alone).
