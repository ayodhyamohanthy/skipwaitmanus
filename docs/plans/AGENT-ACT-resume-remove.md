# AGENT-ACT-resume-remove: an agent cannot list or remove a resume attached to the seeker's referral request

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1321.md) · `agent/queue/agent-act-resume-remove` · `syncedTo: D-1307` · no dependencies. Implementation needs a separate assignment.

**Human:** A job seeker asks their agent to take a resume off a live referral request — the person can do that in two taps on the conversation page, and their agent cannot: the grant API has no way to see which resume is attached or to remove it.

## Evidence (27 Dec 2026; main `04bb4fb4c`)

**The person path (ASK-resume-remove, D-1263):**

- `DELETE /api/documents/:attachmentId` in `server/privateReferralRoutes.ts:842-876`: signed-in owner; `deps.removeOwnedReferralAttachment(identity.account.id, attachmentId)` deletes the owner's own `referralAttachments` row and returns `{ fileKey, referralRequestId }` (`server/db.ts:1656-1666`); the route deletes the stored object through `deps.storageDelete`, records activity `document.removed` (with the request id when attached) and answers `{ removed: true }`; unknown or not-owned rows answer 404 `"Document not found"`. The request stays open.
- `client/src/lib/threadApi.ts:310-313` `removeResumeAttachment(attachmentId, getToken)` calls that route; `client/src/pages/conversation/SeekerConversation.tsx:217-239` renders "Remove resume" for each `request.attachments` entry with the confirm copy "Remove this resume? Your request stays open. Your referrer will see that the resume is no longer available. A copy they already downloaded cannot be recalled."

**The agent surface today:**

- `GET /api/agent/v1/resumes` (`server/seekerAgentRoutes.ts:4024`), `POST /api/agent/v1/resumes` (`:4039`, AGENT-ACT-resume-upload D-846) and `DELETE /api/agent/v1/resumes` (`:4081`, AGENT-ACT-resume-clear D-995).
- `deps.listResumes` (`server/seekerAgentDeps.ts:418-424`) selects `referralAttachments` where `ownerId = userId AND referralRequestId IS NULL` — unattached uploads only, limit 25. `deps.clearResumes` (`:431`) calls `clearUnattachedResumeUploads`, which explicitly excludes the saved profile resume and every request-attached resume (`server/db.ts:1640-1646`).
- `agentRequestViewSchema` (`shared/seekerAgents.ts:177-201`) carries only `attachmentCount: z.number().int().nonnegative()` (`:190`); `requestView` (`server/seekerAgentRoutes.ts:1085-1108`) fills it from the row count. No attachment id or file name reaches the agent.
- No `/api/agent/v1/requests/:requestId/resumes` route exists; the only agent routes taking an `attachmentId` are `/api/agent/v1/resume-autofill` and `/api/agent/v1/smart-pitch` (read-only suggestion calls).
- Agent-sent requests do carry attachments: `decideAssistantApprovalWithAgentSend` attaches the seeker's chosen resume, else their most recent unattached resume (`server/agentSendApproval.ts:194-214`); `POST /api/agent/v1/resumes` uploads one. So an agent can create/see a request with an attached resume and cannot remove it through the grant API.
- `client/public/llms.txt:66` lists the `/api/agent/v1/*` route surface (including `/api/agent/v1/resumes`) with no request-resumes route.

**Not covered:** the board (1,603 rows on main `0926ba51c`) and open pull requests checked 27 Dec 2026 08:50 IST show no row or PR for an agent path to list or remove a request-attached resume. `ASK-resume-remove` (D-1263) is the person route only; `AGENT-ACT-resume-upload` (D-846), `AGENT-ACT-resume-clear` (D-995) and `AGENT-ACT-resume-autofill` cover other resume paths.

## What to build (`owns`)

