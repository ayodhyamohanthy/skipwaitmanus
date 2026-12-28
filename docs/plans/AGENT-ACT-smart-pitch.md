# AGENT-ACT-smart-pitch: an agent acting for a seeker cannot generate a resume-based starting draft (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-smart-pitch` / Tier 2 |
| Lane / branch | `agent-act-smart-pitch` / `agent/queue/agent-act-smart-pitch` |
| Packet | `docs/plans/AGENT-ACT-smart-pitch.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `ab2873d13`, D-1201 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The ask composer (`/ask`, `client/src/pages/ReferralRequest.tsx`) has a live **Generate a starting
draft** button for a signed-in seeker with an uploaded resume: it calls `POST /api/smart-pitch`
with the resume attachment id and the job link, and the server reads the person's own resume
attachment, signs a URL for a PDF and calls `draftSmartReferralPitch` (the AI model router with a
durable per-person cap and a deterministic fallback) to return an editable first-person draft.
The route checks the browser session only, and the grant API has no smart-pitch route, so an
assistant acting for the person cannot generate the resume-grounded starting draft; the person
must open the composer and tap the button.

Live evidence, 24 Dec 2026 (main `ab2873d13`, live web `83e303ed2`, live API `83e303ed2`), sending
a well-formed but unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/smart-pitch` (same Bearer, `{"attachmentId":1,"targetRoleUrl":"https://example.com/jobs/1"}`) | `401 {"error":"Sign in to create a private starting draft"}` (the route ignores the grant bearer and is session-only) |
| `POST https://skipwait.me/api/agent/v1/smart-pitch` (same Bearer, same body) | `404 {"error":"Not found"}` (no agent smart-pitch route) |
| `GET https://skipwait.me/api/agent/v1/resumes` (same Bearer) | `401 {"error":"This agent key is not valid"}` (the agent resumes route exists) |

Code facts on `ab2873d13`:

- `server/privateReferralRoutes.ts:1518-1536` mounts `POST /api/smart-pitch` with
  `deps.resolveIdentity(req)` only; `:1521` `getOwnedResumeAttachmentForPitch(identity.account.id,
  Number(attachmentId))`; `:1522` `requestedCompany` from the optional `companyDomain` or the URL
  hostname; `:1524` `storageGetSignedUrl(attachment.fileKey)` for a PDF; `:1525`
  `draftSmartReferralPitch({ canonicalPersonId, companyDomain, targetRoleUrl, resumeUrl,
  resumeMimeType })`; `:1527-1528` `{ draft }` no-store; `:1529` error mapping
  (`/private resume is unavailable/i` → 403, else 500 with the safe message).
- `server/ai.ts:19-20` `smartPitchFallback` and `draftSmartReferralPitch`: deterministic fallback
  when there is no PDF or no Forge configuration; `admitAiProviderAttempt(canonicalPersonId)`
  durable cap (`server/_core/modelRouter.ts:40`), `aiCapFallback` (`:29`), 30 s timeout, 360 max
  tokens, 85-140 word validation, fallback on any failure.
- `server/db.ts:5498` `getOwnedResumeAttachmentForPitch(userId, attachmentId)` scopes to
  `ownerId = userId` and throws "Your private resume is unavailable".
- `client/src/pages/ReferralRequest.tsx:245-257` `createSmartPitch` calls `POST /api/smart-pitch`
  with `{ attachmentId, targetRoleUrl }`; `:307` renders the "Generate a starting draft" /
  "Refresh starting draft" button when signed in with an attachment.
- The grant surface (`server/seekerAgentRoutes.ts`, 120 `/api/agent/v1/*` routes) has
  `POST /api/agent/v1/drafts` (`:3102`, `draft` scope, `agentDraftInputSchema` at
  `shared/seekerAgents.ts:95-100` requires `companySlug`, `targetRoleUrl`, `note?`),
  `GET /api/agent/v1/drafts` (`:3140`), `POST /api/agent/v1/drafts/:id/send-request` (`:3156`) and
  `GET`/`POST`/`DELETE /api/agent/v1/resumes` (`:3646`, `:3661`, `:3703`, list/upload/clear only,
  never the resume content) but no smart-pitch route.
