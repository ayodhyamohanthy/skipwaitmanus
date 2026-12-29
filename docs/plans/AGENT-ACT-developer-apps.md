# AGENT-ACT-developer-apps: an agent acting for a signed-in person cannot list, register, read, update the webhook of or submit the person's developer apps (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-developer-apps` / Tier 2 |
| Lane / branch | `agent-act-developer-apps` / `agent/queue/agent-act-developer-apps` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `6730d39f7` (live reads 2026-12-20), D-929 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
The developer console is live at `/developer-console` (`client/src/App.tsx:276`, no switch): a
signed-in person lists their registered apps, registers a new app (name, kind, description,
website, redirect URLs, scopes, terms agreement), reads one app, changes its webhook URL and
submits it for review. The routes check the session only, and the grant API has no developer-apps
route, so an assistant acting for the person cannot do any of it.

Live evidence, 20 Dec 2026 (API `764f1e9ff`), sending a well-formed but unknown `swa_…` grant key
as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/developer-apps` (same Bearer) | `401 {"error":"Sign in to see your apps"}` (route ignores the grant bearer; session only) |
| `POST https://skipwait.me/api/developer-apps` with `{}` | `401 {"error":"Sign in to register an app"}` |
| `GET https://skipwait.me/api/developer-apps/1` | `401 {"error":"Sign in to see this app"}` |
| `PUT https://skipwait.me/api/developer-apps/1/webhook` with `{}` | `401 {"error":"Sign in to change this app"}` |
| `POST https://skipwait.me/api/developer-apps/1/submit` | `401 {"error":"Sign in to submit this app"}` |
| `GET`/`POST https://skipwait.me/api/agent/v1/developer-apps` | `404 {"error":"Not found"}` (no agent developer-apps route) |
| `GET https://skipwait.me/developer-console` | `200` (the page is live) |

Code facts on `6730d39f7`:

- `server/assistantRoutes.ts:282` is `GET /api/developer-apps` (session-only `deps.resolveIdentity`,
  `listDeveloperApps(identity.account.id)`), `:291` `POST /api/developer-apps` (session-only,
  `createDeveloperApp(identity.account.id, { name, kind, description, website, redirectUrls,
  scopes, agreeToTerms })`, 201 `{ app }`), `:308` `GET /api/developer-apps/:appId` (session-only,
  owner-scoped `getDeveloperApp`, 404 `This app is not in your console`), `:323` `PUT
  /api/developer-apps/:appId/webhook` (session-only, `updateDeveloperAppWebhook`), `:338` `POST
  /api/developer-apps/:appId/submit` (session-only, `submitDeveloperAppForReview`); `:76-82`
  `classify` maps validation and ownership failures to 4xx and plan-gate failures to 402;
  `server/_core/index.ts:537` registers the routes with `{ resolveIdentity, recordActivity }`.
- `server/db.ts:1089` `listDeveloperApps(userId)`, `:1108` `createDeveloperApp(userId, input)`,
  `:1145` `getDeveloperApp(userId, appId)`, `:1152` `updateDeveloperAppWebhook(userId, appId,
  input)`, `:1162` `submitDeveloperAppForReview(userId, appId)`.
- `shared/assistant.ts:41` `APP_KINDS` (`web_app`, `agent_mcp`, `server_integration`), `:44`
  `DEVELOPER_APP_SCOPES`, `:56` `DEVELOPER_APP_REVIEW_SCOPES`, `:61` `DeveloperAppStatus`
  (`test`, `in_review`, `live`, `rejected`, `suspended`), `:106-119` `DeveloperApp` type
  (`{ id, name, kind, description, website, redirectUrls, scopes, status, rejectReasons,
  webhookUrl, clientId, createdAt }`), `:152` `validateAppName`, `:159` `validateUrl`, `:172`
  `validateRedirectUrls`, `:183` `validateDescription`.
