# AGENT-ACT-resume-autofill: an agent acting for a seeker cannot generate resume-based profile and reason suggestions (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-resume-autofill` / Tier 2 |
| Lane / branch | `agent-act-resume-autofill` / `agent/queue/agent-act-resume-autofill` |
| Packet | `docs/plans/AGENT-ACT-resume-autofill.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `1e8581c9f` (25 Dec 2026 re-check: `shared/resumeAutofill.ts:6` `RESUME_AUTOFILL_ENABLED = true`, `server/resumeAutofillRoutes.ts:44` route, `server/seekerAgentRoutes.ts` 0 `resume-autofill` routes, `server/seekerAgentDeps.ts:271` Pick has `listResumes`/`uploadResume`/`clearResumes` and no `resumeAutofill`, `shared/seekerAgents.ts` no autofill entry, `client/public/llms.txt` no autofill mention), live API `a7e404c3c`, D-1009, 21 Dec 2026 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
D-443 §3 adds: at every step where a person would type, decide or search, AI can do the work for
them, with their consent, and show the result for one-tap approval. Instant resume autofill is
live and released: `RESUME_AUTOFILL_ENABLED = true` (`shared/resumeAutofill.ts:6`; rollback is
setting it `false`, pinned by `shared/resumeAutofill.test.ts:13`). After a seeker uploads a PDF
resume on `/ask` (`client/src/pages/Ask.tsx:298`, via
`client/src/pages/explore/useAskComposer.tsx:370,1112-1115`) or `/onboarding`
(`client/src/pages/goal/onboarding/GoalOnboarding.tsx:35,166`), the page calls
`POST /api/profile/resume-autofill` (`client/src/components/onboarding/ResumeAutofillBanner.tsx:93-114`)
with `{ attachmentId }` and shows an editable "From your resume" card: Job function, Level,
Experience, Skills and up to three suggested highlights. "Use suggestions" applies them to the
profile fields and the ask's reasons (`onboardingAutofillPatch:37`,
`applyResumeHighlightsToReasons:51`, `resumeAutofillPreview:76`; `ResumeAutofillBanner:144`).

Live 21 Dec 2026 (live API `a7e404c3c`, main `0c71289cb`), sending a well-formed unknown `swa_`
grant bearer:

| Call | Answer |
|---|---|
| `POST https://skipwait.me/api/profile/resume-autofill` with the bearer and trusted `Origin: https://skipwait.me`, body `{"attachmentId":1}` | `401 {"code":"sign_in_required","error":"Sign in to use your resume."}` (the route ignores the grant bearer and is session-only) |
| the same call with no allowed Origin | `403 {"code":"forbidden_origin","error":"Use SkipWait to request resume suggestions."}` |
| `POST https://skipwait.me/api/agent/v1/resume-autofill`, `/api/agent/v1/profile/resume-autofill`, `/api/agent/v1/profile/autofill` and `/api/agent/v1/resume-suggestions` with the same bearer and body | `404 {"error":"Not found"}` (no agent autofill route) |
| control `GET https://skipwait.me/api/agent/v1/resumes`, `/api/agent/v1/profile`, `/api/agent/v1/me` | `401 {"error":"This agent key is not valid"}` (the agent surface is live, key checked) |
| `GET https://skipwait.me/ask`, `/onboarding`, `/agents` | `200` |

Code facts (main `0c71289cb`):

- `shared/resumeAutofill.ts:6` `RESUME_AUTOFILL_ENABLED = true`; `:7-16` `RESUME_AUTOFILL_LIMITS`
  (PDF bytes 5 MB, pages 10, textCharacters 100,000, timeoutMs 2,000, `requestsPerHour: 20`,
  skills 12, highlights 3); `:19-21` strict `resumeAutofillInputSchema` (`{ attachmentId: int
  1..2147483647 }`); `:23-32` strict `resumeAutofillResponseSchema` (`jobFunction`, `levelBand`,
  `yearsExperience`, `topSkills`, `suggestedHighlights`).
