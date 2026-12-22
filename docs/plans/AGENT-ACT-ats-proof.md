# AGENT-ACT-ats-proof: the seeker's ATS receipt upload has no agent path (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-ats-proof` / Tier 2 |
| Lane / branch | `agent-act-ats-proof` / `agent/queue/agent-act-ats-proof` |
| Packet | `docs/plans/AGENT-ACT-ats-proof.md` |
| Checked | main `a18e50931`, D-1008 |
| Depends on | none |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The ATS receipt proof is live (`ATS_RECEIPT_PROOF_ENABLED = true`, released by
`ATS-CONFIRM-release`, D-544): after a referrer reports the referral submitted, the seeker's
accepted conversation shows the ATS receipt badge (`AtsProofBadge`) and the seeker may optionally
upload the original ATS `.eml` receipt (up to 1 MB) to confirm the submission. The person's routes
check the session only, and the grant API has no receipt-proof route, so an assistant acting for
the person cannot read the receipt status or upload the `.eml`.

Live evidence, 21 Dec 2026 (API `a7e404c3c`), sending a well-formed but unknown `swa_…` grant key
as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/agent/v1/requests/1/ats-proof` | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/requests/1/ats-proof` | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/company-referrals/1/ats-proof` (same Bearer) | `401 {"error":"Sign in to view this receipt status"}` (route ignores the grant bearer; session only) |

Code facts on `a18e50931`:

- `shared/atsReferralProof.ts:7` is `ATS_RECEIPT_PROOF_ENABLED = true` (false is the one-line
  rollback at every row); `:97-103` `atsReferralProofStatusSchema` (`reported_by_referrer` or
  `confirmed_from_ats_receipt` with `provider` and `headerTimestamp`); `:90-96`
  `atsReferralProofRefusalSchema`.
- `server/atsReferralProof.ts:580-700` mounts `GET`/`POST /api/company-referrals/:requestId/ats-proof`
  with `deps.resolveIdentity(req)` (session only), the seeker-only accepted-request rule, block
  check, DKIM/DNS verification, four-field record and globally unique digest; `:597` the route
  registration; `:611` GET; `:637` POST; `:29` `ATS_RECEIPT_SUFFIX`; `:27` `MAX_ATS_RECEIPT_BYTES`.
- `client/src/components/requests/AtsProofBadge.tsx:23,85,114` is the seeker's optional `.eml`
  upload on the accepted conversation; `client/src/pages/conversation/SeekerConversation.tsx`
  renders it.
- The grant surface (`server/seekerAgentRoutes.ts:3580-3690`) has the ATS consent routes
  (`AGENT-ACT-ats-consent`, D-863) but no receipt-proof route; `client/public/llms.txt` names no
  ATS receipt path; `shared/seekerAgents.ts` `AGENT_ERROR` has no receipt-proof refusal sentence.

What a seeker hits: the person tells their assistant "check my ATS receipt for the Xero referral"
or "upload this ATS email receipt for my request". The assistant can read the request, the
conversation and the ATS consent state, but cannot read the receipt status or upload the `.eml`;
the person must open the conversation and pick the file by hand. The referrer's `ats-submit`
routes stay referrer-session-only: an agent never acts as a referrer (D-443, D-030).

No open row or pull request covers it: `AGENT-ACT-ats-consent` (D-863) is the consent
read/allow/withdraw only; `ATS-CONFIRM-backend-ui` (D-541) and `ATS-CONFIRM-release` (D-544) built
and released the person's route; `ATS-EMPLOYER-submit` (D-629) is the referrer's send; open PRs
checked 21 Dec 2026.

## What to build (`owns`)

- **`server/atsReferralProof.ts`**: extract a small service (or export the existing helpers) so
  the agent route can reuse the exact same owner scope, accepted-request rule, block check,
  `assessUploadedAtsReceipt` verifier, `persistProof` digest uniqueness and four-field record
  without duplicating any of it. Keep the person's routes and their behaviour unchanged.
- **`server/seekerAgentRoutes.ts`**: add an optional `atsProof` dep to `SeekerAgentRouteDeps`:
  - `enabled?: () => boolean` — defaults to `ATS_RECEIPT_PROOF_ENABLED`;
  - `status: (userId: number, requestId: number) => Promise<AtsReferralProofStatus>`;
  - `upload: (userId: number, requestId: number, bytes: Uint8Array) => Promise<AtsProofUploadResult>`
    (the same closed result the person's route maps: verified status, or a refusal reason, or a
    typed error).
  Then add two routes on the existing grant surface, each behind `deps.enabled()` (404 when off)
  and the ATS switch (`deps.atsProof?.enabled?.() ?? ATS_RECEIPT_PROOF_ENABLED`, 404 before any
  identity, parse or store work when off), each with `agentGuard` and an explicit route-level
  `rateLimit` limiter (`paymentLimit` 429 handler) beside the per-grant caps:
  - `GET /api/agent/v1/requests/:requestId/ats-proof`: any live grant (no scope); calls
    `deps.atsProof.status(grant.userId, requestId)` and answers `200` with the same
    `atsReferralProofStatusSchema` view the person's route returns; a missing dep or failure
    answers 503 with the plain fallback.
  - `POST /api/agent/v1/requests/:requestId/ats-proof`: needs the existing `send` scope
    (`grant.canSend`); without it answer `403 { error: AGENT_ERROR.atsProofScope }` and never touch
    the service. Read raw bytes with the same `express.raw({ type: () => true, limit: 1_048_576 })`
    bound as the person's route (413 `"That email is too large"` / 400 `"Upload an ATS email
    receipt (.eml)"`), accept `Content-Type: message/rfc822` (or the same bounded raw body the
    person's route accepts), call `deps.atsProof.upload(grant.userId, requestId, bytes)` and answer
    `200` with the same status view; map the person's refusals and errors with the same statuses
    and plain messages (422 `{ verified: false, reason }` for a closed refusal, 503 for
    `verification_unavailable`, 409 for `digest_used`/`not_accepted`, 404 for not the seeker's
    accepted request, 400 for an invalid request id).
  - Record one audit event per call (`agent.ats_proof_status`, `agent.ats_proof_upload`) with
    outcome `success` / `denied` / `failure`; the detail names only the outcome/state (for example
    `confirmed_from_ats_receipt` or the refusal reason) and never the raw email bytes, addresses,
    URLs, headers or signatures.
