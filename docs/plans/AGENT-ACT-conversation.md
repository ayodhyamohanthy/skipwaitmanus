# AGENT-ACT-conversation: an agent acting for a seeker cannot read or reply in the accepted referral conversation (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-conversation` / Tier 2 |
| Lane / branch | `agent-act-conversation` / `agent/queue/agent-act-conversation` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `51bcc2a80` (live reads 2026-12-19), D-634 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." Once
a referral request is accepted, the seeker and the referrer talk in its private conversation
(`GET` and `POST /api/company-referrals/:requestId/conversation`). `GET /api/agent/v1/requests`
even tells an agent `unreadMessageCount`, `referrerMessage` and `attachmentCount` on the request,
yet the agent API has no route to read the message bodies or send a reply; the person must open
`/conversation/:id` and type every message. An accepted referral's scheduling, questions and
follow-up happen in that thread.

Live evidence, 19 Dec 2026, with a well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/company-referrals/1/conversation` (same Bearer) | `401 {"error":"Sign in to open this private conversation"}` (route ignores the grant bearer) |
| `POST https://skipwait.me/api/company-referrals/1/conversation` with `{"body":"hello"}` (same Bearer) | `401 {"error":"Sign in to send a private message"}` (route ignores the grant bearer) |
| `GET /api/agent/v1/requests/1/conversation`, `POST /api/agent/v1/requests/1/conversation` | `404 {"error":"Not found"}` (no agent conversation route) |
| `GET https://skipwait.me/api/company-referrals/1/conversation` signed out | `401 {"error":"Sign in to open this private conversation"}` |

Code facts on `51bcc2a80`:

- `server/privateReferralRoutes.ts:1900` is the conversation `GET`: session identity only
  (`deps.resolveIdentity`), block check (`isRequestBlocked`), `listReferralConversation`
  (participants only; marks received messages read), optional
  `getApprovedReferralProgressStatus`, and the response
  `{ messages: flagMoneyRequestMessages(messages), progressStatus, referenceId }` (`:1919-1920`).
  `:1928` is the `POST`: session identity only, the 30-messages-per-hour sender limit
  (`countRecentMessagesBySender`, `:1933-1935`), trimmed non-empty body up to 3,000 characters
  (`:1936-1939`), block check (`:1940-1944`), `sendReferralConversationMessage` (`:1945-1946`),
  the audit event with `bodyLength` only (`:1947`) and the money-request guard
  (`isGuardedMoneyRequest`, `:1948`); `201 { message }`.
- `server/db.ts:5366` `authorizeApprovedReferralConversation` admits only the seeker and the
  accepted referrer after acceptance; `:5464` `listReferralConversation` returns
  `{ id, body, createdAt, isMine }` — no sender identity — and marks the recipient's messages
  read; `:5475` `sendReferralConversationMessageTx` inserts the message and its `message_new`
  notification in one transaction; `:5483` `sendReferralConversationMessage`.
- The `messages` table already carries `idempotencyKey` and `requestFingerprint` with the unique
  index `messages_sender_idempotency_unique(senderId, idempotencyKey)`
  (`drizzle/schema.ts:1906`). The direct-message route requires an `Idempotency-Key` header
  matching `/^[\x21-\x7E]{16,64}$/` (`server/dmRoutes.ts:94-95`, 428 when missing) and
  `sendDirectMessage` (`server/db.ts:5698`) dedupes on `(senderId, idempotencyKey)` with a
  `requestFingerprint`, returning `{ id, replayed: true }` for the same body and a conflict for
  another body. The conversation path does not use those columns yet; no schema or migration is
  needed.
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/companies`,
  `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and `/checkout-intent`; `requestView`
  exposes `referrerMessage` (`:169`), `unreadMessageCount` (`:170`) and `attachmentCount` (`:171`)
  but no conversation route, read or write. `AGENT_SCOPES = ["lookup", "draft", "send"]`
  (`shared/seekerAgents.ts:23`); `MCP_TOOLS` (`server/mcpServer.ts`) is `search_jobs`,
  `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask`, with no conversation
  tool.
- The seeker UI is `client/src/lib/threadApi.ts:218` (`loadConversation`) and `:222-223`
  (`sendConversationMessage`), used by `client/src/pages/ReferralConversation.tsx`.
