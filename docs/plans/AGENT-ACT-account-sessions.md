# AGENT-ACT-account-sessions: an agent acting for a signed-in person cannot list the person's signed-in devices or sign one out (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-account-sessions` / Tier 2 |
| Lane / branch | `agent-act-account-sessions` / `agent/queue/agent-act-account-sessions` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `b5dae50c0` (code read and live reads 2026-12-21), D-1006 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Settings -> Account -> **Where you're signed in** is a live signed-in surface
(`client/src/pages/goal/settings/accountPanels.tsx:12-40`, mounted for both roles in
`client/src/pages/goal/settings/AccountSection.tsx:88,172`): it lists the person's hosted sign-in
sessions (`device`, `lastActive`, `current`) with a per-device **Sign out** button and a **Sign out
everywhere else** button. The client calls `GET /api/account/sessions`, `DELETE
/api/account/sessions/:id` and `POST /api/account/sessions/revoke-others`
(`client/src/components/settings/settingsApi.ts:225-234`).

The server routes are session-only:

- `server/accountSessions.ts:129-135` `GET /api/account/sessions`: `deps.resolveIdentity(req)`
  (401 `Sign in to manage your sessions` without a session), lists the WorkOS hosted sessions of
  the person's linked WorkOS subjects through `listOwnSessions` (`:29-40`), with the plain device
  label from `describeUserAgent` (`:20-27`), the active-only filter, the current-session flag and
  `note: LAG_NOTE` (`:54`).
- `server/accountSessions.ts:137-155` `DELETE /api/account/sessions/:id`: checks the id against
  the caller's own active list (404 `That session is not available`), refuses the current device
  (409), ends that hosted session's pending sensitive proofs (`revokeOtherSessionProofs`, `:100`)
  and calls WorkOS `revokeSession`, then records `account.session_revoked`.
- `server/accountSessions.ts:157-195` `POST /api/account/sessions/revoke-others`: needs a known
  current session (409 otherwise), revokes other devices' push bindings
  (`revokeOtherDevicePushBindings`, `:57`), revokes each other device's proofs and hosted session,
  and records `account.sessions_revoked_others`.
- `server/_core/index.ts:317-323` wires the routes with `resolveIdentity`,
  `listWorkosSubjects: db.listWorkosSubjectsForUser`, a lazy `WorkOS` user-management client and
  `currentSessionId: currentWorkosSessionId`.

The agent grant surface has no session route: `server/seekerAgentRoutes.ts` registers 101
`/api/agent/v1/*` routes and none is `/api/agent/v1/account/sessions` or a session revoke;
`server/seekerAgentDeps.ts` `createSeekerAgentSourceDeps()` carries no session source;
`shared/seekerAgents.ts` `AGENT_ERROR` has no sessions-scope message; `client/public/llms.txt`
line 51 and line 66's grant REST list name neither device sessions nor a session route.

This is not one of the deliberate person-only exclusions: `client/public/llms.txt` explicitly
says account deletion stays in the person's own signed-in session, payment receipts and every
purchase/checkout/refund/plan change stay person-only, WhatsApp alerts stay person-only, and
safety reports stay in the person's own signed-in session; device sessions are named nowhere.
D-443's parallel gaps were closed one by one by `AGENT-ACT-*` rows (preferences D-911, credits
D-904, open referrals D-905, saved roles, notifications, circles, developer apps D-929, talent
hides D-930, company bonus report D-978, ...); device sessions are the remaining missing action.

The earlier CEO-review PR #4228 proposed this same gap but was closed without merging on 21 Dec
2026 and no `AGENT-ACT-account-sessions` row exists on main. This packet re-registers the still-open
gap under fresh decision D-1006, with the current route count and evidence.

