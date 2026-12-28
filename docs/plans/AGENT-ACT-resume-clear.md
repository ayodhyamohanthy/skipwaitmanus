# AGENT-ACT-resume-clear: an agent acting for a seeker cannot clear the person's saved draft resume (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-resume-clear` / Tier 2 |
| Lane / branch | `agent-act-resume-clear` / `agent/queue/agent-act-resume-clear` |
| Packet | `docs/plans/AGENT-ACT-resume-clear.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `ca06a5912`, D-995 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A
signed-in seeker on `/start` who has a saved draft sees **Clear and start new**
(`client/src/pages/goal/start/GoalStart.tsx:130`). `clearAndStartNew` (`:63`) calls
`DELETE /api/documents/draft` when signed in, and on refusal shows "We could not clear the saved
resume. Try again."; it then clears the local draft and pending resume files. The endpoint clears
the seeker's own unattached resume uploads and upload sessions so a private draft resume does not
stay behind.

The person route (`server/privateReferralRoutes.ts:804-807`) checks the session identity only:
`deps.resolveIdentity(req)` → `401 {"error":"Sign in to clear your private draft"}` without a
session; a missing dep answers `503 "Draft cleanup is temporarily unavailable"`; success answers
`200 { cleared }` and records `document.draft_cleared` with only the cleared count; a failure
answers `500 "We could not clear your private draft"`. It is wired to
`clearUnattachedResumeUploads: db.clearUnattachedResumeUploads` (`server/_core/index.ts:420`), which
deletes the owner's `referralAttachments` rows with no `referralRequestId` while keeping the saved
profile resume out of the cleanup (`notProfileResume`, `server/db.ts:1008`), deletes the owner's
`resumeUploadSessions` rows, and returns `{ cleared, fileKeys }` (`server/db.ts:1590-1598`). A
repeat call clears 0 rows, so it is already idempotent.

The grant surface (`server/seekerAgentRoutes.ts:3250-3324`) covers only the first half of the
same draft flow: `GET /api/agent/v1/resumes` lists the grant owner's uploads and
`POST /api/agent/v1/resumes` uploads one (needs the `send` scope, `AGENT_ERROR.resumeScope`;
`server/seekerAgentDeps.ts:304,480`). There is no agent route to clear them.

Live evidence, 21 Dec 2026 (API up), with a well-formed unusable `swa_…` grant Bearer (the API's
unknown-key control `GET /api/agent/v1/resumes` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `DELETE https://skipwait.me/api/documents/draft` (grant Bearer) | `401 {"error":"Sign in to clear your private draft"}` (session-only route ignores the grant bearer) |
| `DELETE https://skipwait.me/api/agent/v1/resumes` | `404 {"error":"Not found"}` |
| `DELETE https://skipwait.me/api/agent/v1/resumes/1` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/resumes` (control) | `401 {"error":"This agent key is not valid"}` |

`shared/seekerAgents.ts` has the resume list/upload schemas (`:523-530`) and
`AGENT_ERROR.resumeScope` (`:725`) but no clear response schema or error;
`client/public/llms.txt:51` and `:66` describe listing and uploading resumes on the agent path
without a clear path. No open row or pull request covers it (board and open PRs checked 21 Dec
2026; `AGENT-ACT-resume-upload` (D-846) covers upload/list only, and the other agent rows cover
different actions). No decision keeps draft clear person-only (unlike safety reports and account
deletion, which explicit decisions keep person-only).

What a seeker hits: they ask their assistant to throw away the resume they just uploaded for a
draft ask ("start over, delete the resume I uploaded"), and the assistant can list and upload a
resume but cannot clear the saved draft; the person must open `/start` and press **Clear and start
new** by hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `agentResumeClearResponseSchema = z.strictObject({ cleared:
  z.number().int().min(0).max(10_000) })` and its inferred `AgentResumeClearResponse` beside the
  resume schemas (`:523-539`), and add `AGENT_ERROR.resumeClearScope` beside `resumeScope` (`:725`),
  e.g. `"This agent cannot clear saved resumes"`, plus `AGENT_ERROR.resumeClearUnavailable`, e.g.
  `"Saved resumes could not be cleared right now. Try again in a moment."`.
- **`server/seekerAgentRoutes.ts`**: add `DELETE /api/agent/v1/resumes` beside the resume routes
  (`:3250-3324`), behind `deps.enabled()` (404 when off), `agentGuard(req, res, "agent.resumes_clear")`
  and the existing `resumeLimit` (30/min, `paymentLimit` 429 handler):
  - require the `send` scope (`grant.canSend`), else `403 { error: AGENT_ERROR.resumeClearScope }`
    with the same denied event and no store call (symmetric with the upload route at `:3283-3286`);
  - call `deps.clearResumes?.(grant.userId)`; missing dep or store failure → `503 { error:
    AGENT_ERROR.resumeClearUnavailable }`; success → `200` no-store with
    `agentResumeClearResponseSchema.parse({ cleared })`;
  - record the agent event (`action: "agent.resumes_clear"`, success/denied/failure) with only the
    outcome and the cleared count — never a file name, file key or storage path;
  - add `clearResumes?: (userId: number) => Promise<{ cleared: number }>` to
    `SeekerAgentRouteDeps` beside `listResumes`/`uploadResume`, documented as the same
    `clearUnattachedResumeUploads` call the person's route uses (same profile-resume exclusion, same
    idempotent 0 on replay).
- **`server/seekerAgentDeps.ts`**: import `clearUnattachedResumeUploads` from `./db` (`:5-12` import
  list) and wire `clearResumes: async (userId: number) => ({ cleared: (await
  clearUnattachedResumeUploads(userId)).cleared })` in `createSeekerAgentSourceDeps()` (list at
  `:244`); never a second copy of the delete query or the profile-resume exclusion.
- **`server/seekerAgentResumesClear.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCompanySuggestions.test.ts` or the existing resume tests): feature off → 404;
  missing/invalid/revoked key → 401; a `lookup`-only or `draft`-only grant → 403 with the scope
  sentence and no store call; a `send` grant clears only `grant.userId`'s unattached uploads and
  returns `{ cleared }`; a replay returns `{ cleared: 0 }` and never a second delete; missing dep /
  store failure → 503 `AGENT_ERROR.resumeClearUnavailable`; audit detail carries no file name or
  file key; rate limit 429; no-store header.
- **`client/public/llms.txt`**: add clearing the grant owner's own saved resume drafts to the
  acting sentence (`:51`) and document `DELETE /api/agent/v1/resumes` in the `/api/agent/v1/*` rules
  (`:66`) with its exact rules: needs the `send` scope, clears the grant owner's own unattached
  resume uploads and upload sessions exactly like `/start`'s **Clear and start new** (the saved
  profile resume stays), safe to replay, answers `{ cleared }`.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the resume route pins for the new path, its
  scope sentence and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1333-AGENT-ACT-resume-clear.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `DELETE /api/documents/draft`
route, `clearUnattachedResumeUploads`, the saved profile resume, MCP tools and the existing resume
list/upload agent routes stay unchanged.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with a `send` grant the assistant can clear the grant owner's
  own saved draft resumes and get `{ cleared }`; without `send`, a typed 403 names what it cannot do;
  without a live grant, 401; an unavailable store returns a typed 503 with a next step.
- **Privacy:** only the grant owner's own unattached uploads are touched; the saved profile resume
  and any request-attached resume are never deleted; no file name or storage key reaches logs or
  audit detail; `Cache-Control: private, no-store`.
- **Idempotent and recoverable:** a replay answers `{ cleared: 0 }`; the person route and the
  store's transaction stay the single source of the delete and profile-resume exclusion.
- **Failure stays honest:** agent switch off → 404; missing dep or store error → 503 typed sentence;
  no partial claim and no silent drop.

## Out of scope

Deleting the saved profile resume or a request-attached resume (no person UI for those), document
reading (`/api/documents/:attachmentId`), smart pitch, account deletion (person-only), safety
reports (person-only), MCP tools, any new scope, any schema/migration, any switch or environment
key, and any change to the person UI.

## Status

- AGENT-ACT-resume-clear: built — new-provider-18/deepseekv4.1-flash-1214 · 2159 — 2026-12-21 — branch agent/queue/agent-act-resume-clear — `DELETE /api/agent/v1/resumes` on the grant surface behind `deps.enabled()` (404 when off), `agentGuard(req, res, "agent.resumes_clear")` and the existing `resumeLimit`, requiring the `send` scope (403 `AGENT_ERROR.resumeClearScope`, no store call), calling `deps.clearResumes` wired to `clearUnattachedResumeUploads` for `grant.userId` (same unattached-only delete, saved-profile-resume exclusion and idempotent 0 on replay as the person's `/api/documents/draft`), answering 200 no-store `{ cleared }` via `agentResumeClearResponseSchema`, 503 `AGENT_ERROR.resumeClearUnavailable` on a missing dep or store failure, and an audit event (`agent.resumes_clear`) with outcome and cleared count only; `agentResumeClearResponseSchema`, `AGENT_ERROR.resumeClearScope` and `AGENT_ERROR.resumeClearUnavailable` in `shared/seekerAgents.ts`; `clearResumes` wired in `server/seekerAgentDeps.ts`; red-first `server/seekerAgentResumesClear.test.ts` 8 passed (red before the route); `scripts/llmsTxt.test.ts` + `server/seekerAgentResumes.test.ts` + new test 66 passed; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full `pnpm vitest run` 28791 passed with 3 environment-only failures in scripts/branchHygiene, syncClone and syncTidy (missing git hooks template on this Mac, unrelated); live readback after deploy remains.
- Registered by D-995 (CEO review, 21 Dec 2026, main `ca06a5912`); build pending.
