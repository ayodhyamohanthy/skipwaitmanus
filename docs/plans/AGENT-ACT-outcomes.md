# AGENT-ACT-outcomes: an agent acting for a seeker cannot read or report the referral outcome (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-outcomes` / Tier 2 |
| Lane / branch | `agent-act-outcomes` / `agent/queue/agent-act-outcomes` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `9508dc9a2` (live reads 2026-12-19), D-640 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
After a referral is accepted, the seeker reports their own outcome — `referred`, `interview`,
`offer`, `hired` or `no_news` — through `GET`/`PUT /api/company-referrals/:id/outcomes`
(OUTCOME-tracking, D-426/D-558, `REFERRAL_OUTCOMES_ENABLED = true`). That report feeds the
seeker's own record, the optional shared outcome with the referrer, and (only with the seeker's
explicit `includeInCompanyCounts` consent) the public company outcome counts and D-018 baseline.
Both routes check the session only; the agent API has no outcomes route, so an assistant managing
the accepted referral cannot read the state or record the person's outcome.

Live evidence, 19 Dec 2026, with a well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/company-referrals/1/outcomes` (same Bearer) | `401 {"error":"sign_in_required"}` (route ignores the grant bearer; session only) |
| `PUT https://skipwait.me/api/company-referrals/1/outcomes` with a valid body and `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"sign_in_required"}` (route ignores the grant bearer) |
| `GET`/`PUT /api/agent/v1/requests/1/outcomes`, `PUT /api/agent/v1/outcomes` | `404 {"error":"Not found"}` (no agent outcomes route) |

Code facts on `9508dc9a2`:

- `shared/referralOutcomes.ts:4` has `REFERRAL_OUTCOMES_ENABLED = true`; `:19-23`
  `referralOutcomeWriteSchema` is strict: `operationId` (UUID), `expectedRevision`,
  `value` (`referred`, `interview`, `offer`, `hired`, `no_news` or `null`), `shareWithPartner` and
  `includeInCompanyCounts` (removal clears sharing; `no_news` cannot be public); `:30-34`
  `referralOutcomeStateSchema` is `{ own, partner, revision, canReport }`; `:35-38`
  `referralOutcomeWriteResultSchema` is `{ report, revision, replayed }`; `:39-46` the closed error
  union (`operation_conflict`, `not_referred`, `not_available`, `invalid_input`,
  `sign_in_required`, `work_email_code_required`, `temporarily_unavailable`, `rate_limited`, plus
  `revision_conflict` with `revision`). `:61` only a seeker may set `includeInCompanyCounts`.
- `server/referralOutcomeRoutes.ts:232` is the outcome `GET` and `:243` the `PUT`, both using the
  session resolver `signedInIdentity` (`:113`, 401 `sign_in_required`), the feature gate (404
  `not_available` when off), a 60/minute limiter, the strict body parse (`:251`) and
  `writeOutcome`; the referrer work-email proof is evaluated only when the store identifies the
  actor as the accepted referrer, so seekers keep their own path; errors map through
  `READ_ERROR_STATUS`/`WRITE_ERROR_STATUS` (`:30-35`), with `revision_conflict` carrying the
  current `revision`.
