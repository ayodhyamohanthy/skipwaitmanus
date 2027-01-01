# AGENT-ACT-saved-roles: an agent acting for a seeker cannot list, save or unsave roles (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-saved-roles` / Tier 2 |
| Lane / branch | `agent-act-saved-roles` / `agent/queue/agent-act-saved-roles` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `c51c326aa` (live reads 2026-12-20), D-836 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Saved roles are the live "keep this role for later" action on `/jobs`: a signed-in seeker taps Save
on a role, and the page loads the saved ids on sign-in. The saved-roles routes check the session
only, and the grant API has no saved-roles route, so an assistant that searches jobs for the person
cannot list, save or unsave roles.

Live evidence, 20 Dec 2026 (API `4834fab27`, web `6c6d5c739`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/saved-roles` (same Bearer) | `401 {"error":"Sign in to see your saved roles"}` (route ignores the grant bearer; session only) |
| `PUT https://skipwait.me/api/saved-roles/1` (same Bearer) | `401 {"error":"Sign in to save a role"}` |
| `DELETE https://skipwait.me/api/saved-roles/1` (same Bearer) | `401 {"error":"Sign in to save a role"}` |
| `GET https://skipwait.me/api/agent/v1/saved-roles` | `404 {"error":"Not found"}` |
| `PUT https://skipwait.me/api/agent/v1/saved-roles/1` | `404 {"error":"Not found"}` |
| `DELETE https://skipwait.me/api/agent/v1/saved-roles/1` | `404 {"error":"Not found"}` |
| `POST https://skipwait.me/api/agent/v1/saved-roles` | `404 {"error":"Not found"}` |

Code facts on `c51c326aa`:

- `server/privateReferralRoutes.ts:514-525` are the person's three saved-roles routes:
  `GET /api/saved-roles` (`:514`, answers `{ saved: [...] }` from
  `deps.listSavedRoles(identity.account.id)` with `Cache-Control: private, no-store`),
  `PUT /api/saved-roles/:jobId` (`:524`, save) and `DELETE /api/saved-roles/:jobId` (`:525`,
  unsave) through `setSavedRoleHandler` (`:523`). Every one authenticates with
  `deps.resolveIdentity(req)` only (session). The handler rejects a non-positive or non-integer
  job id with `400 {"error":"Invalid job reference"}`, answers `{ saved: boolean }`, records
  `saved_role.saved` / `saved_role.removed` activity, and maps the store's
  `"This role is unavailable"` error to `404 {"error":"This role is unavailable"}` (other failures
  answer 500 `"We could not update your saved roles"`). Deps types are at `:290-291`
  (`listSavedRoles`, `setSavedRole`), wired at `server/_core/index.ts:419` to `db.listSavedRoles`
  and `db.setSavedRole`.
- `server/db.ts:2549-2553` `listSavedRoles(userId)` joins `savedRoles` to `jobs` and returns
  `{ savedId, createdAt, jobId, title, company, location, seniority, workMode }` newest first,
  filtering private referral jobs (`isPrivateReferralJob`) and dropping `description` and
  `isPrivateReferral`. `:2555-2565` `setSavedRole(userId, jobId, saved)` locks the job row,
  refuses a missing, unpublished or private-referral job with `"This role is unavailable"`,
  inserts or deletes the `(jobSeekerId, jobId)` row (unique `saved_roles_unique`,
  `drizzle/schema.ts:1296-1303`), and returns `{ saved: boolean }`; a repeated save or unsave is
  idempotent.
- The grant surface (`server/seekerAgentRoutes.ts`, 42 `/api/agent/v1/*` routes) has no
  saved-roles route. `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and
  `send`; `AGENT_ERROR` (`:363`) holds the plain refusal sentences. `server/mcpServer.ts` exposes
  `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with no
  saved-roles tool.
- The live UI is `client/src/pages/goal/discovery/GoalJobs.tsx:80` (loads saved ids on sign-in)
  and `:108` (Save/Unsave toggle, `PUT`/`DELETE /api/saved-roles/:jobId`); the smoke runtime
  allows the same path (`client/src/contexts/smokeRuntime.ts:19,41`).
- `client/public/llms.txt:51` describes acting without saved roles, and `:67` lists the grant
  REST surface with no saved-roles path.

What a seeker hits: the person tells their assistant "find remote product roles and save the good
ones for me". The assistant can search jobs and send a request, but cannot save a role, list what
the person saved, or unsave one; the person must open `/jobs` and tap Save by hand. D-620, D-627,
D-629, D-630, D-634, D-635, D-640, D-701, D-722, D-725, D-764 and D-774 registered the other
missing agent actions; this is the parallel missing path for saved roles. Account preferences,
notifications and company alerts are covered by other rows or open pull requests; safety reports
and account deletion stay in the person's own signed-in session.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (60/min, `paymentLimit` 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/saved-roles`: any live grant (no scope); calls
    `deps.savedRoles.list(grant.userId)` and answers `200 { saved: [...] }` parsed with the shared
    strict schema (the same fields the person's route returns: `savedId`, `createdAt`, `jobId`,
    `title`, `company`, `location`, `seniority`, `workMode`; never `description`,
    `isPrivateReferral` or another account's rows).
  - `PUT /api/agent/v1/saved-roles/:jobId`: needs the existing `draft` scope (`grant.canDraft`);
    without it answers `403 { error: AGENT_ERROR.savedRolesScope }` and never touches the store.
    `jobId` must match `^[1-9]\d{0,9}$` and fit a positive 32-bit integer (else 400
    `"Invalid job reference"`). Calls `deps.savedRoles.set(grant.userId, jobId, true)` and answers
    `200 { saved: boolean }`; the store's `"This role is unavailable"` error answers 404 with that
    plain message.
  - `DELETE /api/agent/v1/saved-roles/:jobId`: needs `draft`; same id check; calls
    `set(grant.userId, jobId, false)` and answers `200 { saved: boolean }`; a repeated save or
    unsave is idempotent and returns the stored state.
  - Map the store's unavailable error to 404 `"This role is unavailable"`; a missing dep or any
    other failure answers 503/500 with the plain fallback message. Do not re-implement the store's
    job lock, private-referral exclusion or unique-row idempotency. No new scope, column,
    migration, switch or consent screen.
  - Record one audit event per call (`agent.saved_roles_list`, `agent.saved_role_save`,
    `agent.saved_role_remove`) with outcome `success` / `denied` / `failure`; the detail names
    only the job id and the resulting saved flag — never the role title, company or any personal
    data.
- **`server/seekerAgentDeps.ts`**: add an optional `savedRoles` dep (`list(userId)`,
  `set(userId, jobId, saved)`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it
  in `createSeekerAgentSourceDeps()` to `db.listSavedRoles` and `db.setSavedRole` (the same
  functions the person's routes use), and add `"savedRoles"` to the function's return `Pick`.
  `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes` and needs
  no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `savedRolesScope: "This agent cannot change saved roles"` to
  `AGENT_ERROR`; add strict `agentSavedRoleSchema`, `agentSavedRolesResponseSchema` and
  `agentSavedRoleResultSchema` so the agent view is one contract.
- **`server/seekerAgentSavedRoles.test.ts`**: red-first route tests — any live grant lists only
  its own saved roles; a grant with `draft` saves with the exact `grant.userId` and job id and
  answers `{ saved: true }`; unsave answers `{ saved: false }`; a grant without `draft` answers
  403 on save and unsave and never calls the store; invalid or zero job id answers 400; an
  unavailable role answers 404 `"This role is unavailable"`; a repeated save or unsave is
  idempotent; the agent switch off answers 404 before identity or store work; revoked, expired,
  paused grants and calls over the per-grant cap are refused as the existing routes refuse them;
  an unavailable store answers 503; each success, denial and failure records its audit event with
  only the job id and saved flag.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/saved-roles` and `PUT`/`DELETE
  /api/agent/v1/saved-roles/<id>` on the grant REST surface (any live grant reads the grant
  owner's saved roles; saving or unsaving needs the `draft` scope and follows the same
  job-availability and idempotency rules as the person's own Save button), and make line 51
  truthful: an assistant also lists, saves and unsaves the person's saved roles under their own
  live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, notifications, company alerts, safety
reports and account deletion are out of scope. No MCP tool change (MCP stays read plus
`propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change. The person's own saved-roles routes
and store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same saved-role list, save and unsave the person can do from `/jobs`, and
  both see the same saved roles and plain errors.
- **Truth:** the agent gets the store's own saved-role rows and plain messages; a repeated save or
  unsave is idempotent and reports the stored state; an unavailable or private-referral role is
  refused with the same 404 message as the person's route.
- **Money and consent:** saved roles spend no credit and change no price; the routes need the
  existing `draft` scope (no new scope) and act only on the grant owner's own account.
- **Failures stay honest:** missing scope, invalid id, unavailable role, either switch off, a
  revoked/expired/paused grant and an unavailable store each answer a typed error with the next
  step.
- **Privacy:** only the grant owner's own saved roles leave the API; the view never carries
  `description` or `isPrivateReferral`, the audit detail never carries the role title or company,
  and no referrer or other person's data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentSavedRoles.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentSavedRoles`, `seekerAgentRequests`, `seekerAgentAlerts`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`), `server/savedRoleState.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/saved-roles` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant lists, saves, replays and unsaves a role (e2e or route test on the
  real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `4834fab27`, web `6c6d5c739`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET`/`PUT`/`DELETE https://skipwait.me/api/saved-roles` with the same bearer
  (401 session-only messages); `GET`/`POST`/`PUT`/`DELETE /api/agent/v1/saved-roles` (404 each);
  `GET https://skipwait.me/llms.txt`.
- `server/privateReferralRoutes.ts:290-291,514-525`; `server/db.ts:2549-2565`;
  `drizzle/schema.ts:1296-1303`; `server/_core/index.ts:419`; `server/seekerAgentRoutes.ts`;
  `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:28,363`; `server/mcpServer.ts`;
  `client/src/pages/goal/discovery/GoalJobs.tsx:80,108`;
  `client/src/contexts/smokeRuntime.ts:19,41`; `client/public/llms.txt:51,67`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-620, D-627, D-629, D-630, D-634, D-635, D-640,
  D-701, D-722, D-725, D-764, D-774, D-085.

## Status

- AGENT-ACT-saved-roles: in progress — new-provider-18/deepseekv4.1-flash-1214 · 32dc — 2026-12-20 — branch agent/queue/agent-act-saved-roles
- Evidence: `GET /api/agent/v1/saved-roles` (any live grant), `PUT`/`DELETE /api/agent/v1/saved-roles/:jobId` (`draft` scope) in `server/seekerAgentRoutes.ts`, wired in `server/seekerAgentDeps.ts` to `listSavedRoles`/`setSavedRole`; strict schemas and `AGENT_ERROR.savedRolesScope` in `shared/seekerAgents.ts`; `llms.txt` and `scripts/llmsTxt.test.ts` updated. Red-first `server/seekerAgentSavedRoles.test.ts` 13/13 (12 failed before the routes), affected agent suites + `savedRoleState` + `llmsTxt` 219/219; `pnpm check`, design-token audit, migration lint and deploy-trigger check pass. Full gate and live readback after deploy pending.
- AGENT-ACT-saved-roles: done — ddf7679b1 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `30da4fe5a` — [PR #3898](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3898) (head `d7ef75c88`, merged 2026-12-20T06:07:31Z) is merged as `ddf7679b1`, an ancestor of main and of live API `0c6b6f448` and live web `21e3717c3`. On main `server/seekerAgentRoutes.ts` mounts `GET /api/agent/v1/saved-roles` (line 2387), `PUT /api/agent/v1/saved-roles/:jobId` (line 2437) and `DELETE /api/agent/v1/saved-roles/:jobId` (line 2438) behind the existing switch, `agentGuard` and the 60/min limiter; `shared/seekerAgents.ts` line 904 carries `savedRolesScope`; `client/public/llms.txt` lists `/saved-roles` and `/saved-roles/<id>` and describes the GET/PUT/DELETE agent routes and the `draft` scope. Focused `server/seekerAgentSavedRoles.test.ts` and `scripts/llmsTxt.test.ts` pass 73/73 on main, covering the off switch, own-rows-only list with no description/private fields, draft-scope refusal, invalid id, unavailable role 404, idempotent repeat, store failure and revoked/expired/paused/over-cap grants. Live: `GET /api/agent/v1/saved-roles` and `PUT`/`DELETE /api/agent/v1/saved-roles/1` answer 401 `{"error":"This agent key is not valid"}` for an unknown bearer (routes live, not 404), and live `llms.txt` carries the saved-roles paths and rules. No schema, migration, new scope, switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text change.
