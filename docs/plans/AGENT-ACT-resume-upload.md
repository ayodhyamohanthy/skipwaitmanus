# AGENT-ACT-resume-upload: an agent acting for a seeker cannot upload a resume (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-resume-upload` / Tier 2 |
| Lane / branch | `agent-act-resume-upload` / `agent/queue/agent-act-resume-upload` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `3bfda4ede` (live reads 2026-12-20), D-846 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Uploading a resume is the first step of sending a referral request: a signed-in seeker uploads a
PDF, Word document, PNG or JPEG (10 MB or smaller) on `/start`, `/ask` or `/onboarding`, and the
request attaches it. The upload routes check the session only, and the grant API has no resume
upload route, so an assistant that drafts and requests a send for the person cannot upload a
resume when the person has none; the approval card then refuses with "Add a resume before you
approve this send" and the person must upload it by hand.

Live evidence, 20 Dec 2026 (API `aa70aba2f`, web `aa70aba2f`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/me` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/documents` (same Bearer) | `401 {"error":"Sign in to upload documents securely"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/documents/raw` (same Bearer) | `401 {"error":"Sign in to upload documents securely"}` |
| `GET https://skipwait.me/api/seeker/agents/resumes` (same Bearer) | `401 {"error":"Sign in to continue"}` (session only) |
| `GET https://skipwait.me/api/agent/v1/resumes` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/resumes` | `404 {"error":"Not found"}` |

Code facts on `3bfda4ede`:

- `server/privateReferralRoutes.ts:377-378` — the five allowed resume types (`application/pdf`,
  `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
  `image/png`, `image/jpeg`) and the 10 MB raw limit; `:409-417` `persistPrivateDocument(identity,
  fileName, mimeType, buffer)` runs `preparePrivateDocument` (extension/MIME/signature check,
  10 MB cap, active-content check and image re-encode), `storagePut` to the owner's private prefix
  and `createReferralAttachment`, then answers `{ id, fileName, mimeType, fileSize, url:
  "/api/documents/<id>" }` and records `document.uploaded`.
- `:681` `POST /api/documents` (JSON `{ fileName, mimeType, dataUrl }`, 14 MB JSON body / 10 MB
  file), `:690` `POST /api/documents/raw` (binary), `:700` `POST /api/documents/opaque`
  (encrypted), `:709` `POST /api/documents/uploads` + `:722` chunks + `:763` complete (the
  chunk-encrypted upload the browser uses). Every one authenticates with
  `deps.resolveIdentity(req)` only (session).
- `server/documentValidation.ts:26-36` `validatePrivateDocument` checks the extension, the
  declared MIME type, the file signature and `MAX_PRIVATE_DOCUMENT_BYTES`
  (`server/documentChecks/policy.ts:1`, 10 MB); `:50-79` `preparePrivateDocument` runs
  `checkPdf`/`checkDoc`/`checkDocx` and re-encodes images.
- `server/seekerAgentRoutes.ts:187` has the `listResumes` dep (`listMyUnattachedResumes`),
  `:2314-2321` is the session-only `GET /api/seeker/agents/resumes` (answers `{ resumes: [{ id,
  fileName, createdAt }] }`), and the 42 `/api/agent/v1/*` routes have no resume upload route.
- `server/agentSendApproval.ts:194-203`: the approval uses the resume the seeker chose on the
  card, else their most recent unattached resume; with none it refuses
  `AgentSendRefusal("Add a resume before you approve this send", "resume")`.
- `server/db.ts:1010-1013` `listMyUnattachedResumes(userId)` returns the owner's unattached
  resumes (id, fileName, createdAt) newest first, capped at 25.
- `client/src/lib/resumeUpload.ts:44-60` `uploadResume` is the person's chunk-encrypted upload
  (`/api/documents/uploads` → chunks → complete); `client/src/pages/explore/useAskComposer.tsx:739,760,775`,
  `client/src/pages/goal/skippy/GoalSkippy.tsx:226`, `client/src/pages/goal/onboarding/GoalOnboarding.tsx:115`
  and `client/src/pages/ReferralRequest.tsx:211-221` are the person's upload call sites.
- `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and `send`; `:383`
  `AGENT_ERROR` holds the plain refusal sentences. `server/mcpServer.ts:35-59` exposes
  `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with no
  upload tool.
