# AGENT-ACT-confirm-referred: an agent acting for a seeker cannot confirm the referral email (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-confirm-referred` / Tier 2 |
| Lane / branch | `agent-act-confirm-referred` / `agent/queue/agent-act-confirm-referred` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `deb0d4184` (live reads 2026-12-19), D-630 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." An
accepted referral request waits in `approved` for the referrer's Referred mark; the seeker can also
confirm "I got the referral email" (D-038-B), which moves the request from `approved` to
`intro_made` and stops the 5-day Referred clock (D-038: an accepted request not marked Referred
within 5 days lapses back to colleagues). `REFERRED_DEADLINE_ENABLED = true` is live. An agent
acting for the seeker can list the request and see `status: "approved"` at
`GET /api/agent/v1/requests`, but cannot confirm the email the person received; the person must
open the conversation page and click.

Live evidence, 19 Dec 2026, with a well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/company-referrals/1/confirm-referred` (same Bearer) | `401 {"error":"Sign in to confirm this referral"}` (route ignores the grant bearer; session only) |
| `POST /api/agent/v1/requests/1/confirm-referred` | `404 {"error":"Not found"}` (no agent confirm-referred route) |
| `POST /api/agent/v1/confirm-referred` | `404 {"error":"Not found"}` |

Code facts on `deb0d4184`:

- `shared/referral.ts:96` has `REFERRED_DEADLINE_ENABLED = true`; `:125` `REFERRED_LAPSE_DAYS = 5`;
  `:139-142` `referredDueAtMs` (5 days after acceptance, longer only when the referrer extended
  it). `server/db.ts:4782` `lapseReferredTx` reopens an unconfirmed `approved` request to
  `pending` (drops the referrer, revokes their document grants, records a `lapsed_referred` pass
  and notifies the seeker). `server/db.ts:4989-4990` records that the seeker's confirm "Moves the
  ask from `approved` to `intro_made` (the referrer's mark already does this), stopping the clock."
- The person's route is `POST /api/company-referrals/:requestId/confirm-referred`
  (`server/privateReferralRoutes.ts:2108`), gated by `referredActionsEnabled` (`:328`; a
  `REFERRED_DEADLINE_ENABLED` false answers `409 {"code":"not_available_yet", ...}` at `:329`),
  authenticated with `deps.resolveIdentity(req)` only, and calls
  `deps.confirmReferredBySeeker(identity.account.id, requestId, Date.now())`; it answers
  `{ confirmed, replayed }`, records `company_referral.seeker_confirmed_referred`, maps ownership
  failures to 404 and state conflicts to 409 with `currentState`.
- `server/db.ts:4993` `confirmReferredBySeeker` locks the request row, requires status `approved`
  and an accepted state, checks the idempotent `seeker-confirmed:${acceptEventId}` operation key
  (already confirmed or marked returns `{ confirmed: false, replayed: true }`), and transitions to
  `intro_made` with the referrer notification "The seeker confirmed the referral email. They got
  your referral email. Nothing more is needed from you." `server/db.ts:5032`
  `confirmReferredBySeekerForUser` proves the caller owns the request before delegating.
- The seeker UI is `client/src/pages/ReferralConversation.tsx:131` (`onConfirmReferredEmail`);
  `client/src/lib/threadApi.ts:272-274` calls the route above.
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/companies`,
  `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and `/checkout-intent` (gated off by
  `AGENT_PAYMENT_GRANTS_ENABLED = false`) — no confirm-referred route; `requestView` exposes
  `status`, so an agent sees `approved` but cannot act on it. `AGENT_SCOPES = ["lookup", "draft",
  "send"]` (`shared/seekerAgents.ts:23`); `MCP_TOOLS` (`server/mcpServer.ts`) has no such tool.
- `client/public/llms.txt:51` says acting for a person happens only inside their signed-in account
  and `:67` lists the grant REST surface with no confirm-referred path. The agent switches are
  live: `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).

