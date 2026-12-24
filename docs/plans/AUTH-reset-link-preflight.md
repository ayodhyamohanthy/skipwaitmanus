# AUTH-reset-link-preflight: `/reset-password` preflights the retired verify route, so every valid reset link reads expired

| Field | Value |
|---|---|
| Task / tier | `AUTH-reset-link-preflight` / Tier 1 |
| Lane / branch | `auth-reset-link-preflight` / `agent/queue/auth-reset-link-preflight` |
| Depends on | none |
| Tracked issue | #3458 (open) |
| Checked | main `c1745c11895e8a6738364bd58b1e900bf3c4b45d`, live web `d09f386ee767e22e54c27a8dd3add85b7cb66fb5`, live API `30c19f00ca9a77922d5f6efb9d1709a67519c6bc`, D-643 |

## Why

A password reset is a login basic (D-019: logins must work at all times) and the only way a person
who forgot their password gets back into their account (D-049, D-494). On current `main` the
reset page still calls a route that no longer exists:

- `client/src/pages/goal/sign-in/GoalResetPassword.tsx:71` fetches
  `GET /api/auth/password/reset/verify?token=…` inside `checkLink` and sets `linkState` to
  `"invalid"` on any non-OK answer. That route is retired: the live API answers
  `404 {"error":"Not found"}` (verified 19 Dec 2026 at
  `https://skipwait.me/api/auth/password/reset/verify?token=abc`).
- The page then renders "This link has expired or was already used"
  (`GoalResetPassword.tsx:136`) before the person types anything, so **every** valid reset link
  dead-ends. The live web chunk `assets/ResetPassword-Mzl1N63O.js` (web
  `d09f386ee767e22e54c27a8dd3add85b7cb66fb5`) contains `reset/verify`, `reset/confirm` and that
  sentence.
- The confirmation endpoint is alive and already classifies an expired or consumed token:
  `POST /api/auth/password/reset/confirm` (`server/passwordResetRoutes.ts:41`, maps
  `failure.kind === "expired"` at `:56`). The page already handles `code === "expired" ||
  code === "consumed"` after submit by showing the existing expired panel
  (`GoalResetPassword.tsx:109`), so the honest message still appears — just after submit instead
  of before typing.

The founder hit this on 19 Dec 2026 (#3458: one reset request produced two emails, the SkipWait
link said "expired or was already used" the moment it was opened, and the WorkOS link ended at a
sign-in page). The double-email half is by construction: `server/passwordLinks.ts:49` calls
WorkOS `createPasswordReset` (WorkOS sends its own reset email when its dashboard Password reset
URL is unset, flagged at `:50` as `reset_url_misconfigured`) and `:54` sends SkipWait's own link
email (required by D-078 ruling 6). Setting the WorkOS dashboard Password reset URL to
`https://skipwait.me/reset-password` and turning off WorkOS's own reset email is the owner's
provider-dashboard step, recorded on issue #3458; it is **not** code and not part of this row.

A ready fix already exists on two unopened branches (issue #3458):

- `fix/reset-form-preflight-removal` at `1446d3a1fadf8362a01e6b83963bd79a308e7d49`, rebased onto
  current main: four commits (`3dda66cd4`, `24af02b78`, `79a7c22e5`, `1446d3a1f`) touching only
  `GoalResetPassword.tsx` and its two test files. The issue reports 36/36 and 34/34 local tests
  passing on that tree.
- `fix/reset-form-retired-precheck` at `c7a95d47`, 76 commits behind main.

No open row, PR or issue row covers this; assignments and open PRs have no password-reset work.

## What to build (`owns`)

- **`client/src/pages/goal/sign-in/GoalResetPassword.tsx`**: remove the retired
  `GET /api/auth/password/reset/verify` preflight from `checkLink`; a token opens the form
  immediately, and `POST /api/auth/password/reset/confirm` validates the token on submit. Keep
  the existing expired/consumed handling from the confirm answer (the existing invalid panel and
  server message), the continuity password branch, the password rules, the no-token invalid
  state, submitting/error/done states and the rule that the token stays in memory and is never
  logged or rendered. Update the file-header comment that still names the verify route.
- **`client/src/pages/signInGoal.test.tsx`**: replace the `reset/verify` stubs. Prove a token
  opens the form with no verify request, submit sends only `POST /api/auth/password/reset/confirm`,
  an expired/consumed confirm answer still shows the expired panel after submit, and no token
  still shows the invalid state.
- **`client/src/components/continuity/LinkPersonalPassword.test.tsx`**: update the ordinary
  reset dispatch expectation so no verify call happens and the form opens, then confirm.
- **`docs/plans/AUTH-reset-link-preflight.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

The ready branch `fix/reset-form-preflight-removal` (`1446d3a1f`) may be cherry-picked or
reproduced on the row branch; keep its red-first tests and do not widen its scope.

No other file changes. No server, schema, migration, route, API-shape, switch, environment key,
dependency, price, money, login-rule, identity, privacy or legal-text change. Do not add a
replacement preflight route.

## Proof

- Red-first: a test that renders `/reset-password?token=…` fails before the change (it sees the
  verify fetch and the expired panel) and passes after (the form shows, no verify request).
- `client/src/pages/signInGoal.test.tsx` and
  `client/src/components/continuity/LinkPersonalPassword.test.tsx` pass; neighbouring
  `server/passwordReset.test.ts` and `server/_core/passwordSignIn.test.ts` stay green;
  `pnpm check`; `pnpm build` for the bundle change; required exact-head CI green.
- Live readback after deploy: the live `ResetPassword-*.js` chunk no longer contains
  `reset/verify` and still contains `reset/confirm`; a valid reset token opens the form.
  A real-token inbox journey needs a controlled inbox: if none is available, label it
  **unverified** and record the focused tests plus live bundle readback (D-547).

## Never

- Never call a non-existent or replacement preflight endpoint; the confirmation endpoint is the
  token check.
- Never skip, weaken or move token validation off `POST /api/auth/password/reset/confirm`.
- Never log, render or put the reset token in a link; keep reading it once from the address bar.
- Never change the WorkOS dashboard, password rules, reset routes or the second-email behaviour in
  this row; the dashboard step is the owner's separate config action recorded on issue #3458.

10/10 target: a person opening a valid reset link sees the form at once, sets a new password and
is signed in; a used or expired link sees the honest expired panel only after submitting; no
request hits a 404 and no screen says a good link has expired.

## Status

- AUTH-reset-link-preflight: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/auth-reset-link-preflight. Cherry-picked the ready fix (`3dda66cd4`, `24af02b78`, `79a7c22e5`, `1446d3a1f` from `fix/reset-form-preflight-removal`): `GoalResetPassword.tsx` no longer preflights the retired `GET /api/auth/password/reset/verify`; a token opens the form immediately and `POST /api/auth/password/reset/confirm` validates it on submit, keeping the expired/consumed panel, the continuity password branch, the password rules, the no-token invalid state and the in-memory token rule. `signInGoal.test.tsx` and `LinkPersonalPassword.test.tsx` prove no verify request, the form opening at once, confirm-only dispatch, expired/consumed panels after submit and the no-token invalid state. Focused `signInGoal`, `LinkPersonalPassword`, `passwordReset` and `passwordSignIn` 77/77 pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass on the branch merged with current `main`; required CI and the post-deploy live bundle readback follow.