- **`server/seekerAgentDeps.ts`**: wire the `atsProof` dep in `createSeekerAgentSourceDeps()`
  (add `"atsProof"` to its return `Pick`), reusing the same database, block check and DNS resolver
  as the person's route.
- **`shared/seekerAgents.ts`**: add `atsProofScope: "This agent cannot upload ATS receipts"` to
  `AGENT_ERROR`.
- **`client/public/llms.txt`**: list `/requests/<id>/ats-proof` on the grant REST surface and
  describe the read (any live grant) and the upload (`send` scope, raw `.eml` up to 1 MB, same
  verifier and four-field record, never the raw email in the audit log); make the acting sentence
  truthful.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **`server/seekerAgentAtsProof.test.ts`**: red-first route tests — either switch off answers 404
  before identity or store work; a missing/revoked/expired/paused grant and a call over the
  per-grant cap are refused as the existing routes refuse them; a grant without `send` answers 403
  on the upload and never calls the service; the status route works with any live grant; the
  upload accepts a bounded `.eml`, maps a verified receipt, a closed refusal, a 413/400, a 409 and
  a 503 with the person's plain messages; each outcome records its audit event with no raw email
  content.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`** and **`docs/plans/tasks/1343-AGENT-ACT-ats-proof.json`**: row
  state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity, privacy or legal-text change; the
person's own ATS receipt routes, verifier, digest uniqueness, record and badge stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant:** the assistant can read the ATS receipt
  status and upload the original `.eml` receipt for the seeker's own accepted request, with the
  same verifier, limits and plain errors as the conversation badge.
- **Truth:** the status view and refusal reasons are the person's own; the agent is told plainly
  whether its grant lacks the `send` scope, whether the request is not the grant owner's accepted
  request, and whether the switches are off.
- **Money and consent:** the receipt proof is free and changes no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own seeker-side request;
  the person can revoke or pause the grant at `/agents`.
- **Failures stay honest:** missing scope, invalid request id, too-large or empty body, a closed
  refusal, a digest already used, a non-accepted request, either switch off, a revoked/expired/
  paused grant and an unavailable verifier each answer a typed error with the next step.
- **Privacy:** only the grant owner's own receipt is verified; the raw email bytes, addresses,
  URLs, headers and signatures never enter the audit log or the response; the stored record stays
  the same four fields.

## Acceptance

- Red-first `server/seekerAgentAtsProof.test.ts` fails before the routes and passes after; the
  affected suites (`seekerAgentAtsProof`, `atsReferralProof`, `seekerAgentAtsConsent`,
  `seekerAgentRequests`, `seekerAgents`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, live `GET`/`POST
  https://skipwait.me/api/agent/v1/requests/1/ats-proof` with an unknown valid-shaped key answers
  401 (route exists, key checked) instead of 404 and `/llms.txt` names the route.
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 21 Dec 2026 (API `a7e404c3c`, main `a18e50931`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET`/`POST https://skipwait.me/api/agent/v1/requests/1/ats-proof` (404 `Not
  found`); `GET https://skipwait.me/api/company-referrals/1/ats-proof` with the same bearer (401
  `Sign in to view this receipt status`).
