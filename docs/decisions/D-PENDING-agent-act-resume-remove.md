---
id: D-PENDING
date: 2026-12-27
status: active
affects: AGENT-ACT-resume-remove
---
**Register `AGENT-ACT-resume-remove`: an agent acting for a seeker cannot list or remove a resume attached to their referral request — `DELETE /api/documents/:attachmentId` is session-only and the agent's `/api/agent/v1/resumes` routes list and clear only unattached uploads, so a resume attached to a live request (including one an agent-sent request carried) cannot be removed through the grant API while the request view shows only `attachmentCount` (D-443; changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, agent-readiness focus: D-443, `docs/AGENT_READY.md`), D-1263, D-846, D-995, D-1250, D-437, D-434 and D-200. Registers [AGENT-ACT-resume-remove](../plans/AGENT-ACT-resume-remove.md) only. Registration is not a release or a change in authority.

No row or open pull request covered it: the board (1,603 rows on main `0926ba51c`) and open pull requests checked 27 Dec 2026 08:50 IST show no row or pull request for removing an attached resume through the agent API. `ASK-resume-remove` (D-1263) is the person's route only; `AGENT-ACT-resume-upload` (D-846), `AGENT-ACT-resume-clear` (D-995) and `AGENT-ACT-resume-autofill` cover other resume paths.

## (1) Evidence, 27 Dec 2026 (main `04bb4fb4c`)

- `docs/AGENT_READY.md` §2 (D-443): every action a signed-in person can take, including "managing requests", has an agent path; an agent never gets more than its user.
- **The person can remove one attached resume from a live request.** `DELETE /api/documents/:attachmentId` (`server/privateReferralRoutes.ts:842-876`) is authenticated by the signed-in person; `removeOwnedReferralAttachment(ownerId, attachmentId)` (`server/db.ts:1656-1666`) deletes the owner's own row and returns its `fileKey` and `referralRequestId`; the route deletes the stored object (`deps.storageDelete`), records activity `document.removed` and answers `{ removed: true }`. Shipped by ASK-resume-remove (D-1263): the request stays open and the referrer sees that the resume is no longer available.
- **The seeker UI offers it per attachment.** `client/src/lib/threadApi.ts:310-313` `removeResumeAttachment` and `client/src/pages/conversation/SeekerConversation.tsx:217-239`: "Remove resume" → confirm "Remove this resume? Your request stays open…" → `DELETE /api/documents/:attachmentId`.
- **The agent API has no such path.** Its resume routes are `GET /api/agent/v1/resumes` (`server/seekerAgentRoutes.ts:4024`), `POST /api/agent/v1/resumes` (`:4039`) and `DELETE /api/agent/v1/resumes` (`:4081`). `deps.listResumes` (`server/seekerAgentDeps.ts:418-424`) filters `isNull(referralAttachments.referralRequestId)` (unattached uploads only) and `deps.clearResumes` (`:431`) calls `clearUnattachedResumeUploads`, which explicitly leaves the profile resume and every request-attached resume (`server/db.ts:1640-1646`).
- **The agent's request view carries only a count.** `agentRequestViewSchema.attachmentCount` (`shared/seekerAgents.ts:177-201`, `:190`; `requestView` at `server/seekerAgentRoutes.ts:1085-1108`) — no attachment id or file name. There is no `/api/agent/v1/requests/:requestId/resumes` route and no agent route accepts an attachment id to remove (the only `attachmentId` inputs are `/api/agent/v1/resume-autofill` and `/api/agent/v1/smart-pitch`, both read-only suggestion calls).
- **Agent-sent requests do carry attached resumes.** `decideAssistantApprovalWithAgentSend` attaches the seeker's chosen resume, else their most recent unattached resume (`server/agentSendApproval.ts:194-214`), and `POST /api/agent/v1/resumes` uploads one (D-846). So an agent can see/create a request with an attached resume and cannot remove it through the grant API.
- `client/public/llms.txt:66` lists the `/api/agent/v1/*` route surface (including `/api/agent/v1/resumes`) with no request-resumes route.

## (2) Ruling

Register Tier 2 row `AGENT-ACT-resume-remove` (lane `agent-act-resume-remove`, branch `agent/queue/agent-act-resume-remove`, packet `docs/plans/AGENT-ACT-resume-remove.md`, task row `docs/plans/tasks/1492-AGENT-ACT-resume-remove.json`, `syncedTo: D-1307`, `dependsOn: []`, owns `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `server/db.ts`, `shared/seekerAgents.ts`, `server/seekerAgentRequestResumes.test.ts`, `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, the packet, its task row file and `docs/plans/assignments.json`):

- **`GET /api/agent/v1/requests/:requestId/resumes`** — the grant owner's own attached resumes on that request: `{ resumes: [{ id, fileName, createdAt }] }` (the existing `agentResumeSchema`, never bytes, file keys or signed URLs). Owner-scoped: the request must be the grant owner's own and rows are `referralAttachments` with `referralRequestId = requestId` and `ownerId = grant.userId`; another person's or unknown request answers 404 `not_available`. Any live grant may read it.
- **`DELETE /api/agent/v1/requests/:requestId/resumes/:attachmentId`** — removes that one owned attachment from that request through the same semantics as the person's route (row delete, stored-object delete, `document.removed` activity; the request stays open). Needs the `send` scope (like resume upload/clear and share-card revoke) with a new scope message; the attachment must belong to the grant owner and to `requestId` or the route answers 404 `not_available` (never another person's row); success answers `{ removed: true }`. Rate-limit with `agentActLimit`; audit detail carries `request <id> attachment <id>` only, never a file name or key.
- **Wiring:** reuse `removeOwnedReferralAttachment` and the same storage-delete + activity path from one dependency in `server/seekerAgentDeps.ts`; add the owner+request scoped read and remove helpers in `server/db.ts`; add the response schema and scope error text in `shared/seekerAgents.ts`.
- **Red-first tests** in `server/seekerAgentRequestResumes.test.ts`: a grant reads only its owner's request-attached resumes; another account's request and an unknown request answer 404; a delete removes the attachment, deletes the stored object, records `document.removed` and leaves the request open; a `draft`-only grant answers 403; an attachment on another request or owned by another person answers 404; a replay deletes nothing twice.
- **Docs:** add the two routes to the `/api/agent/v1/*` route list in `client/public/llms.txt:66` and pin them in `scripts/llmsTxt.test.ts`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 7/10, and the case against

A person can remove a resume from a live referral request (D-1263) and their agent cannot — the parity D-443 (2) requires for managing requests, on a private document a seeker may want gone from a request. The fix mirrors an existing owner-scoped route and adds a bounded read/delete pair with no money or identity change. It is not 8+ because no core journey is blocked: the person can still remove the resume themselves, and the agent's request view already shows the count.

**Strongest counterargument:** removal is a rare, document-level action and the person can do it in two taps in the conversation; an agent never needs it. Answer: D-443 is an explicit parity rule for every signed-in action including managing requests; the agent can already upload, list, clear and use resumes and read `attachmentCount`, so an agent asked "take my resume off that request" should not have to tell the person to do it.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration; no report is rewritten; no block is lifted.

Affects tasks: AGENT-ACT-resume-remove