Live evidence, 21 Dec 2026:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/account/sessions` | `401 {"error":"Sign in to manage your sessions"}` (session only) |
| `DELETE https://skipwait.me/api/account/sessions/1` | `401 {"error":"Sign in to manage your sessions"}` |
| `POST https://skipwait.me/api/account/sessions/revoke-others` | `401 {"error":"Sign in to manage your sessions"}` |
| `GET https://skipwait.me/api/agent/v1/account/sessions` | `404 {"error":"Not found"}` (no agent session route, with or without auth) |
| `POST https://skipwait.me/api/agent/v1/account/sessions/1/revoke` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/account/sessions` with `Authorization: Bearer swa_notarealkey1234567890` | `404 {"error":"Not found"}` (the route does not exist) |
| `GET https://skipwait.me/api/agent/v1/me` with the same unknown grant bearer | `401 {"error":"This agent key is not valid"}` (control: the bearer reaches the grant surface) |

What a person hits: the person tells their assistant "which devices am I signed in on?" or "sign
out my old laptop". The assistant can manage their requests, alerts, credits, blocks and more, but
cannot list their signed-in devices or sign one out, so a lost or shared device stays signed in
until the person opens `/settings` -> Account by hand.

## What to build (`owns`)

- **`server/accountSessions.ts`**: export the smallest shared helpers the agent route needs so both
  surfaces use one implementation of the same rules — a read that lists the grant owner's own
  active sessions through the same `listOwnSessions`/`describeUserAgent` and a revoke that takes
  `(actorUserId, sessionId)` and does the same ownership check, `revokeOtherSessionProofs` call,
  WorkOS `revokeSession` and `account.session_revoked` activity record as the person's DELETE
  route. Keep the person's three routes, their status codes, bodies, `LAG_NOTE` and audit events
  unchanged; do not add a new session store or schema.
- **`server/seekerAgentRoutes.ts`**: add two routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, the existing 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/account/sessions`: any live grant; returns the grant owner's own active
    hosted sessions as `{ sessions: [{ id, device, lastActive, signedInAt }], note: LAG_NOTE }`
    from the shared read. Never return a `current` flag (an agent grant is not a hosted device
    session), a raw user-agent string, a raw IP or location, an email, a WorkOS subject id, or
    another person's session. An unavailable session service (WorkOS not configured or API
    absent) answers `503 { error: AGENT_ERROR.sessionManagementUnavailable }`, not an empty list.
  - `POST /api/agent/v1/account/sessions/:sessionId/revoke`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.sessionsScope }` and never
    calls the session service. Validates the id against the grant owner's own active session list
    with the shared revoke; an unknown id, another person's id or an already-ended id answers
    `404 { error: AGENT_ERROR.sessionNotAvailable }` and never revokes or leaks whether the id
    exists. On success answers `200 { revoked: 1, pendingProofsCancelled, note: LAG_NOTE }` (the
    same shape and effect as the person's DELETE; a retry after a successful revoke answers 404
    because the id is no longer in the active list and never calls WorkOS twice). `503 {
    error: AGENT_ERROR.sessionManagementUnavailable }` when the session service is unavailable.
  - Leave **Sign out everywhere else** (`revoke-others`) out of the agent API: "everywhere else"
    is relative to the person's current device, an agent grant has no hosted session, and there
    is no safe definition of "this device" for an agent; the agent can revoke each listed device
    it means to end by explicit id. Keep the person's route unchanged.
  - Record one audit event per call (`agent.account_sessions_list`,
    `agent.account_session_revoke`) with outcome `success` / `denied` / `failure`; the detail
    never carries a device label, user-agent, raw IP, email or WorkOS subject id. The shared
    revoke keeps the existing `account.session_revoked` activity record for the person's own audit
    trail.
- **`server/seekerAgentDeps.ts`**: add an optional `accountSessions` dep (`list(userId)`,
  `revoke(userId, sessionId)`, `available()`) to `SeekerAgentRouteDeps` in
  `server/seekerAgentRoutes.ts` and wire it in `createSeekerAgentSourceDeps()` to the shared
  helpers in `server/accountSessions.ts` with the same WorkOS user-management client and
  `listWorkosSubjectsForUser` source the person's routes use; add `"accountSessions"` to the
  function's return `Pick`. `server/_core/index.ts` may pass the already-instantiated WorkOS
  client or reuse the lazy `sessionsApi` it builds at `:316-321`; keep that file's edit minimal if
  it is needed at all.