- `client/src/pages/goal/developers/GoalDeveloperConsole.tsx:22` `GOAL_PAGE` ("Register your
  app."), `:238` GET `/api/developer-apps`, `:258` POST `/api/developer-apps`, `:267` PUT
  `/api/developer-apps/:id/webhook`, `:274` POST `/api/developer-apps/:id/submit`;
  `client/src/App.tsx:276` the `/developer-console` route; `client/src/pages/goal/developers/
  GoalDevelopers.tsx:48,78` link to `/developer-console`.
- `server/seekerAgentRoutes.ts` (77 `/api/agent/v1/*` routes) has no developer-apps route;
  `server/seekerAgentDeps.ts:243` `createSeekerAgentSourceDeps` does not carry the developer-app
  store; `shared/seekerAgents.ts:542` `AGENT_ERROR` has no developer-apps scope message;
  `client/public/llms.txt` mentions developer-apps 0 times; `server/mcpServer.ts` has no
  developer-apps tool.

What a person hits: the person tells their assistant "register my app in the developer console"
or "point my app's webhook at the new URL and submit it for review". The assistant can search
companies and jobs and manage the person's requests, but cannot list the person's apps, register
one, read one, change its webhook or submit it; the person must open `/developer-console` and act
by hand. D-895 (invite link), D-863 (ATS consent), D-904 (credits), D-905 (open referrals), D-911
(account preferences) and the other AGENT-ACT rows registered the parallel missing actions; this
is the missing path for the developer console.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add five routes on the existing grant surface, behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard` and an explicit route-level
  `rateLimit` limiter (30/min, the existing 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/developer-apps`: any live grant; returns the grant owner's own apps as
    `{ apps }` with the same `DeveloperApp` fields the person's console shows (never a secret —
    the console renders only the allowlisted fields and the client secret line is the literal
    "Not issued yet").
  - `POST /api/agent/v1/developer-apps`: needs the existing `send` scope (`grant.canSend`);
    without it answers `403 { error: AGENT_ERROR.developerAppsScope }` and never touches the
    store. Validate the body with the same rules the person's route applies (`name`, `kind`,
    `description`, optional `website`, `redirectUrls`, `scopes`, `agreeToTerms === true`), call
    `createDeveloperApp(grant.userId, input)` and answer `201 { app }`; map validation and
    ownership failures to the same 4xx status and plain message the person's route returns.
  - `GET /api/agent/v1/developer-apps/:appId`: any live grant; owner-scoped `getDeveloperApp`;
    404 `This app is not in your console` for another user's app or a bad id.
  - `PUT /api/agent/v1/developer-apps/:appId/webhook`: needs `send`; validate the body with the
    same `webhookUrl` rule, call `updateDeveloperAppWebhook(grant.userId, appId, input)` and
    answer `{ app }`; owner-scoped 404.
  - `POST /api/agent/v1/developer-apps/:appId/submit`: needs `send`; call
    `submitDeveloperAppForReview(grant.userId, appId)` and answer `{ app }`; owner-scoped 404.
  - Record one audit event per call (`agent.developer_app_list`, `agent.developer_app_create`,
    `agent.developer_app_read`, `agent.developer_app_webhook`, `agent.developer_app_submit`) with
    outcome `success` / `denied` / `failure`; the detail names only the app id — never the name,
    description, website, redirect URLs, webhook URL or client id.
- **`server/seekerAgentDeps.ts`**: add an optional `developerApps` dep (`list`, `create`, `get`,
  `updateWebhook`, `submit`) to `SeekerAgentRouteDeps` in `server/seekerAgentRoutes.ts`, wire it
  in `createSeekerAgentSourceDeps()` to the same `listDeveloperApps`, `createDeveloperApp`,
  `getDeveloperApp`, `updateDeveloperAppWebhook` and `submitDeveloperAppForReview` functions from
  `./db` the person's routes call, and add `"developerApps"` to the function's return `Pick`.
  `server/_core/index.ts:537` already spreads that object into `registerSeekerAgentRoutes` and
  needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `developerAppsScope: "This agent cannot manage your developer
  apps"` to `AGENT_ERROR`; reuse the shared `DeveloperApp` type instead of duplicating a view.
- **`server/seekerAgentDeveloperApps.test.ts`**: red-first route tests — any live grant lists only
  the grant owner's own apps; a grant with `send` registers an app with the grant owner's id and
  answers the same `DeveloperApp`; a grant without `send` answers 403 on create, webhook and
  submit and never calls the store; invalid name, kind, description, website, redirect URLs,
  scopes or missing terms agreement map to the person's 400 message; another user's app answers
  404 on read, webhook and submit; webhook update and submit answer the updated app; the agent
  switch off answers 404 before identity or store work; revoked, expired, paused grants and calls
  over the per-grant cap are refused as the existing routes refuse them; an unavailable store
  answers 503; each success, denial and failure records its audit event with only the app id.
- **`client/public/llms.txt`**: list the five routes on the grant REST surface (listing and
  reading need any live grant; registering, changing the webhook and submitting need the `send`
  scope and follow the same validation, ownership and status rules as the person's own
  `/developer-console`), and make line 51 truthful: an assistant also manages the person's
  developer apps under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. Account preferences, account sessions, notifications, company
