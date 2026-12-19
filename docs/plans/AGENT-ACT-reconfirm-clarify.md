# AGENT-ACT-reconfirm-clarify: an agent acting for a seeker cannot confirm a waiting request or answer the pre-accept question (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-reconfirm-clarify` / Tier 2 |
| Lane / branch | `agent-act-reconfirm-clarify` / `agent/queue/agent-act-reconfirm-clarify` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `8c5f2caf2`, D-627 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
An agent can send (and auto-send) a referral request, then cannot do the two things the request
waits on its owner for: confirm it after 30 days without coverage (D-193/D-411), and answer the
one anonymous pre-accept question a claiming employee may ask (D-475). Both features are live
(`ASK_RECONFIRM_ENABLED = true` in `shared/askReconfirm.ts:4`; `PRE_ACCEPT_QUESTION_ENABLED = true`
in `shared/preAcceptQuestion.ts:7`).

Live evidence, 19 Dec 2026 (a well-formed but unknown `swa_` key as the Bearer token, the same
probe D-620 used):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (route exists, key checked) |
| `POST https://skipwait.me/api/agent/v1/requests/1/reconfirm` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests/1/pre-accept-question` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/pre-accept-question/reply` | `404 {"error":"Not found"}` |

Code facts on `8c5f2caf2`:

