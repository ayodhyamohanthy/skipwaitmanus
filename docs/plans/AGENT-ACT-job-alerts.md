# AGENT-ACT-job-alerts: an agent acting for a seeker cannot save or manage job-search alerts (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-job-alerts` / Tier 2 |
| Lane / branch | `agent-act-job-alerts` / `agent/queue/agent-act-job-alerts` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `980026a09` (live reads 2026-12-19), D-640 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Saved job searches are the live alert loop beside job search: a signed-in seeker searches a job
title on `/explore` or `/jobs`, taps "Alert me to new matching jobs", and then lists, pauses,
resumes or deletes those alerts on `/alerts`. The alert routes check the session only, and the
grant API has no alert route, so an assistant that searches jobs for the person cannot save a
search alert or manage the person's alerts.

Live evidence, 19 Dec 2026, sending a well-formed but unknown `swa_…` grant key as the Bearer
token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/seeker-job-alerts` (same Bearer) | `401 {"error":"Sign in to view your saved job searches."}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/seeker-job-alerts` with `{}` (same Bearer) | `401 {"error":"Sign in to save a job search."}` |
| `PATCH https://skipwait.me/api/seeker-job-alerts/1` with `{"paused":true}` (same Bearer) | `401 {"error":"Sign in to change your saved job searches."}` |
| `DELETE https://skipwait.me/api/seeker-job-alerts/1` (same Bearer) | `401 {"error":"Sign in to remove a saved job search."}` |
| `GET https://skipwait.me/api/agent/v1/job-alerts` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/alerts` | `404 {"error":"Not found"}` |

Code facts on `980026a09`:

- `shared/seekerJobAlerts.ts:7` is `ALERTS_DIGEST_ENABLED = true` (released by
  `ALERTS-referrer-joins`, D-455/D-475). `:24-27` is the strict `savedJobAlertInputSchema`:
  `query` 2-120 chars, nullable `location` (1-120) and `companySlug`, nullable `workMode`
  (`remote`, `hybrid`, `onsite`), and a UUID `idempotencyKey`. `:53` is
  `SEEKER_JOB_ALERTS_PATH = "/api/seeker-job-alerts"`; `:47-49` pins the wire envelope:
  `GET` list, `POST` create (`201 { alert }`, the same `idempotencyKey` replays `200 { alert }`),
  `PATCH /:id { paused }`, `DELETE /:id`, with plain-sentence refusals (400 invalid, duplicate or
  limit; 401 signed out; 404 not in this account).
- `server/seekerJobAlertsRoutes.ts:131`, `:143`, `:158`, `:175` are the person's four routes. They
  authenticate with `deps.resolveIdentity(req)` only (session), and `createSeekerJobAlertsFeatureGate`
  (`:67-79`, mounted at `server/_core/index.ts:286`) answers `404 {"error":"Saved job alerts are
  not available."}` on every alert route before identity or storage work while
  `ALERTS_DIGEST_ENABLED` is false.
- The routes call the existing store `server/seekerJobAlertsStore.ts` (`list` `:145`, `create`
  `:146`, `setPaused` `:147`, `remove` `:148`). `create` (`:171`) runs one lock per canonical
  person, replays the same alert for a repeated `idempotencyKey` through the
  `seeker_job_alert.request` operational-activity row, rejects a duplicate search
  (`savedJobSearchKey`) and the person's saved-search cap with plain 400 messages, and stores the
  new alert in the same transaction. `setPaused` (`:247`) and `remove` (`:262`) are scoped to the
  grant owner's canonical person and answer `not_found` (404) for anyone else's alert. Errors are
  `SeekerJobAlertsStoreError` with `status` and a plain message (`:23-45`: 400
  `invalid_input`/`duplicate_search`/`search_limit`, 403 `account_not_ready`, 404 `not_found`, 503
  `unavailable`).
- The grant surface (`server/seekerAgentRoutes.ts:275-289` `/me` and `/requests`, `:312`
  `/requests/:requestId/withdraw`, `:378` `/interests`, `:551-605` drafts and `send-request`) has no
  alert route. `agentGuard` owns grant expiry, revoke, pause, allow-list and the per-grant call
  caps; `shared/seekerAgents.ts:25` has the three scopes `lookup`, `draft`, `send`, and
  `AGENT_ERROR` (`:186-215`) holds the plain refusal sentences.
- MCP's `list_my_alerts` (`server/mcpServer.ts:47`, wired at `server/_core/index.ts:552`) lists
  only watched-company alerts from `db.listSeekerAlerts`; saved job searches are not listed there,
  and MCP stays read plus `propose_ask` (writes live on the REST grant surface, as AGENT-ACT-withdraw
  records).
- The seeker UI is live: `client/src/pages/explore/UniversalSearchResults.tsx:121` and
  `client/src/pages/jobs/JobsResultsPage.tsx` render `SaveSearchAlertButton`
  (`client/src/pages/explore/SaveSearchAlertButton.tsx:61`), and `/alerts`
  (`client/src/pages/goal/alerts/GoalAlerts.tsx:158`) renders `SavedJobAlerts`
  (`client/src/components/alerts/SavedJobAlerts.tsx:32`), which lists, pauses, resumes and deletes.
  The agent switches are live in `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`,
  `SKIPPIE_AGENT_USER_IDS=all`, `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`).
