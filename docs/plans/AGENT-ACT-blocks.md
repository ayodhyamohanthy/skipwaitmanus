# AGENT-ACT-blocks: an agent acting for a seeker cannot see, add or remove their blocks (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-blocks` / Tier 2 |
| Lane / branch | `agent-act-blocks` / `agent/queue/agent-act-blocks` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `3665fafca` (live reads 2026-12-19), D-722 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Blocking is the live safety control in that set: a signed-in person lists and removes their blocks
from Settings (`GET /api/blocks/mine`, `DELETE /api/blocks/:id`) and can block the other
participant of a conversation from `/report` (`POST /api/blocks` with `{ "referralRequestId": id }`).
The block routes check the session only, and the grant API has no block route, so an assistant that
can now read and answer an accepted conversation (`AGENT-ACT-conversation`) cannot list, add or
remove a block on the person's behalf.

Live evidence, 19 Dec 2026, sending a well-formed but unknown `swa_…` grant key as the Bearer
token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/blocks/mine` (same Bearer) | `401 {"error":"Sign in to view your blocks"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/blocks` with `{}` (same Bearer) | `401 {"error":"Sign in to block members"}` |
| `DELETE https://skipwait.me/api/blocks/1` (same Bearer) | `401 {"error":"Sign in to manage blocks"}` |
| `GET https://skipwait.me/api/agent/v1/blocks` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/blocks` | `404 {"error":"Not found"}` |
| `DELETE https://skipwait.me/api/agent/v1/blocks/1` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/block` | `404 {"error":"Not found"}` |

Code facts on `3665fafca`:

- `server/blocksRoutes.ts`: `defaultBlockUser` (`:37`) writes one canonical pair row idempotently under
  a transaction and both recipients' push gates (an existing pair returns `created: false`);
  `defaultUnblockUser` (`:63`) deletes only a block owned by the caller; `defaultListBlocks` (`:71`)
  returns the caller's blocks newest first; `defaultFindCounterpart` (`:77-85`) resolves the other
  participant of a referral request only when the caller is its seeker or referrer and refuses
  otherwise (`"This conversation is not available"`, `"This conversation does not have another
  participant yet"`). `BlockCheckUnavailableError` maps to `503 {"error":"Blocking is temporarily
  unavailable"}`. The person's routes are at `:168` `POST /api/blocks` (`referralRequestId` or
  `blockedUserId`, optional reason ≤ 255; `201` new / `200` already blocked with `{ blocked, created,
  id, blockedUserId }`; 400/404/503 plain errors), `:202` `GET /api/blocks/mine` (`{ blocks }`),
  and `:214` `DELETE /api/blocks/:id` (`{ unblocked: true }`; 404 when not owned); mounted at
  `server/_core/index.ts:592`. `BlockEntry` (`server/blocksRoutes.ts:11`) is `{ id, blockedUserId,
  reason, createdAt }`; a block hides both people everywhere, including delivery.
- The person UI is live: `client/src/components/settings/settingsApi.ts:191,195` calls
  `GET /api/blocks/mine` and `DELETE /api/blocks/:id`, rendered by
  `client/src/pages/goal/settings/privacyPanels.tsx:27-44` (block list and Unblock), and
  `client/src/pages/goal/support/GoalReport.tsx:154` blocks the conversation's other participant
  with `POST /api/blocks { referralRequestId }`.
