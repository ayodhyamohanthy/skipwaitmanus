# REFER-pass-reason-stale-pick: the desktop pass-reason popover keeps the old pick after Cancel and reopen

| Field | Value |
|---|---|
| Task / tier | `REFER-pass-reason-stale-pick` / Tier 2 |
| Lane / branch | `refer-pass-reason-stale-pick` / `agent/queue/refer-pass-reason-stale-pick` |
| Packet | `docs/plans/REFER-pass-reason-stale-pick.md` |
| Checked | main `9375907fa`, D-1021 |
| Depends on | none |

## Why

`GoalPassReasons` (`client/src/components/goal/GoalPassReasons.tsx`) is the desktop pass-reason
popover on the referrer's deciding conversation page. Its own contract says "none preselected,
Pass stays aria-disabled until a pick" (`:2`), but `picked` is component state (`:27`) with no
reset when `open` changes:

```ts
const [picked, setPicked] = useState<PassReasonCode | null>(null); // :27
...
onClick={() => setPicked(option.code)} // :61
...
<GoalButton ... disabledReason={picked === null ? "Pick a reason first" : undefined} onClick={() => { if (picked) onConfirm(picked); }}> // :73
```

`ReferrerConversation` keeps the component mounted while the referrer is deciding and only
changes the `open` prop (`ReferrerConversation.tsx:348-362`):

```tsx
<GoalPassReasons
  open={confirm === "pass"}
  onOpenChange={next => { if (!next) close(); }}
  ...
```

and `close()` (`:138`) only clears `confirm` and `actionError`. So a referrer who opens **Pass
privately**, checks a reason, presses **Cancel**, then reopens **Pass privately** sees the old
reason still checked and the **Pass** button enabled without a fresh pick. A stale reason can be
sent by pressing Pass again.

Reproduced in a throwaway jsdom test on 21 Dec 2026 (main `9375907fa`, not committed): render
`GoalPassReasons` with `open`, click radio 3, rerender with `open={false}`, rerender with `open` —
the third radio is still `aria-checked="true"` and the Pass button has `aria-disabled=null`
(`STALE_PICK_INDEX 2 PASS_DISABLED null`).

The phone path is fine: `ReferrerConversation`'s `open()` resets `pick` (`:137 setPick(null)`),
and the phone `GoalSheet` renders only while `confirm === "pass"`. Only the desktop popover is
affected. `goalComposites.test.tsx:270-289` only pins the initial open state, and
`REFER-pass-reason-digit-shortcut` (D-1019) is the separate window digit listener while closed.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/components/goal/GoalPassReasons.tsx`**: reset `picked` to `null` whenever the
  popover closes or reopens (for example an effect on `open` that clears it when `open` is false,
  or resetting in the `onOpenChange` path) so a reopened pass popover starts with no reason
  checked and Pass aria-disabled until a fresh pick. Keep the digit shortcut, the rule-named
  decline choices and every other behaviour unchanged.
- **`client/src/components/goal/goalComposites.test.tsx`** (red first): add a case that opens the
  popover, picks a reason, closes it, reopens it, and asserts no radio is checked and Pass is
  aria-disabled again. Keep the existing initial-state and digit-key tests green.
- **`client/src/pages/conversation/ReferrerConversation.rules.test.tsx`** (optional, if clearer):
  a conversation-level case that Cancel then reopen starts with no pick.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1352-REFER-pass-reason-stale-pick.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop:** a reopened pass popover starts clean, with no reason preselected
  and Pass disabled until a fresh pick; the phone sheet already does this.
- **Truth:** the popover matches its own "none preselected" contract and never sends a reason the
  referrer did not pick in this opening.
- **Known behaviour unchanged:** the digit shortcut, rule-named decline choices, the phone sheet
  and every other pass path stay as pinned.
- **Failure stays honest:** no new error path; the Pass button is disabled until a pick.
- **No new cost or risk:** one state reset and test assertions.

## Acceptance

- Red-first `client/src/components/goal/goalComposites.test.tsx` fails on the stale pick and
  passes after; the conversation pass tests stay green; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After deploy, a referrer on desktop who opens Pass privately, picks a reason, cancels and
  reopens sees no reason checked and Pass disabled until a fresh pick.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `9375907fa`): `client/src/components/goal/GoalPassReasons.tsx:2,27,36,61,73`;
  `client/src/pages/conversation/ReferrerConversation.tsx:137-138,314,348-362`;
  `client/src/components/goal/goalComposites.test.tsx:270-289`.
- Throwaway jsdom reproduction (not committed): open → pick radio 3 → close → reopen leaves radio
  index 2 `aria-checked="true"` and Pass `aria-disabled=null`.
- D-153, D-437, D-434, D-200, D-085; D-1019 (`REFER-pass-reason-digit-shortcut`).

## Status

- REFER-pass-reason-stale-pick: todo — registered by CEO review (D-1021) — 2026-12-21.
- Reopened 22 Dec 2026 (CEO review, D-PENDING): resync PR #4420 (`14b4d55f9`) marked the row
  `done` after its landed report named PR #4369 (`f53f70e31`), the docs-only D-1021 registration
  PR; the fix is not on main (`client/src/components/goal/GoalPassReasons.tsx:27` still holds
  `picked` in component state with no reset when `open` changes, so Cancel and reopen keeps the old
  reason checked and Pass enabled), the task row JSON and this packet still say `todo`, and no
  build branch or PR exists. The row is back to `todo` for the build.
- REFER-pass-reason-stale-pick: done — 460cc8363 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · dab6 — 2026-12-22 — branch agent/queue/refer-pass-reason-stale-pick. `client/src/components/goal/GoalPassReasons.tsx` now clears `picked` in an effect on `open` (`useEffect(() => { setPicked(null); }, [open])`) so every opening starts clean: a desktop pass popover reopened after Cancel has no reason checked and Pass aria-disabled until a fresh pick; the digit shortcut, rule-named decline choices, phone sheet and every other pass path are unchanged. Red-first tests: new cases in `client/src/components/goal/goalComposites.test.tsx` (open → pick → close → reopen leaves no radio checked and Pass aria-disabled) and `client/src/pages/conversation/ReferrerConversation.rules.test.tsx` (real desktop popover Cancel then reopen) failed 2 / 42 before the fix and pass 44/44 after; all 13 `client/src/pages/conversation/` suites 95/95 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass. Required CI on the exact head is the landing gate; live check after deploy.