- `client/public/llms.txt:67` lists the grant REST surface with no alert path, and `:51` describes
  acting without alerts.

What a seeker hits: the person tells their assistant "find remote product design roles in
Bengaluru and tell me when new ones match". The assistant can search jobs, but it cannot turn the
search into a saved alert, nor list, pause or remove the person's existing saved job searches; the
person must open `/explore` or `/jobs` and tap "Alert me to new matching jobs", then open `/alerts`
for every later change. D-620, D-627, D-629, D-630, D-634 and D-635 registered the other missing
agent actions; this is the parallel missing path for the search-alert loop.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add four routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard` and the alerts switch
  (`jobAlerts.enabled`, defaulting to `ALERTS_DIGEST_ENABLED`; 404 before identity or store work
  when either is off), with an explicit route-level `rateLimit` limiter like `withdrawLimit` and
  `interestLimit` beside the per-grant call caps:
  - `GET /api/agent/v1/job-alerts`: any live grant (no scope), answers `200
    savedJobAlertListResponseSchema` with only the grant owner's own alerts newest first.
  - `POST /api/agent/v1/job-alerts`: needs the existing `draft` scope (`grant.canDraft`); without
    it answers `403 { error: AGENT_ERROR.alertsScope }` and never touches the store. Validate the
    body with `savedJobAlertInputSchema`; invalid input answers 400 `"Check the job search and try
    again."` and never touches the store. Call the store's `create(grant.userId, input)` and answer
    `result.replayed ? 200 : 201` with `savedJobAlertResponseSchema`; duplicate search, cap and
    account-not-ready errors keep the store's plain message and status.
  - `PATCH /api/agent/v1/job-alerts/:alertId`: needs `draft`; `alertId` must match
    `^[1-9]\d{0,9}$` and fit a positive 32-bit integer (else 400 `"Invalid saved search."`); validate
    `{ paused: boolean }` with `savedJobAlertPauseInputSchema` (else 400 `"Choose pause or resume
    for this saved search."`); call `setPaused(grant.userId, alertId, body)` and answer `200
    savedJobAlertResponseSchema`; another account's alert answers 404 with the store's message.
  - `DELETE /api/agent/v1/job-alerts/:alertId`: needs `draft`; same id check; call
    `remove(grant.userId, alertId)` and answer `200 savedJobAlertDeleteResponseSchema`; another
    account's alert answers 404.
  - Map `SeekerJobAlertsStoreError` to its own `status` and `message`; a missing dep or any other
    failure answers 503/500 with the plain fallback message. Do not re-implement the store's
    canonical-person scope, idempotency replay, duplicate key, saved-search cap or pause/delete
    ownership. No new scope, column, migration, switch or consent screen.
  - Record one audit event per call (`agent.job_alerts_list`, `agent.job_alert_create`,
    `agent.job_alert_update`, `agent.job_alert_delete`) with outcome `success` / `denied` /
    `failure`; the detail names only the alert id and `replayed` or `paused` — never the query,
    location, company slug or any personal data.
