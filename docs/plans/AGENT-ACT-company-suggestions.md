# AGENT-ACT-company-suggestions: an agent acting for a seeker cannot suggest a company or list their suggestions (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-company-suggestions` / Tier 2 |
| Lane / branch | `agent-act-company-suggestions` / `agent/queue/agent-act-company-suggestions` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `150afa3f5` (live reads 2026-12-20), D-874 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Suggesting a company is the live seeker action on `/suggest-company`: a signed-in seeker names a
company they want on SkipWait, optionally adds its website and whether they are looking to join or
work there now, and can list their own suggestions. The suggestion routes check the session only,
and the grant API has no company-suggestions route, so an assistant acting for the person cannot
suggest a company or list the person's suggestions.

Live evidence, 20 Dec 2026 (API `1bdd8b3e7`, web `cb156940c`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/company-suggestions` (same Bearer) | `401 {"error":"Sign in to suggest a company"}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/company-suggestions/mine` (same Bearer) | `401 {"error":"Sign in to view your suggestions"}` |
| `GET https://skipwait.me/api/agent/v1/company-suggestions` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/company-suggestions` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/company-suggestions/mine` | `404 {"error":"Not found"}` |

Code facts on `150afa3f5`:

- `server/safetyRoutes.ts:62` is `POST /api/company-suggestions` (session-only
  `deps.resolveIdentity`, reads `{ companyName, website, role, jobFunction }`, calls
  `createCompanySuggestion`, records `company_suggestion.filed`, answers `201 { suggestion }`,
  maps the store's plain validation messages to 400), `:76` `GET /api/company-suggestions/mine`
  (session-only, `private, no-store`, answers `{ suggestions }`). `:32` and `:53` are the
  safety-report routes, which stay in the person's own signed-in session (llms.txt line 51).
  `server/_core/index.ts:596` mounts the routes with `db.createCompanySuggestion` and
  `db.listMyCompanySuggestions`.
- `server/db.ts:1335` `CompanyDemandVote = { id, companyName, jobFunction, alreadyRecorded }`;
  `:1344` `createCompanySuggestion(userId, input)` validates the name (2-160 chars, `"Name the
  company you want to see"`), the optional website (`http(s)://`, ≤512, `"Company websites must
  start with http:// or https://"`), the optional `jobFunction` (`jobFunctionSchema`, `"Choose a
  work function from the list"`), and `role` (`"employee"` or `"seeker"`, default `"seeker"`); the
  same seeker asking twice gets their live row back with `alreadyRecorded: true` and spends none
  of the three-a-day allowance; a fourth suggestion in 24 hours answers `"You can suggest up to 3
  companies a day"`; a new suggestion inserts one row and returns `alreadyRecorded: false`. `:1370`
  `listMyCompanySuggestions(userId)` returns `{ id, companyName, jobFunction, status, createdAt }`
  newest first, limit 50.
- The grant surface (`server/seekerAgentRoutes.ts`, 56 `/api/agent/v1/*` routes) has no
  company-suggestions route. `shared/seekerAgents.ts:29` has the three scopes `lookup`, `draft`
  and `send`; `AGENT_ERROR` (`:437`) holds the plain refusal sentences. `server/mcpServer.ts`
  exposes `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and
  `propose_ask` with no company-suggestion tool.
- The live UI is `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx` (`/suggest-company`):
  the signed-in form posts `{ companyName, website, role }` at `:55` and shows the three-a-day
  note; `client/src/components/referrer-home/referrerData.ts:407` posts the same route with
  `role: "seeker"` and an optional `jobFunction`.
- `client/public/llms.txt:51` describes acting without company suggestions, and `:66` lists the
  grant REST surface with no company-suggestions path.

What a seeker hits: the person tells their assistant "suggest Acme Corp for SkipWait and tell me
when it is reviewed". The assistant can search companies and jobs, but cannot suggest a company or
list the person's suggestions; the person must open `/suggest-company` and fill the form by hand.
D-836 (saved roles), D-846 (resume upload), D-847 (circles), D-858 (verified employers), D-863
(ATS consent) and D-869 (alert channels) registered the other missing agent actions; this is the
parallel missing path for company suggestions. Safety reports stay in the person's own signed-in
session.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add two routes on the existing grant surface, each behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/company-suggestions`: any live grant (no scope); calls
    `deps.companySuggestions.list(grant.userId)` and answers `200 { suggestions: [{ id,
    companyName, jobFunction, status, createdAt }] }` parsed with the shared strict schema (newest
    first, limit 50, only the grant owner's own rows).
  - `POST /api/agent/v1/company-suggestions`: needs the existing `send` scope (`grant.canSend`);
    without it answers `403 { error: AGENT_ERROR.companySuggestionScope }` and never touches the
    store. Validate the body with a strict shared schema (`companyName` 2-160, optional `website`
    http(s) ≤512, optional `role` `"seeker"`/`"employee"`, optional `jobFunction` from
    `jobFunctionSchema`); invalid input answers 400 with the store's plain message. Call
    `createCompanySuggestion(grant.userId, input)` and answer `201 { suggestion: { id, companyName,
    jobFunction, alreadyRecorded } }`; a repeat of the person's own live suggestion answers `201`
    with `alreadyRecorded: true` (the store's idempotent replay, no allowance spent); the
    three-a-day cap answers 400 `"You can suggest up to 3 companies a day"`.
  - Map the store's validation errors to 400 with their plain message; a missing dep or any other
    failure answers 503/500 with the plain fallback message. Do not re-implement the store's
    per-person row, repeat replay, three-a-day cap or validation. No new scope, column, migration,
    switch or consent screen.
  - Record one audit event per call (`agent.company_suggestions_list`,
    `agent.company_suggestion_create`) with outcome `success` / `denied` / `failure`; the detail
    names only the suggestion id and `alreadyRecorded` — never the company name, website or job
    function.
- **`server/seekerAgentDeps.ts`**: add an optional `companySuggestions` dep (`list(userId)`,
  `create(userId, input)`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it in
  `createSeekerAgentSourceDeps()` to `db.listMyCompanySuggestions` and
  `db.createCompanySuggestion` (the same functions the person's routes use), and add
  `"companySuggestions"` to the function's return `Pick`. `server/_core/index.ts` already spreads
  that object into `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `companySuggestionScope: "This agent cannot suggest companies"`
  to `AGENT_ERROR`; add strict `agentCompanySuggestionSchema`,
  `agentCompanySuggestionsResponseSchema` and `agentCompanySuggestionCreateResponseSchema` so the
  agent views are one contract.
- **`server/seekerAgentCompanySuggestions.test.ts`**: red-first route tests — any live grant lists
  only its own suggestions; a grant with `send` creates with the exact validated input and
  `grant.userId` and answers `{ suggestion }` with `alreadyRecorded: false`; a repeat answers
  `alreadyRecorded: true` and spends no allowance; a grant without `send` answers 403 and never
  calls the store; invalid name, website, role or job function answers 400 with the store's plain
  message; the three-a-day cap answers 400; the agent switch off answers 404 before identity or
  store work; revoked, expired, paused grants and calls over the per-grant cap are refused as the
  existing routes refuse them; an unavailable store answers 503; each success, denial and failure
  records its audit event with only the suggestion id and `alreadyRecorded`.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/company-suggestions` and `POST
  /api/agent/v1/company-suggestions` on the grant REST surface (any live grant reads the grant
  owner's own suggestions; suggesting a company needs the `send` scope and follows the same name,
  website, role and job-function validation, repeat replay and three-a-day cap as the person's own
  `/suggest-company` form), and make line 51 truthful: an assistant also lists and suggests
  companies for the person under their own live grant; safety reports stay in the person's own
  signed-in session.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Safety reports, account preferences, notifications, company
alerts, circles, saved roles, resume upload, verified employers, alert channels, ATS consent and
account deletion are out of scope. No MCP tool change (MCP stays read plus `propose_ask`), no
schema, migration, new scope, switch, environment key, dependency, price, money, refund, login,
identity, privacy or legal-text change. The person's own company-suggestion routes and store stay
unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same company suggestion and suggestion list the person can do from
  `/suggest-company`, and both see the same rows and plain errors.
- **Truth:** the agent gets the store's own rows and plain messages; a repeat of the person's own
  live suggestion reports `alreadyRecorded: true` and never creates a second row; the three-a-day
  cap is unchanged.
- **Money and consent:** company suggestions are free and change no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own account.
- **Failures stay honest:** missing scope, invalid name/website/role/job function, the three-a-day
  cap, the agent switch off, a revoked/expired/paused grant, a rate limit and an unavailable store
  each answer a typed error with the next step.
- **Privacy:** only the grant owner's own suggestions leave the API (`{ id, companyName,
  jobFunction, status, createdAt }`); the audit detail never carries the company name, website or
  job function; no referrer or other person's data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentCompanySuggestions.test.ts` fails before the routes and passes
  after; the affected agent suites (`seekerAgentCompanySuggestions`, `seekerAgentRequests`,
  `seekerAgentAlerts`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`),
  `server/safetyRoutes.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/company-suggestions` with an unknown valid-shaped key answers
  401 (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant lists suggestions, suggests a company once, replays it and sees the
  cap (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `1bdd8b3e7`, web `cb156940c`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `POST https://skipwait.me/api/company-suggestions` and `GET
  https://skipwait.me/api/company-suggestions/mine` with the same bearer (401 session-only
  messages); `GET`/`POST /api/agent/v1/company-suggestions` and `GET
  /api/agent/v1/company-suggestions/mine` (404 each); `GET https://skipwait.me/llms.txt`.
- `server/safetyRoutes.ts:32,53,62,76`; `server/db.ts:1335,1344,1370`;
  `server/_core/index.ts:596`; `server/seekerAgentRoutes.ts`; `server/seekerAgentDeps.ts`;
  `shared/seekerAgents.ts:29,437`; `server/mcpServer.ts`;
  `client/src/pages/goal/seeker-small/GoalSuggestCompany.tsx:55`;
  `client/src/components/referrer-home/referrerData.ts:407`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863, D-869, D-085.

## Status

- AGENT-ACT-company-suggestions: done — ab4c23568 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6ff0 — 2026-12-20 — branch agent/queue/agent-act-company-suggestions. `GET /api/agent/v1/company-suggestions` (any live grant) and `POST /api/agent/v1/company-suggestions` (`send` scope) act for the grant owner through the existing agent switch, `agentGuard`, a 30/min rate limiter and the same owner-scoped `listMyCompanySuggestions`/`createCompanySuggestion` store the person's `/suggest-company` routes use, so name, website, role and job-function validation, repeat replay (`alreadyRecorded: true`, no allowance spent) and the three-a-day cap stay single-sourced; strict shared schemas live in `shared/seekerAgents.ts`, `AGENT_ERROR.companySuggestionScope` is added, audit events `agent.company_suggestions_list`/`agent.company_suggestion_create` name only the suggestion id and `alreadyRecorded` (or `invalid input`/`rejected`/scope message, never the company name, website or job function), and `client/public/llms.txt` lists the routes and rules while the acting sentence stays truthful.
- Evidence: red-first `server/seekerAgentCompanySuggestions.test.ts` failed before the routes existed (17 failed / 1 passed, every route answered 404); 18 tests pass after. Focused suites (`seekerAgentCompanySuggestions`, `seekerAgentRequests`, `seekerAgentAlerts`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`, `seekerAgentAlertChannels`, `safetyRoutes`, `llmsTxt`, `supplyReward`) 10 files / 274 tests pass on the branch merged with main `aada5c7b9`; `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass. Full local vitest on the branch merged with main `90126bb31`: 27,248 passed, 70 skipped, 5 failed — `branchHygiene`/`syncClone`/`syncTidy` macOS `/private` path and temp-hook environment failures, `appeals` timeout under parallel load (passes alone), and `supplyReward` fixture-clock failure fixed on main `ccb1d1ead` (passes alone and after merging `aada5c7b9`). Real-server/MySQL proof on the local e2e database: signed-in `POST /api/seeker/agents` grant (lookup/draft/send) reads `{ suggestions: [] }`, suggests "Acme QA Co" (`201`, `alreadyRecorded: false`), lists the row with only `{ id, companyName, jobFunction, status, createdAt }` (no website/submitter), replays the same name (`201`, same id, `alreadyRecorded: true`, `jobFunction: "Design"`), creates two more, gets `400 "You can suggest up to 3 companies a day"` on the fourth, stores exactly 3 rows, writes 5 audit events whose details name only `suggestion <id> alreadyRecorded <bool>` / `rejected` (no company name, website or job function), and a lookup-only grant lists 200 and gets `403 "This agent cannot suggest companies"` without storing a row; all fictional rows removed. Live post-deploy readback (`GET https://skipwait.me/api/agent/v1/company-suggestions` with an unknown valid-shaped key answers 401 and `/llms.txt` names the routes) is reported after deploy. No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.