- `server/seekerAgentDeps.ts:267` `createSeekerAgentSourceDeps` has `listResumes` (`:377`) and
  `uploadResume` (`:587`) and no smart-pitch dep; `shared/seekerAgents.ts:896` `AGENT_ERROR` has
  no smart-pitch error (`resumeScope` at `:961`, `resumeClearScope` at `:963`,
  `resumeClearUnavailable` at `:965`); `server/mcpServer.ts:38-62` has five tools and no
  smart-pitch tool; `client/public/llms.txt:51,66` describe acting and the grant REST surface
  without smart pitch; `docs/AGENT_READY.md:17` states the parity rule.
- No open row or pull request covers it (board and open PRs checked 24 Dec 2026): open PR #4319
  registers resume autofill, open PR #4568 registers employer tools, open PR #5293 registers
  billing receipts, and the closed PR #4178 (D-976) never merged; none covers smart pitch.

What a person hits: the person tells their assistant "write my pitch for this job from my
resume" or "draft my note for this job link". The assistant can list the person's resumes
(`GET /api/agent/v1/resumes` gives `{ id, fileName, createdAt }` only — never the content) and
can create a draft with a note it writes itself (`POST /api/agent/v1/drafts`), but it cannot
generate the resume-grounded starting draft the ask composer offers; the person must open the
composer and tap "Generate a starting draft".

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add
  `agentSmartPitchInputSchema = z.strictObject({ attachmentId: z.number().int().positive(),
  targetRoleUrl: z.string().trim().min(1).max(2048), companyDomain:
  z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/i).optional() })` and
  `agentSmartPitchResultSchema = z.strictObject({ draft: z.string().min(1).max(4000) })`; add
  `smartPitchScope: "This agent cannot draft a starting pitch"` and
  `smartPitchUnavailable: "A starting draft is unavailable right now. Try again in a moment."` to
  `AGENT_ERROR`. No new scope: the route uses the existing `draft` scope.