- The grant surface (`server/seekerAgentRoutes.ts:414` `agentGuard`; routes `:428-1486` `/me`,
  `/requests`, withdraw, conversation, progress, outcomes, reconfirm, confirm-referred,
  pre-accept-question, interests, job-alerts, companies, prices, drafts, checkout-intent) has no
  block route. `shared/seekerAgents.ts:27` has scopes `lookup`, `draft`, `send`; `AGENT_ERROR`
  (`:295-299`) holds the plain refusal sentences. MCP's tools (`server/mcpServer.ts:33-65`) are
  read plus `propose_ask`, with no block tool, and MCP stays read plus `propose_ask` (writes live
  on the REST grant surface, as AGENT-ACT-withdraw records). `wrangler.jsonc:87-89` has the agent
  switches live (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`); `client/public/llms.txt:51,67` describes acting with no
  block path.
- Safety reports (`POST /api/safety-reports`, `GET /api/safety-reports/mine`,
  `server/safetyRoutes.ts:32,50`) stay in the person's own signed-in session: a report is a
  free-text accusation with an urgent flag and human review, not an idempotent block toggle. This
  row does not add an agent report path.

What a seeker hits: the person's assistant reads an accepted conversation (now available through
`GET /api/agent/v1/requests/:id/conversation`) and sees harassment or unwanted contact; the person
says "block them". The assistant can list requests and messages but cannot see, add or remove the
block in Settings, so it must send the person to `/settings` or `/report`. D-620, D-627, D-629,
D-630, D-634, D-635, D-640 and D-701 registered the other missing agent actions; this is the
missing safety control on the same conversation.

## What to build (`owns`)

- **`server/blocksRoutes.ts`**: export the four existing default helpers (`defaultBlockUser`,
  `defaultUnblockUser`, `defaultListBlocks`, `defaultFindCounterpart` under clear exported names)
  so the agent route calls the exact person block transaction, ownership delete, list and
  counterpart check. No behavior change to the three person routes; the exported functions stay
  the same code and error messages.
- **`server/seekerAgentRoutes.ts`**: add three routes behind the existing switch (`deps.enabled()`,
  404 when off), `agentGuard` and an explicit route-level `rateLimit` limiter (`blockLimit`, like
  `withdrawLimit`/`interestLimit`) beside the per-grant call caps:
  - `GET /api/agent/v1/blocks`: any live grant (no scope); answers `200 { blocks: [{ id, reason,
    createdAt }] }` newest first by calling the shared list for `grant.userId`. The whitelist
    deliberately omits `blockedUserId` and never carries a name, email or other account id: the
    agent learns only its own block reference, reason and date.
  - `POST /api/agent/v1/blocks`: needs the existing `send` scope (`grant.canSend`); without it
    answers `403 { error: AGENT_ERROR.blocksScope }` and never touches the store. The body is
    strict `{ referralRequestId: positive integer, reason?: string ≤ 255 }`; no `blockedUserId`
    field is accepted (the agent blocks through its own conversation reference and never sees a
    member id). Invalid body answers 400 with the person's plain messages (`"Choose who to block"`,
    `"Invalid conversation reference"`, `"Keep the reason under 255 characters"`). Resolve the
    counterpart with the shared `findCounterpart(grant.userId, referralRequestId)` then call the
    shared block transaction with `grant.userId`, that counterpart id and `reason ?? null`; answer
    `201 { blocked: true, created: true, id }` for a new block and `200 { blocked: true, created:
    false, id }` for an existing one (idempotent re-block, no second row). Map
    `BlockCheckUnavailableError` to 503 `"Blocking is temporarily unavailable"` and the store's
    conversation refusals to the person's 400/404 plain messages.
  - `DELETE /api/agent/v1/blocks/:blockId`: needs `send`; `blockId` must be a positive 32-bit
    integer (else 400 `"Invalid block reference"`); call the shared ownership delete for
    `grant.userId` and `blockId`; answer `200 { unblocked: true }`; another account's or missing
    block answers 404 `"This block could not be found"`; unavailable 503.
  - Audit one event per call (`agent.blocks_list`, `agent.block_create`, `agent.block_remove`) with
    outcome `success` / `denied` / `failure`; the detail names only the request id or block id and
    `created` — never the reason text, the other account id, a name or an email.
- **`server/seekerAgentDeps.ts`**: add an optional `blocks` dep to `SeekerAgentRouteDeps`
  (`list`, `block`, `unblock`, `findCounterpart`, all on the grant's user id) and wire it in
  `createSeekerAgentSourceDeps()` to the exported helpers from `server/blocksRoutes.ts`, adding
  `"blocks"` to the return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `blocksScope: "This agent cannot manage blocks"` to
  `AGENT_ERROR` and strict schemas/types for the block list and create answers; no new scope.
- **`server/seekerAgentBlocks.test.ts`**: red-first route tests — any live grant lists only its own
  blocks and the response carries no `blockedUserId`, name or email; a grant with `send` blocks
  the counterpart of its own request (the shared block is called with the grant owner's user id,
  the counterpart id and validated reason); a repeat answers 200 with `created: false` and no
  second block; a grant without `send` answers 403 on create and delete and never calls the
  store; invalid body, invalid or zero ids and an overlong reason answer 400; a foreign or
  unrealized conversation answers the store's plain message; unavailable blocks answer 503;
  unblocking an owned block answers 200, another account's or missing block 404; the agent switch
  off answers 404 before identity or store work; revoked, expired or paused grants and calls over
  the per-grant cap are refused as the existing routes refuse them; each outcome records an audit
  event with no reason text and no other account id.
- **`client/public/llms.txt`**: list `GET` and `POST /api/agent/v1/blocks` and `DELETE
  /api/agent/v1/blocks/<id>` on the grant REST surface (any live grant lists the grant owner's own
  blocks as `{ id, reason, createdAt }`; adding a block needs the `send` scope and a
  `referralRequestId` from the person's own conversation, never a member id, and the same block
  hides both people as on the site; removing a block needs the `send` scope and the block id), and
  make line 51 truthful that an assistant can list, add and remove the person's blocks under their
  own grant. Safety reports stay in the person's own signed-in session.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Out of scope: safety reports, blocking by raw member id, any MCP
tool change (MCP stays read plus `propose_ask`), schema, migration, new scope, switch, environment
key, dependency, price, money, refund, login, identity, privacy or legal-text change. The person's
own block and report routes and the block store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same block list, add and remove the person can do in Settings and on
  `/report`, and both see the same blocks and plain errors.
- **Truth:** the agent gets the store's own `created` flag and plain messages; a repeated block is
  reported as already present, never as a new block, and no block is ever created twice.
- **Money and consent:** blocks cost nothing and change no price; writes need the existing `send`
  scope, act only on the grant owner's own conversations and blocks, and cannot name an arbitrary
  member id.
- **Safety and privacy:** a block hides both people everywhere including delivery; the agent never
  learns the other account id, name or email; no reason text or identity reaches the audit detail;
  a person can unblock themselves from Settings or with the agent.
- **Failures stay honest:** missing scope, invalid input or id, a foreign conversation, another
  account's block, the switch off, a revoked/expired/paused grant and an unavailable store each
  answer a typed error with the next step.

## Acceptance

- Red-first `server/seekerAgentBlocks.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentBlocks`, `seekerAgentRequests`, `seekerAgents`,
  `seekerAgentSend`, `seekerAgentAutoSend`), `server/blocksRoutes.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/blocks` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant lists, adds and removes a block on its own conversation (e2e or route test
  on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_`
  bearer (401 `This agent key is not valid`); `GET /api/blocks/mine`, `POST /api/blocks` and
  `DELETE /api/blocks/1` with the same bearer (401 session-only messages);
  `GET`/`POST /api/agent/v1/blocks`, `DELETE /api/agent/v1/blocks/1` and
  `POST /api/agent/v1/requests/1/block` (404 each); `GET https://skipwait.me/llms.txt`.
- `server/blocksRoutes.ts:11,37,63,71,77-85,168,202,214`; `server/_core/index.ts:533,592`;
  `server/seekerAgentRoutes.ts:414,428-1486`; `shared/seekerAgents.ts:27,295-299`;
  `server/mcpServer.ts:33-65`; `client/src/components/settings/settingsApi.ts:191,195`;
  `client/src/pages/goal/settings/privacyPanels.tsx:27-44`;
  `client/src/pages/goal/support/GoalReport.tsx:154`; `server/safetyRoutes.ts:32,50`;
  `client/public/llms.txt:51,67`; `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-085.

## Status

- AGENT-ACT-blocks: registered — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 3c65 — 2026-12-19 — CEO review; row registered from live evidence; build, tests and live readback pending.
- AGENT-ACT-blocks: done — 7065841b3 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5dea — 2026-12-19 — branch agent/queue/agent-act-blocks (D-443 (2), D-722). Exports the four existing block helpers from `server/blocksRoutes.ts` (no behaviour change) and adds `GET /api/agent/v1/blocks`, `POST /api/agent/v1/blocks` and `DELETE /api/agent/v1/blocks/:blockId` behind the existing agent switch, `agentGuard` and a route-level `blockLimit`: any live grant lists the owner's own blocks as the strict whitelist `{ id, reason, createdAt }` (no member id, name or email); create needs the `send` scope (403 `AGENT_ERROR.blocksScope`), accepts strict `{ referralRequestId, reason? }` (never a member id), calls `findCounterpart` and the shared block transaction and answers 201 `created: true` or 200 `created: false` on a re-block; delete needs the `send` scope and the owner's own block id and answers `{ unblocked: true }` or the store's 404. `BlockCheckUnavailableError` and unwired deps answer 503 "Blocking is temporarily unavailable"; one audit event per call (`agent.blocks_list` / `agent.block_create` / `agent.block_remove`) names only the request id or block id and `created`. `shared/seekerAgents.ts` adds `blocksScope` and strict list/create/remove answer schemas; `server/seekerAgentDeps.ts` wires `blocks` to the exported helpers; `client/public/llms.txt` lists `/blocks` and `/blocks/<id>` and states the acting sentence (pinned in `scripts/llmsTxt.test.ts`). No schema, migration, new scope, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Proof: 19 red-first tests in `server/seekerAgentBlocks.test.ts` fail before the routes then pass (19/19); `seekerAgentRequests` 76, `seekerAgents` 28, `seekerAgentSend` 17, `seekerAgentAutoSend` 16, `blocksRoutes`, `scripts/llmsTxt` 21/21 all green; `pnpm check` 0, `pnpm build` 0, token audit OK, migration lint OK, deploy triggers OK, scope-check 9 owned paths; a real-MySQL composed check through the real Express agent routes and real block store passed (empty list, block 201 with a real `userBlocks` row, re-block 200 `created: false` with one row, strict whitelist keys, no-send 403, foreign conversation 404, foreign delete 404, delete 200 removes the row, missing delete 404, audit events without reason text or other identity; rows cleaned up). Unverified until deploy: live `GET /api/agent/v1/blocks` with an unknown valid-shaped key answers 401 (not 404) and live `/llms.txt` names the routes.
