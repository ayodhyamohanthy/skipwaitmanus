# REFER-setup-dialog-gate: the /referrer setup dialog opens for a code_required session and lets it reach Finish with no code field

| Field | Value |
|---|---|
| Task / tier | `REFER-setup-dialog-gate` / Tier 2 |
| Lane / branch | `refer-setup-dialog-gate` / `agent/queue/refer-setup-dialog-gate` |
| Packet | `docs/plans/REFER-setup-dialog-gate.md` |
| Checked | main `d9d5eb90d`, D-969 |
| Depends on | none |

## Why

`/referrer` is a gated referrer surface: `useReferrerAccess` decides what the page renders
(`client/src/pages/goal/referrer/GoalReferrer.tsx:432-440`) — `checking` skeleton, `error` a retryable
`GoalErrorState`, `unverified` the `/verify` card, `code_required` the in-session
`GoalWorkEmailStepUp` (D-057, D-245), only `verified` the workspace. The "Set up as a referrer"
dialog is not gated:

- `client/src/pages/goal/referrer/GoalReferrer.tsx:450` opens `GoalSetupDialog` for every signed-in
  account (`if (isSignedIn) setSetupStep(0)`), and `:460` renders it regardless of the page's
  verdict. `:347` also opens the dialog at step 1 for a signed-in `?setup=work-email` link.
- `GoalSetupDialog` (`:141-223`) calls `fetchCapacitySettings` (`:145`), which reads
  `/api/company-referrals/access` and judges `isVerifiedReferrer`
  (`client/src/components/referrer/capacitySettingsData.ts:46-56`; `shared/referrerAccess.ts:69`)
  — that predicate ignores `codeRequired` — and GET `/api/referrer-preferences` is not
  session-gated (`server/profileRoutes.ts:112-120`). So step 1 shows "Verified · <company>" and
  "Work email confirmed for <domain>" (`GoalReferrer.tsx:197-198`) and step 2 renders the capacity
  form.
- Finish (`:174`) calls `saveReferrerPreferences` (`:152`) → PUT `/api/referrer-preferences`, which
  `server/referrerSessionGate.ts:123,285-292` refuses with `403 workEmailCodeRequiredBody()`
  (`shared/referrerStepUp.ts:25-26`). The dialog shows only the alert sentence (`:218`) with no code
  field and no `GoalWorkEmailStepUp`.
- `client/src/pages/referrerGoal.test.tsx` tests the verified dialog and the signed-in unverified
  `/verify` path (`:139-152`); it has no `code_required` test.

What a referrer hits today: a personal-login referrer, or a stale work-email password/passkey
session (D-057, D-494, D-408), opens `/referrer` (or follows a `/referrer?setup=work-email` link),
clicks "Set up as a referrer" or Continue, sees "Verified · <company>", chooses a lane and presses
Finish — and reads "Confirm your work email with a code to continue." with no way to enter the
code in the dialog. The page behind the modal shows the step-up, but the open dialog covers it.

No open row or pull request covers it: `REFER-setup-gate` (D-936, landed PR #4125) gates
`/referrer-setup`; `REFER-setup-dialog-capacity` (D-945, landed) is the dialog's capacity control;
`REFER-settings-gate` (D-950, landed PR #4124) is Settings Notifications; `REFER-wall-link-gate`
(D-935), `REFER-find-candidates-gate` (D-933), `DRIVE-referrer-gate` (D-936) are other surfaces.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**:
  - In `GoalSetupDialog`, read `useReferrerAccess()` (the same query key as the page, so no extra
    request) and gate the dialog body before the steps:
    - `checking` → a loading status with `GoalSkeletonRows` (no settings fetch);
    - `error` → a retryable `GoalErrorState` calling `access.retry` (no settings fetch);
    - `code_required` → `<GoalWorkEmailStepUp access={access.access} />` (no settings fetch; after
      the code confirms, the existing `referrerAccessKey` invalidation re-reads the verdict and the
      dialog's steps open in place);
    - `unverified` → keep the existing dialog flow (step 0/1 with the "Verify with a one-time
      code" link to `/verify`, pinned by `referrerGoal.test.tsx:139-152`);
    - `verified` → the existing steps, capacity control, Finish save and copy.
  - Enable the `fetchCapacitySettings` query only when the dialog renders the steps (`unverified`
    or `verified`), so `checking`, `error` and `code_required` never fetch
    `/api/referrer-preferences` or `/api/company-referrals/access` through the dialog.
  - Keep the header button, the `?setup=work-email` initial step, the focus trap, Escape and close
    behavior, the capacity control, the Finish save and every existing sentence unchanged.
- **`client/src/pages/referrerGoal.test.tsx`** (red first): add tests that a `code_required`
  session clicking "Set up as a referrer" (and opening `/referrer?setup=work-email`) sees the
  in-session `GoalWorkEmailStepUp` ("Confirm you still work at … with a code to your work email."),
  no "Your private profile." / "Choose your lane." step and no PUT or settings fetch; `error`
  shows a retryable access error and `checking` a loading state in the dialog; the existing
  verified dialog and unverified `/verify` tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1297-REFER-setup-dialog-gate.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The server session gate stays as it is.

## 10/10 precheck (D-437)

- **Any signed-in referrer on desktop or phone:** a `code_required` session gets the in-place step-up
  in every entry path to the dialog; an unverified account keeps the `/verify` guidance; a verified
  referrer sees the setup steps unchanged.
- **Truth:** the dialog no longer calls a session "Verified" when the server needs the code, and no
  Finish button can only fail with the step-up sentence.
- **Keyboard and screen reader:** the gate uses the existing goal primitives and the step-up's own
  labels; the dialog's focus trap and Escape behavior stay unchanged.
- **Failure stays honest:** the access error is retryable inside the dialog; the dialog's save
  errors stay.
- **No new cost or risk:** one client gate; no settings fetch for refused or unknown sessions.

## Acceptance

- Red-first `client/src/pages/referrerGoal.test.tsx`; affected referrer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green
  on the exact head (D-082).
- After deploy, a `code_required` session on `/referrer` (and `/referrer?setup=work-email`) sees the
  step-up in the setup dialog at 1280 and 390, a verified referrer sees the setup steps, and an
  unverified signed-in account keeps the `/verify` link.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `d9d5eb90d`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:141-223,347,432-460`;
  `client/src/components/referrer/capacitySettingsData.ts:46-56,75-81`;
  `client/src/pages/referrerGoal.test.tsx:139-152`; `server/profileRoutes.ts:112-120`;
  `server/referrerSessionGate.ts:123,285-292`; `shared/referrerAccess.ts:69`;
  `shared/referrerStepUp.ts:25-26`.
- D-057, D-245, D-936, D-945, D-950, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-setup-dialog-gate: in progress — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch agent/queue/refer-setup-dialog-gate. `GoalSetupDialog` gates on the page's `useReferrerAccess` verdict (`checking` `GoalSkeletonRows`, `error` retryable `GoalErrorState` with `access.retry`, `code_required` `GoalWorkEmailStepUp`, `unverified`/`verified` keep the existing steps; `fetchCapacitySettings` enabled only for `unverified`/`verified`); red-first `referrerGoal.test.tsx` 4 failed then 27 pass; affected referrer suites 123 pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green on main `9110c138a`; full vitest 28,432 passed with the 3 known macOS temp-path script failures and 2 load flakes that pass alone; PR #4187 opened.
