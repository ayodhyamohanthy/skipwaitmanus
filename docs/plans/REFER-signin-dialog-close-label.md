# REFER-signin-dialog-close-label: the /referrer sign-in dialog's close button is labelled "Close setup"

| Field | Value |
|---|---|
| Task / tier | `REFER-signin-dialog-close-label` / Tier 2 |
| Lane / branch | `refer-signin-dialog-close-label` / `agent/queue/refer-signin-dialog-close-label` |
| Packet | `docs/plans/REFER-signin-dialog-close-label.md` |
| Checked | main `935c38b34`, D-PENDING |
| Depends on | none |

## Why

`GoalSignInDialog` (`client/src/pages/goal/referrer/GoalReferrer.tsx`) is the `/referrer` work-email
sign-in dialog. Its close button carries the label of the other dialog on the same page:

```tsx
// sign-in dialog, :131
<button type="button" aria-label="Close setup" onClick={close} ...><X ... /></button>
...
<h2 id="goal-referrer-sign-in-title" ...>Sign in with your work email.</h2>   // :136
```

The setup dialog at `:188` correctly uses `aria-label="Close setup"`. So a screen-reader user on
`/referrer` (desktop or phone) hears "Close setup" for the sign-in dialog, which names a different
action (D-153: names state the actual action). The tests click it by that wrong name:
`client/src/pages/referrer.otp.test.tsx:146` and `client/src/pages/referrerGoal.test.tsx:83`.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-door-referrer-pages` (D-973) and `REFER-door-remaining-entries` (D-1017) are the `/refer`
door entries.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: change the sign-in dialog's close button
  `aria-label` (`:131`) from `"Close setup"` to `"Close sign in"` (or `"Close sign-in"`). Keep the
  setup dialog's `"Close setup"` (`:188`) unchanged.
- **`client/src/pages/referrer.otp.test.tsx`** and **`client/src/pages/referrerGoal.test.tsx`**:
  update the two clicks (`:146` and `:83`) to the new name; add a red-first assertion that the
  sign-in dialog's close button is not named "Close setup" and the setup dialog's stays "Close
  setup".
- **`e2e/referrer-width.e2e.ts`**: update the three sign-in dialog close-button clicks (`:81`,
  `:158`, `:169`) from `"Close setup"` to `"Close sign in"`; the test clicks the sign-in dialog's
  close button, so the rename must reach it too.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1359-REFER-signin-dialog-close-label.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone, including screen-reader users:** the sign-in dialog's close
  button says "Close sign in"; the setup dialog's stays "Close setup".
- **Truth:** the button name matches the action it takes.
- **Known behaviour unchanged:** closing the sign-in dialog still dismisses it and keeps the
  overview reachable; the setup dialog is unchanged.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** one aria-label and the unit and e2e test updates.

## Acceptance

- Red-first test fails on the old "Close setup" label for the sign-in dialog and passes after;
  the referrer sign-in and setup suites stay green; `pnpm check`, design-token audit, migration
  lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, the `/referrer` sign-in dialog's close button is named "Close sign in" and the
  setup dialog's close button stays "Close setup".
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `935c38b34`): `client/src/pages/goal/referrer/GoalReferrer.tsx:131,136,188`;
  `client/src/pages/referrer.otp.test.tsx:146`; `client/src/pages/referrerGoal.test.tsx:83`.
- D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-signin-dialog-close-label: review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/refer-signin-dialog-close-label — built ahead of the hold (D-399): `client/src/pages/goal/referrer/GoalReferrer.tsx` sign-in dialog close button `aria-label` changed from "Close setup" to "Close sign in"; the setup dialog keeps "Close setup". Red-first `client/src/pages/referrer.otp.test.tsx` and `client/src/pages/referrerGoal.test.tsx` updated to click "Close sign in" and assert the sign-in close is "Close sign in" (not "Close setup") while the setup close stays "Close setup"; `e2e/referrer-width.e2e.ts` updated to click "Close sign in" on the sign-in dialog (three clicks); 2 unit files 50/50; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 29,563 passed / 70 skipped with only the known macOS script flakes and load flakes that pass alone (59/59). Draft pull request #4539 only; never landed, row not marked done, block not cleared; required CI green on `1930785f8` (typecheck, unit shards 1-3, unit+component+route, production build, queue gate, e2e shards 1-4).
