# ADMIN-auth-loading-gate: the admin ops pages show the sign-in prompt while auth is still loading, so a signed-in admin sees "Sign in …" flash and the admin-flow-health Live QA reads signed_out

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000000000000000000000000000000000000000000000.md) · `agent/queue/admin-auth-loading-gate` · no dependencies. Implementation needs a separate assignment.

**Human:** a signed-in administrator opens `/admin/flow-health`, `/admin/activity`, `/admin/partners` or `/admin/schema`; on the first paint, before `trpc.auth.me` answers, each page renders the "Sign in with the designated administrator account…" prompt and a Sign in button, then swaps to the panel. The `admin-flow-health` Live QA watches for that sentence as its signed-out signal and reported `signed_out` on three dispatches (31 Dec 2026) even though its admin sign-in returned 200 and verified identity. The page should wait for `isLoaded` and show a neutral loading frame, never the sign-in prompt, while the auth query is in flight.

## Evidence (1 Jan 2027; origin/main `7307861185`; code, tests and live QA artifacts read)

- **The gate reads only `isSignedIn`.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:78` is `const { isSignedIn, userId, getToken, openSignIn } = useAuth();`; `:89-97` returns `<AdminGoalFrame screen="admin-flow-health-sign-in">` with `AdminGoalHeading` body "Sign in with the designated administrator account to view aggregate referral performance and privacy-safe coverage gaps." and a `Sign in` button whenever `!isSignedIn`. Siblings: `GoalAdminActivity.tsx:46,60-68` ("Sign in with an administrator account to view privacy-safe operational diagnostics."), `GoalAdminPartners.tsx:62,112-120` ("Sign in with an administrator account to manage partner modules and sponsored roles."), `GoalAdminSchema.tsx:46,57-65` ("Sign in with the designated administrator account to inspect and run the pending database schema reconciliation."). None destructures `isLoaded`.
- **`useAuth()` exposes `isLoaded`.** `client/src/_core/auth.tsx:73-76`: `signedIn = Boolean(synthetic) || Boolean(serverUser) || Boolean(auth.user)` and `isLoaded = Boolean(synthetic || serverUser) || (!meQuery.isLoading && !auth.isLoading)`. `CompatShell` renders `{children}` immediately (`:173`), so while the first `trpc.auth.me` read is in flight a signed-in admin has `isSignedIn: false` and `isLoaded: false`. `useAuth()` (`:229-232`) and `useUser()` (`:234-237`) return both.
- **The admin-flow-health Live QA reads the flash as signed out.** `scripts/liveQaAdminFlowHealth.mjs:223-230` starts `signInSeen = page.getByText(SIGN_IN_PROMPT).first().waitFor({ state: "visible" })` and races it against the `/api/admin/flow-health` response; `SIGN_IN_PROMPT` is "Sign in with the designated administrator account" (`:50`). Three workflow_dispatch runs on 31 Dec 2026 failed `signed_out` while `POST /api/auth/reviewer/sign-in` answered 200:
  - Run 53006420918 (17:14Z): 390 `flow_health_read_failed: status 500`, 320 `signed_out`, `release changed during the run` (a deploy rolled mid-run).
  - Run 53008423621 (17:27Z): artifact summary `signIn: { ok: true, identityVerified: true, status: 200 }`; `checks[0]` 1280 status `verified`, `signedIn: true`, baseline `shown`, no page errors, no horizontal scroll; `checks[1]` 390 and `checks[2]` 320 `failed`, `signedIn: false`, `problems: ["signed_out"]`.
  - Run 53017645851 (19:03Z): 1280 `failed`, `signedIn: false`, `problems: ["signed_out"]`, summary `signIn: { ok: true, identityVerified: true, status: 200 }`.
- **No loading state exists.** `GoalAdminFlowHealth.tsx:89` and the three siblings have no `isLoaded` branch: the only early return is the sign-in prompt, and the page query is `enabled: Boolean(isSignedIn)` (`:86`), so nothing else renders while the auth read is pending.
- **Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:36` mocks `useAuth: () => ({ isLoaded: true, ...authState })`; `:725-735` "asks a signed-out visitor to sign in and loads nothing" sets `authState.isSignedIn = false` with `isLoaded: true` and asserts the Sign in button; `activity.goal.test.tsx:20`, `partners.goal.test.tsx:21`, `schema.goal.test.tsx:19` carry the same mock. No test renders `{ isLoaded: false, isSignedIn: false }`.
- **Not covered** (1 Jan 2027, origin/main `7307861185`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): no row, packet, decision or open pull request names this loading gate. `QA-admin-flow-health` (D-1240), `QA-admin-jobs-readback` (D-1200000000), `QA-admin-ops` (D-1528) are QA rows; `ASK-evidence-signed-out` (D-1090), `CIRCLE-coverage-signed-out` (D-1155), `DRIVE-referrer-gate` (D-1348) and `REFER-signin-existing-session` (D-1661) are other surfaces; `QA-scheduled-capture-starvation` (PR #7694) is the signed-in Live QA walk retry, not this page; no open PR touches the four pages' auth gate.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/GoalAdminActivity.tsx`, `client/src/pages/goal/admin-ops/GoalAdminPartners.tsx`, `client/src/pages/goal/admin-ops/GoalAdminSchema.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`GoalAdminFlowHealth.tsx`** — destructure `isLoaded`; while `!isLoaded` render a neutral `AdminGoalFrame` loading state (no sign-in prompt text, no `Sign in` button) and keep the queries disabled (`enabled: Boolean(isLoaded && isSignedIn)`); keep the sign-in prompt only for `isLoaded && !isSignedIn`; keep the signed-in panel as today. Same gate in `GoalAdminActivity.tsx`, `GoalAdminPartners.tsx` and `GoalAdminSchema.tsx`.
- **`flowHealth.goal.test.tsx`** — red-first pins: with `{ isLoaded: false, isSignedIn: false }` the page renders neither the sign-in prompt ("Sign in with the designated administrator account") nor a `Sign in` button and fires no admin GET; with `{ isLoaded: true, isSignedIn: false }` the existing prompt/button pin stays green; the signed-in tests stay green.
- **No change to** the sign-in prompt copy, the panel, the API, schema, migration, switches, environment keys, dependencies, price, money rule, login, identity, privacy, legal text or ranking order; `scripts/liveQaAdminFlowHealth.mjs` is unchanged.

**Not in scope:** the Live QA harness (`scripts/liveQaAdminFlowHealth.mjs`, `scripts/live-qa-admin-flow-health.mjs`), the QA demo accounts, the sign-in route, `client/src/_core/auth.tsx`, any other admin page or panel, panel copy, API shape, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new pin fails before the change: with `{ isLoaded: false, isSignedIn: false }` the page still renders the sign-in prompt and the Sign in button; it passes after the gate reads `isLoaded`. The existing signed-out (`isLoaded: true`) and signed-in tests stay green.

## 10/10 precheck (D-437)

- **Any admin, desk and phone:** a signed-in admin no longer sees a Sign in prompt flash on `/admin/flow-health`, `/admin/activity`, `/admin/partners` or `/admin/schema` while auth loads; a truly signed-out visitor still gets the prompt and the Sign in button; the panels themselves are unchanged.
- **Truth (D-153):** the page says Sign in only when it knows the visitor is signed out.
- **Privacy:** no data or payload change; no new query or field.
- **No new cost or risk:** a `isLoaded` branch on four pages and one test file; no schema, migration, switch, dependency or capture change.

## Acceptance

- Red-first pins fail before and pass after in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; the focused suite (with `activity.goal.test.tsx`, `partners.goal.test.tsx`, `schema.goal.test.tsx`) is green; `pnpm check` and required CI on the exact head pass (D-082).
- With `isLoaded: false, isSignedIn: false` the four admin ops pages show no sign-in prompt and no Sign in button and fire no admin GET; with `isLoaded: true, isSignedIn: false` the prompt and Sign in behavior is unchanged; the signed-in panels are unchanged.
- No change to any count, API payload, QA script, auth provider, schema, migration, switch, environment key, dependency, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `7307861185`: `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:78,86,89-97`; `GoalAdminActivity.tsx:46,60-68`; `GoalAdminPartners.tsx:62,112-120`; `GoalAdminSchema.tsx:46,57-65`; `client/src/_core/auth.tsx:44-56,73-76,167,173,229-237`; `scripts/liveQaAdminFlowHealth.mjs:50,223-230`.
- Tests: `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:36,725-735`; `activity.goal.test.tsx:20`; `partners.goal.test.tsx:21`; `schema.goal.test.tsx:19`.
- Live QA artifacts: run 53006420918 (`live-qa-admin-flow-health-19bb99eec0…`), run 53008423621 (`live-qa-admin-flow-health-29ee2ecd…`), run 53017645851 (`live-qa-admin-flow-health-8d3245d67b…`).
- Decisions: D-100000000000000000000000000000000000000000000000, D-1240, D-1200000000, D-1528, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- ADMIN-auth-loading-gate: todo — registered 1 Jan 2027 by CEO review D-100000000000000000000000000000000000000000000000 (D-085, D-515 stand-in). No build yet.
- ADMIN-auth-loading-gate: in progress — DeepSeek · 6b97 — 2027-01-01 — branch agent/queue/admin-auth-loading-gate.
