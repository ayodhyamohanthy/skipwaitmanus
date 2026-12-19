# AGENT-ACT-progress: an agent acting for a seeker cannot record a referral milestone (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-progress` / Tier 2 |
| Lane / branch | `agent-act-progress` / `agent/queue/agent-act-progress` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `e57f015d5` (live reads 2026-12-19), D-635 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
After a referral request is accepted, both the seeker and the referrer can record factual
milestones in its conversation — `intro_made`, `interview`, `offer` and `closed` (Hired) — through
`POST /api/company-referrals/:requestId/progress`. The route checks the session only; the agent
API has no progress route, so an assistant managing the accepted request cannot record the
seeker's interview, offer or hire.

Live evidence, 19 Dec 2026, with a well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/company-referrals/1/progress` with `{"status":"interview"}` (same Bearer) | `401 {"error":"Sign in to record private referral progress"}` (route ignores the grant bearer; session only) |
| `POST /api/agent/v1/requests/1/progress` | `404 {"error":"Not found"}` (no agent progress route) |
| `POST /api/agent/v1/progress` | `404 {"error":"Not found"}` |

Code facts on `e57f015d5`:

- `shared/referral.ts:23` is `referralProgressUpdateStatuses = ["intro_made", "interview", "offer",
  "closed"]` and `:31` `isReferralProgressUpdateStatus`; `shared/referenceId.ts:3,6` hold
  `REFERENCE_ID_ERROR` and `normalizeReferenceId` (a reference id is allowed only with
  `intro_made`).
- `server/privateReferralRoutes.ts:1862` is the person's progress `POST`: it authenticates with
  `deps.resolveIdentity(req)` only (401 "Sign in to record private referral progress"), validates
  the request id and status (`400 "Choose a real referral progress milestone"`), runs the block
  check (`isRequestBlocked`, neutral denial), validates `referenceId` (`400 REFERENCE_ID_ERROR`
  unless null or on `intro_made`), calls `deps.updateReferralProgress(actorUserId, { requestId,
  status, referenceId })`, records `company_referral.progress_updated` with only the status, and
  sends the Referred email only when a referrer records `intro_made` (never for the seeker's own
  update); conflicts map to 409 with `currentState`, unavailable to 503.
- `server/db.ts:5381` `updateReferralProgress` admits only the seeker and the accepted
  referrer (`authorizeApprovedReferralConversation`, `server/db.ts:5366`), takes the existing
  idempotent operation key `progress:${userId}:${status}` (a replay returns
  `{ replayed: true }`), allows only a later milestone (or the same one replayed), transitions the
  request, and notifies the other participant in the transaction; its route response is
  `200 { progress: { status, revision, replayed, changed } }` (internal ids/company/role stripped).
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/companies`,
  `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and `/checkout-intent`; `requestView`
  exposes `status` but no progress route. `AGENT_SCOPES = ["lookup", "draft", "send"]`
  (`shared/seekerAgents.ts:23`); `MCP_TOOLS` (`server/mcpServer.ts`) is `search_jobs`,
  `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask`, with no progress
  tool.
- The seeker UI is `client/src/lib/threadApi.ts:256` (`recordProgress`) calling the route above,
  used by `client/src/pages/ReferralConversation.tsx`.
- `client/public/llms.txt:51` says acting for a person happens only inside their signed-in account
  and `:67` lists the grant REST surface with no progress path. The agent switches are live:
  `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).

What a seeker hits: an assistant helping the person through an accepted referral can list the
request and its `status` but cannot record that the interview happened or that they were hired;
the person must open `/conversation/:id` for every milestone. D-620 registers the missing agent
withdraw path, D-627 reconfirm and clarification, D-629 interests, D-630 confirm-referred and
D-634 the conversation; this row is the parallel missing path for the milestone record itself.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add `POST /api/agent/v1/requests/:requestId/progress` behind
  the existing switch (`deps.enabled()`, 404 when off) and `agentGuard` (live grant, allow-list,
  revoke/expiry/pause and per-grant call caps with typed 401/403/429 as the other agent routes
  answer).
  - The grant needs the existing `send` scope (`grant.canSend`); without it the route answers 403
    and never touches the store. No new scope, column, migration or consent screen change.
  - `requestId` must be a positive integer path parameter; `status` must pass
    `isReferralProgressUpdateStatus`; `referenceId` must pass `normalizeReferenceId` and may be a
    string only when `status === "intro_made"`. Invalid input answers 400 with the person's own
    plain message (`"Choose a real referral progress milestone"`, `REFERENCE_ID_ERROR`), and the
    store is never touched.
  - Apply the same block check as the person's route (a blocked pair answers the neutral denial;
    a block-check failure answers 503).
  - Call the same `updateReferralProgress(grant.userId, { requestId, status, referenceId })` the
    person's route calls through a new optional `recordProgress` dep on `SeekerAgentRouteDeps`.
    Do not re-implement its participant authorization, later-milestone rule, idempotent operation
    key, transition, notifications or Referred email rule. Because the actor is the seeker, the
    referrer-only Referred email never fires, exactly as today.
  - Answers: `200 { progress: { status, revision, replayed, changed } }` matching the person's
    route; `403 { error }` with the store's message when the request is not accepted or not the
    grant owner's conversation; `409 { error, currentState }` when the milestone is not a later one;
    `503 { error }` when the store is unavailable. Typed JSON error with a next step, as the other
    agent routes answer.
  - Record one `agent.progress` audit event, outcome `success` / `denied` / `failure`, detail
    naming only the request id and the status — no reference id, name, email or note.
