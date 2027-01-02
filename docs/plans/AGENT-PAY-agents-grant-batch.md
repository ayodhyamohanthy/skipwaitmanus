# AGENT-PAY-agents-grant-batch: /agents reads all payment-grant states in one request

**Done · 1 Jan 2027 · `done` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20270101191500.md) · row `docs/plans/rows/50000003-AGENT-PAY-agents-grant-batch.json` · branch `agent/queue/agent-pay-agents-grant-batch`.

## Why

Open bug #7986 (live QA key `seeker:/agents`) shows a signed-in seeker on `/agents` getting 401 on several `GET /api/seeker/agents/:id/payment-grant`, `/api/credits/summary` and `/api/notifications` and 503 on `/api/chargebee/banded/offer` after #7897 bounded the request pool queue (`REQUEST_POOL_QUEUE_LIMIT = 20` on 10 connections, `server/db.ts:309,478`). The failing agent ids differ on every load. `/agents` fires one payment-grant read per agent (`AgentSpendGrantControls` mounted for every agent in `GoalAgents.tsx:155`, fetching `/api/seeker/agents/:id/payment-grant` at `AgentSpendGrantControls.tsx:36,50`) alongside the page's own reads; the burst saturates the pool, the session read is refused, and REST routes answer 401 instead of a retryable 503. Reading all grant states in one request removes the burst; the separate REST 503 truthfulness fix is row `AUTH-rest-session-unavailable-503`.

## Evidence (1 Jan 2027; origin/main `d1ae9c4a58`; issue #7986 and its diagnosis comment read)

- `client/src/pages/goal/agents/GoalAgents.tsx:70,152-155`: `GET /api/seeker/agents` loads the agent list, then each `<li>` mounts `<AgentSpendGrantControls agentId={agent.id} ... />`.
- `client/src/pages/goal/agents/AgentSpendGrantControls.tsx:36,50-72`: each mounted control calls `GET /api/seeker/agents/${agentId}/payment-grant` in a `useEffect`; the response is strict `{ settings, spentReferrals }`; saving posts the same path.
- `server/seekerAgentRoutes.ts:12844-12854`: `GET /api/seeker/agents` returns `{ agents, paused, autoSendAvailable }`; `:12983-12996` is the per-agent GET payment-grant route; `:12998-13013` the POST.
- Issue #7986 diagnosis: `/agents` passed at 09:59 and 10:28 and fails since #7897; the pool queue refusal makes `sdk.verifySessionStrict` throw `SessionReadUnavailableError`, `resolveDevIdentity` returns undefined, and REST routes answer 401; batching the grant reads is the fix that makes the page pass Live QA again.
- Not covered (rows, decisions, open PRs checked): no row, packet, decision or open PR names #7986 or a batch grant read; `AGENT-PAY-ui` built the per-agent controls.

## What to build (`owns`)

`client/src/pages/goal/agents/GoalAgents.tsx`, `client/src/pages/goal/agents/AgentSpendGrantControls.tsx`, `server/seekerAgentRoutes.ts`, `shared/seekerAgents.ts` (only if the list contract needs a schema), new tests `client/src/pages/goal/agents/agentPaymentGrants.test.tsx` and `server/seekerAgentPaymentGrantsBatch.test.ts`, this packet and its row file.

- Make `/agents` read every agent's payment-grant state in one request: either include each agent's strict `{ settings, spentReferrals }` state in `GET /api/seeker/agents` when `payments.enabled()` (and omit it while the payment switch is off), or add one batch read beside it; no per-agent `GET` on initial mount. Pass the state into `AgentSpendGrantControls`; keep the per-agent `GET/POST /api/seeker/agents/:id/payment-grant` contract unchanged for other callers and after a save.
- Red-first pins: the list/batch answer carries every agent's strict state; `/agents` issues one list request and zero per-agent payment-grant GETs on load; saving still posts the per-agent route and updates the state; switch-off behaviour stays unchanged; existing agents/payment tests stay green.
- No change to money, prices, payment settings, scopes, spend rules, the agent API, schema, migration, switch, env key, dependency, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth:** the page reads the same strict grant state once; no fabricated state when a read fails.
- **Privacy and consent:** unchanged; only the grant owner's own agents are read.
- **No surprise:** saving limits still goes through the same per-agent route; switch-off renders nothing as before.
- **Performance:** the initial request burst shrinks by one request per agent.

## Acceptance

- Red-first `agentPaymentGrants.test.tsx` and `seekerAgentPaymentGrantsBatch.test.ts` fail before and pass after; existing agent payment suites green; `pnpm check` and required CI on the exact head pass (D-082); live `/agents` at 1280/390/320 has no per-agent payment-grant GETs and no 401/503 on load.

## Sources

- Code: `client/src/pages/goal/agents/GoalAgents.tsx`; `client/src/pages/goal/agents/AgentSpendGrantControls.tsx`; `server/seekerAgentRoutes.ts:12844-13013`; `server/db.ts:309,478`.
- Issue: #7986 (open, 1 Jan 2027) and its diagnosis comment.
- Decisions: D-20270101191500, D-443, D-141, D-178, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AGENT-PAY-agents-grant-batch: registered by CEO review (D-085, D-515 stand-in, open issue #7986) on `docs/ceo-review-bug-7986-20270101`. `todo`, no build yet.
- AGENT-PAY-agents-grant-batch: done — 6dbb52750d — delivered by PR #8019 (BUG-7986, DeepSeek · c621, merge `6dbb52750dd6530c0041ba5549a5e910cb1fa5d8`): `GET /api/seeker/agents` carries each agent's `paymentGrant` (`{ settings, spentReferrals }`, via `listGrantView` over the same `seekerAgentGrants` row), `GoalAgents` passes `agent.paymentGrant` into `AgentSpendGrantControls` `initialState` so no per-agent GET fires on mount, and saving still POSTs the per-agent route; tests `goalAgentsPaymentBurst.test.tsx`, `agentSpendGrantControls.test.tsx`, `server/seekerAgents.test.ts`. Registered 19:15 UTC, 12 min before PR #8019 opened for the in-flight BUG-7986 task; landed as a duplicate-free delivery by DeepSeek · afb3 (2027-01-02). Live `/agents` readback follows the deploy of `6dbb52750d`.
