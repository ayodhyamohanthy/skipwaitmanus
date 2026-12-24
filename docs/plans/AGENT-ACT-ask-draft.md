# AGENT-ACT-ask-draft: an agent acting for a seeker cannot read, save or discard the person's saved ask draft (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-ask-draft` / Tier 2 |
| Lane / branch | `agent-act-ask-draft` / `agent/queue/agent-act-ask-draft` |
| Packet | `docs/plans/AGENT-ACT-ask-draft.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `cccb00bec`, live web/API `7cd82f1f6`, D-1223 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
`/ask` composer is a signed-in seeker's surface: a **Save draft** button keeps the half-written
referral request so it can be finished later, the saved draft prefills the form on return, a
pre-send top-up saves it first, and a completed send discards it. Those three REST routes
(`GET`, `PUT`, `DELETE /api/ask-drafts`) check the browser session only, and the grant API has no
ask-draft route, so an assistant acting under the person's own live grant cannot read, save or
discard the person's saved ask draft.

Live evidence, 24 Dec 2026 (main `cccb00bec`, live web/API `7cd82f1f6`), sending a well-formed
but unknown `swa_…` grant key (64 hex) as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/drafts` (control) | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/ask-drafts` (grant Bearer) | `401 {"error":"Sign in to continue your draft"}` (route ignores the grant bearer; session only) |
| `PUT https://skipwait.me/api/ask-drafts` (grant Bearer, valid body) | `401 {"error":"Sign in to save your draft"}` |
| `DELETE https://skipwait.me/api/ask-drafts` (grant Bearer) | `401 {"error":"Sign in to discard your draft"}` |
| `GET https://skipwait.me/api/agent/v1/ask-drafts` | `404 {"error":"Not found"}` (no agent ask-draft route) |

Code facts on `cccb00bec`:

- `server/askDraftRoutes.ts:27-55` mounts the person's three routes: `resolveIdentity(req)` only
  (`:29-30`, `:37-38`, `:49-50`) → 401 `Sign in to continue your draft` / `Sign in to save your
  draft` / `Sign in to discard your draft`; `GET` answers `200 { draft }` with
  `Cache-Control: private, no-store` (`:31`); `PUT` (`:35-45`) parses the strict
  `askDraftInputSchema` (`shared/askDraft.ts:8-12`) → 400 `"Check the job link and note, then try
  again"`, saves through `saveAskDraft` and answers `200 { draft }`; `DELETE` (`:47-55`) clears
  through `deleteAskDraft` and answers `200 { draft: null }`; failures answer 500 with the plain
  sentences (`:32`, `:44`, `:54`).
- `shared/askDraft.ts:5,8-15`: `ASK_DRAFT_NOTE_LIMIT = 600`; `askDraftInputSchema` is a strict
  object `{ companySlug` matching `COMPANY_SLUG_PATTERN`, `targetRoleUrl` a valid target role URL
  ≤ 2048, `note` trimmed ≤ 600 `}`; `AskDraft = AskDraftInput & { updatedAt: string }`.
- `server/askDrafts.ts:8-25`: one row per user in `askDrafts` (`drizzle/schema.ts:1070-1078`,
  `uniqueIndex("ask_drafts_user_unique")`); `getAskDraft(userId)` returns the row or `null`;
  `saveAskDraft(userId, input)` upserts (a new save replaces the old draft, idempotent);
  `deleteAskDraft(userId)` deletes the row (idempotent). Wired at `server/_core/index.ts:625`
  (`registerAskDraftRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity })`).
- The live UI reaches it: `/ask` renders **Save draft** (`client/src/pages/Ask.tsx:211-214`) for a
  signed-in seeker; `saveDraft` (`client/src/pages/explore/useAskComposer.tsx:1066-1087`) saves
  `{ companySlug, targetRoleUrl, note }` through `saveAskDraftRemote`
  (`client/src/lib/askDraftApi.ts:11-18`, `PUT /api/ask-drafts`); `useAskDraft` (`Ask.tsx:71`,
  `useAskComposer.tsx:355`) loads the draft to prefill the composer (`useAskComposer.tsx:553-559`);
  `onTopUp` saves it before opening plans (`useAskComposer.tsx:1112-1120`); a send discards it
  (`useAskComposer.tsx:1031`); `discardAskDraftRemote` (`askDraftApi.ts:20-26`, `DELETE
  /api/ask-drafts`).