- `client/public/llms.txt:51` says acting for a person happens only inside their signed-in account
  and `:67` lists the grant REST surface with no conversation path. The agent switches are live:
  `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).

What a seeker hits: an assistant working on their accepted referral sees that unread messages
exist and what the referrer wrote at acceptance, but cannot read the thread or answer the
referrer's question; the person must switch to the site for every message. D-620 registers the
missing agent withdraw path, D-627 the reconfirm and clarification paths, D-629 interests and
D-630 the confirm-referred path; this row is the parallel missing path for the conversation itself.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes behind the existing switch (`deps.enabled()`,
  404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause and per-grant call
  caps with typed 401/403/429 as the other agent routes answer):
  - `GET /api/agent/v1/requests/:requestId/conversation` — any live grant (no scope, like
    `/requests`); `requestId` a positive integer path parameter else 400. Apply the same block
    check as the person's route (a blocked pair answers the same neutral 404, and a block-check
    failure answers 503), then return the same view the person's conversation GET returns
    (`messages` with `{ id, body, createdAt, isMine }` and the money-request flag, plus
    `progressStatus` and `referenceId`), with `isMine` relative to `grant.userId`; reading marks
    the recipient's messages read exactly as the person's open page does. Foreign, unaccepted or
    unknown requests answer the store's plain refusal (404/409 as today), and the unavailable store
    answers 503. Record one `agent.conversation_read` event carrying only the request id and
    message count — never a message body, name or email.
  - `POST /api/agent/v1/requests/:requestId/conversation` — requires the existing `send` scope
    (`grant.canSend`; otherwise 403 and the store is never touched). Require an `Idempotency-Key`
    header matching the existing direct-message rule (`/^[\x21-\x7E]{16,64}$/`, 428 when missing
    or invalid). Parse `{ body: string }` (trimmed, non-empty, at most 3,000 characters; 400 with
    the person's own plain message otherwise), apply the same block check (neutral 404 / 503),
    the same 30-messages-per-hour sender rate limit (`countRecentMessagesBySender`, 429 with
    `Retry-After`), and the money-request guard (`isGuardedMoneyRequest` → `chat.money_request_detected`
    audit with `bodyLength` only). Call the same send store function through a new dep, extended
    to take the idempotency key: dedupe on the existing `(senderId, idempotencyKey)` unique index
    with a `requestFingerprint` over sender, request and body; the same body replays the stored
    message (`200 { message: { id, body, createdAt, isMine: true }, replayed: true }`) with no
    second notification, while another body or request with the same key answers `409` typed
    conflict. A first send answers `201 { message: { id, body, createdAt, isMine: true }, replayed:
    false }` and creates the message and its `message_new` notification in one transaction, as the
    person's send does. Record one `agent.conversation_message_sent` event with the request id,
    body length and replayed flag only.
- **`server/seekerAgentDeps.ts`**: wire the read/send conversation deps to the existing
  `listReferralConversation`, `getApprovedReferralProgressStatus`, `sendReferralConversationMessage`
  (extended with the optional idempotency key), `countRecentMessagesBySender` and the block check,
  and add them to the `Pick` returned by `createSeekerAgentSourceDeps()`. `server/_core/index.ts`
  already spreads that object into `registerSeekerAgentRoutes`, so it needs no change unless the
  builder finds one. Use `Date.now()` in JS for the rate window, never DB time.
- **`server/db.ts`**: extend `sendReferralConversationMessage` /
  `sendReferralConversationMessageTx` with an optional idempotency key and request fingerprint:
  when a key is given, lock/check the existing `messages` row by `(senderId, idempotencyKey)`
  (same fingerprint → stored `{ id, replayed: true }`; different fingerprint → a typed conflict),
  and insert the message with `idempotencyKey` and `requestFingerprint` set, all inside the same
  transaction as its notification. The person's callers keep passing no key (stored NULL, which
  the unique index permits repeatedly) and keep the unchanged route response.
- **`shared/seekerAgents.ts`**: typed result and conflict/limit error lines and any conversation
  views this needs (whitelisted: id, body, createdAt, isMine, money-request flag and the existing
  progress status/reference id); reuse existing shapes where possible.
- **`server/seekerAgentConversation.test.ts`**: red-first route tests — a live grant reads its
  own accepted conversation and nothing of another account (isMine relative to the grant);
  blocked pairs answer the same neutral 404 and a block-check failure 503; the read marks
  received messages read once and records the audit event without a body; send requires `send`
  and an `Idempotency-Key`, rejects an invalid body, applies the 30/hour limit with `Retry-After`,
  creates one message and one notification on first send, replays the same message without a
  second notification on the same key and body, conflicts on the same key with another body or
  request, refuses a revoked/expired/paused grant and an over-cap call exactly as the existing
  routes do, records the money-request guard for a money-asking message, answers the switch off
  with 404 before identity or store work, and answers 503 when the store is unavailable.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/requests/<id>/conversation` and
  `POST /api/agent/v1/requests/<id>/conversation` on the grant REST surface (read any live grant;
  send needs `send` and an `Idempotency-Key`; same 3,000-character, 30/hour and block rules as the
  person's conversation), and make line 51 truthful: an assistant acts only under that person's
  own live grant and never acts as a referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet** and **`docs/plans/assignments.json`**: Status line and row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no
schema, migration, new scope, switch, environment key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The person's own conversation routes, participant check,
blocks, rate limit, money-request guard and notification stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can read the same accepted conversation the person sees and reply on the same terms,
  and every message the person receives or sends stays in the same thread with the same notice.
- **Truth:** the agent sees the same strict message view and the same plain errors as the person's
  routes; a replay is reported as a replay, never a new message, and no assistant is told a
  message was sent when it was not.
- **Money and consent:** send needs the existing `send` scope, falls under the same 30/hour rate
  limit and money-request guard, and never turns a refusal or a different body into a send; the
  idempotency key rides the existing unique index, so a retry cannot duplicate a message or its
  notification.
- **Failures stay honest:** missing scope, missing/bad key, invalid body, blocked pair, rate limit
  with `Retry-After`, conflict, foreign/unaccepted request, switch off and unavailable store each
  answer a typed error with the next step.
- **Privacy:** the conversation is the grant owner's own; the view never adds sender identity,
  blocks hide both people as today, and audit events carry no message text, name or email.

## Acceptance

- Red-first `server/seekerAgentConversation.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`), the conversation route/rate-limit/money-guard/DM
  integrity suites and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/requests/1/conversation` with an unknown valid-shaped key
  answers 401 instead of 404 and `/llms.txt` names both routes; a signed-in sandbox journey with a
  grant reads its own conversation, sends one message once, replays it to the same message and
  gets the referrer's reply (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` (401),
  `GET/POST https://skipwait.me/api/company-referrals/1/conversation` with a well-formed `swa_`
  bearer (401 each), `GET/POST /api/agent/v1/requests/1/conversation` (404 each),
  `GET https://skipwait.me/llms.txt`.