- `shared/atsReferralProof.ts:7,90-103`; `server/atsReferralProof.ts:27,29,580-700`;
  `client/src/components/requests/AtsProofBadge.tsx:23,85,114`;
  `server/seekerAgentRoutes.ts:3580-3690`; `docs/plans/AGENT-ACT-ats-consent.md`;
  `client/public/llms.txt:51,66`.
- D-443 (2), D-179, D-475, D-541, D-544, D-863, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-ats-proof: done — `470d1f09c` ([#4550](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4550), [CI on `be967006c`](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51127525888) passed). GPT-6.3 Astra · 9bcd verified on 23 Dec 2026: the merge is in `main` and live API/web `a4f3ebfaa`; both GET and POST `/api/agent/v1/requests/1/ats-proof` returned 401 `This agent key is not valid` with the unknown test key, `/llms.txt` lists `/requests/<id>/ats-proof`, and 283 tests passed across seven focused suites.
- Reopened 22 Dec 2026 (CEO review, D-1042): reconciliation PR #4364 (`3bb51e243`) marked the row `done` after its landed report named PR #4294 (`394743cf1`), the docs-only D-1008 registration PR; the fix is not on main (`server/seekerAgentRoutes.ts` has the D-863 ATS consent routes at `:3590` and no `/api/agent/v1/requests/:requestId/ats-proof` route), the task row JSON and this packet still say `todo`, and no build PR exists. The row is back to `todo` for the build.
- Built 22 Dec 2026 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 2ff6 — branch `agent/queue/agent-act-ats-proof` (build ahead of the hold, D-399; row stays `todo`, block not cleared): `server/atsReferralProof.ts` now exposes the shared receipt service (`readAtsProofStatus`, `uploadAtsProofReceipt`, `createAtsProofService`, `AtsProofServiceError`, `AtsProofUploadResult`) and the person's routes call it, unchanged; `server/seekerAgentRoutes.ts` adds `GET`/`POST /api/agent/v1/requests/:requestId/ats-proof` behind `deps.enabled()` and the ATS receipt-proof switch (404 before identity, parse or store work), the `send` scope on upload (`AGENT_ERROR.atsProofScope`), a 30/min route limiter beside the per-grant cap, the same statuses and plain messages as the person's route, and one audit event per call (`agent.ats_proof_status`, `agent.ats_proof_upload`) naming only the request id and state or refusal reason; `server/seekerAgentDeps.ts` wires the `atsProof` dep; `client/public/llms.txt` and `scripts/llmsTxt.test.ts` name the routes. Tests: red-first `server/seekerAgentAtsProof.test.ts` 16/16 (was 16/16 failing before the routes), `atsReferralProof` 16/16, `seekerAgentAtsConsent` 20/20, `seekerAgentRequests` 102/102, `seekerAgents` 28/28, `llmsTxt` 50/50; `pnpm check` green. Draft PR; full gate and live readback follow.