What a seeker hits: an assistant working on their accepted referral sees it sitting in `approved`;
the referral email arrives and the person answers the assistant, but the assistant cannot confirm
it. If nobody marks it in time, the request lapses at the 5-day deadline back to the company's
other employees and the referrer is detached. D-620 registers the missing agent withdraw path and
D-627 the reconfirm and clarification paths; this row is the parallel missing path for the
seeker's confirm-referred step.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add
  `POST /api/agent/v1/requests/:requestId/confirm-referred` behind the existing switch
  (`deps.enabled()`, 404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause
  and per-grant call caps with typed 401/403/429 as the other agent routes answer).
  - The grant needs the existing `send` scope (`grant.canSend`); without it the route answers 403
    and never touches the store. No new scope, column, migration or consent screen change: the
    grant that can create a request is the one that can confirm its referral email.
  - `requestId` must be a positive integer path parameter; anything else answers 400. No body is
    required or read.
  - When `REFERRED_DEADLINE_ENABLED` is false, answer the person's route's own refusal:
    `409 { code: "not_available_yet", error: "This option is not available yet. Nothing has
    changed." }` (check the switch before any store work).
  - Call the same `confirmReferredBySeekerForUser(grant.userId, requestId, Date.now())` the
    person's route calls through a new optional `confirmReferredRequest` dep on
    `SeekerAgentRouteDeps`. Do not re-implement its row lock, accepted-state check, idempotent
    operation key, transition, notification or audit.
  - Answers: `200 { confirmed, replayed }` on success and on an idempotent replay (the store's own
    `{ confirmed: false, replayed: true }`); `404 { error }` for a request not in the grant owner's
    account ("Referral Request not in your account"); `409 { error, currentState? }` with the
    store's own plain message when the request is not accepted or a state conflict occurs; `503
    { error }` when the store is unavailable. Typed JSON error with a next step, as the other
    agent routes answer.
  - Record one audit event, `agent.confirm_referred`, outcome `success` / `denied` / `failure`,
    detail naming only the request id and the confirmed/replayed booleans — no note, name, email or
    referrer data.
- **`server/seekerAgentDeps.ts`**: wire `confirmReferredRequest: (userId, requestId) =>
  confirmReferredBySeekerForUser(userId, requestId, Date.now())` in
  `createSeekerAgentSourceDeps()` and add `"confirmReferredRequest"` to its return `Pick`.
  `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes`, so it
  needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: the typed result/error lines this needs (for example
  `AGENT_ERROR.confirmReferredScope = "This agent cannot confirm referrals"`); reuse existing
  result shapes where possible.
- **`server/seekerAgentRequests.test.ts`**: red-first route tests — a grant with `send` confirms
  its own approved request (the dep is called once with that grant's `userId` and the request id,
  and the route answers `{ confirmed: true, replayed: false }`); a second call returns the store's
  replay `{ confirmed: false, replayed: true }`; another person's request answers 404; a
  pending/not-accepted request answers 409 with the store's message and `currentState`; a grant
  without `send` answers 403 and the dep is not called; a revoked, expired or paused grant and a
  call over the per-grant cap are refused exactly as the existing routes refuse them; the agent
  switch off answers 404 before identity or store work; `REFERRED_DEADLINE_ENABLED` off answers
  409 `not_available_yet` with the dep not called; an unavailable store answers 503; a success
  and a refusal each record the `agent.confirm_referred` audit event.
- **`client/public/llms.txt`**: list
  `POST /api/agent/v1/requests/<id>/confirm-referred` on the grant REST surface (needs the `send`
  scope; same rules as the person's own confirm, stops the Referred clock), and make line 51
  truthful: an assistant acts only under that person's own live grant and never acts as a
  referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence so the
  document cannot drift back.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no
schema, migration, new scope, switch, environment key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The person's own confirm route, the referrer's extend,
step-back and Referred-mark routes, and the 5-day timer stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can confirm the referral email on the same accepted request the person can see, and
  the person sees the result in their own history and conversation.
- **Truth:** the response is the store's own `{ confirmed, replayed }`; no assistant is told a
  request moved when it did not, and a second confirm is reported as a replay, never a new event.
- **Money and timers:** the route runs the same store function, so ownership, accepted-state,
  idempotency, `intro_made` transition, notification and the 5-day lapse clock are single-sourced;
  it stops the clock only as the person's confirm already does, and never grants or refunds credit.
- **Failure stays honest:** missing scope, foreign request, not-accepted state, switch off
  (agent or Referred actions), replay and unavailable store each answer a typed error with the
  next step; a retry never records a second event or notification.
- **Privacy:** the request is the grant owner's own; the response and audit detail carry no
  referrer identity, email, note or personal data; no new read path.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the route and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`), the confirm-referred route/thread suites and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/confirm-referred` with an unknown valid-shaped key
  answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names the route; a
  signed-in sandbox journey with a grant confirms its own approved request once and stops the
  clock (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` (401),
  `POST https://skipwait.me/api/company-referrals/1/confirm-referred` with a well-formed `swa_`
  bearer (401 `Sign in to confirm this referral`),
  `POST /api/agent/v1/requests/1/confirm-referred` and `POST /api/agent/v1/confirm-referred`
  (404 each), `GET https://skipwait.me/llms.txt`.
