# REFER-conversation-accept-step-focus: the conversation page's Accept & connect opens the accept step with no focus move, scroll or aria-expanded

| Field | Value |
|---|---|
| Task / tier | `REFER-conversation-accept-step-focus` / Tier 2 |
| Lane / branch | `refer-conversation-accept-step-focus` / `agent/queue/refer-conversation-accept-step-focus` |
| Packet | `docs/plans/REFER-conversation-accept-step-focus.md` |
| Checked | main `935c38b34`, D-1037 |
| Depends on | none |

## Why

A referrer who opens a pending request on `/conversation/:requestId` (from the queue, the Inbox, a
review email or a `/referrer-home` row) decides in the one `Your next step` block:
`Accept & connect` and `Pass privately` (`client/src/pages/conversation/ReferrerConversation.tsx:249-254`).
Accepting is two steps (DESIGN.md rule 15): the button opens the accept step inline, with the vouch
choice, the official-process tick and its own `Accept` (`:265-279`).

The queue's accept step (`client/src/pages/MyCompanyInbox.tsx`) moves focus into the step, scrolls it
into view, returns focus to the opener on close and announces the open state on the opener:

- `MyCompanyInbox.tsx:489-499`: `stepRef` / `openerRef`; on open it focuses the first radio (or the
  tick) with `preventScroll` and calls `stepRef.current?.scrollIntoView?.({ block: "nearest" })`; on
  close it returns focus to the opener.
- `MyCompanyInbox.tsx:542,552-553,563`: `ref={openerRef}`, `aria-expanded={acceptOpen}`,
  `aria-controls={acceptOpen ? "queue-accept-step" : undefined}`, and the step carries
  `id="queue-accept-step" ref={stepRef} className="mt-4 scroll-mb-3"`.

The conversation page does none of it:

- `ReferrerConversation.tsx:251` renders `Accept & connect` with `onClick={() => open("accept")}`
  and no `aria-expanded` or `aria-controls`; `open` (`:138`) only sets `confirm` and resets the
  answer/tick state.
- `ReferrerConversation.tsx:265-279` renders the accept step (`role="group"
  aria-label="Accept this request"`) inline below the buttons inside `GoalNextStep`; there is no
  ref, no effect on `confirm`, no focus move and no `scrollIntoView`.
- The same inline pattern is used by `Mark as referred` (`:280`), `Extend the deadline` (`:292`)
  and `Step back` (`:302`).

So on a phone, where the buttons sit near the bottom edge of the first screen, tapping
`Accept & connect` opens the step below the fold with nothing moving into view; a keyboard or
screen-reader user stays on the opener with no announcement that the step opened, and must find the
new group by navigating. The queue's identical step already sets the pattern (D-1027's sibling
`REFER-queue-phone-decision` is about the queue dock placement, not this step).

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-queue-phone-decision` (D-1027) is the queue dock placement; `REFER-queue-pass-sheet-radiogroup`
(D-1023) is the queue pass sheet role; `REFER-conversation-back-link`, `REFER-conversation-rules`,
`REFER-conversation-evidence` and `REFER-conversation-stepup` are the conversation page's back link,
rules, evidence and step-up; `REFER-pass-reason-stale-pick` and `REFER-pass-reason-digit-shortcut`
are the pass popover. Open PRs touching `ReferrerConversation.tsx` are none.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`**: give the accept step the queue's
  behaviour — refs for the step and the opener, an effect on `confirm === "accept"` that focuses the
  step's first radio (or the tick) with `preventScroll` and calls `scrollIntoView({ block:
  "nearest" })`, returns focus to the opener when the step closes without accepting, and
  `aria-expanded` / `aria-controls` on the `Accept & connect` button pointing at the step's id
  (with `scroll-mb-3` on the step). Apply the same focus/scroll/announce pattern to the sibling
  inline steps (`Mark as referred`, `Extend the deadline`, `Step back`) so every inline step behaves
  alike. Keep the existing copy, the vouch/ethics rules, the D-019(e) privacy gate, the pass sheet
  and popover, the keyboard and focus behaviour of the rest of the page, and the route/API calls
  unchanged.
- **`client/src/pages/referralConversation.test.tsx`** (or a focused sibling): red-first checks that
  opening `Accept & connect` moves focus into the accept step and sets `aria-expanded`/`aria-controls`
  on the opener, that closing without accepting returns focus to the opener, and that the existing
  accept, pass, vouch, privacy and step-up tests stay green.
- **This packet** and **`docs/plans/tasks/1359-REFER-conversation-accept-step-focus.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, desktop and phone:** opens a pending request on `/conversation/:id`, presses
  `Accept & connect`, and the accept step is focused and in view at once; closing it returns focus
  to the button; the same for `Mark as referred`, `Extend the deadline` and `Step back`.
- **Keyboard and screen reader:** the opener announces its expanded state and the step's first
  control receives focus; Escape/Cancel closes and returns focus; no focus is trapped or lost.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the accept
  step still requires the explicit vouch answer and the official-process tick before its `Accept`
  enables; no request is sent before that.
- **Failure stays honest:** a save refusal keeps the error alert, the chosen answer and the entered
  note.
- **No new cost or risk:** focus and ARIA only; no schema, migration, route, filter, ranking-order,
  switch, key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix (focus stays on the opener; no `aria-expanded`/`aria-controls`)
  and pass after; affected conversation, queue, accept, pass and privacy suites stay green;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live
  signed-in referrer check on desktop and phone after deploy (D-547).

## Sources

- Code read 22 Dec 2026 (main `935c38b34`):
  `client/src/pages/conversation/ReferrerConversation.tsx:138-139,249-254,265-279,280,292,302`;
  `client/src/pages/MyCompanyInbox.tsx:489-499,542,552-553,563`.
- D-437, D-153, D-434, D-200, D-085, D-1027, D-1023.

## Status

- REFER-conversation-accept-step-focus: done — c157c2f10 — new-provider-18/deepseekv4.1-flash-1214 · 9fac — 2026-12-22 — branch agent/queue/refer-conversation-accept-step-focus. `ReferrerConversation.tsx` now gives the accept step the queue's behaviour (`MyCompanyInbox.tsx:489-499,542,552-553,563`): refs for the step and opener, an effect on the open step that focuses the step's first control (the unanswered vouch radio on accept, the reference field on referred) with `preventScroll` and calls `scrollIntoView({ block: "nearest" })`, returns focus to the opener when the step closes without committing, `aria-expanded`/`aria-controls` on the `Accept & connect` button pointing at `conversation-accept-step`, and the same focus/scroll/announce pattern on `Mark as referred`, `Extend the deadline` and `Step back` (`conversation-referred-step`, `conversation-extend-step`, `conversation-stepback-step`). Red-first tests in `client/src/pages/referralConversation.test.tsx` (2 new tests) failed before the fix (no `aria-expanded`, focus stayed on body) and pass after; focused 9 files / 109 tests pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Live readback after deploy remains.
