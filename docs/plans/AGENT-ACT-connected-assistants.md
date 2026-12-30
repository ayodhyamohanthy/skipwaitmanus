# AGENT-ACT-connected-assistants: an agent acting for a signed-in person cannot list or disconnect the person's connected assistants, list or revoke the person's personal API tokens, or read the person's assistant activity (D-443)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2311.md) · `agent/queue/agent-act-connected-assistants` · `syncedTo: D-2311` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in person opens `/assistants` (linked from Settings → Privacy → "Manage assistants" and from `/developers`) and sees the assistants connected to their account, the personal API tokens they created, and what their assistants did. They can disconnect an assistant and revoke a token. An assistant acting for that person under their own grant can do none of it: the `/api/assistants/*` routes are session-only and the grant API has no assistants route (D-443).

## Evidence (28 Dec 2026, main `a277c5d98`; code read; live probes)

- **The live surface.** `client/src/App.tsx:282` mounts `/assistants` (`GoalAssistants`), `:289` `/approve` (`GoalApprove`) and `:292` `/connect-assistant` (`GoalConnectAssistant`). `client/src/pages/goal/settings/PrivacySection.tsx:61` links "Manage assistants" to `/assistants`; `client/src/pages/goal/developers/GoalDevelopers.tsx:22` sends personal-token users to `/assistants`. Live `GET https://skipwait.me/assistants` answers `200` (28 Dec 2026).
- **What the person can do on `/assistants`.** `client/src/pages/goal/assistants/GoalAssistants.tsx:47-50` loads `/api/assistants/access`, `/api/assistants/connections`, `/api/assistants/tokens` and `/api/assistants/activity`; `:78` disconnects a connection (`DELETE /api/assistants/connections/:id`); `:93` creates a personal API token (`POST /api/assistants/tokens` with `{ name }`); `:111` revokes a token (`DELETE /api/assistants/tokens/:id`). `client/src/pages/goal/assistants/ConnectionPanels.tsx` renders the three tabs (Assistants, API tokens, Activity).
- **The person routes are session-only.** `server/assistantRoutes.ts` registers 12 `/api/assistants/*` routes (`:101` access, `:111`/`:120`/`:133` connections, `:148`/`:157`/`:170` tokens, `:185`/`:198`/`:215`/`:229` approvals, `:273` activity), each resolving the browser session through `deps.resolveIdentity(req)` and answering `401` without one; `server/_core/index.ts:599` registers them with `{ resolveIdentity, recordActivity }`. The store functions already exist in `server/db.ts` (`getAssistantAccess :866`, `listAssistantConnections :875`, `connectAssistant :881`, `disconnectAssistant :896`, `listAssistantTokens :904`, `createAssistantToken :910`, `revokeAssistantToken :942`, `listAssistantActivity :1101`).
- **The grant surface has no assistants route.** `server/seekerAgentRoutes.ts` registers 144 `/api/agent/v1/*` routes and none is an assistants route (`grep -c '"/api/agent/v1/'` 144; no `assistants` path). `shared/seekerAgents.ts` has no assistant connection/token/activity schema; `client/public/llms.txt` names no `/api/agent/v1/assistants/*` route (its three "assistant" mentions are the acting sentence, the OAuth/MCP paragraph and the word in prose).
- **Live probes, 28 Dec 2026, `https://skipwait.me`, with a well-formed unknown `swa_…` grant key (64 hex) as the Bearer token and `Origin: https://skipwait.me` on the writes:**

| Call | Answer |
|---|---|
| `GET /api/assistants/access` | `401 {"error":"Sign in to manage assistants"}` |
| `GET /api/assistants/connections` | `401 {"error":"Sign in to see your assistants"}` |
| `POST /api/assistants/connections` | `401 {"error":"Sign in to connect an assistant"}` |
| `DELETE /api/assistants/connections/1` | `401 {"error":"Sign in to disconnect assistants"}` |
| `GET /api/assistants/tokens` | `401 {"error":"Sign in to see your tokens"}` |
| `POST /api/assistants/tokens` | `401 {"error":"Sign in to create a token"}` |
| `DELETE /api/assistants/tokens/1` | `401 {"error":"Sign in to revoke tokens"}` |
| `GET /api/assistants/activity` | `401 {"error":"Sign in to see assistant activity"}` |
| `GET /api/agent/v1/assistants/connections` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/assistants/tokens` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/assistants/activity` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control) | `401 {"error":"This agent key is not valid"}` |