- **`server/_core/index.ts`** (only if wiring needs it): share the one lazy `WorkOS` user-management
  client and `listWorkosSubjectsForUser` already wired to `registerAccountSessionRoutes` at
  `:317-323`; do not change the person's wiring or auth routes.
- **`shared/seekerAgents.ts`**: add strict response schemas for the list and revoke answers
  (`sessions`, `note`; `revoked`, `pendingProofsCancelled`, `note`) with `signedInAt`/`lastActive`
  nullable, and add `AGENT_ERROR.sessionsScope: "This agent cannot sign out your devices"`,
  `AGENT_ERROR.sessionNotAvailable: "That session is not available"` and
  `AGENT_ERROR.sessionManagementUnavailable: "Session management is unavailable right now"`.
- **`server/seekerAgentAccountSessions.test.ts`**: red-first route tests — any live grant lists
  only the grant owner's own active sessions from the session dep, with the strict response
  fields and `note: LAG_NOTE` and no `current`, `userAgent`, IP, email or WorkOS subject; a grant
  with `send` revokes one of the owner's sessions, calls the revoke dep once with the owner's
  userId and that id, and answers 200 with `revoked: 1`, `pendingProofsCancelled` and `LAG_NOTE`;
  a grant without `send` answers 403 `sessionsScope` on revoke and never calls the dep while list
  still works; an unknown, other person's or already-ended id answers 404 `sessionNotAvailable`
  and never calls revoke; unavailable session service answers 503 on both routes; the agent
  switch off answers 404 before identity or store work; revoked, expired and paused grants and
  calls over the per-grant cap are refused as the other agent routes refuse them; each success,
  denial and failure records its audit event with no device label, user-agent, IP, email or
  subject id; and the person's `/api/account/sessions` routes stay unchanged.
- **`client/public/llms.txt`**: list the two routes on the grant REST surface (line 66), and make
  line 51 truthful: an assistant can list the person's own signed-in devices and, with the `send`
  scope, sign one out under their live grant; "Sign out everywhere else" and account deletion stay
  in the person's own signed-in session.
- **`scripts/llmsTxt.test.ts`**: pin the two new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state (through `docs/plans/tasks/1339-AGENT-ACT-account-sessions.json`
  and `node scripts/taskRows.mjs --write`).