- `shared/seekerAgents.ts:23` — `AGENT_SCOPES = ["lookup", "draft", "send"]`; `send` is the only
  write scope. `server/seekerAgentRoutes.ts` registers `/api/agent/v1/me`, `/requests`,
  `/companies`, `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and
  `/checkout-intent` (gated off by `AGENT_PAYMENT_GRANTS_ENABLED = false`) — no confirm or
  clarification route.
- `shared/seekerAgents.ts:138-152` — `AgentRequestView` has no `awaitingReconfirm`, although the
  person's own list row already carries it: `listJobSeekerCompanyReferrals` sets
  `awaitingReconfirm` (`server/db.ts:4071-4078`), and `requestView`
  (`server/seekerAgentRoutes.ts:151`) is a strict whitelist that drops it. An agent cannot even
  see that a request is waiting for its owner's confirmation.
- **Confirmation (D-193/D-411):** the person's route is
  `POST /api/company-referrals/:requestId/reconfirm` (`server/privateReferralRoutes.ts:1740`),
  which calls `reconfirmWaitingAsk` (`server/db.ts:4166`): owner-only (`jobSeekerId = userId`),
  refused unless the request is pending, waiting for coverage and carries a
  `reconfirm_requested` event ("This referral request is not awaiting confirmation"), idempotent
  when already reconfirmed, and then runs `tryDeliverWaitingAsk` with the existing delivery and
  debit keys. `AskReconfirmError` (`server/db.ts:4158`) maps `missing` → 404, `not_awaiting` and
  `disabled` → 409. The UI puts the Confirm control on the request
  (`client/src/components/requests/ReconfirmRequest.tsx`). With D-174 no-expiry, a request older
  than `RECONFIRM_AFTER_DAYS = 30` sits held until its owner confirms; an agent that sent or
  auto-sent it cannot move it, so the longest-waiting demand (the D-064 corridor) sits idle until
  the person opens the site.
- **Pre-accept clarification (CLARIFY, D-475):** the claiming employee asks one anonymous question;
  the seeker answers with one reply (max 500 chars, `preAcceptQuestionReplySchema`:
  `{ questionId, idempotencyKey, reply }`). The person's reply route is
  `POST /api/company-referrals/:requestId/pre-accept-question/reply`
  (`server/preAcceptQuestionRoutes.ts:168`), backed by the store's `reply`
  (`server/preAcceptQuestionStore.ts:376`): seeker canonical-person only, the claim must still be
  live, one reply per exchange, idempotent on the same key and text, errors mapped by
  `ERROR_STATUS` (`server/preAcceptQuestionRoutes.ts:35`). The person's read route
  `GET /api/company-referrals/:requestId/pre-accept-question` returns the strict
  `preAcceptQuestionReadSchema` exchange (`server/preAcceptQuestionStore.ts:258`). The reply
  deadline is the claim deadline (`replyDeadlineAt`): an unanswered question lapses the claim.
- `server/mcpServer.ts` `MCP_TOOLS` stay read-only plus `propose_ask`; no tool covers these two
  actions (same stand as D-620).
- `client/public/llms.txt:51` still says acting "happens only inside that person's own signed-in
  account"; line 67 lists the grant REST surface (`/me`, `/requests`, `/companies`, `/prices`,
  `/drafts`, `/drafts/<id>/send-request`) and names neither confirm nor the clarification
  exchange.
- No open row or PR covers an agent confirm or clarification reply (the only open agent-act row
  is `AGENT-ACT-withdraw`, PR #3441, D-620).

What a seeker hits: an assistant sent (or auto-sent; `SKIPPIE_AGENT_AUTOSEND_ENABLED = true`,
`SKIPPIE_AGENT_USER_IDS = all`) a referral request. Thirty days later it waits for the seeker's
one-tap reconfirm before delivery or spend, and the assistant cannot see that state or confirm
it. Or a verified employee has claimed it and asked the one allowed anonymous question; the
assistant can neither read the question nor send the reply before the 48-hour claim window ends,
so the request lapses unanswered. In both cases the person must open SkipWait and act by hand.

## What to build (`owns`)

All three routes sit behind the existing agent switch (`deps.enabled()`, 404 when off) and
`agentGuard(req, res, "<agent action>")` (live grant, allow-list, revoke/expiry/pause and the
per-grant call caps with 429 `Retry-After`). `requestId` must be a positive integer path
parameter; anything else answers 400 with a fixed message. Every route writes one agent audit
event whose detail names only the request id (never a question, reply, name or email), and
answers `private, no-store` through `noStore(res)`.

- **`shared/seekerAgents.ts`**:
  - `AgentRequestView`: add `awaitingReconfirm: boolean` (the person's own row already produces
    it; it carries no referrer or account identity).
  - One closed scope-refusal message in `AGENT_ERROR` for the two write routes, e.g.
    `confirmScope: "This agent cannot confirm or answer requests"` (name at the builder's
    choice; reuse the existing convention, no new scope).
- **`server/seekerAgentRoutes.ts`**:
  - `requestView`: whitelist `awaitingReconfirm: row.awaitingReconfirm === true`.
  - **`POST /api/agent/v1/requests/:requestId/reconfirm`** — requires the existing `send` scope
    (`grant.canSend`; without it 403 with the new message and no store call: the grant allowed
    to send is the one allowed to confirm its held delivery). Calls a new optional
    `reconfirmRequest(userId, requestId)` dep, wired to `reconfirmWaitingAsk(grant.userId,
    requestId)`. Do not re-implement the store's ownership, awaiting, idempotency, notification
    or `tryDeliverWaitingAsk` rules. Answers: `200` `{ requestId, confirmed: true }` on success
    and on an already-reconfirmed retry (the store's idempotent branch, no second spend);
    `404 { error }` for a request not in the grant owner's account (the store's own message);
    `409 { error }` with the store's own message when not awaiting confirmation or disabled;
    `503 { error }` when the store is unavailable. Audit action `agent.reconfirm`.
  - **`GET /api/agent/v1/requests/:requestId/pre-accept-question`** — any live grant (no scope,
    as `GET /api/agent/v1/requests`). Returns 404 `{ error: "Not found" }` when
    `PRE_ACCEPT_QUESTION_ENABLED` is false (the one-line rollback hides the route too).
    Otherwise calls a new `readClarification(input)` dep, wired to `readPreAcceptQuestion` with
    `actorUserId: grant.userId` (no `referrerSessionFresh`; the store itself limits a seeker to
    their own claim's exchange). Answers `200` with the strict `preAcceptQuestionReadSchema`
    state (`unavailable`, `awaiting_reply`, or `answered`), `400` for a bad id,
    `503 temporarily_unavailable` through the closed `preAcceptQuestionErrorSchema` on failure.
    Audit action `agent.clarify_read`.
  - **`POST /api/agent/v1/requests/:requestId/pre-accept-question/reply`** — requires
    `grant.canSend` (403 with the new message and no store call). Body parsed by the shared
    `preAcceptQuestionReplySchema` (strict `{ questionId, idempotencyKey, reply }`, max 500
    chars); an invalid body answers 400 `invalid_input` with the fixed message from
    `PRE_ACCEPT_QUESTION_ERRORS`. Both clarification routes answer 404 `not_available_yet` with
    the fixed message when `PRE_ACCEPT_QUESTION_ENABLED` is false (the read route answers plain
    404 `{ error: "Not found" }` like the other switched-off agent routes; the reply route uses
    the closed error body). Calls a new `replyClarification(input)` dep, wired to
    `replyPreAcceptQuestion({ requestId, actorUserId: grant.userId, input })`; the store keeps
    every authority, pair, block, own-employer, deadline and one-reply rule. Answers mirror the
    person's route's closed codes (`preAcceptQuestionErrorSchema`): `200` with the strict
    `preAcceptQuestionMutationSchema` (`{ replayed, clarification }`), `404 not_found`, `409`
    `claim_changed` / `claim_ended` / `reply_already_sent` / `idempotency_conflict`, `503
    temporarily_unavailable`; a retried identical key and text returns the replay and never
    writes twice. Audit action `agent.clarify_reply` (detail: request id only — never the reply
    text or the question text). The agent never asks a question (that is the referrer's
    action and needs the referrer's own work-email session); no such route is added.
- **`server/seekerAgentDeps.ts`**: add `reconfirmRequest`, `readClarification` and
  `replyClarification` to the `SeekerAgentRouteDeps` Pick of `createSeekerAgentSourceDeps()`,
  wired to `reconfirmWaitingAsk`, `readPreAcceptQuestion` and `replyPreAcceptQuestion`.
  `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes`, so it
  needs no change unless the builder finds one.
- **`server/seekerAgentRequests.test.ts`**: red-first route tests — a `send` grant confirms its
  own awaiting request (the dep is called once with that grant's `userId` and the id, 200
  `{ requestId, confirmed: true }`); a repeated confirm replays the idempotent 200 with no
  second store side effect; another account's request answers 404 and not-awaiting/disabled 409
  with the store's message; a grant without `send` answers 403 and the dep is never called; a
  revoked, expired or paused grant and a call over the per-grant cap are refused as the other
  agent routes are refused; `GET /requests` now carries `awaitingReconfirm` and still never a
  referrer field. For clarification: read returns the exchange for the owner's request and
  `unavailable` otherwise; reply answers 200 with the store's mutation, replays on the same
  key/text, and maps each store error code to its person-route status (`400` invalid body,
  `404` not found, `409` claim changed/ended/already sent/idempotency conflict, `503`
  unavailable); a grant without `send` gets 403 and no store call; `PRE_ACCEPT_QUESTION_ENABLED`
  off answers 404 on both clarification routes; a success and a refusal each record the audit
  event with only the request id. The existing agent suites (`seekerAgentRequests`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`, `agentPaymentGrants`) stay green.
