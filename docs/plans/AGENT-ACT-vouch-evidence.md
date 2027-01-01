# AGENT-ACT-vouch-evidence: an agent acting for a seeker cannot list, verify or remove their verified past employers (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-vouch-evidence` / Tier 2 |
| Lane / branch | `agent-act-vouch-evidence` / `agent/queue/agent-act-vouch-evidence` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `48cd1d1cb` (live reads 2026-12-20), D-858 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Verified past employers are the live evidence a seeker can add to a referral request: on
`/settings` → Verified employers a signed-in seeker verifies a past employer by a 6-digit code sent
to a work email at that company (up to 5 employers), lists them and removes one; the send form then
lets the seeker tick up to 3 for a request. The verified-employers routes check the session only,
and the grant API has no verified-employers route, so an assistant acting for the person cannot
list, verify or remove the person's verified past employers.

Live evidence, 20 Dec 2026 (API `f3d46a346`, web `aa70aba2f`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/seeker/verified-employers` (same Bearer) | `401 {"error":"Sign in to manage your verified employers"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/seeker/verified-employers/code` (same Bearer) | `401 {"error":"Sign in to manage your verified employers"}` |
| `POST https://skipwait.me/api/seeker/verified-employers/verify` (same Bearer) | `401 {"error":"Sign in to manage your verified employers"}` |
| `DELETE https://skipwait.me/api/seeker/verified-employers/1` (same Bearer) | `401 {"error":"Sign in to manage your verified employers"}` |
| `GET https://skipwait.me/api/agent/v1/verified-employers` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/verified-employers/code` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/verified-employers/verify` | `404 {"error":"Not found"}` |
| `DELETE https://skipwait.me/api/agent/v1/verified-employers/1` | `404 {"error":"Not found"}` |

Code facts on `48cd1d1cb`:

- `shared/vouchEvidence.ts:11` is `VOUCH_EVIDENCE_ENABLED = true` (released by `VOUCH-evidence`,
  D-572; false is the one-line rollback). `:13` `VOUCH_MAX_VERIFIED_EMPLOYERS = 5`, `:14`
  `VOUCH_MAX_PAST_EMPLOYERS_PER_REQUEST = 3`, `:25-28` code TTL 10 minutes, 5 attempts, 60-second
  resend cooldown and 3 resends a day, `:32` the exact honest note (`VOUCH_PAST_EMPLOYER_NOTE`),
  `:41-43` the three paths (`VOUCH_EMPLOYERS_PATH`, `VOUCH_EMPLOYER_CODE_PATH`,
  `VOUCH_EMPLOYER_VERIFY_PATH`), `:60` `vouchEmployerNameSchema` and `:87` `vouchWorkEmailSchema`
  (corporate domain only, never a consumer mailbox).
- `server/vouchEvidenceRoutes.ts:149` is `GET /api/seeker/verified-employers` (answers
  `{ employers: [{ id, companyName, emailDomain, verifiedAt }] }` with `Cache-Control: private,
  no-store`, never the raw work email), `:164` `POST /api/seeker/verified-employers/code` (strict
  `{ companyName, email }`, deliverable-domain check, rate limits 10/hour/user, 1/30s/email and
  3/day/email at `:181-183`, sends the code email through the existing transactional sender,
  answers `{ verificationId }`, 429 with `Retry-After` and `retryAfterSeconds`), `:209`
  `POST /api/seeker/verified-employers/verify` (strict `{ verificationId, code }`, consumes the
  code once, answers `{ employer }`) and `:228` `DELETE /api/seeker/verified-employers/:employerId`
  (owner-scoped, answers `{ removed: true, id }`; snapshots already sent stay). Every one
  authenticates with `deps.resolveIdentity(req)` only (session) and answers 404 while
  `VOUCH_EVIDENCE_ENABLED` is false. `:44-52` `STORE_ERROR_COPY` maps the store codes to plain
  sentences; `:55-62` the strict body schemas; `:68-73` the strict response schemas.
- `server/vouchEvidenceStore.ts:28-36` `VouchStoreErrorCode` (`invalid_input`, `code_invalid`,
  `code_expired`, `code_locked`, `employer_limit`, `employer_not_found`, `employer_invalid`,
  `temporarily_unavailable`) with statuses at `:38-47`; `:350` `createVerificationCode`, `:376`
  `consumeVerificationCode`, `:445` `listVerifiedEmployers`, `:458` `removeVerifiedEmployer`.
  `server/_core/index.ts:371` mounts the routes.
- The grant surface (`server/seekerAgentRoutes.ts`, 50 `/api/agent/v1/*` routes) has no
  verified-employers route. `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and
  `send`; `AGENT_ERROR` (`:383`) holds the plain refusal sentences. `server/mcpServer.ts` exposes
  `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with no
  verified-employers tool.
- The live UI is `client/src/pages/goal/settings/VerifiedEmployersSection.tsx:48` (list), `:66`
  (send code), `:105` (verify code) and `:124` (remove); the send-step evidence choices are
  `client/src/components/ask/EvidenceChoices.tsx` mounted by `client/src/pages/Ask.tsx`,
  `client/src/pages/explore/AskDrawer.tsx` and `client/src/pages/explore/useAskComposer.tsx`.
- `client/public/llms.txt:51` describes acting without verified employers, and `:67` lists the
  grant REST surface with no verified-employers path.

What a seeker hits: the person tells their assistant "add my past employer Acme to my verified
employers and check the code". The assistant can list their requests, profile and saved roles, but
cannot list the person's verified past employers, start the work-email code, verify it or remove
one; the person must open `/settings` → Verified employers and do all of it by hand. D-836 (saved
roles), D-846 (resume upload) and D-847 (circles) registered the other missing agent actions; this
is the parallel missing path for verified past employers. Attaching evidence at send (`evidence:
{ pastEmployerIds, aiBriefConsent }` on the person's send body) stays in the person's own send
form: the agent draft and approval rows have no evidence column, so that is a separate follow-up
row if the owner wants it.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add four routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard`, the evidence switch
  (`VOUCH_EVIDENCE_ENABLED`, 404 before identity or store work when off) and an explicit
  route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call
  caps:
  - `GET /api/agent/v1/verified-employers`: any live grant (no scope); calls
    `deps.vouchEvidence.list(grant.userId)` and answers `200 { employers: [{ id, companyName,
    emailDomain, verifiedAt }] }` parsed with the shared strict schema (never the raw work email,
    never another account's rows).
  - `POST /api/agent/v1/verified-employers/code`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.vouchScope }` and never touches
    the store. Validate the body with the same strict `{ companyName, email }` schema
    (`vouchEmployerNameSchema`, `vouchWorkEmailSchema`); invalid input answers 400 with the
    person's plain field message. Run the same deliverable-domain check and the same three rate
    limits (10/hour/user, 1/30s/email, 3/day/email), send the same code email
    (`vouchEmployerCodeEmail`) through the existing transactional sender, and answer `200
    { verificationId }`; a limit answers 429 with `Retry-After` and `retryAfterSeconds`; a failed
    send refunds the cooldown and daily counts and answers 503.
  - `POST /api/agent/v1/verified-employers/verify`: needs `send`; strict `{ verificationId, code }`
    (UUID + 6 digits, else 400 `"Enter the 6-digit code we emailed you."`); calls
    `consumeVerificationCode(grant.userId, ...)` and answers `200 { employer }`; maps
    `VouchEvidenceStoreError` to its own status and plain message (`code_invalid` 400,
    `code_expired` 410, `code_locked` 429, `employer_limit` 409, `temporarily_unavailable` 503).
  - `DELETE /api/agent/v1/verified-employers/:employerId`: needs `send`; `employerId` must match
    `^[1-9]\d{0,9}$` and fit a positive 32-bit integer (else 404 `"That verified employer was not
    found."`); calls `removeVerifiedEmployer(grant.userId, employerId)` and answers `200
    { removed: true, id }`; another account's employer answers 404 with the store's plain message.
  - Map `VouchEvidenceStoreError` to its own status and plain message; a missing dep or any other
    failure answers 503/500 with the plain fallback message. Do not re-implement the store's code
    TTL, attempt lock, employer cap, domain-only storage or owner scope. No new scope, column,
    migration, switch or consent screen.
  - Record one audit event per call (`agent.verified_employers_list`, `agent.verified_employer_code`,
    `agent.verified_employer_verify`, `agent.verified_employer_remove`) with outcome `success` /
    `denied` / `failure`; the detail names only the employer id or verification id — never the work
    email, company name or domain.
- **`server/seekerAgentDeps.ts`**: add an optional `vouchEvidence` dep (`list(userId)`,
  `createCode(userId, input)`, `verifyCode(userId, input)`, `remove(userId, employerId)`) to
  `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to the same `createVouchEvidenceStore` functions, rate limits,
  deliverable-domain check and `sendTransactionalEmail` the person's routes use, and add
  `"vouchEvidence"` to the function's return `Pick`. `server/_core/index.ts` already spreads that
  object into `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `vouchScope: "This agent cannot manage verified employers"` to
  `AGENT_ERROR`; add strict `agentVerifiedEmployerSchema`, `agentVerifiedEmployersResponseSchema`,
  `agentVerifiedEmployerCodeResponseSchema`, `agentVerifiedEmployerVerifyResponseSchema` and
  `agentVerifiedEmployerRemoveResponseSchema` so the agent views are one contract.
- **`server/seekerAgentVouchEvidence.test.ts`**: red-first route tests — any live grant lists only
  its own verified employers; a grant with `send` starts a code with the exact validated input and
  `grant.userId`, sends the same email and answers `{ verificationId }`; a grant without `send`
  answers 403 on code, verify and remove and never calls the store; invalid body, invalid or zero
  employer id, wrong/expired/locked code, employer cap and unavailable store map to the store's own
  status and plain message; verify answers `{ employer }` and remove answers `{ removed: true, id }`;
  another account's employer answers 404; the agent switch off or the evidence switch off answers
  404 before identity or store work; revoked, expired, paused grants and calls over the per-grant
  cap are refused as the existing routes refuse them; the rate limits answer 429 with `Retry-After`;
  each success, denial and failure records its audit event with only the employer or verification
  id.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/verified-employers`, `POST
  /api/agent/v1/verified-employers/code`, `POST /api/agent/v1/verified-employers/verify` and
  `DELETE /api/agent/v1/verified-employers/<id>` on the grant REST surface (any live grant reads
  the grant owner's verified past employers; starting a code, verifying it and removing one need
  the `send` scope and follow the same work-email code, rate-limit, 5-employer cap and domain-only
  storage rules as the person's own Settings → Verified employers), and make line 51 truthful: an
  assistant also lists, verifies and removes the person's verified past employers under their own
  live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Attaching evidence at send (`evidence` on the person's send body)
stays in the person's own send form; account preferences, notifications, company alerts, circles,
saved roles, resume upload, safety reports and account deletion are out of scope. No MCP tool
change (MCP stays read plus `propose_ask`), no schema, migration, new scope, switch, environment
key, dependency, price, money, refund, login, identity, privacy or legal-text change. The person's
own verified-employers routes and store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same verified-employer list, code, verify and remove the person can do from
  `/settings` → Verified employers, and both see the same rows and plain errors.
- **Truth:** the agent gets the store's own rows and plain messages; the honest note ("SkipWait
  confirmed control of an email address at this domain on this date. It does not confirm a job
  title, dates or current employment.") is unchanged; the raw work email is never returned.
- **Money and consent:** verified employers spend no credit and change no price; the routes need
  the existing `send` scope (no new scope) and act only on the grant owner's own account; the
  work-email code proves control of the address, never employment.
- **Failures stay honest:** missing scope, invalid input or id, wrong/expired/locked code, employer
  cap, another account's employer, either switch off, a revoked/expired/paused grant, a rate limit
  and an unavailable store each answer a typed error with the next step.
- **Privacy:** only the grant owner's own verified employers leave the API (`{ id, companyName,
  emailDomain, verifiedAt }`); the audit detail never carries the work email, company name or
  domain; no referrer or other person's data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentVouchEvidence.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentVouchEvidence`, `seekerAgentRequests`, `seekerAgentAlerts`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`), `server/vouchEvidenceRoutes.test.ts`
  and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/verified-employers` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant lists, starts a code, verifies it and removes the employer (e2e or route
  test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `f3d46a346`, web `aa70aba2f`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET`/`POST`/`DELETE https://skipwait.me/api/seeker/verified-employers...` with
  the same bearer (401 session-only messages); `GET`/`POST`/`DELETE
  /api/agent/v1/verified-employers...` (404 each); `GET https://skipwait.me/llms.txt`.
- `shared/vouchEvidence.ts:11,13-14,25-28,32,41-43,60,87`;
  `server/vouchEvidenceRoutes.ts:44-52,55-62,68-73,129,149,164,181-183,209,228`;
  `server/vouchEvidenceStore.ts:28-47,350,376,445,458`; `server/_core/index.ts:371`;
  `server/seekerAgentRoutes.ts`; `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:28,383`;
  `server/mcpServer.ts`; `client/src/pages/goal/settings/VerifiedEmployersSection.tsx:48,66,105,124`;
  `client/src/components/ask/EvidenceChoices.tsx`; `client/public/llms.txt:51,67`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-572, D-620, D-627, D-629, D-630, D-634, D-635,
  D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-085.

## Status

- AGENT-ACT-vouch-evidence: in progress — new-provider-19/deepseekv4.1-flash-1214 · 3614 — 2026-12-20 — branch agent/queue/agent-act-vouch-evidence.
- AGENT-ACT-vouch-evidence: done — 80fbe5d9b — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `1d9a3da78` — [PR #3956](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3956) (head `2190e807d`, merged 2026-12-20T09:52:49Z) is merged as `80fbe5d9b`, an ancestor of main and of live API `0c6b6f448` and live web `21e3717c3`. On main `server/seekerAgentRoutes.ts` mounts `GET /api/agent/v1/verified-employers` (line 4177), `POST /api/agent/v1/verified-employers/code`, `POST /api/agent/v1/verified-employers/verify` and `DELETE /api/agent/v1/verified-employers/:employerId` behind the existing switch, `agentGuard`, `VOUCH_EVIDENCE_ENABLED` and the 30/min limiter; `client/public/llms.txt` lists `/verified-employers`, `/verified-employers/code`, `/verified-employers/verify` and `/verified-employers/<id>` and describes the GET/POST/DELETE agent routes and the `send` scope. Focused `server/seekerAgentVouchEvidence.test.ts` and `scripts/llmsTxt.test.ts` pass 83/83 on main. Live: `GET /api/agent/v1/verified-employers`, `POST /api/agent/v1/verified-employers/code`, `POST /api/agent/v1/verified-employers/verify` and `DELETE /api/agent/v1/verified-employers/1` all answer 401 `{"error":"This agent key is not valid"}` for an unknown bearer (routes live, not 404), and live `llms.txt` carries the verified-employers paths and rules. No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.
