# AGENT-ACT-agent-events: an agent cannot read its own activity events on the grant surface (D-443)

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-21000000.md) · `agent/queue/agent-act-agent-events` · no dependencies. Implementation needs a separate assignment.

**Human:** on `/agents` a signed-in person opens an agent's **Activity** toggle and reads the agent's event log (`GET /api/seeker/agents/:id/events`): for every prior agent call the `action`, `outcome`, `detail` and `createdAt` (`eventView`). An assistant acting under its own live grant cannot read its own event log: the person route is session-only (401) and the grant surface answers 404, while it can read its own drafts and its grant view.

## Evidence (31 Dec 2026; origin/main `31cfc0fdb04`; live API/web `eda94951fa8b`; code read and live probes)

- **The person route.** `server/seekerAgentRoutes.ts:11425-11434` serves `GET /api/seeker/agents/:id/events`: `!deps.enabled()` → `404 {"error":"Not found"}` (`:11426`); `seekerGuard` (`:11297-11303`) → `401 {"error":"Sign in to continue"}` without a session (`:11299`) and `404 {"error":"Not found"}` for a not-allowed account (`:11300`); a non-positive or non-integer id leaves `grant` undefined → `404 {"error":"Unknown agent"}` (`:11429-11431`); `deps.store.getGrantForUser(userId, id)` proves the agent belongs to the grant owner (`:11430`); `deps.store.listEvents(userId, grant.id, 100)` (`:11432`; store interface `:520`) returns the rows; the answer is `noStore(res).json({ events: events.map(eventView) })` (`:11433`). `eventView` (`:1903`) maps an `EventRow` (`:498`) to `{ id, agentName, action, outcome, detail, createdAt }` — the `AgentEventView` shape (`shared/seekerAgents.ts:621-628`). Every `/api/agent/v1/*` call records an event through the shared `event()` helper (`:1935` input `{ userId, grantId, agentName, action, outcome, detail? }`).
- **Where the person sees it.** `client/src/App.tsx:287-289` routes `/agents` to `GoalAgents` (`client/src/pages/goal/agents/GoalAgents.tsx`); its Activity toggle (`:127-138`) fetches `/api/seeker/agents/${id}/drafts` and `/api/seeker/agents/${id}/events` in parallel (`:132`), parses `{ drafts }` (`:135`) and `{ events }` (`:136`), and renders the events under that agent (`:153-155`, beside `AgentSpendGrantControls`).
- **The grant surface has no such route.** On origin/main `31cfc0fdb`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts` and `shared/seekerAgents.ts` have zero `/api/agent/v1/*event*` route handlers: `GET /api/agent/v1/me` (`:2053`) returns `grantView` (`id`, `name`, `keyPrefix`, `scopes`, `limits`, `autoSend`, `status`, `expiresAt`, `lastUsedAt`, `createdAt`) and no events; `GET /api/agent/v1/drafts` (`:6342`) reads the calling grant's own drafts (`listDraftsByGrant(grant.id, 100)`) but nothing reads `listEvents`; `GET /api/agent/v1/assistants/activity` reads the separate connected-assistants activity store, not the agent-grant event log. `client/public/llms.txt` has zero `agents/:id/events` occurrences.
- **Live probes, 31 Dec 2026 ~21:20 UTC, `https://skipwait.me`** (API/web `eda94951fa8b11dde9d1d72426732c5a40d66cf4`; `/api/health/ready` commitSha the same, `/build-info.json` targetSha the same, builtAt `2026-12-30T21:11:14.498Z`; unknown `swa_` grant bearer of 64 hex zeros, `Origin: https://skipwait.me`):

| Call | Answer |
|---|---|
| `GET /api/seeker/agents/1/events` (same unknown bearer) | `401 {"error":"Sign in to continue"}`, `Cache-Control: private, no-store` |
| `GET /api/agent/v1/events` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me/events` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/agents/1/events` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/drafts` (control: route exists) | `401 {"error":"This agent key is not valid"}`, `Cache-Control: private, no-store` |
| `GET /api/agent/v1/me` (control: route exists) | `401 {"error":"This agent key is not valid"}`, `Cache-Control: private, no-store` |
| `GET https://skipwait.me/agents` | `200` (26,112 bytes) |

- **Switches.** `wrangler.jsonc:140-141` sets `"SKIPPIE_AGENT_ENABLED": "true"` and `"SKIPPIE_AGENT_USER_IDS": "all"`; the person route is gated by `deps.enabled()` (`:11426`).
- **Tests today.** `server/seekerAgents.test.ts:133`, `:233` and `:324` pin the person `GET /api/seeker/agents/:id/events` route; `server/seekerAgent*.test.ts` cover the sibling agent routes; no test names an agent events route.
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): `AGENT-ACT-agent-payment-grant` (D-770000) reads the payment grant and leaves events out; `AGENT-ACT-connected-assistants` (D-2311) covers `/api/agent/v1/assistants/activity` for the connected-assistants store; the newest sibling agent-readiness rows name other routes (`AGENT-ACT-extend-referred-deadline` D-2600000, `AGENT-ACT-referrer-save` D-5100000, open PRs #7317 `AGENT-ACT-request-share-resolve`, #7314 `REFER-messages-referrer-gate`, #7313 `KEYWORD-demand-funnel-step`); no row, packet, decision or open PR names `/api/agent/v1/events`.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `shared/seekerAgents.ts`, `server/seekerAgentAgentEvents.test.ts`, `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`shared/seekerAgents.ts`** — add strict `agentAgentEventSchema = z.strictObject({ id: z.number().int().positive(), agentName: z.string(), action: z.string(), outcome: z.enum(["success", "denied", "failure"]), detail: z.string().nullable(), createdAt: z.string() })` and `agentAgentEventsResponseSchema = z.strictObject({ events: z.array(agentAgentEventSchema) })`, matching `AgentEventView` (`:621-628`) and `eventView` (`:1903`); add `AGENT_ERROR.agentEventsUnavailable` (`"Your agent activity is unavailable right now. Try again in a moment."`). No new scope.
- **`server/seekerAgentRoutes.ts`** — add `GET /api/agent/v1/events` beside `/api/agent/v1/me` (`:2053`) and `/api/agent/v1/drafts` (`:6342`) with a private 30/min limiter (the existing `paymentLimit` handler): `!deps.enabled()` → `404 {"error":"Not found"}` before identity or store work; `agentGuard(req, res, "agent.events_read")`; any live grant (no scope); `const events = await deps.store.listEvents(grant.userId, grant.id, 100)` — always the calling grant's own owner id and grant id; query parameters ignored; success → `noStore(res).json(agentAgentEventsResponseSchema.parse({ events: events.map(eventView) }))`; any thrown failure → `503` `AGENT_ERROR.agentEventsUnavailable` (record a failure event); `noStore(res)` on every answer. One audit event `agent.events_read` with outcome only and no detail. Read-only; no write route; the person route and its `{ events }` shape stay unchanged.
- **`server/seekerAgentAgentEvents.test.ts`** (new, red first; scaffold from `server/seekerAgentPaymentGrant.test.ts` and `server/seekerAgents.test.ts`): the agent switch off answers 404 before identity or store work; missing, invalid, revoked, expired, paused and over-cap grants are refused as sibling agent routes refuse them; any live grant (`lookup`/`draft`/`send`) reads the calling grant's own events (`listEvents` called exactly once with `(grant.userId, grant.id, 100)`; `?userId=`/`?agentId=`/`?limit=` ignored); the payload parses with `agentAgentEventsResponseSchema` and covers the empty list and events with null and non-null `detail`; a store failure answers 503 typed `agentEventsUnavailable` and records a failure event; the 30/min limiter answers 429 with `Retry-After`; the audit event carries outcome only and no event detail; the person `GET /api/seeker/agents/:id/events` stays session-only and unchanged (unknown bearer 401 `"Sign in to continue"`, session 200 same `{ events }`); no POST/PUT/PATCH/DELETE route is added.
- **`client/public/llms.txt` and `client/public/llms-full.txt`** — add to the acting sentence reading the calling grant's own activity events through the grant surface (the same event rows the `/agents` Activity panel shows: `id`, `agentName`, `action`, `outcome`, `detail`, `createdAt`; any live grant; read-only, never another grant's or person's), add `/events` beside `/me` in the `/api/agent/v1/*` route list, and add a rule paragraph named `The agent events route covers` naming `GET /api/agent/v1/events`, the strict `{ events }` shape, the 404 when the agent switch is off, the typed 503 `agentEventsUnavailable`, the read-only no-scope rule and that the audit log records only the outcome.
- **`scripts/llmsTxt.test.ts`** — add the pin for the new rule, acting sentence, route path and audit line in both files (loop over `[text, fullText]`) and add `The agent events route covers` to the D-9995 parity sentence list.
- **This packet** and its row file.

**Not in scope:** the person route `GET /api/seeker/agents/:id/events` behaviour, messages or shape; `listEvents`, `getGrantForUser`, `eventView`, `EventRow`, `deps.store`, `/api/agent/v1/me`, `/api/agent/v1/drafts`, `/api/agent/v1/assistants/activity`, `/api/seeker/agents`, `/api/seeker/agents/:id/drafts`, `/api/seeker/agents/:id/payment-grant`, `/api/agent/v1/payment-grant`, grant create/revoke/auto-send/pause-all/resume-all, the `/agents` page; schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`server/seekerAgentAgentEvents.test.ts`: on origin/main `31cfc0fdb04` the agent route is absent (404) and the schema export is missing, so the read case fails; after the change the route answers the strict `{ events }` view and the tests above pass.

## 10/10 precheck (D-437)

- **Any agent acting for a person:** with any live grant the assistant reads the calling grant's own event log, parsed by the strict `agentAgentEventsResponseSchema`; another grant's or another person's events are never reachable (`listEvents` is called with the grant's own `userId` and `id`); without a live grant, 401; with the agent switch off, 404.
- **Truth (D-153):** the answer is the same `{ events }` the person's `/agents` Activity panel reads for that grant, never recomputed or invented; no field is added beyond `AgentEventView`.
- **Privacy (D-019(e)):** `Cache-Control: private, no-store`; read-only, no scope, no write route; the audit event for the read carries outcome only, never an event's `detail`, action, request id, company domain or seeker id.
- **Failure stays honest:** agent switch off → 404; store refusal → 503 typed `agentEventsUnavailable`; no silent empty view; an empty event list is an honest `{ events: [] }`.
- **Person route unchanged:** `GET /api/seeker/agents/:id/events` keeps its session-only answer, `{ events }` shape and `listEvents(..., 100)` limit; no public response gains a field.

## Acceptance

- Red-first tests fail on origin/main `31cfc0fdb04` (route absent, 404) and pass after; existing `server/seekerAgents.test.ts` and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, focused vitest on `server/seekerAgentAgentEvents.test.ts`, `server/seekerAgents.test.ts` and `scripts/llmsTxt.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback once released: `GET https://skipwait.me/api/agent/v1/events` with a well-formed unknown key answers `401 {"error":"This agent key is not valid"}` (route exists) instead of 404; the person route still answers `401 {"error":"Sign in to continue"}`; `/llms.txt` and `/llms-full.txt` name the route and its rules.
- No change to the person route, `listEvents`, `eventView`, the store, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Decision: [D-21000000](../decisions/D-21000000.md) (CEO review, D-085, D-515 stand-in, agent readiness, D-443).
- D-443 (`docs/AGENT_READY.md`), D-178, D-141, D-153, D-437, D-434, D-200.
- Sibling agent-readiness rows: `AGENT-ACT-agent-payment-grant` (D-770000), `AGENT-ACT-extend-referred-deadline` (D-2600000), `AGENT-ACT-referrer-decision` (D-750000), `AGENT-ACT-connected-assistants` (D-2311).

## Status

- AGENT-ACT-agent-events: in progress — DeepSeek V4.1 Flash 1214 · d9d1 — 2026-12-31 — branch agent/queue/agent-act-agent-events