- **`client/public/llms.txt`**: add `/requests/<id>/reconfirm`, `/requests/<id>/pre-accept-question`
  and `/requests/<id>/pre-accept-question/reply` to the grant REST surface on line 67 (the write
  routes need the `send` scope; the reply works only while the claim window is open), and make
  line 51 truthful: an assistant acts only under the person's own live grant (the person can
  pause or revoke it under `/agents`), sending and managing that person's own referral requests,
  and never acts as a referrer. Keep the D-620 withdraw wording when it lands; if both rows are
  in flight, merge the sentences, never drop either.
- **`scripts/llmsTxt.test.ts`**: pin the three route names and the corrected acting sentence so
  the document cannot drift back.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool, schema, migration, switch, environment key,
dependency, price, money, refund, login, identity, privacy or legal-text change. No axe, journey,
rate or limit waiver; the person's own reconfirm, read and reply routes and their rules are
unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can see that a waiting request needs confirmation, confirm it, read the one
  pre-accept question and send the one reply — the same rules, deadlines and outcomes as the
  person's own controls.
- **Truth:** every route calls the person's own store function, so ownership, awaiting state,
  idempotency, the claim deadline, the one-reply rule and the delivery/spend keys are
  single-sourced; a refusal carries the closed code and message the person's route carries.