- `client/public/llms.txt:51` describes acting without resume upload, and `:67` lists the grant
  REST surface with no resume path.

What a seeker hits: the person tells their assistant "upload my resume and send a referral
request to Stripe". The assistant can list the person's resumes and draft and request the send,
but cannot upload a resume; when the person has none, the approval card refuses ("Add a resume
before you approve this send") and the person must open `/start` and upload it by hand. D-620,
D-627, D-629, D-630, D-634, D-635, D-640, D-701, D-722, D-725, D-764, D-774 and D-836 registered
the other missing agent actions; this is the parallel missing path for the resume upload. Account
preferences, notifications, company alerts and circles are covered by other rows or open pull
requests; safety reports, account deletion and the privacy opt-ins (open to referrals,
referrer-search visibility) stay in the person's own signed-in session.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/resumes`: any live grant (no scope); calls
    `deps.listResumes(grant.userId)` and answers `200 { resumes: [{ id, fileName, createdAt }] }`
    (the same fields as `GET /api/seeker/agents/resumes`; never the file bytes or another
    account's rows).
  - `POST /api/agent/v1/resumes`: needs the existing `send` scope (`grant.canSend`); without it
    answers `403 { error: AGENT_ERROR.resumeScope }` and never touches the store. Accepts the
    same raw upload shape the person's `POST /api/documents/raw` route accepts: `Content-Type`
    one of the five allowed types, `X-Resume-Filename` a URL-encoded file name (1-200 chars after
    decoding), body 1 byte to 10 MB (a route-level `express.raw` parser with a 10 MB limit; the
    global 256 KB JSON parser in `server/_core/index.ts` skips these content types, so no
    unowned file changes; a larger body answers 413 `"Documents must be 10 MB or smaller"`). The
    JSON `{ fileName, mimeType, dataUrl }` body named in D-846 is replaced by this raw shape
    because that global parser rejects JSON bodies over 256 KB and `server/_core/index.ts` is not
    in this row's `owns`; the same pipeline, five types, 10 MB cap and responses are kept. Calls
    `deps.uploadResume(grant.userId, { fileName, mimeType, buffer })`, which runs the same
    `preparePrivateDocument` + `storagePut` + `createReferralAttachment` pipeline the person's
    route uses (never re-implement validation, active-content checks or storage). Answers
    `201 { resume: { id, fileName, mimeType, fileSize } }`; a `DocumentValidationError` answers its
    own status and plain message (400 invalid type/signature, 413 size); a missing dep or any
    other failure answers 503 with a plain message.
  - Record one audit event per call (`agent.resumes_list`, `agent.resume_upload`) with outcome
    `success` / `denied` / `failure`; the detail names only a fixed phrase and, on success, the
    validated MIME type and byte size from the upload pipeline — never the file name, raw request
    header values, bytes or content (CodeQL parameter-tampering rule).
- **`server/seekerAgentDeps.ts`**: add an optional `uploadResume` dep (`(userId, input: { fileName,
  mimeType, buffer }) => Promise<{ id, fileName, mimeType, fileSize }>`) to
  `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to the same document pipeline the person's route uses
  (`preparePrivateDocument`, the same R2/Forge/DB `storagePut` selection, `createReferralAttachment`,
  the owner's `skipwait/private-referrals/<openId>/` prefix), and add `"uploadResume"` to the
  function's return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change.
- **`shared/seekerAgents.ts`**: add `resumeScope: "This agent cannot upload a resume"` to
  `AGENT_ERROR`; add `AGENT_RESUME_MIME_TYPES`, strict `agentResumeSchema`,
  `agentResumesResponseSchema` and `agentResumeUploadResponseSchema` so the agent view is one
  contract.
- **`server/seekerAgentResumes.test.ts`**: red-first route tests — any live grant lists only its
  own resumes; a grant with `send` uploads a valid PDF and answers 201 with the new resume; a
  grant without `send` answers 403 and never calls the upload dep; an invalid MIME type, a
  missing or empty file name, a mismatched signature or a >10 MB payload answers 400/413 with the
  plain message; the agent switch off answers 404 before identity or store work; revoked,
  expired, paused grants and calls over the per-grant cap are refused as the existing routes
  refuse them; an unavailable upload dep answers 503; each success, denial and failure records
  its audit event with only the MIME type and byte size.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/resumes` and `POST /api/agent/v1/resumes`
  on the grant REST surface (any live grant lists the grant owner's resumes; uploading needs the
  `send` scope and follows the same 10 MB, five-type and active-content rules as the person's own
  upload), and make line 51 truthful: an assistant also lists and uploads the person's resumes
  under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, notifications, company alerts, circles,
safety reports, account deletion and the privacy opt-ins (open to referrals, referrer-search
visibility) are out of scope. No MCP tool change (MCP stays read plus `propose_ask`), no schema,
migration, new scope, switch, environment key, dependency, price, money, refund, login, identity,
privacy or legal-text change. The person's own document routes and store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can list and upload the same resumes the person can upload on `/start`, and both see
  the same resumes and plain errors.
- **Truth:** the agent gets the store's own resume rows and the same validation messages; the
  upload runs the same signature, size and active-content checks as the person's route, so a file
  the person cannot upload is refused the same way.
- **Money and consent:** a resume upload spends no credit and changes no price; the routes need
  the existing `send` scope (no new scope) and act only on the grant owner's own account.
- **Failures stay honest:** missing scope, invalid type or size, either switch off, a
  revoked/expired/paused grant and an unavailable store each answer a typed error with the next
  step.
- **Privacy:** only the grant owner's own resumes leave the API; the list never carries the file
  bytes or another account's rows, the audit detail never carries the file name or content, and
  the stored file stays in the owner's private prefix.

## Acceptance

- Red-first `server/seekerAgentResumes.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentResumes`, `seekerAgentRequests`, `seekerAgents`,
  `seekerAgentSend`, `seekerAgentAutoSend`), `server/documentValidation.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/resumes` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant lists and uploads a resume (e2e or route test on the real server/MySQL
  path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `aa70aba2f`, web `aa70aba2f`): `GET
  https://skipwait.me/api/agent/v1/me` with a well-formed `swa_` bearer (401 `This agent key is
  not valid`); `POST https://skipwait.me/api/documents` and `/api/documents/raw` with the same
  bearer (401 `Sign in to upload documents securely`); `GET
  https://skipwait.me/api/seeker/agents/resumes` with the same bearer (401 `Sign in to
  continue`); `GET`/`POST https://skipwait.me/api/agent/v1/resumes` (404 each); `GET
  https://skipwait.me/llms.txt`.
- `server/privateReferralRoutes.ts:377-378,409-417,681,690,700,709,722,763`;
  `server/documentValidation.ts:26-36,50-79`; `server/documentChecks/policy.ts:1`;
  `server/seekerAgentRoutes.ts:187,2314-2321`; `server/seekerAgentDeps.ts`;
  `server/agentSendApproval.ts:194-203`; `server/db.ts:1010-1013`; `shared/seekerAgents.ts:28,383`;
  `server/mcpServer.ts:35-59`; `client/src/lib/resumeUpload.ts:44-60`;
  `client/src/pages/explore/useAskComposer.tsx:739,760,775`;
  `client/src/pages/goal/skippy/GoalSkippy.tsx:226`;
  `client/src/pages/goal/onboarding/GoalOnboarding.tsx:115`;
  `client/src/pages/ReferralRequest.tsx:211-221`; `client/public/llms.txt:51,67`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-836, D-085.

## Status

- AGENT-ACT-resume-upload: in progress — new-provider-18/deepseekv4.1-flash-1214 · 8ebb — 2026-12-20 — branch agent/queue/agent-act-resume-upload
- Evidence: `GET /api/agent/v1/resumes` (any live grant) and `POST /api/agent/v1/resumes` (`send` scope; raw upload shape `Content-Type` + `X-Resume-Filename`, 10 MB cap, five types) in `server/seekerAgentRoutes.ts`, wired in `server/seekerAgentDeps.ts` to the same `preparePrivateDocument` + `storagePut` + `createReferralAttachment` pipeline the person's route uses; `AGENT_RESUME_MIME_TYPES`, `AGENT_ERROR.resumeScope` and strict schemas in `shared/seekerAgents.ts`; `llms.txt` and `scripts/llmsTxt.test.ts` updated. Red-first `server/seekerAgentResumes.test.ts` 12/12 (11 failed before the routes), focused suites 252/252; `pnpm check`, `pnpm build`, design-token audit, migration lint and deploy-trigger check pass; full `pnpm vitest run` 26,817 passed with 8 load/macOS-script flakes that pass alone; PR #3916. Live readback after deploy pending.
