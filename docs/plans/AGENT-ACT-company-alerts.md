# AGENT-ACT-company-alerts: an agent acting for a seeker cannot list, add, pause or delete watched-company alerts (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-company-alerts` / Tier 2 |
| Lane / branch | `agent-act-company-alerts` / `agent/queue/agent-act-company-alerts` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `7de585abc` (live API `475304e09`, 2026-12-19), D-734 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A
signed-in seeker can watch a company without a referrer yet (D-439): from `/alerts` → Saved alerts →
Watched companies the person adds a company domain, lists their watches, pauses or resumes one, and
deletes one. The first verified referrer who enrolls at a watched company notifies every unpaused
watcher once. The person's four routes check the session only, and the grant REST surface has no
company-alert route (only a read-only MCP tool `list_my_alerts`), so an assistant acting for the seeker
cannot save, list, pause or remove those watches.

Live evidence, 19 Dec 2026 (API `475304e09`), sending a well-formed but unknown `swa_…` grant key as the
Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/seeker-alerts` (same Bearer) | `401 {"error":"Sign in to view your alerts"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/seeker-alerts` with `{"companyDomain":"stripe.com"}` and `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"Sign in to watch a company"}` |
| `PATCH https://skipwait.me/api/seeker-alerts/1` with `{"paused":true}` and `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"Sign in to change your alerts"}` |
| `DELETE https://skipwait.me/api/seeker-alerts/1` with `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"Sign in to remove your alerts"}` |
| `GET https://skipwait.me/api/agent/v1/seeker-alerts`, `/api/agent/v1/company-alerts`, `/api/agent/v1/alerts` | `404 {"error":"Not found"}` (no agent route) |

Code facts on `7de585abc`:

- `server/privateReferralRoutes.ts:1272` is `GET /api/seeker-alerts` (`401 "Sign in to view your alerts"`,
  `{ alerts }`), `:1281` `POST /api/seeker-alerts` (`401 "Sign in to watch a company"`, `201 { alert }`,
  `400` for `/valid company domain|alerts|already watch/i`), `:1293` `PATCH /api/seeker-alerts/:alertId`
  (`401 "Sign in to change your alerts"`, `400` for an invalid id, `404` for `not in your account`,
  `{ alert }`), and `:1306` `DELETE /api/seeker-alerts/:alertId` (`401 "Sign in to remove your alerts"`,
  `400`, `404`, `{ deleted: true, id }`). All four authenticate with `deps.resolveIdentity(req)` only, so
  a grant bearer answers 401.
- `server/db.ts:748` `listSeekerAlerts(userId)` returns only `{ id, companyDomain, paused, notifiedAt,
  createdAt }` newest first; `:753` `createSeekerAlert(userId, { companyDomain })` validates with
  `normalizeAlertDomain` (`shared/alerts.ts:19`), enforces the plan's `savedAlerts` cap through
  `getSeekerEntitlements` + `canAddAlert` (`shared/alerts.ts:27`, `FREE_ALERT_LIMIT = 3` at `:9`), and
  throws the plain messages `Enter a valid company domain, like acme.com`, `You already watch <domain>`
  (unique index `seeker_alerts_user_domain_unique`, `drizzle/schema.ts:905-912`) and `Free accounts keep
  N alerts. Upgrade for unlimited alerts.`; `:770` `setSeekerAlertPaused(userId, alertId, paused)` and
  `:778` `deleteSeekerAlert(userId, alertId)` each throw `This alert is not in your account` for anyone
  else's id.