- The grant surface (`server/seekerAgentRoutes.ts`, 122 `/api/agent/v1/*` routes) has the agent's
  own drafts routes — `POST /api/agent/v1/drafts` (`:3126`), `GET /api/agent/v1/drafts` (`:3208`)
  and `POST /api/agent/v1/drafts/:id/send-request` (`:3224`) over the separate `seekerAgentDrafts`
  store (`drizzle/schema.ts:2803`) — and `POST /api/agent/v1/smart-pitch` (`:3169`), but no route
  for the saved ask draft. `shared/seekerAgents.ts:926` `AGENT_ERROR` has no ask-draft sentence and
  only `agentDraftInputSchema` (`:95-100`); `server/seekerAgentDeps.ts:268`
  `createSeekerAgentSourceDeps` has no ask-draft dep; `client/public/llms.txt:51,66` describe
  acting and the grant REST surface without the saved ask draft; `docs/AGENT_READY.md:17` states
  the parity rule.
- No open row or pull request covers it (board and open PRs checked 24 Dec 2026): merged D-1218
  covers the reasons coach (`POST /api/ask/reasons-coach`), not the draft store; open PR #5411
  registers CONSENT-shell-mount, #5408 registers PERF-jobs-description-ssr, #5406 registers four
  bug rows.

What a seeker hits: the person tells their assistant "save a draft of this referral request so I
can finish it on my phone" or "what note did I draft for Stripe?". The assistant can create its own
agent draft (`POST /api/agent/v1/drafts`) and generate a resume-based starting draft
(`POST /api/agent/v1/smart-pitch`), but it cannot read, save or discard the saved ask draft the
`/ask` composer prefills from; the person must open `/ask` and press **Save draft** or clear it by
hand.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `AGENT_ERROR.askDraftScope` (e.g. `"This agent cannot change
  your saved draft"`) and `AGENT_ERROR.askDraftUnavailable` (e.g. `"Your saved draft is unavailable
  right now. Try again in a moment."`) beside the smart-pitch sentences. Add strict
  `agentAskDraftSchema` (`companySlug`, `targetRoleUrl`, `note`, `updatedAt` ISO datetime) and
  `agentAskDraftResponseSchema = z.strictObject({ draft: agentAskDraftSchema.nullable() })` beside
  the draft schemas. Reuse the person's own `askDraftInputSchema` from `shared/askDraft.ts` for
  the write body (do not copy or relax it). No new scope: the reads use any live grant and the
  writes use the existing `draft` scope.
- **`server/seekerAgentRoutes.ts`**: add an optional `askDraft` dep to `SeekerAgentRouteDeps`:
  `askDraft?: { get(userId: number): Promise<AskDraft | null>; save(userId: number, input:
  AskDraftInput): Promise<AskDraft>; clear(userId: number): Promise<void> }` — the same
  `getAskDraft`/`saveAskDraft`/`deleteAskDraft` functions the person's route uses, bound to the
  grant owner's id. Then add three routes beside the drafts routes, each behind `deps.enabled()`
  (404 `{ error: "Not found" }` when the agent switch is off), `agentGuard` and a route-level
  limiter (the same 30/min `paymentLimit` 429 handler as `preferencesLimit`):
  - `GET /api/agent/v1/ask-draft` — any live grant: calls `deps.askDraft.get(grant.userId)` and
    answers `200` no-store with `agentAskDraftResponseSchema.parse({ draft })` (or `{ draft: null }`
    when the person has no saved draft); a missing dep or store failure answers
    `503 { error: AGENT_ERROR.askDraftUnavailable }`.
  - `PUT /api/agent/v1/ask-draft` — needs the existing `draft` scope (`grant.canDraft`); without it
    answer `403 { error: AGENT_ERROR.askDraftScope }` and never touch the store. Parse the body
    with the person's own strict `askDraftInputSchema`; invalid input answers 400 with the
    person's own sentence `"Check the job link and note, then try again"`. Call
    `deps.askDraft.save(grant.userId, parsed.data)` and answer `200` no-store `{ draft }` parsed
    with `agentAskDraftResponseSchema`; a missing dep or store failure answers
    `503 { error: AGENT_ERROR.askDraftUnavailable }`.
  - `DELETE /api/agent/v1/ask-draft` — needs `draft`; without it answer 403
    `{ error: AGENT_ERROR.askDraftScope }` and never touch the store. Call
    `deps.askDraft.clear(grant.userId)` and answer `200` no-store `{ draft: null }`; idempotent when
    no draft exists; a missing dep or store failure answers
    `503 { error: AGENT_ERROR.askDraftUnavailable }`.
  - Record one audit event per call (`agent.ask_draft_read`, `agent.ask_draft_save`,
    `agent.ask_draft_discard`) with outcome `success` / `denied` / `failure`; the detail names no
    company slug, job link, note text or updated-at value. Never re-implement the store's
    single-draft upsert or delete; never touch `seekerAgentDrafts` or the agent's own drafts
    routes.