- **Agent access is live for every account.** `wrangler.jsonc:131-132` sets `"SKIPPIE_AGENT_ENABLED": "true"` and `"SKIPPIE_AGENT_USER_IDS": "all"`; `server/agentPortalAccess.ts:32` `agentPortalAllowed` opens the gate for every account, so `getAssistantAccess` (`server/db.ts:866`) answers `hasAccess: true` for a signed-in person.
- **Nothing covers it.** Board rows under `docs/plans/rows/` on main `a277c5d98` and the open pull requests checked 28 Dec 2026 name no agent assistants route; `AGENT-ACT-developer-apps` (D-929, done) covers the developer console apps (`/api/developer-apps`, `/api/agent/v1/developer-apps`), not the person's connected assistants, personal API tokens or assistant activity; open PR #6413 (`AGENT-ACT-push-subscription-off`) and #6415 (`AGENT-ACT-talent-consent`) cover other surfaces.

## What to build (`owns`)

- **`server/assistantRoutes.ts`** — factor the person's connected-assistants read, disconnect, token list, token revoke and activity read behind helpers the new agent routes call (same `listAssistantConnections`, `disconnectAssistant`, `listAssistantTokens`, `revokeAssistantToken`, `listAssistantActivity` store functions, same owner-scoped 404 sentences, same response shapes). Keep the person's routes, status codes, copy and the session-only identity check unchanged.
- **`shared/seekerAgents.ts`** — strict response and error contracts for the agent routes: `agentAssistantConnectionsResponseSchema` (`{ connections: [{ id, provider, appName, scopes, status, lastUsedAt, connectedAt }] }` — the same fields the page shows), `agentAssistantTokensResponseSchema` (`{ tokens: [{ id, name, prefix, lastUsedAt, createdAt }] }` — never the plaintext token), `agentAssistantActivityResponseSchema` (`{ activity: [{ action, outcome, resourceType, metadata, createdAt }] }` — the same whitelist the person's route returns), plus `AGENT_ERROR.assistantConnectionNotFound`, `assistantTokenNotFound`, `assistantScope`, `assistantsUnavailable` sentences. No new scope name; the revoke routes need the existing `send` scope.
- **`server/seekerAgentDeps.ts`** — add deps wired to the same assistant store functions (`listConnections`, `disconnect`, `listTokens`, `revokeToken`, `listActivity`) the person routes use.
- **`server/seekerAgentRoutes.ts`** — add, behind `deps.enabled()` (404 off), `agentGuard` and a route-level limiter:
  - `GET /api/agent/v1/assistants/connections` — the grant owner's own connected assistants (any live grant);
  - `DELETE /api/agent/v1/assistants/connections/:connectionId` — disconnect one of the grant owner's own connections (needs `send`; owner-scoped 404);
  - `GET /api/agent/v1/assistants/tokens` — the grant owner's own personal API tokens (any live grant; id, name, prefix, lastUsedAt, createdAt only, never the plaintext);
  - `DELETE /api/agent/v1/assistants/tokens/:tokenId` — revoke one of the grant owner's own tokens (needs `send`; owner-scoped 404);
  - `GET /api/agent/v1/assistants/activity` — the grant owner's own assistant activity (any live grant; the same whitelist the person's route returns);
  - record one audit event per call (`agent.assistant_connections_read`, `agent.assistant_disconnected`, `agent.assistant_tokens_read`, `agent.assistant_token_revoked`, `agent.assistant_activity_read` with outcome, never a token prefix, plaintext, provider secret or another account's row).
- **`server/seekerAgentConnectedAssistants.test.ts`** (new, red first): the owner's own connections/tokens/activity read back with the person route's fields and never the plaintext token; disconnect and revoke are owner-scoped (another account's id → 404) and idempotent on the store's own rules; read-only grant → 403 `assistantScope` on the two writes; switch off → 404; revoked/expired/paused/over-cap grants refused as sibling routes refuse them; audit events name the operation and grant, never a token prefix or plaintext; the person's `/api/assistants/*` routes and session-only check stay unchanged.
- **`client/public/llms.txt`** — name that an assistant can list and disconnect the grant owner's connected assistants, list and revoke their personal API tokens, and read their assistant activity; **`scripts/llmsTxt.test.ts`** — pin the new route line and rules.
- **This packet** and its row file **`docs/plans/rows/2210-AGENT-ACT-connected-assistants.json`** — row state only.

**Not in scope (person-only by design):** connecting an assistant (`POST /api/assistants/connections` is the OAuth consent step on `/connect-assistant`), creating a personal API token (`POST /api/assistants/tokens` mints an unrestricted legacy `sw_` bearer that resolves to its owner with no grant scope — an agent minting one would bypass its own grant limits), and the approvals queue (`/approve`: the person's own decision on what an assistant may send or spend, D-178). Also not in scope: the developer apps (`/api/developer-apps`, already covered by `AGENT-ACT-developer-apps`), the seeker agent grants (`/api/seeker/agents`), the person's routes, the store, any new scope, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any signed-in person and their agent, desktop and phone:** the agent reads the same connections, tokens and activity the person sees on `/assistants` and can disconnect an assistant or revoke a token the person could; an agent never sees another account's rows or a plaintext token.
- **Empty, error, offline:** no connections/tokens/activity reads as an honest empty list; another person's id → 404; switch off → 404; grant refused → 401/403 as sibling routes answer; store failure → 503 typed sentence.
- **Truth (D-153):** the responses carry the store's own fields; nothing claims an assistant was connected or a token created; the plaintext token never appears in a response, audit detail or log.
- **Privacy (D-019(e)):** the activity whitelist stays the person route's own whitelist; no token hash, plaintext, provider secret or another account's row enters an agent response or audit detail.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentConnectedAssistants.test.ts` fails before the change and passes after; the focused suites (`server/assistantRoutes.test.ts`, `scripts/llmsTxt.test.ts`, the seeker-agent route tests) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/assistants/connections` answers the person's same connections; `DELETE .../connections/<id>` disconnects like the person route; `GET .../tokens` lists the person's tokens without the plaintext; `DELETE .../tokens/<id>` revokes like the person route; `GET .../activity` returns the same activity; with an unknown `swa_` key the routes answer `401 This agent key is not valid`; with no auth `401`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-178, D-141, D-929, D-153, D-437, D-434, D-200, D-085, D-515.
- Code on main `a277c5d98`: `server/assistantRoutes.ts:101-273`; `server/db.ts:866,875,881,896,904,910,942,1101`; `server/_core/index.ts:599`; `server/seekerAgentRoutes.ts` (144 `/api/agent/v1/*` routes, none for assistants); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`; `client/src/App.tsx:282,289,292`; `client/src/pages/goal/assistants/GoalAssistants.tsx:47-50,78,93,111`; `client/src/pages/goal/assistants/ConnectionPanels.tsx`; `client/src/pages/goal/settings/PrivacySection.tsx:61`; `client/src/pages/goal/developers/GoalDevelopers.tsx:22`; `wrangler.jsonc:131-132`; `server/agentPortalAccess.ts:32`; `client/public/llms.txt`.
- Live probes 28 Dec 2026 (`https://skipwait.me`).

## Status

- AGENT-ACT-connected-assistants: in progress — DeepSeek V4.1 Flash 1214 · 1a0a — 2026-12-28 — branch agent/queue/agent-act-connected-assistants
- AGENT-ACT-connected-assistants: todo — registered by CEO review (D-085, D-515 stand-in, agent readiness focus: a person's action with no agent path — D-443), 28 Dec 2026, main `a277c5d98`.