- `shared/referral.ts:96,125,139-142`; `server/db.ts:4782-4809,4989-5010,5032-5040`;
  `server/privateReferralRoutes.ts:328-329,2108-2124`; `server/seekerAgentRoutes.ts`;
  `shared/seekerAgents.ts:23`; `server/mcpServer.ts`;
  `client/src/pages/ReferralConversation.tsx:131`; `client/src/lib/threadApi.ts:272-274`;
  `client/public/llms.txt:51,67`; `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-038, D-038-B, D-437, D-547, D-620, D-627, D-085.

## Status

- AGENT-ACT-confirm-referred: registered — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 077b — 2026-12-19 — CEO review; row registered from live evidence; build, tests and live readback pending.
- AGENT-ACT-confirm-referred: done — DeepSeek V4.1 Flash 1214 · a024 (takeover from DeepSeek V4.1 Flash 1214 Free · 7bcf) — 2026-12-19 — branch agent/queue/agent-act-confirm-referred (D-443 (2), D-630). Adds `POST /api/agent/v1/requests/:requestId/confirm-referred` behind the existing switch (404 when off) and `agentGuard`: the grant needs the existing `send` scope (403 `AGENT_ERROR.confirmReferredScope` otherwise), `requestId` must be a strict positive integer (400), and while `REFERRED_DEADLINE_ENABLED` is off the route answers the person's own `409 { code: "not_available_yet", error: "This option is not available yet. Nothing has changed." }` before any store work. It calls the same `confirmReferredBySeekerForUser(grant.userId, requestId, Date.now())` the person's route calls through the new optional `confirmReferredRequest` dep wired in `createSeekerAgentSourceDeps`. Answers `200 { confirmed, replayed }` (strict `agentConfirmReferredResultSchema`; the store's own replay `{ confirmed: false, replayed: true }` passes through), 404 for another account's request, 409 with the store's own message and `currentState` when not accepted or in conflict, and 503 when the store is unavailable or unwired. One `agent.confirm_referred` audit event (success/denied/failure) names only the request id and the confirmed/replayed booleans. `shared/seekerAgents.ts` adds `AGENT_ERROR.confirmReferredScope` and `agentConfirmReferredResultSchema`; `client/public/llms.txt` lists `/requests/<id>/confirm-referred` on the grant REST surface and the acting sentence names confirming the referral email on the person's accepted request (pinned in `scripts/llmsTxt.test.ts`). No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change. Proof: red-first `server/seekerAgentRequests.test.ts` 76/76 (12 new confirm-referred route tests failed before the route then passed); affected agent/llms/referral suites 220/220 and 68/68; a real-MySQL check through the real Express route and real store on local MySQL 8 confirmed the grant owner's approved request moved to `intro_made` (revision 2) with one `seeker_confirmed_referred` event and one referrer notification, the request left the `approved` timer set, a retry answered the store's own 409 with no second event or notification, another account's grant answered 404, a grant without `send` answered 403, a pending request answered 409 with `currentState`, an invalid id 400 and an unknown key 401, with audit rows naming only the request id and booleans (rows cleaned up). Gate on the branch merged with main `76bb3305f`: `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0. Unverified until the deploy: live `POST /api/agent/v1/requests/1/confirm-referred` with an unknown valid-shaped key answers 401 (instead of 404) and live `/llms.txt` names the route.