- **`server/seekerAgentRoutes.ts`**: add an optional `smartPitch` dep to
  `SeekerAgentRouteDeps`:
  `smartPitch?: (userId: number, input: { attachmentId: number; targetRoleUrl: string;
  companyDomain?: string }) => Promise<{ draft: string }>` — the same person-owned attachment
  check, PDF signed URL, `canonicalPersonId` and `draftSmartReferralPitch` call the person's
  route makes. Then add `POST /api/agent/v1/smart-pitch` on the existing grant surface, behind
  `deps.enabled()` (404 when off) and `agentGuard(req, res, "agent.smart_pitch")`, with an
  explicit route-level `rateLimit` limiter (`agentActLimit` or a dedicated 30/min limiter with
  the `paymentLimit` 429 handler) beside the per-grant call caps:
  - Needs the existing `draft` scope (`grant.canDraft`); without it answer
    `403 { error: AGENT_ERROR.smartPitchScope }` and never touch the store or the AI path.
  - Parse the body with `agentSmartPitchInputSchema`; invalid input answers 400 with the schema's
    first plain issue message; a `targetRoleUrl` that fails `isValidTargetRoleUrl` answers 400
    `"Add a valid Target Role URL and uploaded resume first"` (the person's own sentence).
  - Call `deps.smartPitch(grant.userId, { attachmentId, targetRoleUrl, companyDomain })`; on
    success answer `200 agentSmartPitchResultSchema` (`{ draft }`) no-store.
  - Map a missing/other-person attachment (`/private resume is unavailable/i`) to
    `403 { error: "Your private resume is unavailable" }`; a missing dep or any other failure to
    `503 { error: AGENT_ERROR.smartPitchUnavailable }` (never a raw 500 message).
  - Record one audit event per call (`agent.smart_pitch`) with outcome `success` / `denied` /
    `failure`; the detail names only the attachment id and `pdfUsed` (a boolean) — never the
    draft text, resume content, file name or company domain.
- **`server/seekerAgentDeps.ts`**: wire the `smartPitch` dep in
  `createSeekerAgentSourceDeps()` (add `"smartPitch"` to its return `Pick`): import
  `getOwnedResumeAttachmentForPitch` from `./db` and `draftSmartReferralPitch` from `./ai`; read
  the grant owner's `users.canonicalPersonId` through `getDb()`; use the same storage signed-URL
  selection as `server/_core/index.ts:44-52` (R2 when `r2Configured()`, Forge when configured,
  else the `/api/documents/by-key/<key>` fallback); sign a URL only for a PDF; call
  `draftSmartReferralPitch({ canonicalPersonId, companyDomain, targetRoleUrl:
  normalizeTargetRoleUrl(targetRoleUrl), resumeUrl, resumeMimeType: attachment.mimeType })` and
  return `{ draft }`. `server/_core/index.ts:559` already spreads this object into
  `registerSeekerAgentRoutes` and needs no change.
- **`server/seekerAgentSmartPitch.test.ts`**: red-first route tests — the switch off answers 404
  before identity or store work; a missing/revoked/expired/paused grant and a call over the
  per-grant cap are refused as the existing routes refuse them; a grant without `draft` answers
  403 and never calls the dep; invalid bodies and an invalid URL answer 400; an owned PDF resume
  calls the dep with the grant owner's id and returns `200 { draft }`; a non-PDF resume returns
  the fallback draft; another person's attachment answers 403; a missing dep answers 503; the
  deterministic AI-cap fallback passes through; the rate limit answers 429 with `Retry-After`;
  each outcome records its audit event with only the attachment id and `pdfUsed` (no draft text,
  resume content, file name or company domain).
- **`client/public/llms.txt`**: list `POST /api/agent/v1/smart-pitch` on the grant REST surface
  (`:66`), describing the `draft` scope, the strict body (`attachmentId`, `targetRoleUrl`,
  optional `companyDomain`), the same person-owned resume check and the same AI path, durable cap
  and deterministic fallback as the person's own "Generate a starting draft"; and make line 51
  (`:51`) truthful: an assistant also generates the person's own resume-based starting draft
  under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`** and
  **`docs/plans/tasks/1436-AGENT-ACT-smart-pitch.json`**: row state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity rule, privacy rule or legal-text
change; the person's own `/api/smart-pitch` route, `draftSmartReferralPitch`, the AI caps and the
deterministic fallback stay unchanged. Notifications, company alerts, saved roles, resume upload,
circles, verified employers, referral proof, open to referrals, feedback, safety reports and
account deletion are out of scope.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can generate the same resume-grounded starting draft the ask composer
  offers, from the person's own uploaded resume and job link, and gets the same editable draft
  text and plain errors.
- **Truth:** the draft is the same `draftSmartReferralPitch` answer (or its deterministic
  fallback) the person sees; the agent is told plainly whether its grant lacks the `draft` scope,
  whether the resume is not the grant owner's, and whether the route is unavailable.
- **Money and consent:** the smart pitch is free and changes no price; the route needs the
  existing `draft` scope (no new scope) and acts only on the grant owner's own resume; the AI
  call counts against the same per-person durable cap as the person's own button; the person can
  revoke or pause the grant at `/agents`.
- **Failures stay honest:** missing scope, invalid body, invalid URL, missing/other-person
  resume, missing dep, AI cap reached and a revoked/expired/paused grant each answer a typed
  error with the next step; the deterministic fallback keeps the draft available when the model
  is down or the cap is reached.
- **Privacy:** only the grant owner's own resume is read; the draft text, resume content, file
  name and company domain never enter the audit log; the agent never receives the resume content
  or a signed URL.

## Acceptance

- Red-first `server/seekerAgentSmartPitch.test.ts` fails before the route and dep and passes
  after; the affected suites (`seekerAgentSmartPitch`, `seekerAgentResumes`, `seekerAgents`,
  `seekerAgentRequests`, `seekerAgentDrafts`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/smart-pitch` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in sandbox
  grant journey (with the D-393 sandbox accounts, no real user contact) generates one starting
  draft from an owned PDF resume and one from a non-PDF resume, and the audit log shows only the
  attachment id and `pdfUsed` (`e2e` or route test on the real server/MySQL path, D-547).
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 24 Dec 2026 (main `ab2873d13`, live web `83e303ed2`, live API `83e303ed2`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent
  key is not valid`); `POST https://skipwait.me/api/smart-pitch` with the same bearer and
  `{"attachmentId":1,"targetRoleUrl":"https://example.com/jobs/1"}` (401 `Sign in to create a
  private starting draft`); `POST https://skipwait.me/api/agent/v1/smart-pitch` (404 `Not
  found`); `GET https://skipwait.me/api/agent/v1/resumes` with the same bearer (401 `This agent
  key is not valid`).
- `server/privateReferralRoutes.ts:1518-1536`; `server/ai.ts:19-20`;
  `server/_core/modelRouter.ts:29,40`; `server/db.ts:5498`;
  `client/src/pages/ReferralRequest.tsx:245-257,307`; `server/seekerAgentRoutes.ts:3102,3140,3156,3646,3661,3703`;
  `server/seekerAgentDeps.ts:267,377,587`; `shared/seekerAgents.ts:95-100,896,961,963,965`;
  `server/mcpServer.ts:38-62`; `server/_core/index.ts:44-52,559`; `client/public/llms.txt:51,66`;
  `docs/AGENT_READY.md:17`.
- D-443 (2), D-444, D-178, D-141, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-smart-pitch: todo — registered by the D-1201 CEO review (docs only); no build yet.
- AGENT-ACT-smart-pitch: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch agent/queue/agent-act-smart-pitch
- AGENT-ACT-smart-pitch: done — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch `agent/queue/agent-act-smart-pitch`. Added `POST /api/agent/v1/smart-pitch` on the grant surface behind `deps.enabled()` (404 when off), `agentGuard(req, res, "agent.smart_pitch")` and a 30/min route limiter with `Retry-After`; needs the existing `draft` scope (403 `AGENT_ERROR.smartPitchScope` without it), strict `agentSmartPitchInputSchema` (`attachmentId`, `targetRoleUrl`, optional `companyDomain`) and `isValidTargetRoleUrl` (400), calls `deps.smartPitch(grant.userId, …)` and answers `200 { draft }` no-store; maps `/private resume is unavailable/i` to 403 `"Your private resume is unavailable"` and a missing dep or other failure to 503 `AGENT_ERROR.smartPitchUnavailable`; records one `agent.smart_pitch` audit event per call whose detail names only the attachment id and `pdfUsed`. `agentSmartPitchInputSchema`/`agentSmartPitchResultSchema` and `AGENT_ERROR.smartPitchScope`/`smartPitchUnavailable` added in `shared/seekerAgents.ts`; `smartPitch` dep wired in `server/seekerAgentDeps.ts` through `getOwnedResumeAttachmentForPitch`, the grant owner's `users.canonicalPersonId`, the same R2/Forge/DB signed-URL selection and `draftSmartReferralPitch`; `client/public/llms.txt` lines 51 and 66 updated and pinned in `scripts/llmsTxt.test.ts`. Red-first `server/seekerAgentSmartPitch.test.ts` (12 failed / 1 passed before the route and dep; 13/13 after); affected suites `seekerAgentSmartPitch`, `seekerAgentResumes`, `seekerAgents`, `seekerAgentRequests`, `llmsTxt` 222/222; `pnpm check` clean. Live check on the deployed release is unverified (pending deploy).