- **`server/seekerAgentDeps.ts`**: import `getAskDraft`, `saveAskDraft`, `deleteAskDraft` from
  `./askDrafts`, wire `askDraft: { get: getAskDraft, save: saveAskDraft, clear: deleteAskDraft }`
  in `createSeekerAgentSourceDeps()`, and add `"askDraft"` to its return `Pick`
  (`server/seekerAgentDeps.ts:268`). No new environment key, provider or store.
- **`server/seekerAgentAskDraft.test.ts`** (new, red first; scaffold from
  `server/seekerAgentSavedRoles.test.ts`): agent switch off → 404 before identity or store work;
  missing/invalid/revoked/expired/paused key → 401 as the existing routes refuse them; any live
  grant (lookup-only, draft-only, send) reads only its own draft (`{ draft: null }` when none);
  a grant without `draft` answers 403 `AGENT_ERROR.askDraftScope` on PUT and DELETE and never
  calls the store; invalid PUT bodies (bad slug, invalid link, over-600 note, extra keys) answer
  400 with the person's sentence; PUT stores the exact parsed input on `grant.userId` and replaces
  the old draft; repeat PUTs and DELETEs are idempotent; DELETE answers `{ draft: null }`; missing
  dep or store failure answers 503 `AGENT_ERROR.askDraftUnavailable`; the audit detail carries no
  note, URL, company slug or updated-at; the rate limit answers 429 with `Retry-After`; responses
  parse by the strict shared schema and carry `Cache-Control: private, no-store`.
- **`client/public/llms.txt`**: in `:51` (the acting sentence) add that an assistant can read,
  save and discard that person's own saved ask draft through the grant surface; in `:66` (the
  `/api/agent/v1/*` path list) add `/ask-draft` with its rules: any live grant reads the grant
  owner's own saved draft (`GET /api/agent/v1/ask-draft`), saving or discarding it (`PUT` or
  `DELETE /api/agent/v1/ask-draft`) needs the `draft` scope, the strict `{ companySlug,
  targetRoleUrl, note }` body (`note` ≤ 600) and the one-draft-per-account replace rule; a draft is
  never sent and never moves credits; the person's own `/api/ask-drafts` composer and the agent's
  own `/drafts` routes are unchanged.
