# REFER-pass-reason-digit-shortcut: the desktop pass-reason popover swallows digits typed in the pre-accept question and silently preselects a reason

| Field | Value |
|---|---|
| Task / tier | `REFER-pass-reason-digit-shortcut` / Tier 2 |
| Lane / branch | `refer-pass-reason-digit-shortcut` / `agent/queue/refer-pass-reason-digit-shortcut` |
| Packet | `docs/plans/REFER-pass-reason-digit-shortcut.md` |
| Checked | main `b69ed26f7`, D-1019 |
| Depends on | none |

## Why

On the referrer's deciding conversation page (`/conversation/:id`), desktop renders the pass-reason
popover `GoalPassReasons` whenever the request is the viewer's to decide and the viewport is not a
phone (`client/src/pages/conversation/ReferrerConversation.tsx:347-363`, `deciding && !phone`),
with `open={confirm === "pass"}`. The component mounts a window `keydown` listener for the digit
shortcuts (`client/src/components/goal/GoalPassReasons.tsx:29-38`):

```ts
useEffect(() => {
  const onKeyDown = (event: KeyboardEvent) => {
    const digit = Number(event.key);
    if (!Number.isInteger(digit) || digit < 1 || digit > PASS_REASON_OPTIONS.length) return;
    const option = PASS_REASON_OPTIONS[digit - 1];
    if (option) { event.preventDefault(); setPicked(option.code); }
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}, []);
```

The listener never checks `open`, the event target or modifier keys. So while the popover is
closed, pressing any digit 1–7 anywhere on the page — including inside a text field — calls
`event.preventDefault()` (the digit is not typed) and sets `picked` to that pass reason. When the
referrer later opens "Pass privately", that reason is already checked (`aria-checked="true"`),
against `shared/passReasons.ts:2` ("The code is what a referrer picks, always actively: no surface
preselects one"). Modifier combos such as Cmd/Ctrl+1–7 are intercepted the same way.

The same page renders `PreAcceptQuestionPanel` whenever `deciding`
(`ReferrerConversation.tsx:255`), and `PRE_ACCEPT_QUESTION_ENABLED = true`
(`shared/preAcceptQuestion.ts:7`). A claiming referrer gets `state: "can_ask"` from
`GET /api/company-referrals/:id/pre-accept-question` (`server/preAcceptQuestionStore.ts:270-279`)
and the panel's question composer has a `<textarea>`
(`client/src/components/requests/PreAcceptQuestionPanel.tsx:305`). A referrer who opens "Ask one
anonymous question" and types a question containing a digit (for example "Is this a 2026 start?"
or "Does the team have 3 engineers?") loses every 1–7 digit from the textarea and silently
selects the matching pass reason in the closed popover.

Phone is unaffected: it uses the `GoalSheet` pass sheet (`ReferrerConversation.tsx:313-346`),
whose radios have no digit shortcut.

Existing tests do not cover the closed or focused-input case:
`client/src/components/goal/goalComposites.test.tsx:282-288` fires key `3` on `window` with
`open: true`; `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` stubs the
pre-accept read as `{ state: "unavailable" }` and never types into the composer.