- `server/privateReferralRoutes.ts:1900-1955`; `server/db.ts:5366,5400,5464-5488,5698`;
  `drizzle/schema.ts:1906`; `server/dmRoutes.ts:94-95,118`; `server/seekerAgentRoutes.ts`
  (`requestView` lines 169-171); `shared/seekerAgents.ts:23`; `server/mcpServer.ts`;
  `client/src/lib/threadApi.ts:218,222-223`; `client/public/llms.txt:51,67`;
  `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-019(e), D-437, D-547, D-620, D-627, D-629, D-630, D-085.

## Status

- AGENT-ACT-conversation: done — 1f56c3890 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 25a8 — 2026-12-19 — branch agent/queue/agent-act-conversation. Adds `GET`/`POST /api/agent/v1/requests/:requestId/conversation` behind the existing switch and `agentGuard`: any live grant reads the accepted conversation's whitelisted `isMine`/`progressStatus`/`referenceId` view with the person's participant, block, post-approval and read-marking rules (`agent.conversation_read` carries only request id and message count); sending needs the existing `send` scope, the direct-message `Idempotency-Key` rule (428), the person's 1–3,000-character body, block check, 30-per-hour sender limit with `Retry-After` and money-request guard; `sendReferralConversationMessage` dedupes on the existing `(senderId, idempotencyKey)` unique index with a sender/request/body `requestFingerprint` (same body replays 200 with no second message or notification; another body or request 409 typed conflict). Wired through `createSeekerAgentSourceDeps`; `client/public/llms.txt` lines 51/67 and `scripts/llmsTxt.test.ts` pin both routes and rules. Red first: `server/seekerAgentConversation.test.ts` failed 15/17 before the routes; after 23/23 pass including in-memory store idempotency, notification and read-marking checks; 138 agent/conversation/llms tests plus `agentPaymentGrants` and `agentAutoSendDigest` 42 pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check, scope-check and `pnpm build` pass on main `e57f015d5`. Real server+MySQL proof on the rebuilt bundle: signed-in seeker created a send grant, agent read the empty approved thread, sent once, replayed the same id, conflicted on another body, got 428 without a key, signed-in referrer replied, and the agent read both messages with correct `isMine`; DB showed one message and one notification per send, a 64-char fingerprint, the reply mark-read, and audit details only ids/lengths/replay. Required CI, landing and live readback are recorded on the pull request.
