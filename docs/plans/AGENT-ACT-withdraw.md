# AGENT-ACT-withdraw: an agent acting for a seeker cannot withdraw a referral request (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-withdraw` / Tier 2 |
| Lane / branch | `agent-act-withdraw` / `agent/queue/agent-act-withdraw` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `5c3641178` (API `2169800c8`), D-620 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
grant surface can send a request and then only read it back; it cannot withdraw it.

Live evidence, 19 Dec 2026 (API `2169800c8`), sending a well-formed but unknown `swa_` key as the
Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (route exists, key checked) |
| `POST https://skipwait.me/api/agent/v1/requests/1/withdraw` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/withdraw` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/reconfirm` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/pre-accept-question/reply` | `404 {"error":"Not found"}` |

Code facts on `5c3641178`:

- `shared/seekerAgents.ts:23` — `AGENT_SCOPES = ["lookup", "draft", "send"]`: there is no request
  management scope; `canSend` is the only write scope.
- `server/seekerAgentRoutes.ts` registers `/api/agent/v1/me`, `/requests`, `/companies`, `/prices`,
  `/drafts` (POST/GET), `/drafts/:id/send-request`, and `/checkout-intent` (gated off by
  `AGENT_PAYMENT_GRANTS_ENABLED = false`) — no withdraw route.
- `server/mcpServer.ts` `MCP_TOOLS` are `search_jobs`, `list_my_requests`, `list_my_alerts`,
  `list_my_resumes` and `propose_ask` — no withdraw tool (the MCP path is read plus a pending
  proposal only; the REST grant surface is where sending lives).
- The person's own withdraw is `POST /api/company-referrals/:requestId/withdraw`
  (`server/privateReferralRoutes.ts:1757`), which calls `withdrawCompanyReferralRequest`
  (`server/db.ts:3748`): ownership `jobSeekerId = userId`, refused once a verified employee has
  claimed it ("This request was already claimed by a verified employee and can no longer be
  withdrawn"), free ask slots released, credit returned through the existing ledger rules, and
  idempotent when already withdrawn (no second refund). The seeker UI exposes it in
  `client/src/pages/conversation/SeekerConversation.tsx:192-207`.
- Newer seeker routes already accept the same D-141 grant bearer as the session
  (`server/referrerSearchRoutes.ts:174`: "Seeker session or a D-141 agent grant (same grant, same
  quote and spend path; D-443)"), so a grant key is an accepted acting path — the send surface has
  no matching withdraw.
- `client/public/llms.txt:51` still tells agents "Acting for a person (sending, withdrawing or
  paying for a referral request) happens only inside that person's own signed-in account", while
  line 66 documents the live grant REST surface (`/drafts/<id>/send-request`) and MCP. `llms.txt`
  names no withdraw path anywhere.

What a seeker hits: an assistant sent (or auto-sent; `SKIPPIE_AGENT_AUTOSEND_ENABLED = true`,
`SKIPPIE_AGENT_USER_IDS = all`, `wrangler.jsonc:87-89`) a referral request, and the person wants
it cancelled so the request stops and its credit returns. The agent can list the request at
`GET /api/agent/v1/requests` but every withdraw URL answers 404, so the person must open the site
and withdraw by hand; an assistant managing referrals for someone cannot finish the action, and
`llms.txt` does not tell an agent what it can do about a request it sent.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add the one typed answer and error line for this route — for
  example `AGENT_ERROR.withdrawScope = "This agent cannot withdraw requests"` and an
  `AgentWithdrawResultView` (`{ requestId: number; status: "withdrawn" }`), whitelisted with no
  referrer, account or payment data.
- **`server/seekerAgentRoutes.ts`**: add `POST /api/agent/v1/requests/:requestId/withdraw` beside
  `/api/agent/v1/requests`, behind the existing switch (`deps.enabled()`, 404 when off) and
  `agentGuard(req, res, "agent.withdraw")` (live grant, allow-list, revoke/expiry/pause and the
  per-grant call caps with 429 `Retry-After` as the other agent routes answer today).
  - The grant needs the existing `send` scope (`grant.canSend`); without it the route answers 403
    with the new message and never touches the store. No new scope, column, migration or consent
    screen change: the grant allowed to send is the one allowed to reverse a send.
  - `requestId` must be a positive integer path parameter; anything else answers 400.
  - Call the same `withdrawCompanyReferralRequest(grant.userId, requestId)` the person's own route
    calls, through a new optional `withdrawRequest` dep on `SeekerAgentRouteDeps`. Do not
    re-implement its transaction, claim/decline/coverage rules, refund, notifications or
    transition events.
  - Answers: `200 { requestId, status: "withdrawn" }` on success and on an already-withdrawn
    retry (the store's idempotent branch, no second refund); `404 { error }` for a request not in
    the grant owner's account ("This referral request is not in your account"); `409 { error,
    currentState }` with the store's own plain message when a verified employee has claimed the
    request or it is closed; `503 { error }` when the store is unavailable. Typed JSON error with
    a next step, as the other agent routes answer.
  - Record one agent audit event, `agent.withdraw`, outcome `success` / `denied` / `failure`,
    detail naming only the request id — no note, name, email or referrer data, like the existing
    agent events.
- **`server/seekerAgentDeps.ts`**: wire `withdrawRequest: (userId, requestId) =>
  withdrawCompanyReferralRequest(userId, requestId)` in `createSeekerAgentSourceDeps()` and add
  `"withdrawRequest"` to its return `Pick`. `server/_core/index.ts` already spreads that object
  into `registerSeekerAgentRoutes`, so it needs no change unless the builder finds one.
- **`server/seekerAgentRequests.test.ts`**: red-first route tests — a grant with `send` withdraws
  its own waiting request (the dep is called once with that grant's `userId` and the route
  answers `{ requestId, status: "withdrawn" }`); another person's request answers 404; a
  claimed/closed request answers 409 with the store's message; a repeat (`creditRefunded: false` /
  already withdrawn) answers 200 and never a second refund; a grant without `send` answers 403
  and the dep is not called; a revoked, expired or paused grant and a call over the per-grant cap
  are refused exactly as the existing routes refuse them; the switch off answers 404; a success
  and a refusal each record the `agent.withdraw` audit event.
- **`client/public/llms.txt`**: list `POST /api/agent/v1/requests/<id>/withdraw` on the grant REST
  surface (needs the `send` scope; same rules as the person's own withdraw), and make line 51
  truthful: an assistant acts only under that person's own live grant, sending and withdrawing
  through the grant surface, and never acts as a referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence so the
  document cannot drift back.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no
schema, migration, switch, environment key, dependency, price, money, refund, login, identity,
privacy or legal-text change. No axe, journey, rate or limit waiver; the person's own withdraw
route and its rules are unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can withdraw a request it sent on the same rules as the person, and the person sees
  the result in their own history and credits.
- **Truth:** the route runs the same store function, so ownership, claim refusal, refund and
  notifications are the ones the person's route already produces; the grant cannot withdraw
  another person's request, and a grant without `send` cannot withdraw anything.
- **Failure stays honest:** a claimed request, a closed request and a lost switch each answer
  their existing typed error and next step; a retry never refunds twice; no silent success.
- **No new cost or risk:** one route on the existing transaction and call caps; no new scope,
  schema, migration, key, provider, host, dependency or read path.
- **Privacy:** the response whitelists the request id and status only; the audit detail carries
  no personal data; no referrer identity is read or returned.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the route and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/withdraw` with an unknown valid-shaped key answers
  401 (route exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in
  sandbox journey with a grant withdraws its own request and the credit returns once (`e2e` or
  route test on the real server/MySQL path, D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (API `2169800c8`): `GET https://skipwait.me/api/agent/v1/requests`,
  `POST /api/agent/v1/requests/1/withdraw`, `POST /api/agent/v1/withdraw`,
  `POST /api/agent/v1/requests/1/reconfirm`,
  `POST /api/agent/v1/requests/1/pre-accept-question/reply`, `GET https://skipwait.me/llms.txt`,
  `GET https://skipwait.me/api/health/ready`.
- `shared/seekerAgents.ts:23`; `server/seekerAgentRoutes.ts`; `server/mcpServer.ts`;
  `server/privateReferralRoutes.ts:1757`; `server/db.ts:3748`;
  `client/src/pages/conversation/SeekerConversation.tsx:192-207`;
  `server/referrerSearchRoutes.ts:174`; `client/public/llms.txt:51,66`; `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-034/D-061/D-147 (refund rules), D-437, D-547, D-085.

## Status

- AGENT-ACT-withdraw: done — 8712f2092 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f247 — 2026-12-19 — branch agent/queue/agent-act-withdraw (D-443 (2), D-620). Adds `POST /api/agent/v1/requests/:requestId/withdraw` beside `GET /api/agent/v1/requests` behind the existing switch and `agentGuard`: the grant needs the existing `send` scope (403 `AGENT_ERROR.withdrawScope` otherwise), `requestId` must be a strict positive integer (400), and the route calls the same `withdrawCompanyReferralRequest(grant.userId, requestId)` as the person's own route through the new optional `withdrawRequest` dep wired in `createSeekerAgentSourceDeps`. It answers `200 { requestId, status: "withdrawn" }` (whitelisted `AgentWithdrawResultView`; the same on an already-withdrawn retry with no second refund), 404 for another account's request, 409 with the store's own message and `currentState` when claimed or closed, and 503 when the store is unavailable or unwired. One `agent.withdraw` audit event (success/denied/failure) carries only the request id. `shared/seekerAgents.ts` adds `AGENT_ERROR.withdrawScope` and `agentWithdrawResultSchema`; `client/public/llms.txt` lists the route and corrects the acting sentence (pinned in `scripts/llmsTxt.test.ts`). No schema, migration, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change. Proof: 12 new route tests in `server/seekerAgentRequests.test.ts` and the new llms.txt pins failed first (route absent, old sentence) then pass; affected agent suites 150/150; a real-MySQL check through the real Express route and real store on local MySQL 8 withdrew its own request (balance 0→1, one `withdrawal_refund` row, audit detail `request 14`), a retry left balance 1 and one refund, another account's grant answered 404 and a grant without `send` answered 403 (rows cleaned up). Gate on the branch merged with main `10f881262`: `pnpm check` 0, token audit OK, migration lint 0, deploy triggers OK, `pnpm build` 0; full local vitest 24,349 passed / 59 skipped / 7 failed in 7 files outside this diff (4 server files pass alone; 3 are the known local script-process failures). Unverified until the deploy: live `POST /api/agent/v1/requests/1/withdraw` with an unknown valid-shaped key answers 401 (instead of 404) and live `/llms.txt` names the route.
