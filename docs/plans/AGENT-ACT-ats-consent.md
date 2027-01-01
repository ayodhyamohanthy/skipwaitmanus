# AGENT-ACT-ats-consent: an agent acting for a seeker cannot read, allow or withdraw the seeker's ATS submission consent (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-ats-consent` / Tier 2 |
| Lane / branch | `agent-act-ats-consent` / `agent/queue/agent-act-ats-consent` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `4492060e3` (live reads 2026-12-20), D-863 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The ATS employer submit flow is live (`ATS_EMPLOYER_SUBMIT_ENABLED = true`, released by
`ATS-EMPLOYER-release`, D-614): after a referrer accepts a request, the seeker's conversation page
shows the ATS sharing block (`AtsSubmitStatus`) with the exact fields that would be sent (full
name, email, phone, resume, note), and the seeker chooses Allow sending my application or Not now,
and can withdraw later. The referrer can send the application to the employer's ATS only while the
seeker's consent is active. The person's routes check the session only, and the grant API has no
ATS consent route, so an assistant acting for the person cannot read the consent state, allow the
exact fields or withdraw the consent.

Live evidence, 20 Dec 2026 (API `22e0c47bd`, web `22e0c47bd`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/company-referrals/1/ats-consent` (same Bearer) | `401 {"error":"Sign in to continue."}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/agent/v1/requests/1/ats-consent` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/ats-consent` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/requests/1/ats-consent/withdraw` | `404 {"error":"Not found"}` |

Code facts on `4492060e3`:

- `shared/atsEmployerSubmit.ts:11` is `ATS_EMPLOYER_SUBMIT_ENABLED = true` (released by
  `ATS-EMPLOYER-release`, D-614; false is the one-line rollback at every row). `:126`
  `ATS_EMPLOYER_CONSENT_FIELDS = ["full_name", "email", "phone", "resume", "note"]`, `:127`
  `atsEmployerConsentFieldSchema`, `:159` `atsEmployerSubmitErrorCodeSchema`.
- `server/atsEmployerRoutes.ts:107` is `GET /api/company-referrals/:requestId/ats-consent`, `:114`
  `POST /api/company-referrals/:requestId/ats-consent` (approve the exact fields), `:121`
  `POST /api/company-referrals/:requestId/ats-consent/withdraw`; `:128,135` are the referrer's
  `ats-submit` routes. Every route is behind `guarded(...)` (`:71-88`): the
  `ATS_EMPLOYER_SUBMIT_ENABLED` gate (404 when off), `deps.resolveIdentity(req)` (session only),
  `AtsSubmitError` mapped to `{ error, code }` with its own status, and `Cache-Control: private,
  no-store`.
- `server/atsEmployerSubmit.ts:366` `atsConsentInputSchema` (`{ approvedFields }`), `:419`
  `AtsSeekerConsentView` (`{ state, companyName, provider, fields, approvedFields,
  seekerApprovedAt, seekerWithdrawnAt, sentAt, errorCode }`), `:646` `consentStateOf`, `:774`
  `seekerOwnedRequest` (owner scope from the session actor), `:780` `consentView`, `:796`
  `getSeekerConsent`, `:802` `approveSeekerConsent` (requires `full_name` and `email`, rejects
  duplicate or unavailable fields, same digest idempotent replay, `duplicate_application` and
  `consent_conflict`), `:842` `withdrawSeekerConsent`; `:41-81` `AtsSubmitErrorCode`,
  `DEFAULT_MESSAGE` and `STATUS_BY_CODE`; `:83` `AtsSubmitError`.
- `client/src/components/requests/AtsSubmitStatus.tsx:21` `atsConsentPath`, `:85` GET, `:114`
  POST allow/withdraw; `client/src/pages/conversation/SeekerConversation.tsx:162` renders it after
  approval; the live web chunk `ReferralConversation-O1ePnxCi.js` carries `ats-consent`,
  `ATS sharing`, `Allow sending` and `Not now`.
- The grant surface (`server/seekerAgentRoutes.ts`, 52 `/api/agent/v1/*` routes) has no ATS
  consent route. `shared/seekerAgents.ts:414` `AGENT_ERROR` holds the plain refusal sentences.
  `server/mcpServer.ts:35-59` exposes `search_jobs`, `list_my_requests`, `list_my_alerts`,
  `list_my_resumes` and `propose_ask` with no ATS consent tool. `client/public/llms.txt:51,66`
  describes acting and lists the grant REST surface with no ATS consent path.

What a seeker hits: the person tells their assistant "allow sending my application to the ATS for
my Xero request" or "withdraw my ATS sharing". The assistant can list the request, read the
conversation and confirm the referral, but cannot read the consent state, allow the exact fields
or withdraw; the person must open the conversation and tap Allow or Not now by hand. D-836 (saved
roles), D-846 (resume upload), D-847 (circles), D-858 (verified employers) registered the other
missing agent actions; this is the parallel missing path for the seeker's ATS consent. The
referrer's `ats-submit` routes stay referrer-session-only: an agent never acts as a referrer
(D-443, D-030).

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard`, the ATS switch
  (`ATS_EMPLOYER_SUBMIT_ENABLED`, 404 before identity or store work when off) and an explicit
  route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call
  caps:
  - `GET /api/agent/v1/requests/:requestId/ats-consent`: any live grant (no scope); calls
    `deps.atsConsent.get(grant.userId, requestId)` and answers `200` with the same
    `AtsSeekerConsentView` the person's route returns, parsed with a shared strict schema.
  - `POST /api/agent/v1/requests/:requestId/ats-consent`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.atsConsentScope }` and never
    touches the service. Validate the body with the same strict `atsConsentInputSchema`
    (`{ approvedFields }`); invalid input answers 400 with the person's plain message. Calls
    `deps.atsConsent.approve(grant.userId, requestId, parsed.data)` and answers `200` with the
    same consent view.
  - `POST /api/agent/v1/requests/:requestId/ats-consent/withdraw`: needs `send`; calls
    `deps.atsConsent.withdraw(grant.userId, requestId)` and answers `200` with the same consent
    view.
  - Map `AtsSubmitError` to its own status and closed `{ error, code }` shape (the same
    `DEFAULT_MESSAGE` and `STATUS_BY_CODE` the person's routes use: `invalid_input` 400,
    `request_not_accepted` 409, `not_found` 404, `consent_conflict` 409,
    `duplicate_application` 409, `provider_unsupported` 409, `connection_not_active` 409,
    `scope_missing` 409, `temporarily_unavailable` 503); a missing dep or any other failure
    answers 503 with the plain fallback message. Do not re-implement the service's owner scope,
    field availability, digest idempotency or consent state machine.
  - Record one audit event per call (`agent.ats_consent_read`, `agent.ats_consent_approve`,
    `agent.ats_consent_withdraw`) with outcome `success` / `denied` / `failure`; the detail names
    only the request id — never the fields, company name, provider or any personal data.
- **`server/seekerAgentDeps.ts`**: add an optional `atsConsent` dep (`get(userId, requestId)`,
  `approve(userId, requestId, input)`, `withdraw(userId, requestId)`) to `SeekerAgentRouteDeps`
  in `server/seekerAgentRoutes.ts`, wire it in `createSeekerAgentSourceDeps()` to the same
  `createAtsEmployerSubmitService()` methods the person's routes call (with the `AtsActor` built
  from the grant owner's user id and role `"user"`), and add `"atsConsent"` to the function's
  return `Pick`. `server/_core/index.ts:539` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `atsConsentScope: "This agent cannot change ATS sharing"` to
  `AGENT_ERROR`; add strict `agentAtsConsentViewSchema` (the `AtsSeekerConsentView` fields) so the
  agent view is one contract.
- **`server/seekerAgentAtsConsent.test.ts`**: red-first route tests — any live grant reads only
  its own request's consent view; a grant with `send` approves the exact fields with the grant
  owner's actor and answers the same view; a grant without `send` answers 403 on approve and
  withdraw and never calls the service; invalid body, invalid or zero request id, missing
  `full_name`/`email`, unavailable field, duplicate field, wrong owner, not-accepted request,
  conflict and unavailable service map to the service's own status and plain message; withdraw
  answers the withdrawn view; the agent switch off or the ATS switch off answers 404 before
  identity or service work; revoked, expired, paused grants and calls over the per-grant cap are
  refused as the existing routes refuse them; the rate limit answers 429 with `Retry-After`; each
  success, denial and failure records its audit event with only the request id.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/requests/<id>/ats-consent`, `POST
  /api/agent/v1/requests/<id>/ats-consent` and `POST /api/agent/v1/requests/<id>/ats-consent/withdraw`
  on the grant REST surface (any live grant reads the grant owner's own ATS sharing state;
  approving the exact fields or withdrawing needs the `send` scope and follows the same
  accepted-request, field-list, digest and consent rules as the person's own conversation block),
  and make lines 51 and 66 truthful: an assistant also reads, allows and withdraws the person's ATS
  submission consent under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. The referrer's `ats-submit` routes, the employer's
`/api/employer/ats/*` routes, account preferences, notifications, company alerts, circles, saved
roles, resume upload, verified employers, safety reports and account deletion are out of scope.
No MCP tool change (MCP stays read plus `propose_ask`), no schema, migration, new scope, switch,
environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.
The person's own ATS consent routes and service stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same ATS consent read, allow and withdraw the person can do on the
  accepted-request conversation, and both see the same fields, states and plain errors.
- **Truth:** the agent gets the service's own consent view and plain messages; the exact field
  list, the two-sided consent and the "not sent" states are unchanged; the agent never claims the
  application was sent.
- **Money and consent:** ATS consent spends no credit and changes no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own request; the person
  can withdraw at once and the person's own conversation block stays the same.
- **Failures stay honest:** missing scope, invalid input or id, missing required fields,
  unavailable field, wrong owner, not-accepted request, conflict, either switch off, a
  revoked/expired/paused grant, a rate limit and an unavailable service each answer a typed error
  with the next step.
- **Privacy:** only the grant owner's own consent view leaves the API (no other person's request,
  no referrer identity, no raw resume or note); the audit detail never carries the fields,
  company name or provider.

## Acceptance

- Red-first `server/seekerAgentAtsConsent.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentAtsConsent`, `seekerAgentRequests`, `seekerAgentConversation`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`), `server/atsEmployerRoutes.test.ts`
  and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/requests/1/ats-consent` with an unknown valid-shaped key
  answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a
  signed-in sandbox journey with a grant reads, allows and withdraws the consent on an accepted
  request (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `22e0c47bd`, web `22e0c47bd`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET https://skipwait.me/api/company-referrals/1/ats-consent` with the same
  bearer (401 `Sign in to continue.`); `GET`/`POST
  https://skipwait.me/api/agent/v1/requests/1/ats-consent` and `POST
  https://skipwait.me/api/agent/v1/requests/1/ats-consent/withdraw` (404 each); `GET
  https://skipwait.me/llms.txt`; live web chunk `ReferralConversation-O1ePnxCi.js`.
- `shared/atsEmployerSubmit.ts:11,126-127,159`; `server/atsEmployerRoutes.ts:71-88,107,114,121,128,135`;
  `server/atsEmployerSubmit.ts:41-95,366,419,646,774,780,796,802,842`;
  `client/src/components/requests/AtsSubmitStatus.tsx:21,85,114`;
  `client/src/pages/conversation/SeekerConversation.tsx:162`; `server/seekerAgentRoutes.ts:185,523`;
  `server/seekerAgentDeps.ts:226`; `shared/seekerAgents.ts:414`; `server/_core/index.ts:539`;
  `server/mcpServer.ts:35-59`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-614, D-179, D-553 (3b), D-701, D-722, D-764,
  D-774, D-836, D-846, D-847, D-858, D-085.

## Status

- AGENT-ACT-ats-consent: done — b240fbd76 — new-provider-19/deepseekv4.1-flash-1214 · 47ad — 2026-12-20 — branch agent/queue/agent-act-ats-consent. Landed after merging origin/main (`772515127`) and resolving the shared-file conflicts in `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts` and `client/public/llms.txt` by keeping both main's new agent routes and this branch's ATS consent routes; full gate green on the merged branch (full vitest 27,458 pass with only the 3 pre-existing macOS script process failures that also fail on main and two parallel-load server tests that pass alone).
- Evidence: `GET /api/agent/v1/requests/:requestId/ats-consent` (any live grant), `POST /api/agent/v1/requests/:requestId/ats-consent` and `POST /api/agent/v1/requests/:requestId/ats-consent/withdraw` (`send` scope) in `server/seekerAgentRoutes.ts`, wired in `server/seekerAgentDeps.ts` to `createAtsEmployerSubmitService`'s `getSeekerConsent`/`approveSeekerConsent`/`withdrawSeekerConsent`; strict `agentAtsConsentViewSchema` and `AGENT_ERROR.atsConsentScope` in `shared/seekerAgents.ts`; `llms.txt` and `scripts/llmsTxt.test.ts` updated. Red-first `server/seekerAgentAtsConsent.test.ts` 20/20 (20 failed before the routes); affected agent suites + `atsEmployerRoutes` + `llmsTxt` 244/244; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `5989e243c`. Live readback after deploy pending.