- The watch loop is live: `server/db.ts:791` `notifySeekerAlertsForCompany` notifies every unpaused,
  unnotified watcher once, called on work-email verification at `server/privateReferralRoutes.ts:969,977`
  through `server/companyDirectory.ts:237-240`; `/alerts` Saved alerts renders `SavedAlerts`
  (`client/src/pages/goal/alerts/GoalAlerts.tsx:153-160`, `client/src/components/alerts/SavedAlerts.tsx:40`),
  whose add/list/pause/delete calls live in `client/src/components/alerts/seekerAlertsApi.ts:62,67,72,78`.
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/withdraw`,
  `/conversation`, `/progress`, `/outcomes`, `/reconfirm`, `/confirm-referred`, `/pre-accept-question`,
  `/interests`, `/job-alerts` (`:1223,1242,1271,1305` — saved job searches), `/companies`, `/prices`,
  `/drafts`, `/send-request`, `/checkout-intent`, `/blocks` — no company-alert route. MCP's
  `list_my_alerts` (`server/mcpServer.ts:47,110-113`, wired at `server/_core/index.ts:552` to
  `db.listSeekerAlerts`) reads watched-company alerts only and stays read-only. The agent switches are
  live in `wrangler.jsonc:87-89` (`SKIPPIE_AGENT_ENABLED=true`, `SKIPPIE_AGENT_USER_IDS=all`,
  `SKIPPIE_AGENT_AUTOSEND_ENABLED=true`), and `client/public/llms.txt:67` lists the grant REST surface
  with no company-alert path.

What a seeker hits: the person tells their assistant "watch Stripe for me and tell me when a verified
employee joins". The assistant can search companies and save job-search alerts, but it cannot create,
list, pause or remove the person's watched-company alerts; the person must open `/alerts` and do every
change by hand. `AGENT-ACT-job-alerts` (D-640) covered saved job searches; this is the parallel missing
path for the watched-company alert loop. No open row or pull request covers this.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add the four company-alert routes on the existing grant surface,
  each behind the existing agent switch (`deps.enabled()`, 404 when off before identity or store work)
  and `agentGuard` (live grant, allow-list, revoke/expiry/pause and per-grant call caps with the typed
  401/403/429 the other agent routes answer), with an explicit route-level `rateLimit` limiter like
  `jobAlertsLimit` (`:1210`, 60/min):
  - `GET /api/agent/v1/company-alerts` — any live grant (no scope); answers `200` with the grant owner's
    own alerts newest first, whitelisted to `{ id, companyDomain, paused, notifiedAt, createdAt }` (never
    `userId` or any other row field).
  - `POST /api/agent/v1/company-alerts` — needs the existing `draft` scope (`grant.canDraft`; without it
    answers `403 { error: AGENT_ERROR.companyAlertsScope }` and never touches the store). Body is a
    strict `{ companyDomain }` (non-empty string; no unknown fields); a malformed body answers `400`
    `"Check the company domain and try again."`. Call `createSeekerAlert(grant.userId, { companyDomain })`;
    answer `201` with the whitelisted alert; invalid domain, duplicate domain and the plan cap keep the
    store's plain 400 message (a repeat never creates a second watch: the `(userId, companyDomain)`
    unique index stays the single source).
  - `PATCH /api/agent/v1/company-alerts/:alertId` — needs `draft`; body is a strict `{ paused: boolean }`
    (an explicit boolean, unlike the person route's default); `alertId` must be a positive safe integer
    (400 otherwise); call `setSeekerAlertPaused(grant.userId, alertId, paused)`; answer `200 { alert }`
    with the whitelisted alert, `404` for a missing or foreign id, `400` for a bad id or body.
  - `DELETE /api/agent/v1/company-alerts/:alertId` — needs `draft`; call
    `deleteSeekerAlert(grant.userId, alertId)`; answer `200 { deleted: true, id }`, `404` for a missing
    or foreign id, `400` for a bad id.
  - Map store failures honestly: known plain messages → the same 400/404 status and message; an
    unavailable database or any unexpected failure → `503` with a closed plain sentence (never the raw
    error). Record one audit event per call (`agent.company_alert_list`, `agent.company_alert_create`,
    `agent.company_alert_update`, `agent.company_alert_delete`) with outcome `success` / `denied` /
    `failure` and detail naming only the alert id (never an email, user id or person data).
  - Do not re-implement validation, the cap, duplicate handling, ownership or notification: call the
    existing `server/db.ts` functions with `grant.userId` through new optional deps on
    `SeekerAgentRouteDeps`, answering 503 when the dep is unwired (same pattern as `jobAlerts`).
- **`server/seekerAgentDeps.ts`**: add an optional `companyAlerts?: { list; create; setPaused; remove }`
  dep wired in `createSeekerAgentSourceDeps()` to `listSeekerAlerts`, `createSeekerAlert`,
  `setSeekerAlertPaused` and `deleteSeekerAlert`, and add the dep name to its return `Pick`.
  `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes`.
- **`shared/seekerAgents.ts`**: add the typed error line `AGENT_ERROR.companyAlertsScope = "This agent
  cannot manage company alerts"`; add the strict response schemas for the agent view if they belong here
  (whitelisted alert fields only), reusing `shared/alerts.ts` unchanged.
- **`server/seekerAgentCompanyAlerts.test.ts`** (red first): the agent switch off answers 404 before
  identity or store work; an unknown key answers 401; a valid grant lists only its own alerts with the
  whitelisted fields (no `userId`); a grant without `draft` is refused `403` with
  `AGENT_ERROR.companyAlertsScope` for create/patch/delete and never touches the store, while list still
  works for any live grant; create answers 201 and calls the store once with the grant owner's id;
  invalid domain, duplicate and cap answer 400 with the store's plain message; pause/resume and delete
  call the store with the grant owner's id and alert id; a foreign or missing id answers 404; a bad id or
  body answers 400; an unavailable store answers 503 with a closed sentence; revoked, expired and paused
  grants and per-grant caps are refused exactly as the other agent routes refuse them; each call records
  one audit event naming only the alert id; the person's own routes and the MCP tool are unchanged.