Local reproduction (throwaway vitest test, not committed): rendering a `<textarea>` beside a
closed `GoalPassReasons`, dispatching a bubbling cancelable `keydown` with `key: "3"` on the
textarea gave `event.defaultPrevented === true`, and rerendering with `open` showed
`radios[2].getAttribute("aria-checked") === "true"`.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-conversation-rules` (D-886) added the rules block and rule-named decline to this page;
`REFER-queue-decline-race-copy` (D-1013) is the queue race copy; `REFER-queue-routing-unknown`
(D-996) is the queue empty state; `CLARIFY-ui` (D-475) built the pre-accept question panel.

## What to build (`owns`)

- **`client/src/components/goal/GoalPassReasons.tsx`**: handle the digit shortcut only while
  `open` is true and the event target is not an `INPUT`, `TEXTAREA`, `SELECT` or
  `contentEditable` element, and ignore events with `metaKey`, `ctrlKey` or `altKey`; keep the
  open-popover 1–7 shortcut (checks the reason without confirming), the radio buttons, the
  Pass/Cancel buttons and every other behavior unchanged.
- **`client/src/components/goal/goalComposites.test.tsx`** (red first):
  - a closed `GoalPassReasons` ignores a digit typed in a textarea: `defaultPrevented` is false
    and, after opening, no radio is checked;
  - an open `GoalPassReasons` still checks the third reason on key `3` without confirming;
  - an open `GoalPassReasons` ignores a digit typed in an input (no `preventDefault`, no pick).
- **`client/src/pages/conversation/ReferrerConversation.rules.test.tsx`** (red first): on the
  deciding conversation page with the pre-accept question composer open (`state: "can_ask"`), a
  digit `keydown` on the question textarea is not prevented and opening "Pass privately" shows no
  reason checked.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1346-REFER-pass-reason-digit-shortcut.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** on desktop, typing digits in the pre-accept question
  textarea types them normally and never preselects a pass reason; the open pass popover keeps
  its 1–7 shortcut; phone is unchanged.
- **Truth:** the pass reason is only ever the one the referrer actively picks; the closed popover
  never records a choice.
- **Keyboard and screen reader:** the open popover's digit shortcut and radio `aria-checked`
  states stay as pinned; the pre-accept textarea accepts every character.
- **Failure stays honest:** no error path changes; the pass flow, pre-accept question and
  conversation page keep their existing loading, error and offline states.
- **No new cost or risk:** one listener guard and tests; no server or money change.

## Acceptance

- Red-first `goalComposites.test.tsx` and `ReferrerConversation.rules.test.tsx` fail before the
  change and pass after; the conversation, queue and goal composite suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main;
  required CI green on the exact head (D-082).
- After deploy, a referrer on desktop opens a deciding conversation, opens "Ask one anonymous
  question", types a question with a digit (for example "3 engineers") and the digit appears;
  opening "Pass privately" shows no reason checked until they pick one.
- No server, API shape, schema, migration, route, switch, environment key, dependency, price,
  money, login, identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `b69ed26f7`):
  `client/src/components/goal/GoalPassReasons.tsx:25-38`;
  `client/src/pages/conversation/ReferrerConversation.tsx:255,313-363`;
  `client/src/components/requests/PreAcceptQuestionPanel.tsx:305`;
  `shared/preAcceptQuestion.ts:7`;
  `shared/passReasons.ts:2`;
  `server/preAcceptQuestionStore.ts:270-279`;
  `client/src/components/goal/goalComposites.test.tsx:270-289`;
  `client/src/pages/conversation/ReferrerConversation.rules.test.tsx`.
- Local reproduction: throwaway vitest test (not committed) showed `defaultPrevented === true`
  and a preselected radio after a digit keydown on a textarea beside a closed `GoalPassReasons`.
- D-055, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-pass-reason-digit-shortcut: in progress — DeepSeek V4.1 Flash 1214 · 9535 — 2026-12-21 — branch agent/queue/refer-pass-reason-digit-shortcut — built: `client/src/components/goal/GoalPassReasons.tsx` now registers the digit shortcut only while `open` is true, ignores `metaKey`/`ctrlKey`/`altKey` and ignores events whose target is an `INPUT`, `TEXTAREA`, `SELECT` or `contentEditable` element; red-first tests: `client/src/components/goal/goalComposites.test.tsx` (closed popover ignores a digit typed in a textarea and does not `preventDefault`, no radio checked after opening; open popover ignores a digit typed in an input) and `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` (with the pre-accept question composer open, a digit keydown on the textarea is not prevented and the pass popover opens with no reason checked); focused 50 files / 527 tests pass, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full vitest 29,215 passed with 8 unrelated failures (6 pre-existing script/employer-billing failures, 2 load flakes passing alone).