- **`server/seekerAgentDeps.ts`**: add an optional `jobAlerts` dep to `SeekerAgentRouteDeps`'
  shape in `server/seekerAgentRoutes.ts` (`enabled`, `list`, `create`, `setPaused`, `remove`, all
  scoped by the grant's user id), wire it in `createSeekerAgentSourceDeps()` through the same
  `getSeekerJobAlertsStore()` the person's routes use with `enabled: () => ALERTS_DIGEST_ENABLED`,
  and add `"jobAlerts"` to the function's return `Pick`. `server/_core/index.ts` already spreads
  that object into `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `alertsScope: "This agent cannot manage job alerts"` to
  `AGENT_ERROR`; reuse `SavedJobAlert` and the response schemas from `shared/seekerJobAlerts.ts`
  instead of duplicating a view.
- **`server/seekerAgentAlerts.test.ts`**: red-first route tests — any live grant lists only its
  own alerts; a grant with `draft` creates with the exact validated input and `grant.userId`, new
  answers 201 and a replay 200 with the same alert; a grant without `draft` answers 403 on create,
  pause and delete and never calls the store; invalid body, invalid or zero id, duplicate search,
  cap and account-not-ready errors map to the store's own status and plain message; pause true and
  false and delete answer the shared schemas; another account's alert answers 404; the agent switch
  off or the alerts switch off answers 404 before identity or store work; revoked, expired, paused
  grants and calls over the per-grant cap are refused as the existing routes refuse them; an
  unavailable store answers 503; each success, denial and failure records its audit event with
  only the alert id and replay/pause flag.
- **`client/public/llms.txt`**: list `GET` and `POST /api/agent/v1/job-alerts` and `PATCH` and
  `DELETE /api/agent/v1/job-alerts/<id>` on the grant REST surface (any live grant reads; writes
  need the `draft` scope, use the same saved-search fields and `idempotencyKey`, duplicate and cap
  rules as the person's own alerts, and send at most one email a day), and make line 51 truthful:
  an assistant also saves and manages the person's job-search alerts under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Watched-company alerts (`/api/seeker-alerts`, MCP `list_my_alerts`)
and the one-click unsubscribe token route are out of scope. No MCP tool change (MCP stays read
plus `propose_ask`), no schema, migration, new scope, switch, environment key, dependency, price,
money, refund, login, identity, privacy or legal-text change. The person's own alert routes and
store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same alert list, save, pause/resume and remove the person can do from
  `/explore`, `/jobs` and `/alerts`, and both see the same alerts and plain errors.
- **Truth:** the agent gets the store's own saved-search rows and plain messages; a repeated
  `idempotencyKey` is reported as the same alert, never a second one, and the digest cadence (at
  most one email a day) is unchanged.
- **Money and consent:** alerts spend no credit and change no price; the routes need the existing
  `draft` scope (no new scope), act only on the grant owner's canonical person, and keep the
  existing duplicate and saved-search cap rules.
- **Failures stay honest:** missing scope, invalid input or id, duplicate, cap, another account's
  alert, either switch off, a revoked/expired/paused grant and an unavailable store each answer a
  typed error with the next step.
- **Privacy:** only the grant owner's own alerts leave the API; the audit detail never carries the
  search query, location or company slug, and no referrer or other person's data exists in this
  surface.

## Acceptance

- Red-first `server/seekerAgentAlerts.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentAlerts`, `seekerAgentRequests`, `seekerAgentInterests`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`), `server/seekerJobAlerts.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/job-alerts` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant creates an alert once, replays it, pauses and deletes it (e2e or route test
  on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-19: `GET https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_`
  bearer (401 `This agent key is not valid`); `GET`/`POST`/`PATCH`/`DELETE`
  `https://skipwait.me/api/seeker-job-alerts` with the same bearer (401 session-only messages);
  `GET /api/agent/v1/job-alerts` and `GET /api/agent/v1/alerts` (404 each);
  `GET https://skipwait.me/llms.txt`.
- `shared/seekerJobAlerts.ts:7,24-27,47-49,53`; `server/seekerJobAlertsRoutes.ts:67-79,131,143,158,175`;
  `server/seekerJobAlertsStore.ts:23-45,145-148,171,247,262`; `server/seekerAgentRoutes.ts:275-289,312,378,551-605`;
  `shared/seekerAgents.ts:25,186-215`; `server/seekerAgentDeps.ts`;
  `server/mcpServer.ts:33-65`; `server/_core/index.ts:286,388,533-540,552`;
  `client/src/pages/explore/UniversalSearchResults.tsx:121`;
  `client/src/pages/jobs/JobsResultsPage.tsx`; `client/src/pages/explore/SaveSearchAlertButton.tsx:61`;
  `client/src/pages/goal/alerts/GoalAlerts.tsx:158`; `client/src/components/alerts/SavedJobAlerts.tsx:32`;
  `client/public/llms.txt:51,67`; `wrangler.jsonc:87-89`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-455, D-475, D-620, D-627, D-629, D-630, D-634,
  D-635, D-085.

## Status

- AGENT-ACT-job-alerts: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/agent-act-job-alerts.
- Evidence: red-first `server/seekerAgentAlerts.test.ts` failed before the routes existed (404 on every agent alert call); `server/seekerAgentRoutes.ts` now mounts `GET/POST /api/agent/v1/job-alerts` and `PATCH/DELETE /api/agent/v1/job-alerts/:alertId` behind the agent switch, `agentGuard`, the alerts switch (`ALERTS_DIGEST_ENABLED` default) and a 60/min route limiter, calling the same `getSeekerJobAlertsStore()` the person's routes use (wired in `server/seekerAgentDeps.ts`), mapping `SeekerJobAlertsStoreError` to its own status/message, requiring the `draft` scope for writes (`AGENT_ERROR.alertsScope`), and recording one audit event per call with only the alert id and replayed/paused. `client/public/llms.txt` lists the routes and the truthful acting sentence; `scripts/llmsTxt.test.ts` pins them. Focused agent/alert/llms suites 8 files / 193 tests pass; `pnpm check` clean; full gate, required CI and live readback follow.