- **`client/public/llms.txt`**: add `/company-alerts` and `/company-alerts/<id>` to the grant REST
  surface sentence (any live grant may list the grant owner's own watched-company alerts; adding,
  pausing/resuming and removing need the `draft` scope; same domain validation, plan cap and ownership
  as the person's own `/api/seeker-alerts` routes; the first verified referrer who joins a watched
  company notifies each unpaused watcher once).
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and rules so the document cannot drift back.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No MCP tool change (MCP stays read plus `propose_ask`), no schema,
migration, new scope, switch, environment key, dependency, price, money, refund, login, identity,
privacy or legal-text change. The person's own routes, the cap, the unique index, the notification sweep
and the `SavedAlerts` UI stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same watched-company alert actions the person can on `/alerts` → Saved alerts,
  and the person sees the watch in the same list.
- **Truth:** the response is the store's own alert fields (whitelisted) and the store's own plain
  refusal messages; a repeated add never creates a second watch; an alert notified once is never
  re-notified.
- **Money and privacy:** no credit, request, payment or timer changes; only the grant owner's own alerts
  are ever listed or changed; no user id, email or other person data appears in a response or audit
  detail; the company domain is the public value the person typed.
- **Failure stays honest:** missing scope, foreign alert, malformed body, invalid domain, duplicate,
  cap, switch off, revoke/expiry/pause, unavailable store each answer a typed error with the next step.

## Acceptance

- Red-first `server/seekerAgentCompanyAlerts.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`,
  `agentPaymentGrants`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, live `GET /api/agent/v1/company-alerts` with a
  valid-shaped unknown key answers 401 (route exists, key checked) instead of 404 and `/llms.txt` names
  the routes; a signed-in sandbox journey with a grant adds, lists, pauses, resumes and removes a
  watched-company alert on the real server/MySQL path (e2e or route test, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (API `475304e09`): `GET https://skipwait.me/api/agent/v1/requests` (401),
  `GET/POST/PATCH/DELETE /api/seeker-alerts` with a well-formed `swa_` bearer (401 each, session-only
  messages), `GET /api/agent/v1/seeker-alerts`, `/api/agent/v1/company-alerts`, `/api/agent/v1/alerts`
  (404 each), `GET https://skipwait.me/llms.txt`.
- `shared/alerts.ts:9,11-17,19-29`; `server/privateReferralRoutes.ts:969,977,1272-1320`;
  `server/db.ts:748-810`; `drizzle/schema.ts:905-912`; `server/companyDirectory.ts:237-240`;
  `client/src/pages/goal/alerts/GoalAlerts.tsx:153-160`;
  `client/src/components/alerts/SavedAlerts.tsx:40`;
  `client/src/components/alerts/seekerAlertsApi.ts:62,67,72,78`;
  `server/seekerAgentRoutes.ts:1210-1338`; `server/seekerAgentDeps.ts:215,299`;
  `server/mcpServer.ts:47,110-113`; `server/_core/index.ts:552`; `wrangler.jsonc:87-89`;
  `client/public/llms.txt:67`; D-443, D-439, D-455, D-640, D-085.

## Status

- AGENT-ACT-company-alerts: done — 2f0615a10 — Claude Sonnet 4.5 · b607 — 2026-12-21 — branch agent/queue/agent-act-company-alerts. Built: `server/seekerAgentRoutes.ts` adds `GET/POST /api/agent/v1/company-alerts` and `PATCH/DELETE /api/agent/v1/company-alerts/:alertId` behind `deps.enabled()`, `agentGuard` and a 60/min route limiter: any live grant lists the grant owner's own watched-company alerts whitelisted to `{ id, companyDomain, paused, notifiedAt, createdAt }` (never `userId`); adding, pausing/resuming and removing need the existing `draft` scope (`403 AGENT_ERROR.companyAlertsScope`), a strict `{ companyDomain }` or `{ paused }` body (`400 "Check the company domain and try again."` / `"Choose pause or resume for this alert."`), a positive safe-integer alert id (`400 "Invalid alert"`), keep the store's own plain 400 message for an invalid domain, a duplicate watch and the plan cap, answer 404 for a missing or foreign alert and 503 with a closed sentence when the store is unwired or unavailable, and record one audit event per call (`agent.company_alert_list/create/update/delete`) naming only the alert id; `server/seekerAgentDeps.ts` wires `listSeekerAlerts`, `createSeekerAlert`, `setSeekerAlertPaused` and `deleteSeekerAlert`; `shared/seekerAgents.ts` adds `companyAlertsScope` and the strict input/response schemas; `client/public/llms.txt` lists `/company-alerts` and `/company-alerts/<id>` and the acting sentence names watched-company alerts; `scripts/llmsTxt.test.ts` pins them.
- Evidence: red-first `server/seekerAgentCompanyAlerts.test.ts` (15 of 16 failed before the routes; 16/16 pass after); affected suites (`seekerAgentCompanyAlerts`, `seekerAgentRequests`, `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`, `agentPaymentGrants`, `llmsTxt.test.ts`) 7 files / 260 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with `origin/main`; required CI green on the PR. Live readback (`GET /api/agent/v1/company-alerts` unknown key answers 401, `/llms.txt` names the routes) is owed after deploy.