No other files are in this row. "Sign out everywhere else", account deletion (stays in the
person's own signed-in session per `llms.txt`), payment receipts, WhatsApp alerts, safety reports,
passkeys/MFA, login and sign-in routes, WorkOS auth, push subscriptions and raw device metadata
are out of scope. No schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login method, identity, privacy or legal-text change. The person's
`/settings` UI, its client API and its routes stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can list the same devices the Settings page shows and sign one out,
  with the same 30-minute lag note (`LAG_NOTE`) the page states, or the person does it by hand.
- **Truth:** device labels and timestamps come from the same `listOwnSessions` the Settings page
  uses; no current-device claim is invented for the agent; the response never says something the
  Settings page does not show.
- **Money and consent:** free; no price or credit change; the list needs any live grant and the
  revoke needs the existing `send` scope (no new scope); the agent acts only on the grant owner's
  own sessions and the person can revoke the grant at once.
- **Failures stay honest:** missing scope, an unknown/already-ended session id, another person's
  id, the agent switch off, a revoked/expired/paused grant, a rate limit and an unavailable
  session service each answer a typed error with the next step, and a failed revoke never claims
  the device signed out.
- **Privacy:** only the grant owner's own active sessions leave the API; the audit detail never
  carries a device label, user-agent, raw IP, email or WorkOS subject id.

## Never

- Add "Sign out everywhere else" or any implicit "revoke all" to the agent API; an agent has no
  current hosted session to keep, so it must name each session id it ends.
- Let an agent list, revoke or name another person's session, email, WorkOS subject, IP,
  user-agent or location; never answer differently for a missing session and another person's
  session.
- Change the person's `/api/account/sessions` routes, `/settings` UI, `LAG_NOTE`, the WorkOS auth
  routes, the grant scope set, or the `llms.txt` sentences that keep account deletion, payment
  receipts, WhatsApp alerts and safety reports person-only.
- Add a schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Acceptance

- Red-first `server/seekerAgentAccountSessions.test.ts` fails before the routes and the shared
  helpers and passes after; the affected suites (`server/accountSessions.test.ts` or its existing
  coverage, `server/seekerAgent*.test.ts`, `shared/seekerAgents.test.ts`) and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live
  `GET https://skipwait.me/api/agent/v1/account/sessions` with an unknown valid-shaped `swa_` key
  answers 401 (route exists, key checked) instead of 404, and `/llms.txt` names the routes; a
  signed-in sandbox journey with a live grant lists the person's own session and revokes one by id
  through the agent route on the real server path (D-547), with the person's Settings list
  reflecting it.
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 21 Dec 2026: `GET https://skipwait.me/api/account/sessions` -> 401 `Sign in to manage
  your sessions`; `POST https://skipwait.me/api/account/sessions/revoke-others` -> 401 same;
  `GET https://skipwait.me/api/agent/v1/account/sessions` -> 404 `Not found` (with and without an
  unknown `swa_` bearer).
- `server/accountSessions.ts:20-27,29-40,54,57,100,117-195`; `server/_core/index.ts:317-323`;
  `client/src/pages/goal/settings/accountPanels.tsx:12-40`;
  `client/src/pages/goal/settings/AccountSection.tsx:88,172`;
  `client/src/components/settings/settingsApi.ts:225-234`; `server/seekerAgentRoutes.ts` (101
  `/api/agent/v1/*` routes, none for sessions); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`;
  `client/public/llms.txt:51,66`; `docs/AGENT_READY.md:17`.
- D-443, D-141, D-178, D-437, D-547, D-085.

## Status

- AGENT-ACT-account-sessions: review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/agent-act-account-sessions — built: shared `createAccountSessionService` in `server/accountSessions.ts` (list/revoke, no `current` flag, ownership check, pending-proof cancellation before the provider revoke, `account.session_revoked` record) used by both the person's DELETE route and the new agent routes; `GET /api/agent/v1/account/sessions` (any live grant) and `POST /api/agent/v1/account/sessions/:sessionId/revoke` (`send` scope) behind `deps.enabled()`, `agentGuard` and a 30/min limiter; `accountSessions` dep wired in `server/seekerAgentDeps.ts` and shared from `server/_core/index.ts`; strict schemas and `AGENT_ERROR` entries in `shared/seekerAgents.ts`; `client/public/llms.txt` lines 51/66 and `scripts/llmsTxt.test.ts` updated. Red-first `server/seekerAgentAccountSessions.test.ts` (13 failed before, 31/31 with `server/accountSessions.test.ts` after); 35 `seekerAgent*`/`accountSessions`/`llmsTxt` suites 730/730; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 29,528 passed / 70 skipped with only the known macOS script flakes and load flakes that pass alone (377 passed / 1 skipped). PR #4509 open (head `8f33d59ba`, auto-merge armed); required CI green on typecheck, unit shards 1-3, unit+component+route, production build, queue gate and e2e shards 1/2/4; the only failing check is e2e shard 3/4 `e2e/referral-title.e2e.ts` at 390, a main-state cache-timing flake (the 1280 variant populates the new 60s company-directory cache, then the 390 variant creates a new company the warm cache does not include; the same test fails on main `b9cf68ead` and passes alone locally). Blocked on main's e2e fix before landing.
- `AGENT-ACT-account-sessions`: registered by CEO review D-1006 on 21 Dec 2026 (main `b5dae50c0`);
  build not started. Re-registers the still-open gap from PR #4228, which closed without merging; this
  packet and task row 1339 are the first landed registration.