- **`scripts/llmsTxt.test.ts`**: pin the new route line and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1454-AGENT-ACT-ask-draft.json`** and **`docs/plans/assignments.json`**: row
  state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema,
migration, dependency, price, money, refund, login, identity rule, privacy rule or legal-text
change; the person's `/api/ask-drafts` routes, `shared/askDraft.ts`, `server/askDrafts.ts`, the ask
composer UI and device prefill, the agent's own `/api/agent/v1/drafts` routes and
`seekerAgentDrafts` store, and the AI provider and prompt stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in seeker who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can read the saved ask draft the composer would prefill, save a new one
  so the person can finish it on `/ask`, and discard it, with the same plain errors the person's
  own route gives.
- **Truth:** the draft is the same single row the person's own composer reads and writes; the
  response carries the same `companySlug`, `targetRoleUrl`, `note` and `updatedAt`; one draft per
  account, and a save replaces the previous draft exactly as the person's own **Save draft** does.
- **Money and consent:** the draft is never sent and never touches credits; reads need any live
  grant, writes need the existing `draft` scope (no new scope); only the grant owner's own draft is
  read or written; the person can pause or revoke the grant under `/agents`.
- **Failures stay honest:** missing scope, invalid body, missing dep, store failure, rate limit and
  a revoked/expired/paused grant each answer a typed error with the next step; no silent drop.
- **Privacy:** only the grant owner's own draft is returned; the note text, job link, company slug
  and updated-at never enter the audit log; another account's draft is unreachable.

## Acceptance

- Red-first `server/seekerAgentAskDraft.test.ts` fails before the routes and dep and passes after;
  the affected suites (`seekerAgentAskDraft`, `seekerAgentSavedRoles`, `askDraftRoutes`,
  `seekerAgents`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/ask-draft` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the route; a signed-in sandbox grant
  journey (with the D-393 sandbox accounts, no real user contact) reads, saves and discards one
  saved ask draft and shows the audit event with no note text, job link, company slug or
  updated-at (`e2e` or route test on the real server/MySQL path, D-547).
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 24 Dec 2026 (main `cccb00bec`, live web/API `7cd82f1f6`): `GET
  https://skipwait.me/api/agent/v1/drafts` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET`, `PUT` and `DELETE https://skipwait.me/api/ask-drafts` with the same
  bearer (401 `Sign in to continue your draft` / `Sign in to save your draft` / `Sign in to
  discard your draft`); `GET https://skipwait.me/api/agent/v1/ask-drafts` with the same bearer
  (404 `Not found`).
- `server/askDraftRoutes.ts:27-55`; `shared/askDraft.ts:5-15`; `server/askDrafts.ts:8-25`;
  `drizzle/schema.ts:1070-1078,2803`; `server/_core/index.ts:625`;
  `client/src/pages/Ask.tsx:71,211-214`; `client/src/lib/askDraftApi.ts:11-26`;
  `client/src/pages/explore/useAskComposer.tsx:355,553-559,1031,1066-1087,1112-1120`;
  `server/seekerAgentRoutes.ts:3126,3169,3208,3224`; `server/seekerAgentDeps.ts:268`;
  `shared/seekerAgents.ts:95-100,926,997-999`; `client/public/llms.txt:51,66`;
  `docs/AGENT_READY.md:17`.
- D-443 (2), D-444, D-178, D-141, D-153, D-437, D-434, D-426, D-200, D-085.

## Status

- AGENT-ACT-ask-draft: todo — registered by the D-1223 CEO review (docs only); no build yet.
- AGENT-ACT-ask-draft: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2367 — 2026-12-24 — branch agent/queue/agent-act-ask-draft.
- AGENT-ACT-ask-draft: done — 3e7a7576b — Claude Code · db76, 2026-12-24 — took over from new-provider-13 · 2367 (quiet since 17:15 UTC, no code pushed). Red first: `server/seekerAgentAskDraft.test.ts` (18) failed at 8b31580ea, passes at 3e7a7576b. Affected suites `seekerAgentAskDraft`, `seekerAgentSavedRoles`, `askDraftRoutes`, `seekerAgentReasonsCoach`, `seekerAgentSmartPitch` and `scripts/llmsTxt.test.ts`: 128 passed. Real server + MySQL 8 (D-547): new `e2e/agent-ask-draft.e2e.ts` (beside the listed files, for the acceptance's real-path leg) proves the agent and the composer share the one `askDrafts` row: a lookup-only grant reads and is refused writes, the person's 400 sentence, save replaces, discard is idempotent, another account's draft is untouched, audit rows carry no slug, link, note or time; passed 4 of 4 runs locally, cleanup leaves no rows. `pnpm check`, `pnpm build` passed. Live leg after deploy: `GET /api/agent/v1/ask-draft` with an unknown key answers 401 instead of 404, and `/llms.txt` names `/ask-draft`.