- **`shared/seekerAgents.ts`** — add the strict contracts: `agentRequestResumesResponseSchema = z.strictObject({ resumes: z.array(agentResumeSchema) })` (reusing the existing `id`, `fileName`, `createdAt`) and `agentResumeRemoveResponseSchema = z.strictObject({ removed: z.literal(true) })`; add the scope message to `AGENT_ERROR` (for example `resumeRemoveScope: "This agent cannot remove a resume from a request"` beside `resumeClearScope` at `:1019`).
- **`server/db.ts`** — add the owner-and-request scoped helpers beside `removeOwnedReferralAttachment` (`:1656`): a list of `{ id, fileName, createdAt }` for `referralAttachments` where `referralRequestId = requestId AND ownerId = ownerId` (returning null when the request is not the owner's own, or the route checks ownership first with the same request lookup its sibling routes use), and a remove helper that deletes one row where `id = attachmentId AND ownerId = ownerId AND referralRequestId = requestId` and returns `{ fileKey, referralRequestId }` — so an attachment on another request or another person is never touched.
- **`server/seekerAgentDeps.ts`** — wire one dependency pair for the routes (for example `requestResumes: { list, remove }`) that reuses the person route's exact removal semantics: row delete, stored-object delete through the same storage adapter (`r2StorageDelete` / Forge / `deleteDocumentBlob` selection in `server/_core/index.ts:59`), `document.removed` activity record (the same `recordOperationalActivity` fields the person route writes, `server/privateReferralRoutes.ts:860-875`), and never exposes a `fileKey` or signed URL to the agent.
- **`server/seekerAgentRoutes.ts`** —
  - `GET /api/agent/v1/requests/:requestId/resumes`, rate-limited with `agentActLimit` (`:1192`), any live grant: validates the positive request id (`400` on a malformed id, matching the sibling request routes), returns 404 `not_available` for another person's or unknown request, owner-scoped rows only, `Cache-Control: no-store`;
  - `DELETE /api/agent/v1/requests/:requestId/resumes/:attachmentId`, `agentActLimit`, needs `grant.canSend` (403 with the new scope message and an `event` audit `outcome: "denied"`), 400 on an invalid id, 404 `not_available` when the attachment is not owned by the grant owner or not on that request, 200 `{ removed: true }` on success. Audit detail names only `request <id> attachment <id>` — never a file name, file key, MIME type or size.
- **`server/seekerAgentRequestResumes.test.ts`** (new, red first; follow the harness in `server/seekerAgentResumes.test.ts` / `server/seekerAgentResumesClear.test.ts`): a grant reads only its owner's request-attached resumes and never an unattached upload or another person's row; another account's request and an unknown request answer 404; delete removes the row, calls the storage delete, records `document.removed`, leaves the request open, and answers `{ removed: true }`; replay deletes nothing twice; a `draft`-only grant answers 403; an attachment on another request or owned by another person answers 404; no response carries a file key or signed URL.
- **`client/public/llms.txt`** (`:66` route list) — add `GET /api/agent/v1/requests/<id>/resumes` and `DELETE /api/agent/v1/requests/<id>/resumes/<attachmentId>`; **`scripts/llmsTxt.test.ts`** — pin the line the way the share-card, conversation and reconfirm routes are pinned.
- **`docs/plans/AGENT-ACT-resume-remove.md`**, **`docs/plans/tasks/1492-AGENT-ACT-resume-remove.json`**, **`docs/plans/assignments.json`** — row state only.

Design notes (recommended, not prescriptive): keep the two routes request-scoped (`/requests/:requestId/resumes`) so an agent removes exactly what it listed after verifying the request; reuse `removeOwnedReferralAttachment`'s owner-scoped delete or extend it with the request check rather than writing a second delete; follow the error shape and `noStore(res)` convention of the sibling `/requests/:requestId/*` routes (for example the share-card handlers at `server/seekerAgentRoutes.ts:2733-2839`).

Not in scope: changing the person's `DELETE /api/documents/:attachmentId`; attaching a resume through the agent API (the person chooses the resume on the approval card, `server/agentSendApproval.ts:194-214`); profile resumes or unattached uploads (`DELETE /api/agent/v1/resumes` already clears those); any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any agent:** a grant can see the resumes attached to its owner's request and remove one, matching the person's action; it can never read or remove another person's attachment or another request's.
- **Any device and language:** no visible UI change; the person's conversation page behaves exactly as today.
- **Empty, error, offline:** no attachments → `{ resumes: [] }`; unknown/foreign request → 404 `not_available`; a storage-delete failure leaves the row removed and the route still answers (the person route's existing behaviour); a missing dependency answers 503 `temporarily_unavailable`.
- **Truth (D-153):** the agent response and the person's page agree (`attachmentCount` and the attached list); no bytes, keys or signed URLs reach the agent.

## Acceptance

- Red-first `server/seekerAgentRequestResumes.test.ts` fails before the change and passes after; the focused suites (`server/seekerAgentResumes.test.ts`, `server/seekerAgentResumesClear.test.ts`, `server/seekerAgentRequests.test.ts`, `scripts/llmsTxt.test.ts`) pass.
- Live after deploy, with a grant key for a test account that has an accepted request with an attached resume: `GET https://skipwait.me/api/agent/v1/requests/<id>/resumes` lists it; `DELETE .../resumes/<attachmentId>` answers `{ removed: true }`; the request stays open; `GET /api/agent/v1/requests` then shows the lower `attachmentCount`; the referrer's view shows the resume is no longer available.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-1263 (`ASK-resume-remove`); D-846, D-995, D-1250, D-437, D-434, D-200, D-085.
- Code on main `04bb4fb4c`: `server/privateReferralRoutes.ts:842-876`; `server/db.ts:1640-1666`; `client/src/lib/threadApi.ts:310-313`; `client/src/pages/conversation/SeekerConversation.tsx:217-239`; `server/seekerAgentRoutes.ts:1085-1108,1192,2733-2839,4024-4100`; `server/seekerAgentDeps.ts:418-431`; `server/agentSendApproval.ts:194-214`; `shared/seekerAgents.ts:177-201,597-619,1016-1037`; `client/public/llms.txt:66`.

## Status

- AGENT-ACT-resume-remove: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 5050 — 2026-12-27 — branch agent/queue/agent-act-resume-remove
- AGENT-ACT-resume-remove: re-synced to D-1321 (D-202) — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · a862 — 2026-12-27 — docs only: read the decisions D-1308–D-1321 present on main; only D-1321 (`affects: AGENT-ACT-resume-remove`) names this row, its own registration, and it matches the packet's scope, owns and acceptance; no other decision changes the packet; `syncedTo: D-1321`; no code or runtime change.
- AGENT-ACT-resume-remove: todo — registered by CEO review (decision file `D-1321`, 27 Dec 2026) — DeepSeek V4.1 Flash · e667 — no implementation yet.
- AGENT-ACT-resume-remove: re-synced to D-1321 (D-202) — DeepSeek V4.1 Flash 1214 · 1b21 — 2026-12-27 — read D-1310..D-1321 in full: D-1321 is this row's own registration and matches the packet's scope, owns and acceptance (Tier 2, `agent/queue/agent-act-resume-remove`, task row 1492, syncedTo D-1307); D-1310 (web cache headers), D-1311 (referrer conversation touch targets), D-1312 (web deploy own target), D-1313 (admin baseline no-transition scope), D-1314 (money check remaining scans), D-1315 (admin baseline paid subscribers), D-1316 (referrer password reset return), D-1317 (Workday catalog preview), D-1318 (no-show call UI and agent referral calls), D-1319 (iOS device accept stability), D-1320 (perf budget unblock) are unaffected; no code change. `syncedTo: D-1321`.