- `server/referralOutcomeStore.ts:320-321` export `readReferralOutcomes` and `writeReferralOutcome`.
  The write classifies exact operation replay and optimistic revision in
  `classifyReferralOutcomeWrite` (`:67`): the same `operationId` and body replays
  `{ replayed: true }`, a different body under the same operation is `operation_conflict` (409),
  and a stale `expectedRevision` returns `revision_conflict` with the current revision (409). A
  seeker report with `shareWithPartner` can notify the referrer (`shouldNotifyOutcomeReferrer`,
  `:129`, `:264`).
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/companies`,
  `/prices`, `/drafts` (POST/GET), `/drafts/:id/send-request` and `/checkout-intent`; `requestView`
  exposes `status` but no outcome state or route. `AGENT_SCOPES = ["lookup", "draft", "send"]`
  (`shared/seekerAgents.ts:23`); `MCP_TOOLS` (`server/mcpServer.ts`) is `search_jobs`,
  `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask`, with no outcome tool.
- The seeker UI is `client/src/components/outcomes/OutcomePanel.tsx` and
  `client/src/components/outcome-capture/OutcomeCapturePrompt.tsx` through
  `client/src/components/outcomes/outcomesApi.ts:17,70,78` (`/api/company-referrals/:id/outcomes`
  GET and PUT).
- `client/public/llms.txt:51` says acting for a person happens only inside their signed-in account
  and `:67` lists the grant REST surface with no outcome path, while `:56` documents the public
  company outcome counts. The agent switches are live: `wrangler.jsonc:87-89`
  (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).

What a seeker hits: an assistant helping the person through an accepted referral can list the
request's `status` but cannot read the outcome state or report that the interview, offer or hire
happened; the person must open the outcome prompt on the site. D-620, D-627, D-629, D-630, D-634
and D-635 register the missing withdraw, reconfirm/clarify, interests, confirm-referred,
conversation and progress paths; this row is the parallel missing path for the outcome report.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes behind the existing switch (`deps.enabled()`,
  404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause and per-grant call
  caps with typed 401/403/429 as the other agent routes answer):
  - `GET /api/agent/v1/requests/:requestId/outcomes` — any live grant (no scope, like
    `/requests`); positive-integer `requestId` else 400; `404 not_available` when
    `REFERRAL_OUTCOMES_ENABLED` is false; calls the same `readReferralOutcomes({ requestId,
    actorUserId: grant.userId, referrerSessionFresh: false })` through a new dep and returns the
    same strict `referralOutcomeStateSchema` (`own`, the partner's shared outcome if any,
    `revision`, `canReport`). Never pass `referrerSessionFresh: true`: an agent never proves a
    referrer's work-email session, so a store answer of `work_email_code_required` maps to 403
    with that code. Store `not_available` maps 404, `temporarily_unavailable` 503.
  - `PUT /api/agent/v1/requests/:requestId/outcomes` — requires the existing `send` scope
    (`grant.canSend`, the only write scope; otherwise 403 and the store is never touched).
    Requires `REFERRAL_OUTCOMES_ENABLED` (404 `not_available` when off). Parses the body with
    `referralOutcomeWriteSchema` (400 `invalid_input` when invalid; the `operationId` and
    `expectedRevision` rules are the person's store rules, never re-implemented). **Sharing
    consent stays with the person's own signed-in session:** the agent route accepts the body only
    when `shareWithPartner` and `includeInCompanyCounts` are both `false`; a `true` flag answers
    `403` with a plain message that sharing an outcome must be changed in the person's own
    signed-in account, and the store is not called. A private report by the agent clears any
    previous sharing flags because the existing write schema requires it. Calls the same
    `writeReferralOutcome({ requestId, actorUserId: grant.userId, input, referrerSessionFresh:
    false })` through a new dep; answers `200` with the store's `referralOutcomeWriteResultSchema`
    (`{ report, revision, replayed }`), `400 invalid_input`, `403 work_email_code_required` only
    when the store identifies the grant owner as the accepted referrer (never proven by an agent),
    `404 not_available`, `409 revision_conflict` with the current `revision`, `409
    not_referred`/`operation_conflict`, `503 temporarily_unavailable`.
  - Record one `agent.outcome` audit event, outcome `success` / `denied` / `failure`, detail
    naming only the request id, the reported value, the revision and the replayed flag — never the
    partner's shared value, a note, name or email.
- **`server/seekerAgentDeps.ts`**: wire `readOutcome: readReferralOutcomes` and
  `writeOutcome: writeReferralOutcome` in `createSeekerAgentSourceDeps()` and add them to its
  return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes`, so it needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: the typed error line for the sharing refusal and any view
  aliases; reuse the schemas from `shared/referralOutcomes.ts` rather than duplicating them.