- **Failure stays honest:** a missing request, an ended claim, an already-sent reply, a wrong
  retry key, a lost switch and an unavailable store each answer a typed error with a next step;
  retries never send twice, never spend twice and never overwrite a reply. Nothing reports
  success it did not store.
- **No new cost or risk:** the existing `send` scope, the existing call caps and the existing
  transactions; no new scope, column, migration, key, provider, host, dependency or data source.
- **Privacy:** the list flag is a boolean; the read and reply responses are the existing strict
  allow-list schemas (no referrer identity, account id, email or document); audit detail carries
  only the request id; question and reply text never enter logs, audit events or telemetry.
- **Every entry path:** REST and any OAuth/MCP-backed assistant share the same grant verifier
  (D-178.grant); no separate rules.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/reconfirm`,
  `GET https://skipwait.me/api/agent/v1/requests/1/pre-accept-question` and `POST
  https://skipwait.me/api/agent/v1/requests/1/pre-accept-question/reply` with an unknown
  valid-shaped key answer 401 (route exists, key checked) instead of 404, and `/llms.txt` names
  the routes; a sandbox journey with a grant confirms its waiting request and reads/replies to a
  seeded pre-accept question (`e2e` or route test on the real server/MySQL path, D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` (401),
  `POST /api/agent/v1/requests/1/reconfirm`,
  `GET /api/agent/v1/requests/1/pre-accept-question`,
  `POST /api/agent/v1/requests/1/pre-accept-question/reply` (404 each),
  `GET https://skipwait.me/llms.txt`.
- `shared/seekerAgents.ts:23,138-152`; `shared/askReconfirm.ts:4-5`;
  `shared/preAcceptQuestion.ts:7,29-35`; `server/seekerAgentRoutes.ts:151,240-434`;
  `server/seekerAgentDeps.ts:199`; `server/db.ts:4071-4078,4158,4166`;
  `server/privateReferralRoutes.ts:1740`; `server/preAcceptQuestionRoutes.ts:35,168`;
  `server/preAcceptQuestionStore.ts:258,376`; `server/mcpServer.ts`; `client/public/llms.txt:51,67`;
  `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-193, D-411, D-174, D-475, D-038, D-060, D-619, D-620, D-437,
  D-547, D-064, D-085.

## Status

- AGENT-ACT-reconfirm-clarify: registered — DeepSeek V4.1 Flash 1214 Free (CEO review) — 2026-12-19 — row registered from live evidence (D-627); build, tests and live readback pending.
- AGENT-ACT-reconfirm-clarify: done — afe8f2abe — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5dea — 2026-12-19 — branch agent/queue/agent-act-reconfirm-clarify (D-443 (2), D-627). Adds `POST /api/agent/v1/requests/:requestId/reconfirm`, `GET /api/agent/v1/requests/:requestId/pre-accept-question` and `POST /api/agent/v1/requests/:requestId/pre-accept-question/reply` behind the existing agent switch and `agentGuard`; the two writes need the existing `send` scope (403 `AGENT_ERROR.confirmScope`), `requestId` must be a strict positive integer, and each route calls the person's own store function (`reconfirmWaitingAsk`, `readPreAcceptQuestion`, `replyPreAcceptQuestion`) through new optional deps wired in `createSeekerAgentSourceDeps`. `AgentRequestView` carries `awaitingReconfirm`; `client/public/llms.txt` lists the routes and states the being-acted-for rule (pinned in `scripts/llmsTxt.test.ts`). No schema, migration, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change. Proof: red-first route tests in `server/seekerAgentRequests.test.ts` failed (routes absent) then pass; affected agent suites 165/165; `pnpm check` 0, token audit OK, migration lint OK, deploy triggers OK, `pnpm build` 0; a real-MySQL check through the real Express routes and real stores confirmed a grant reconfirmed its 31-day waiting request (one credit, one reconfirmed event, retry no second charge), read and replied to the seeded pre-accept question (same key/text replayed, changed text 409, no-send 403, another account 404) with audit detail only the request id (rows cleaned up). Full local vitest 24,537 passed / 59 skipped / 8 failed in 8 files outside this diff (4 re-run pass alone; 4 are known local script-process/parallel flakes). Unverified until deploy: live routes answer 401 (not 404) and live `/llms.txt` names them.