- `server/resumeAutofillRoutes.ts:44` `ROUTE = "/api/profile/resume-autofill"`, registered at
  `server/_core/index.ts:10,268` with `{ resolveIdentity, storageGetBytes }`. The route is
  session-only: `:57` disabled answers 404; `:58-60` trusted-origin guard answers 403; `:63-68`
  JSON body (1 KB cap) 400/413; `:76-77` `resolveIdentity` answers
  `401 {"code":"sign_in_required","error":"Sign in to use your resume."}`; `:81-83`
  `resumeAutofillInputSchema` answers 400; `:85-96` a durable per-user limiter
  (`durableLimiterKey("resume-autofill-user", String(identity.account.id))`, 20/hour) answers 429
  with `Retry-After`; `:98-107` owned resume lookup (404 `attachment_not_found`), PDF-only (415
  `pdf_required`) and the 5 MB cap (413 `pdf_limit`); `:109-113` `storageGetBytes` →
  `parseResumeAutofillPdf` (`server/resumeAutofillPdf.ts:97`) → `deriveResumeAutofill`
  (`server/resumeAutofill.ts:113`) → 200 with the `resumeAutofillResponseSchema` shape; `:116-125`
  map PDF parser failures (413 `pdf_limit`, 422 `invalid_pdf`) and any other failure (503
  `unavailable`, "Resume suggestions are unavailable right now. You can still enter your details
  yourself."). `deriveResumeAutofill` is deterministic (PDF text parse only, no model call), the
  route writes nothing, and it returns suggestions only, never the resume text.
- The grant surface (`server/seekerAgentRoutes.ts`, 101 `/api/agent/v1/*` route registrations on
  main) has `GET /api/agent/v1/resumes` (`:3297`, any live grant, metadata only), `POST
  /api/agent/v1/resumes` (`:3312`, `send` scope), `DELETE /api/agent/v1/resumes` (`:3354`, `send`
  scope), `POST /api/agent/v1/drafts` (`:2789`, `draft` scope) and `GET`/`PUT
  /api/agent/v1/profile` (`:2986`, `:3003`) but no resume-autofill route. `shared/seekerAgents.ts`
  has the resume schemas (`:523-545`), `AGENT_SCOPES = ["lookup", "draft", "send"]` (`:35`) and
  `AGENT_ERROR` (`:666-768`) with no autofill entry. `server/seekerAgentDeps.ts:252` `Pick` list
  has `listResumes` (`:310`), `clearResumes` (`:323`) and `uploadResume` (`:493`) but no
  `resumeAutofill` dep. `client/public/llms.txt:51,66` describe acting and the grant REST surface
  (including listing/uploading/clearing resumes) without resume autofill;
  `server/mcpServer.ts:33-59` tools stay `search_jobs`, `list_my_requests`, `list_my_alerts`,
  `list_my_resumes`, `propose_ask`.
- No open row or pull request covers this gap (board and open PRs checked 21 Dec 2026; agent rows
  today cover trust score #4234, ATS receipt proof #4294, personal invite #4235, feedback #4240,
  resume clear D-995 and account sessions #4228). No decision rules resume suggestions person-only
  (unlike safety reports and account deletion, D-722 and D-774).
- What a person hits: the seeker tells their assistant "read my resume and suggest the profile
  fields and three reasons I should use for this role." The assistant can list or upload resumes
  and read or update the profile, but it cannot request the resume-based suggestions the `/ask`
  and `/onboarding` banners offer; the person must open the page and tap "Use suggestions".

## What to build (`owns`)

- **`server/resumeAutofillRoutes.ts`**: extract the owned-PDF suggestion flow into an exported
  helper `runResumeAutofill(userId, attachmentId, deps, signal?)` that returns either
  `{ ok: true, suggestions }` or `{ ok: false, status, code, error, retryAfterSeconds? }`, and
  have the person's route call it so every rule stays single-sourced: the same
  `resume-autofill-user:<userId>` durable limiter (`RESUME_AUTOFILL_LIMITS.requestsPerHour = 20`
  an hour), owned lookup, PDF-only 415, 5 MB cap 413, `storageGetBytes` read,
  `parseResumeAutofillPdf` (413/422), `deriveResumeAutofill` and no write. The helper takes the
  same injectable `getOwnedResume`, `parsePdf`, `limitStore` and `now` the person's route tests
  inject; the person's route keeps every existing status, code, header and message byte-for-byte
  (`server/resumeAutofill.test.ts` stays green).
- **`server/seekerAgentRoutes.ts`**: add `POST /api/agent/v1/resume-autofill` beside the resume
  routes (after `DELETE /api/agent/v1/resumes` at `:3354`, where `resumeLimit` at `:3282` is in
  scope): answer 404 when `deps.enabled()` is off or when the autofill switch is off
  (`resumeAutofillEnabled ? resumeAutofillEnabled() : RESUME_AUTOFILL_ENABLED`), before
  `agentGuard`, store or file work; `agentGuard(req, res, "agent.resume_autofill")`; require the
  existing `draft` scope (`grant.canDraft`), answering 403 `AGENT_ERROR.resumeAutofillScope` with
  no resume or dep call; parse `req.body` with `resumeAutofillInputSchema`, answering 400
  `AGENT_ERROR.resumeAutofillInvalidInput` on a missing, non-positive, non-integer or unknown
  field; call `deps.resumeAutofill(grant.userId, input.attachmentId)`; answer 200 no-store with
  `resumeAutofillResponseSchema.parse(result.suggestions)` on success; map helper failures to
  404 `AGENT_ERROR.resumeAutofillNotFound`, 415 `AGENT_ERROR.resumeAutofillPdfRequired`, 413
  `AGENT_ERROR.resumeAutofillPdfLimit`, 422 `AGENT_ERROR.resumeAutofillInvalidPdf`, 429
  `AGENT_ERROR.resumeAutofillRateLimited` with the helper's `Retry-After`, and 503
  `AGENT_ERROR.resumeAutofillUnavailable`; a missing dep or thrown failure answers 503
  `AGENT_ERROR.resumeAutofillUnavailable`; record one `agent.resume_autofill` audit event per call
  with outcome `success`/`denied`/`failure` and detail limited to `attachment <id>` (never the
  file name, file key, resume text, suggestion text, company or role); reuse `resumeLimit`
  (30/min) beside the per-grant call cap inside `agentGuard`. Add an optional
  `resumeAutofill?: (userId: number, attachmentId: number) => Promise<ResumeAutofillRunResult>`
  and `resumeAutofillEnabled?: () => boolean` to `SeekerAgentRouteDeps`; import
  `RESUME_AUTOFILL_ENABLED`, `resumeAutofillInputSchema` and `resumeAutofillResponseSchema` from
  `../shared/resumeAutofill` rather than redeclaring them.
- **`server/seekerAgentDeps.ts`**: add `"resumeAutofill"` to the `Pick<SeekerAgentRouteDeps, ...>`
  return of `createSeekerAgentSourceDeps()` (`:252`). The dep calls `runResumeAutofill(userId,
  attachmentId, { storageGetBytes })` with `storageGetBytes` selected exactly as
  `server/_core/index.ts:52` selects it (`r2Configured() ? r2StorageGetBytes : process.env.
  BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY ? forgeStorageGetBytes :
  dbStorageGetBytes`; import `storageGetBytes as forgeStorageGetBytes` from `./storage`,
  `r2Configured, storageGetBytes as r2StorageGetBytes` from `./storageCloudflare` and
  `dbStorageGetBytes` from `./storageDb`), keeping the helper's default `getOwnedResume` (the
  `referralAttachments` owner lookup through `getDb()`) and default `parseResumeAutofillPdf`, so
  the agent path uses the same `resume-autofill-user:<userId>` per-person 20/hour budget as the
  person's route and an agent cannot bypass the person's limit. `server/_core/index.ts` already
  spreads this object into `registerSeekerAgentRoutes` and needs no change.
- **`shared/seekerAgents.ts`**: add to `AGENT_ERROR` (`:666-768`):
  `resumeAutofillScope: "This agent cannot check a resume for suggestions"`,
  `resumeAutofillInvalidInput: "Choose one of your uploaded PDF resumes."`,
  `resumeAutofillNotFound: "That resume is not available in your account."`,
  `resumeAutofillPdfRequired: "Choose a PDF resume, or enter your details yourself."`,
  `resumeAutofillPdfLimit: "Choose a PDF up to 5 MB and 10 pages."`,
  `resumeAutofillInvalidPdf: "We couldn't read that PDF. Try another PDF, or enter your details yourself."`,
  `resumeAutofillRateLimited: "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself."`
  and `resumeAutofillUnavailable: "Resume suggestions are unavailable right now. You can still
  enter your details yourself."`. No new scope is added (`draft` already exists; the output is
  resume-derived drafting input for the profile and ask reasons, so a lookup-only grant stays
  metadata-only while every normal grant, personal or OAuth-connected, carries `draft`).
- **`server/seekerAgentResumeAutofill.test.ts`**: red-first route tests — agent API switch off
  404 before key/identity/store; autofill switch off 404 before key/identity/store; missing,
  revoked, expired and paused grants refused as the existing routes refuse them; a lookup-only
  grant answers 403 `AGENT_ERROR.resumeAutofillScope` and never calls the dep; invalid bodies
  (missing, zero, float, string, unknown field) answer 400 and never call the dep; a draft grant
  calls the dep with the grant owner's id and attachment id and answers `200` no-store with the
  exact five-field strict `resumeAutofillResponseSchema` shape; another person's attachment 404,
  non-PDF 415, >5 MB 413, invalid PDF 422, rate-limited 429 with `Retry-After` and the person's
  message, unavailable 503; missing dep and thrown dep answer 503; the 30/min limiter answers 429;
  audit events carry outcome and attachment id only — no file name, file key, resume text or
  suggestion text. Also prove the shared durable budget: the agent dep and the person route use
  the same `resume-autofill-user:<userId>` key and one 20/hour budget (21st call across both
  answers 429), kept in this test or the allowed `server/resumeAutofill.test.ts`.
- **`client/public/llms.txt`**: add resume-based suggestions to the acting sentence at `:51`
  ("generating resume-based profile and reason suggestions from that person's own uploaded PDF
  resume through the grant surface") and document `POST /api/agent/v1/resume-autofill` on the
  grant REST line at `:66`: the `draft` scope, strict `{ attachmentId }` for one of the grant
  owner's own uploaded PDF resumes, the same owned-PDF checks, the same 20/hour per-person limit
  and the same deterministic suggestions as the person's own resume autofill, `200` no-store with
  `{ jobFunction, levelBand, yearsExperience, topSkills, suggestedHighlights }`, never the resume
  content, and the plain 400/403/404/413/415/422/429/503 answers.
- **`scripts/llmsTxt.test.ts`**: pin the corrected acting sentence and the new route line beside
  the resume tests (`:421-441`).
- **`scripts/live-qa-agent.mjs`**, **`scripts/liveQaAgent.mjs`**, **`scripts/liveQaAgent.test.ts`** and
  **`scripts/liveQaJourneyContracts.mjs`** (the remaining acceptance leg, D-986 verification re-sync):
  add the resume-autofill steps to the live QA agent mode — a PDF upload, the person's route and the
  agent's route answering the same suggestions, 415 for a non-PDF, 404 for another person's
  attachment, the shared 20/hour per-person budget with the 21st call answering 429 and `Retry-After`,
  and the grant's audit events naming only the attachment id — with pure helper tests.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1344-AGENT-ACT-resume-autofill.json`** and
  **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity rule, privacy rule or legal-text
change; the person's own `/api/profile/resume-autofill` route, `RESUME_AUTOFILL_ENABLED`,
`RESUME_AUTOFILL_LIMITS`, `deriveResumeAutofill`, the `/ask` and `/onboarding` banners,
`/api/agent/v1/profile`, resume list/upload/clear routes, `/api/agent/v1/drafts`, `llms.txt`
public reads, safety reports and account deletion stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker with a connected assistant**, keyboard and screen-reader users included:
  the assistant can generate the same resume-based profile and reason suggestions the `/ask` and
  `/onboarding` pages offer from the person's own uploaded PDF resume, with the same edits and
  one-tap apply the person gets, through the agent's own grant.
- **Truth:** the suggestions come from the same deterministic `deriveResumeAutofill` answer the
  person sees, so no model invents a field or a highlight; the response schema is the same strict
  five-field contract; errors use the same plain sentences the person sees.
- **Consent and privacy:** the route needs the grant owner's own `draft` scope and reads only
  that owner's own attachment; it never returns the resume bytes, file name or storage key, and
  the audit log carries the attachment id only; the suggestions are not saved — the person or the
  agent's existing `PUT /api/agent/v1/profile` / draft paths apply them under the grant; the
  person can revoke or pause the grant at `/agents`.
- **Money:** free; no credit, price, plan, payment or provider cost changes (PDF parsing is local
  and deterministic, so no AI-provider cap or fallback is involved).
- **Failures stay honest:** switch off 404, bad/revoked/expired/paused key 401/403, missing
  `draft` 403, invalid body 400, missing or other-person resume 404, non-PDF 415, too large 413,
  unreadable PDF 422, 429 with `Retry-After` (including the shared 20/hour per-person budget), and
  missing dep/store failure 503 each answer a typed error with the next step; no silent 500.
- **Rate and abuse:** the route-level 30/min limiter, the per-grant call cap in `agentGuard`, and
  the shared durable `resume-autofill-user:<userId>` 20/hour limiter all apply; the agent path
  cannot reset or bypass the person's own budget.

## Acceptance

- Red-first `server/seekerAgentResumeAutofill.test.ts` fails before the route and dep exist and
  passes after; the affected suites (`seekerAgentResumeAutofill`, `resumeAutofill`,
  `seekerAgentResumes`, `seekerAgents`, `seekerAgentProfile`) and `scripts/llmsTxt.test.ts` stay
  green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/resume-autofill` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in sandbox
  grant journey (D-393 sandbox accounts, no real user contact) generates one suggestion set from
  an owned PDF resume equal to the person's route, answers 415 for a non-PDF, 404 for another
  person's attachment, 429 on the 21st call across the person and agent paths together, and the
  audit log shows only the attachment id.
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 21 Dec 2026 (live API `a7e404c3c`, main `0c71289cb`): `POST
  https://skipwait.me/api/profile/resume-autofill` with a well-formed unknown `swa_` bearer and
  trusted Origin (401 `{"code":"sign_in_required","error":"Sign in to use your resume."}`), the
  same call with no allowed Origin (403 `{"code":"forbidden_origin","error":"Use SkipWait to
  request resume suggestions."}`), `POST /api/agent/v1/resume-autofill` and three alternate paths
  (404 `{"error":"Not found"}`), control `GET /api/agent/v1/resumes`, `/api/agent/v1/profile` and
  `/api/agent/v1/me` (401 `{"error":"This agent key is not valid"}`), and pages `/ask`,
  `/onboarding`, `/agents` (200).
- `shared/resumeAutofill.ts:6-32`; `server/resumeAutofillRoutes.ts:44-125`;
  `server/resumeAutofill.ts:113`; `server/resumeAutofillPdf.ts:97`;
  `server/_core/index.ts:10,52,268`; `shared/resumeAutofill.test.ts:13`;
  `client/src/components/onboarding/ResumeAutofillBanner.tsx:37,51,76,93-114,116,144`;
  `client/src/pages/explore/useAskComposer.tsx:370,1112-1115`; `client/src/pages/Ask.tsx:298`;
  `client/src/pages/goal/onboarding/GoalOnboarding.tsx:35,166`;
  `server/seekerAgentRoutes.ts:2789,2986,3003,3282,3297,3312,3354` (101 routes, no autofill);
  `server/seekerAgentDeps.ts:252,310,323,493`; `shared/seekerAgents.ts:35,523-545,666-768`;
  `client/public/llms.txt:51,66`; `scripts/llmsTxt.test.ts:421-441`; `server/mcpServer.ts:33-59`;
  `docs/SYSTEM_MAP.md:34`; `AGENTS.md:849`.
- D-443 (2), D-443 §3, D-475, D-497, D-178, D-141, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-resume-autofill: in progress — new-provider-18/deepseekv4.1-flash-1214 · b0c0 — 2026-12-26 — branch agent/queue/agent-act-resume-autofill-20261226.
- AGENT-ACT-resume-autofill: in progress — DeepSeek V4.1 Flash · cc01 — 2026-12-25 — branch agent/queue/agent-act-resume-autofill.
- AGENT-ACT-resume-autofill: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-26 — against main `1a108e0d7` and live API `96cc0309f`: PR #5633 (merge `532014423`) is the build (code: `runResumeAutofill` helper, `POST /api/agent/v1/resume-autofill`, `draft` scope, shared 20/hour limiter, `llms.txt` route) and is on main and in live `96cc0309f`. **Passed:** live `POST /api/agent/v1/resume-autofill` with an unknown valid-shaped `swa_` key answers 401 `{"error":"This agent key is not valid"}` (route exists, key checked) instead of 404; live `/llms.txt` names `/api/agent/v1/resume-autofill`; focused `seekerAgentResumeAutofill`, `resumeAutofill`, `seekerAgentResumes`, `seekerAgents`, `llmsTxt` 153/153 pass on the branch merged with main. **Not passed:** the signed-in sandbox grant journey (D-393 sandbox accounts, no real user contact) — no live QA mode covers resume-autofill (`scripts/live-qa-agent.mjs` has no resume-autofill steps) and the packet records no such run; the route tests cover 415/404/429/audit but the acceptance names a live sandbox journey. **Remaining leg:** add the resume-autofill steps to the live QA agent mode (or run the sandbox grant journey in GitHub Actions with the repo secrets) and record the result. Row stays `todo` on fresh carrier `agent/queue/agent-act-resume-autofill-20261226` (D-1209); `dependsOn` stays empty (no other row owns the leg).
- AGENT-ACT-resume-autofill: takeover — ZCode DeepSeek V4.1 Flash 1214 · 6ff9 — 2026-12-27 — branch agent/queue/agent-act-resume-autofill-20261226: merged b0c0's live QA steps (`774bca30f`) and the owns widening for the four live QA files; found and fixed why the 09:59 UTC live run 51931525536 stopped at `oauth-consent` — its code check rejected the D-178.screen expiry suffix (`<base64url>.<days>`) in `scripts/liveQaAgent.mjs`; `scripts/liveQaAgent.test.ts` 13/13 and the affected suites 164/165 local (the one failure is local Node 20 lacking `Promise.withResolvers`; CI runs Node 22). Live QA agent dispatch, PR/CI and report follow.
- AGENT-ACT-resume-autofill: done — ZCode DeepSeek V4.1 Flash 1214 · 6ff9 — 2026-12-27 — PR #5822 merged as `6c959479f` (main CI 51995673043 success); live QA agent run 51994466600 on API `922e42d7`/web `df5f33d4` passed `resume-autofill-person`, `-agent` (equal true), `-non-pdf` 415, `-foreign` 404, `-shared-budget` (21st call 429 with Retry-After) and `-audit` (attachment id only); the run then stopped at the later unrelated pre-existing `seeker-approves` step (HTTP 409). PR #5827 merged a stale copy that reverted the four live QA files and the packet/owns edits; this resync restores them and marks the row done.
