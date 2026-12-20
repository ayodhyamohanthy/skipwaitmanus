# AGENT-ACT-dms: an agent acting for a seeker cannot read or send the person's direct messages (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-dms` / Tier 2 |
| Lane / branch | `agent-act-dms` / `agent/queue/agent-act-dms` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `5989e243c` (live reads 2026-12-20), D-867 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Direct messages are the live member-to-member conversation on `/messages`: a signed-in person
lists their threads, opens a thread and sends a message. The DM routes check the session only,
and the grant API has no DM route, so an assistant that manages the person's referral requests
cannot read their messages or reply to a member.

Live evidence, 20 Dec 2026 (API `1bdd8b3e7`, web `cb156940c`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/me` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/dms/threads` (same Bearer) | `401 {"error":"Sign in to see your direct messages"}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/dms/threads/1` (same Bearer) | `401 {"error":"Sign in to open your direct messages"}` |
| `POST https://skipwait.me/api/dms/threads/1` (same Bearer) | `401 {"error":"Sign in to send a direct message"}` |
| `GET https://skipwait.me/api/agent/v1/dms` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/dms/threads` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/dms/threads/1` | `404 {"error":"Not found"}` |

Code facts on `5989e243c`:

- `server/dmRoutes.ts:59` `GET /api/dms/threads` (answers `{ threads }` from
  `listDmThreads(identity.account.id)` with `Cache-Control: private, no-store`), `:69`
  `GET /api/dms/threads/:userId` (answers `{ thread: { ...thread, messages:
  flagMoneyRequestMessages(thread.messages) }, sendBlock: dmSendBlockFor(gate) }`; 400 for a
  non-positive or self id, 404 `"No direct messages with this member yet"`), `:84`
  `POST /api/dms/threads/:userId` (requires an `Idempotency-Key` header matching
  `^[\x21-\x7E]{16,64}$` — 428 without it; body 1-3,000 chars; 404 `"This member is not
  available"`; the referrer gate and mutual-follow gate answer 403 with the block, or 429 with
  `Retry-After` past the hourly refusal limit; 30 messages per hour per sender; answers
  `201 { message }` or `200 { message }` on an idempotent replay; records `dm.sent` and
  `chat.money_request_detected`). Every route authenticates with `deps.resolveIdentity(req)`
  only (session).
- `server/db.ts:5747-5748` `DmThreadSummary` (`counterpartUserId`, `counterpartLabel`,
  `lastMessageBody`, `lastMessageIsMine`, `lastMessageAt`, `unreadCount`) and `DmThreadMessage`
  (`id`, `body`, `createdAt`, `isMine`); `:5705` `isMutualFollow`, `:5756` `dmThreadExists`,
  `:5762` `dmRecipientExists`, `:5768` `listDmThreads`, `:5785` `listDmThread` (marks the
  reader's unread messages read), `:5797` `sendDirectMessage` (locks the pair, checks the
  referrer gate, mutual follow and the 30-per-hour quota window, inserts the message and the
  recipient's `message_new` notification, and replays the same `Idempotency-Key`).
- `shared/directMessages.ts:19,26,35` `DM_FOLLOW_REQUIRED`; `:51` `ReferrerDmGate`; `:62,65`
  `DmSendBlock` and `dmSendBlockFor`; `server/dmReferrerGate.ts:101,105,135`
  `DirectMessageReferrerGateError`, `assertReferrerDmGateOpen`, `loadReferrerDmGate` (D-012(3):
  a referrer involved opens only after they accepted a request linking the two);
  `server/dmRefusalLimit.ts:22-28,44` `DM_REFUSAL_LIMIT_PER_HOUR = 10`, `DM_REFUSAL_WINDOW_MS`,
  `DM_REFUSAL_LIMITED_REASON`, `DM_REFUSAL_LIMIT_ERROR`, `isDmRefusalLimited`,
  `countRecentDmRefusals`; `server/chatMoneyGuard.ts:9,18` `isGuardedMoneyRequest`,
  `flagMoneyRequestMessages`.
- The grant surface (`server/seekerAgentRoutes.ts`, 50 `/api/agent/v1/*` routes) has the
  accepted-referral conversation routes (`:649` `GET /api/agent/v1/requests/:requestId/conversation`,
  `:707` `POST /api/agent/v1/requests/:requestId/conversation`, AGENT-ACT-conversation D-634) and
  no DM route. `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and `send`;
  `:414` `AGENT_ERROR` holds the plain refusal sentences. `server/mcpServer.ts` exposes
  `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with
  no DM tool.
- The live UI is `client/src/pages/goal/messages/GoalMessages.tsx:142,157,181` (`/messages`:
  loads `/api/dms/threads`, opens `/api/dms/threads/:userId`, sends with an `Idempotency-Key`).
- `client/public/llms.txt:51` describes acting without direct messages, and `:66` lists the
  grant REST surface with no DM path.

What a seeker hits: the person tells their assistant "read my messages and reply to the last
person who wrote to me". The assistant can read the person's referral requests and accepted
referral conversations, but cannot list their direct-message threads, open a thread or send a
message; the person must open `/messages` and do it by hand. D-620, D-627, D-629, D-630, D-634,
D-635, D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858 and D-863 registered
the other missing agent actions; this is the parallel missing path for direct messages. Account
preferences, follows, invite claims and company claims are covered by other rows or
open pull requests (feedback is AGENT-ACT-feedback, D-973); safety reports, account deletion and the privacy opt-ins (open to referrals,
referrer-search visibility) stay in the person's own signed-in session.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/dms/threads`: any live grant (no scope); calls
    `deps.dms.listThreads(grant.userId)` and answers `200 { threads: [...] }` parsed with the
    shared strict schema (the same fields the person's route returns: `counterpartUserId`,
    `counterpartLabel`, `lastMessageBody`, `lastMessageIsMine`, `lastMessageAt`, `unreadCount`;
    never another account's threads).
  - `GET /api/agent/v1/dms/threads/:userId`: any live grant; `userId` must match
    `^[1-9]\d{0,9}$` and fit a positive 32-bit integer (else 400 `"Invalid member"`); a self id
    answers 400 `"You cannot message yourself"`; calls `deps.dms.thread(grant.userId, userId)`
    and answers `200 { thread, sendBlock }` with the same `flagMoneyRequestMessages` flag and
    `dmSendBlockFor` gate the person's route returns; no thread answers 404 `"No direct messages
    with this member yet"`.
  - `POST /api/agent/v1/dms/threads/:userId`: needs the existing `send` scope (`grant.canSend`);
    without it answers `403 { error: AGENT_ERROR.dmsScope }` and never touches the store.
    Requires an `Idempotency-Key` header matching `^[\x21-\x7E]{16,64}$` (428 `"A valid
    Idempotency-Key header is required"`), a body 1-3,000 chars (400 `"Write a message before
    sending"` / `"Messages can be up to 3,000 characters"`), a valid recipient (404 `"This member
    is not available"`), the same referrer gate, mutual-follow gate, hourly refusal limit
    (403 with the block, or 429 with `Retry-After`), 30-per-hour sender limit (429) and
    idempotent replay (`201 { message }` or `200 { message }`) as the person's route, through
    the same `sendDirectMessage` store function (never re-implement the gates or quota). Record
    the same `dm.sent` and `chat.money_request_detected` audit events with only the body length
    and thread-started flag — never the message body or the counterpart's label.
  - Map the store's errors as the person's route does (403 block, 409 conflict, 429 rate limit
    with `Retry-After`, 404 not available, 500 fallback); a missing dep answers 503 with a plain
    message. No new scope, column, migration, switch or consent screen.
- **`server/seekerAgentDeps.ts`**: add an optional `dms` dep (`listThreads(userId)`,
  `thread(userId, counterpartUserId)`, `send(userId, counterpartUserId, body, idempotencyKey)`,
  `threadExists`, `recipientExists`, `mutualFollow`, `referrerGate`, `recentRefusals`) to
  `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to the same `db` functions and `loadReferrerDmGate` /
  `countRecentDmRefusals` the person's routes use, and add `"dms"` to the function's return
  `Pick`. `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes`
  and needs no change.
- **`shared/seekerAgents.ts`**: add `dmsScope: "This agent cannot send direct messages"` to
  `AGENT_ERROR`; add strict `agentDmThreadSummarySchema`, `agentDmThreadMessageSchema`,
  `agentDmThreadsResponseSchema`, `agentDmThreadResponseSchema` and
  `agentDmSendResponseSchema` so the agent view is one contract.
- **`server/seekerAgentDms.test.ts`**: red-first route tests — any live grant lists only its own
  threads; a grant with `send` sends with the exact `grant.userId`, recipient and idempotency
  key and answers 201, and a replay answers 200; a grant without `send` answers 403 and never
  calls the store; a missing or malformed `Idempotency-Key` answers 428; an empty or >3,000-char
  body answers 400; an invalid or self id answers 400; a missing recipient answers 404; the
  referrer gate, mutual-follow gate and refusal limit answer 403/429 with the same blocks and
  `Retry-After`; the agent switch off answers 404 before identity or store work; revoked,
  expired, paused grants and calls over the per-grant cap are refused as the existing routes
  refuse them; an unavailable dep answers 503; audit events carry only the body length and
  thread-started flag.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/dms/threads`,
  `GET /api/agent/v1/dms/threads/<id>` and `POST /api/agent/v1/dms/threads/<id>` on the grant
  REST surface (any live grant reads the grant owner's own direct-message threads; sending needs
  the `send` scope and follows the same `Idempotency-Key`, 3,000-character, 30-per-hour,
  mutual-follow and referrer-gate rules as the person's own `/messages`), and make line 51
  truthful: an assistant also reads and sends the person's direct messages under their own live
  grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, feedback, follows, invite claims, company
claims, safety reports, account deletion and the privacy opt-ins (open to referrals,
referrer-search visibility) are out of scope. No MCP tool change (MCP stays read plus
`propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change. The person's own DM routes and
store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can list the person's threads, open one and send a message with the same gates,
  limits, idempotency and plain errors as `/messages`.
- **Truth:** the agent gets the store's own thread rows and the same block and refusal answers;
  a message the person cannot send is refused the same way.
- **Money and consent:** a direct message spends no credit and changes no price; the routes need
  the existing `send` scope (no new scope) and act only on the grant owner's own account.
- **Failures stay honest:** missing scope, missing or malformed key, invalid id, empty or long
  body, a gate block, a refusal limit, either switch off, a revoked/expired/paused grant and an
  unavailable store each answer a typed error with the next step.
- **Privacy:** only the grant owner's own threads leave the API; the audit detail never carries
  the message body or the counterpart's label, and the money-request flag is the same one the
  person's route returns.

## Acceptance

- Red-first `server/seekerAgentDms.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentDms`, `seekerAgentRequests`, `seekerAgents`,
  `seekerAgentSend`, `seekerAgentAutoSend`), `server/dmRoutes.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/dms/threads` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant lists a thread and sends a message (e2e or route test on the real
  server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `1bdd8b3e7`, web `cb156940c`): `GET
  https://skipwait.me/api/agent/v1/me` with a well-formed `swa_` bearer (401 `This agent key is
  not valid`); `GET https://skipwait.me/api/dms/threads` (401 `Sign in to see your direct
  messages`), `GET https://skipwait.me/api/dms/threads/1` (401 `Sign in to open your direct
  messages`) and `POST https://skipwait.me/api/dms/threads/1` (401 `Sign in to send a direct
  message`) with the same bearer; `GET https://skipwait.me/api/agent/v1/dms`, `GET
  https://skipwait.me/api/agent/v1/dms/threads` and `POST
  https://skipwait.me/api/agent/v1/dms/threads/1` (404 each); `GET https://skipwait.me/llms.txt`.
- `server/dmRoutes.ts:13-30,59,69,84,94-95,117`; `server/db.ts:5705,5747-5748,5756,5762,5768,5785,5797`;
  `shared/directMessages.ts:19,26,35,51,62,65`; `server/dmReferrerGate.ts:101,105,135`;
  `server/dmRefusalLimit.ts:22-28,44`; `server/chatMoneyGuard.ts:9,18`;
  `server/seekerAgentRoutes.ts:649,707`; `server/seekerAgentDeps.ts`;
  `shared/seekerAgents.ts:28,414`; `server/mcpServer.ts`;
  `client/src/pages/goal/messages/GoalMessages.tsx:142,157,181`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863, D-085.

## Status

- AGENT-ACT-dms: done — 873f6cb8a — new-provider-18/deepseekv4.1-flash-1214 · ddac (takeover from DeepSeek V4.1 Flash · 2daa) — 2026-12-20 — branch agent/queue/agent-act-dms
- Evidence: `GET /api/agent/v1/dms/threads`, `GET /api/agent/v1/dms/threads/:userId` and `POST /api/agent/v1/dms/threads/:userId` (`send` scope; `Idempotency-Key`, 1-3,000-char body, same `sendDirectMessage` store, referrer gate, mutual-follow gate, refusal limit, 30-per-hour sender limit and idempotent replay) in `server/seekerAgentRoutes.ts`, wired in `server/seekerAgentDeps.ts` to `listDmThreads`/`listDmThread`/`sendDirectMessage`/`dmThreadExists`/`dmRecipientExists`/`isMutualFollow`/`loadReferrerDmGate`/`countRecentDmRefusals`; `AGENT_ERROR.dmsScope`/`dmsKey`/`dmsUnavailable` and strict schemas in `shared/seekerAgents.ts`; `llms.txt` and `scripts/llmsTxt.test.ts` updated. Red-first `server/seekerAgentDms.test.ts` 15/15 (14 failed before the routes); 20 focused agent, DM and llms suites 479/479, including the new company-suggestion and referral-proof suites; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on merge `8362b676c` with main `2dc4e3301`; merged current main and resolved the `llms.txt`, `seekerAgentDeps.ts`, `seekerAgentRoutes.ts` and `seekerAgents.ts` conflicts while preserving alert channels, company suggestions and referral proof; PR #3994; required CI, landing and live readback are recorded on the pull request.