- **`server/seekerAgentOutcomes.test.ts`**: red-first route tests — a live grant reads its own
  outcome state (the dep is called with the grant's `userId` and `referrerSessionFresh: false`);
  a grant with `send` writes a private report and returns the store's result once; an operation
  replay returns `replayed: true`; a stale `expectedRevision` answers 409 with the store's
  `revision`; either sharing flag `true` answers 403 with the sharing message and the write dep
  is not called; an invalid body answers 400; a grant without `send` answers 403 and the write
  dep is not called; a revoked, expired or paused grant and a call over the per-grant cap are
  refused exactly as the existing routes refuse them; the agent switch off and
  `REFERRAL_OUTCOMES_ENABLED` off answer 404 before identity or store work; a store
  `work_email_code_required` answers 403 and never flips `referrerSessionFresh`; store
  `not_available`/`not_referred`/`operation_conflict`/`temporarily_unavailable` map to their
  closed codes; a success and a refusal each record the `agent.outcome` audit event with no
  partner value.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/requests/<id>/outcomes` and
  `PUT /api/agent/v1/requests/<id>/outcomes` on the grant REST surface (read any live grant;
  write needs `send` and reports the person's own private outcome only — sharing an outcome with
  the referrer or company counts stays in the person's own signed-in session), and make line 51
  truthful: an assistant acts only under that person's own live grant and never acts as a
  referrer.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool (the MCP surface stays read plus `propose_ask`), no
schema, migration, new scope, switch, environment key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The person's own outcome routes, referrer proof, sharing
consents, notification and company counts stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can read the outcome state the person sees and report a private outcome on the same
  accepted request; the person still makes any public or referrer-sharing choice in their own
  account.
- **Truth:** the agent gets the store's own `{ report, revision, replayed }` and closed error
  codes; a replay is reported as a replay, never a new report, and a stale revision is refused
  with the current revision.
- **Money and consent:** outcome writes move no credit or price; the existing `send` scope is the
  write gate, and an agent can never set `shareWithPartner` or `includeInCompanyCounts` — that
  consent stays with the person's own signed-in session.
- **Failures stay honest:** missing scope, sharing attempt, invalid body, stale revision,
  operation conflict, not referred, switch off, referrer-only proof and unavailable store each
  answer a typed error with the next step; an agent never becomes a referrer.
- **Privacy:** the view is the person's own state; the audit detail carries only the request id,
  value, revision and replay flag, never the partner's shared value; no public count changes
  unless the person consented on the site.

## Acceptance

- Red-first `server/seekerAgentOutcomes.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`,
  `seekerAgentAutoSend`, `agentPaymentGrants`), the outcome route/store/contract suites and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/requests/1/outcomes` with an unknown valid-shaped key answers
  401 instead of 404 and `/llms.txt` names both routes; a signed-in sandbox journey with a grant
  reads its own outcome state, reports a private outcome once and replays it (e2e or route test
  on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` (401),
  `GET`/`PUT https://skipwait.me/api/company-referrals/1/outcomes` with a well-formed `swa_`
  bearer (401 `sign_in_required` each), `GET`/`PUT /api/agent/v1/requests/1/outcomes` and
  `PUT /api/agent/v1/outcomes` (404 each), `GET https://skipwait.me/llms.txt`.
- `shared/referralOutcomes.ts:4,19-23,30-46,61`; `server/referralOutcomeRoutes.ts:30-35,113,
  232-259`; `server/referralOutcomeStore.ts:67,129,320-321`; `server/seekerAgentRoutes.ts`;
  `shared/seekerAgents.ts:23`; `server/mcpServer.ts`;
  `client/src/components/outcomes/OutcomePanel.tsx`;
  `client/src/components/outcome-capture/OutcomeCapturePrompt.tsx`;
  `client/src/components/outcomes/outcomesApi.ts:17,70,78`; `client/public/llms.txt:51,56,67`;
  `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-426, D-558, D-437, D-547, D-620, D-627, D-629, D-630, D-634,
  D-635, D-085.

## Status

- AGENT-ACT-outcomes: registered — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 077b — 2026-12-19 — CEO review; row registered from live evidence; build, tests and live readback pending.
