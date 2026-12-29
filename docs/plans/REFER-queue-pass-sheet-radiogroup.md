# REFER-queue-pass-sheet-radiogroup: the /queue pass sheet declares role="radiogroup" over plain buttons

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-pass-sheet-radiogroup` / Tier 2 |
| Lane / branch | `refer-queue-pass-sheet-radiogroup` / `agent/queue/refer-queue-pass-sheet-radiogroup` |
| Packet | `docs/plans/REFER-queue-pass-sheet-radiogroup.md` |
| Checked | main `3c6e67f4b`, D-1023 |
| Depends on | none |

## Why

The `/queue` pass sheet (`MyCompanyInbox.tsx`) lists the seven pass reasons inside a
`role="radiogroup"` whose children are plain buttons:

```tsx
<ul className="mt-3 space-y-1" role="radiogroup" aria-label="Pass reason">   // :617
  {PASS_REASON_OPTIONS.map((option, optionIndex) => (
    <li key={option.code}>
      <button type="button" disabled={working} onClick={() => onPass(option.code)} ...> // :620
        <span ...>{option.label}</span>
        <GoalNum ...>{optionIndex + 1}</GoalNum>
      </button>
    </li>
  ))}
</ul>
```

The buttons have no `role="radio"` and no `aria-checked`. WAI-ARIA 1.2 requires a
`role="radiogroup"` to own elements with `role="radio"` (axe rule `aria-required-children`), so a
screen-reader user on `/queue` (desktop or phone — the sheet is rendered for both) hears a radio
group whose items are plain buttons with no selected state. The conversation phone sheet on the
same pass flow does it correctly: `ReferrerConversation.tsx:316-330` uses `role="radio"` and
`aria-checked` on each reason with a Pass confirm button.

The queue sheet is one-tap: each reason button calls `onPass(option.code)` immediately (`:620`).
So the honest fix is a plain list/group of buttons with an accessible label (for example
`role="group"` with `aria-label="Pass reason"`, or a plain `<ul>` with the label), not a fake
radio group. The existing e2e journey `e2e/queue-attestation.e2e.ts:34` opens the pass sheet and
queries `getByRole("radiogroup", { name: "Pass reason" })`; update that locator to the labelled
group so required e2e journeys stay green (the prior head failed there).

Live read, 21 Dec 2026 (web `3c6e67f4b`): `GET https://skipwait.me/queue` answers `200`.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-pass-reason-digit-shortcut` (D-1019) and `REFER-pass-reason-stale-pick` (D-1021) are the
desktop `GoalPassReasons` popover on the conversation page.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`**: replace the invalid `role="radiogroup"` on the
  pass-reason list (`:617`) with a valid group/list role (for example `role="group"` with
  `aria-label="Pass reason"`, or a plain `<ul>` with the label) so the one-tap buttons are
  announced as buttons, not as radios with no checked state. Keep the one-tap pass behaviour, the
  numbers, the rule-named decline choices and every other behaviour unchanged.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (red first): open the pass sheet
  and assert it exposes a labelled group/list of buttons and no `radiogroup`; keep the existing
  pass tests green.
- **`e2e/queue-attestation.e2e.ts`**: the existing journey's pass-reason locator (`:34`) queries
  the old `radiogroup` role; update it to the labelled group so required e2e journeys stay green.
  No assertion is weakened or removed.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1354-REFER-queue-pass-sheet-radiogroup.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone, including screen-reader users:** the pass sheet announces a
  labelled group/list of buttons, not a radio group with no radios.
- **Truth:** the ARIA role matches the one-tap behaviour (each button passes immediately).
- **Known behaviour unchanged:** one-tap pass, the numbers, rule-named decline choices and every
  other pass path stay as pinned.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** one role attribute and test assertions.

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.pendingStates.test.tsx` fails on the old
  `radiogroup` and passes after; the other queue suites stay green; `pnpm check`, design-token
  audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, the `/queue` pass sheet exposes a labelled group/list of buttons and no
  `radiogroup`.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live read 21 Dec 2026 (web `3c6e67f4b`): `GET https://skipwait.me/queue` 200.
- Code read 21 Dec 2026 (main `3c6e67f4b`): `client/src/pages/MyCompanyInbox.tsx:617-627`;
  `client/src/pages/conversation/ReferrerConversation.tsx:316-330`.
- WAI-ARIA 1.2 `radiogroup` required owned elements (`role="radio"`); axe `aria-required-children`.
- D-437, D-153, D-434, D-200, D-085; D-1019, D-1021.

## Status

- REFER-queue-pass-sheet-radiogroup: todo — registered by CEO review (D-1023) — 2026-12-21.
- Reopened 22 Dec 2026 (CEO review, D-1040): resync PR #4422 (`eb78e99ee`) marked the row
  `done` after its landed report named PR #4373 (`d5f61f383`), the docs-only D-1023 registration
  PR; the fix is not on main (`client/src/pages/MyCompanyInbox.tsx:640` still renders
  `<ul role="radiogroup" aria-label="Pass reason">` over plain `<button>` children), the task row
  JSON and this packet still say `todo`, and no build PR exists. The row is back to `todo` for the
  build; the standing blocked report `afe94fa50` is cleared by the D-1023 evidence.
- REFER-queue-pass-sheet-radiogroup: in progress — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/refer-queue-pass-sheet-radiogroup.
- REFER-queue-pass-sheet-radiogroup: in progress — takeover by DeepSeek V4.1 Flash · a41f — 2026-12-22 — branch agent/queue/refer-queue-pass-sheet-radiogroup; prior head f30bfa16b failed the e2e journey on the stale `radiogroup` locator at `e2e/queue-attestation.e2e.ts:34`.
- REFER-queue-pass-sheet-radiogroup: in progress — takeover by DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/refer-queue-pass-sheet-radiogroup; merged latest origin/main to clear the shared-file drift on the queue gate and re-ran the gate.