- **`server/seekerAgentDeps.ts`**: wire `recordProgress: (userId, input) =>
  updateReferralProgress(userId, input)` in `createSeekerAgentSourceDeps()` and add
  `"recordProgress"` to its return `Pick`. `server/_core/index.ts` already spreads that object
  into `registerSeekerAgentRoutes`, so it needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: the typed result/error lines this needs (for example
  `AGENT_ERROR.progressScope = "This agent cannot record referral progress"`) and a strict
  progress view; reuse `referralProgressUpdateStatuses` and the existing shapes where possible.
- **`server/seekerAgentRequests.test.ts`**: red-first route tests — a grant with `send` records a
  later milestone (`interview`) on its own accepted request (the dep is called once with that
  grant's `userId` and the validated input, and the route answers the progress shape); a replay
  answers `replayed: true, changed: false`; an earlier or same milestone answers 409 with the
  store's `currentState`; an invalid status, a non-integer request id or a reference id on a
  non-`intro_made` milestone answers 400 and never calls the dep; another person's or unaccepted
  request answers the store's refusal; a grant without `send` answers 403 and the dep is not
  called; a revoked, expired or paused grant and a call over the per-grant cap are refused exactly
  as the existing routes refuse them; the agent switch off answers 404 before identity or store
  work; an unavailable store answers 503; a success and a refusal each record the `agent.progress`
  audit event.
- **`client/public/llms.txt`**: list `POST /api/agent/v1/requests/<id>/progress` on the grant REST
  surface (needs the `send` scope; same milestone order and idempotency as the person's
  conversation), and make line 51 truthful: an assistant acts only under that person's own live
  grant and never acts as a referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no
schema, migration, new scope, switch, environment key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The person's own progress route, participant check, blocks,
milestone order, notifications and Referred email stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can record the same milestones the person can on the same accepted request, and both
  participants see the same status and notifications.
- **Truth:** the agent gets the store's own `{ status, revision, replayed, changed }` and the same
  plain errors; a replay is reported as a replay, never a new milestone.
- **Money and consent:** progress moves no credit and changes no price; the route needs the
  existing `send` scope and never invents a later milestone or skips the store's participant and
  order checks.
- **Failures stay honest:** missing scope, invalid input, blocked pair, unaccepted or foreign
  request, earlier milestone, switch off and unavailable store each answer a typed error with the
  next step.
- **Privacy:** the response keeps only the status, revision and replay flags; no reference id,
  note, name, email or company leaks into the audit detail or the view.

## Acceptance

- Red-first `server/seekerAgentRequests.test.ts` fails before the route and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`), the progress route/thread suites and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/requests/1/progress` with an unknown valid-shaped key answers
  401 (route exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in
  sandbox journey with a grant records a later milestone once and replays it (e2e or route test on
  the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` (401),
  `POST https://skipwait.me/api/company-referrals/1/progress` with a well-formed `swa_` bearer
  (401 `Sign in to record private referral progress`), `POST /api/agent/v1/requests/1/progress`
  and `POST /api/agent/v1/progress` (404 each), `GET https://skipwait.me/llms.txt`.
- `shared/referral.ts:23,31`; `shared/referenceId.ts:3,6`;
  `server/privateReferralRoutes.ts:1862-1895`; `server/db.ts:5366,5381-5398`;
  `server/seekerAgentRoutes.ts`; `shared/seekerAgents.ts:23`; `server/mcpServer.ts`;
  `client/src/lib/threadApi.ts:256`; `client/public/llms.txt:51,67`; `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-085.

## Status

- AGENT-ACT-progress: done — 7339ce727 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/agent-act-progress — added `POST /api/agent/v1/requests/:requestId/progress` behind the existing switch and `agentGuard`: needs the `send` scope, validates the request id/status/reference id with the person's own messages, applies the same block check, and calls the same `updateReferralProgress` transaction the conversation route calls; answers the strict `{ progress: { status, revision, replayed, changed } }` view with the store's 403/409/503 codes; one `agent.progress` audit event names only the request id and status; `llms.txt` lists the route; red-first `server/seekerAgentRequests.test.ts` 32/32 and affected agent/open-referral/llms/progress suites pass; exact-head CI, landing and live readback pending.