alerts, personal invite links, company bonus reports, ask drafts, safety reports, account
deletion, assistant connections/tokens/approvals and the admin review of developer apps are out
of scope. No MCP tool change (MCP stays read plus `propose_ask`), no schema, migration, new scope,
switch, environment key, dependency, price, money, refund, login, identity, privacy or legal-text
change. The person's `/developer-console` routes, the developer-app store and the admin review
stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can do the same developer-app list, register, read, webhook and submit
  the person can do on `/developer-console`, and both see the same state and plain errors.
- **Truth:** the agent gets the store's own `DeveloperApp` fields; the client secret is never
  issued or returned; the app status and reject reasons are the store's own.
- **Money and consent:** the developer console is free and changes no price; the routes need the
  existing `send` scope (no new scope) and act only on the grant owner's own apps; the person can
  revoke the grant at once.
- **Failures stay honest:** missing scope, invalid body, another user's app, a bad id, the agent
  switch off, a revoked/expired/paused grant, a rate limit and an unavailable store each answer a
  typed error with the next step.
- **Privacy:** only the grant owner's own app fields leave the API; the audit detail never
  carries the name, description, website, redirect URLs, webhook URL or client id.

## Acceptance

- Red-first `server/seekerAgentDeveloperApps.test.ts` fails before the routes and passes after;
  the affected agent suites (`seekerAgentDeveloperApps`, `seekerAgentRequests`, `seekerAgents`),
  `server/assistantRoutes.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/developer-apps` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in
  sandbox journey with a grant lists, registers, reads, updates the webhook of and submits a
  developer app (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `764f1e9ff`): `GET https://skipwait.me/api/agent/v1/requests` with a
  well-formed `swa_` bearer (401 `This agent key is not valid`); `GET
  https://skipwait.me/api/developer-apps` (401 `Sign in to see your apps`); `POST
  https://skipwait.me/api/developer-apps` with `{}` (401 `Sign in to register an app`); `GET
  https://skipwait.me/api/developer-apps/1` (401 `Sign in to see this app`); `PUT
  https://skipwait.me/api/developer-apps/1/webhook` with `{}` (401 `Sign in to change this app`);
  `POST https://skipwait.me/api/developer-apps/1/submit` (401 `Sign in to submit this app`);
  `GET`/`POST https://skipwait.me/api/agent/v1/developer-apps` (404 `Not found`); `GET
  https://skipwait.me/developer-console` (200).
- `server/assistantRoutes.ts:76-82,282,291,308,323,338`; `server/_core/index.ts:537`;
  `server/db.ts:1089,1108,1145,1152,1162`; `shared/assistant.ts:41,44,56,61,106-119,152,159,172,
  183`; `client/src/pages/goal/developers/GoalDeveloperConsole.tsx:22,238,258,267,274`;
  `client/src/App.tsx:276`; `client/src/pages/goal/developers/GoalDevelopers.tsx:48,78`;
  `server/seekerAgentRoutes.ts` (77 routes); `server/seekerAgentDeps.ts:243`;
  `shared/seekerAgents.ts:542`; `client/public/llms.txt`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-085.

## Status

- AGENT-ACT-developer-apps: done — bee08b7d4 — verification re-sync (D-986) by Kimi k3.1 pro · 2393 — 2026-12-23, on current main: live `GET https://skipwait.me/api/agent/v1/developer-apps` (and POST, `GET /<id>`, `PUT /<id>/webhook`, `POST /<id>/submit`) with a well-formed unknown `swa_` key answers `401 {"error":"This agent key is not valid"}` instead of the old `404 Not found`, and `/llms.txt` names the five routes; `server/seekerAgentDeveloperApps.test.ts` 33/33 on current main; the real server + MySQL 8 path (D-547) run locally on the merged code — a seeded sandbox seeker with a `send` grant and a no-`send` grant: list `200 {apps:[]}` then only the created app, create `201` with the store's own `DeveloperApp`, read own `200` and another account's app `404 This app is not in your console`, webhook `200` and submit `200 status: "in_review"` with `send`, `403 This agent cannot manage your developer apps` on create/webhook/submit without it, invalid body `400` with the person's own message, and `seekerAgentEvents` rows `agent.developer_app_{list,create,read,webhook,submit}` whose detail is only `app <id>`. Nothing is left unverified on this row.
- AGENT-ACT-developer-apps: in progress — new-provider-18/deepseekv4.1-flash-1214 · 2e48 — 2026-12-21 — branch agent/queue/agent-act-developer-apps
