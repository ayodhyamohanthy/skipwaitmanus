# AGENT-ACT-privacy-requests: an agent acting for a signed-in person cannot read the person's privacy requests (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-privacy-requests` / Tier 2 |
| Lane / branch | `agent-act-privacy-requests` / `agent/queue/agent-act-privacy-requests` |
| Packet | `docs/plans/AGENT-ACT-privacy-requests.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `b3886d1d3`, through D-1142; D-1077 and D-1087 register the same read-only scope |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
released Settings → Delete account panel (`DeleteAccountPanel`,
`client/src/pages/goal/settings/accountPanels.tsx:44-86`) reads the person's own privacy requests
through `GET /api/privacy/requests` (`client/src/components/settings/settingsApi.ts:120-122`,
schema at `:44-52`) and renders up to three rows "Deletion request · <status> · <resolution>"
(`:81-83`), so the person can see whether their account-deletion request is requested, in review,
completed or declined.

The person route (`server/privateReferralRoutes.ts:898-900`) is session-only: `resolveIdentity`
answers `401 {"error":"Sign in to view privacy requests"}`, then it calls
`deps.listMyPrivacyRequests?.(identity.account.id) ?? []` and answers `200` no-store with
`{ requests }`; a read failure answers `500 {"error":"We could not load your privacy requests"}`.
The store (`server/db.ts:1743-1746`, `listMyPrivacyRequests(userId)`) selects
`{ id, kind, status, resolution, createdAt, updatedAt }` from `privacyRequests`
(`drizzle/schema.ts:2407-2420`: `kind` enum `["erasure"]`, `status` enum
`["requested","in_review","completed","declined"]`, `resolution` varchar(500)) for that user,
newest first. D-774 keeps account deletion person-only ("Account deletion is destructive and stays
person-only, like safety reports"); this row is the read-only list beside it.

Live evidence, 22 Dec 2026, with a well-formed unusable `swa_…` grant Bearer (the API's unknown-key
control `GET /api/agent/v1/requests` answers `401 {"error":"This agent key is not valid"}`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/privacy/requests` (grant Bearer) | `401 {"error":"Sign in to view privacy requests"}` (session-only route ignores the grant bearer) |
| `GET https://skipwait.me/api/agent/v1/privacy-requests` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/privacy/requests` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/requests` (control) | `401 {"error":"This agent key is not valid"}` |

At registration (main `ed1751935`), an assistant could check a data export but could not answer
“Did my account deletion request go through?” The person had to open Settings to check. This read
uses the same list without giving the assistant permission to request deletion.

## What to build (`owns`)

- **`shared/seekerAgents.ts`**: add `agentPrivacyRequestSchema` (strict: `id` positive int, `kind`
  `z.literal("erasure")`, `status` `z.enum(["requested","in_review","completed","declined"])`,
  `resolution` `z.string().max(500).nullable()`, `createdAt` and `updatedAt` ISO datetime strings)
  and `agentPrivacyRequestsResponseSchema = z.strictObject({ requests: z.array(agentPrivacyRequestSchema) })`
  with its inferred `AgentPrivacyRequestsResponse` beside the credits schemas (`:657-677`); add
  `AGENT_ERROR.privacyRequestsUnavailable` (e.g. `"Your privacy requests are unavailable right now.
  Try again in a moment."`) beside the other store-unavailable sentences.
- **`server/seekerAgentRoutes.ts`**: add `GET /api/agent/v1/privacy-requests` beside the data-export
  routes (`:3193-3265`), behind `deps.enabled()` (404 `{ error: "Not found" }` when the agent switch
  is off), `agentGuard(req, res, "agent.privacy_requests_read")` and a route-level `rateLimit`
  limiter (60/min, `paymentLimit` 429 handler):
  - **any live grant** (read-only own list, like the credits and data-export reads);
  - call `deps.privacyRequests.list(grant.userId)`; missing dep or store failure → `503 { error:
    AGENT_ERROR.privacyRequestsUnavailable }`; success → `200` no-store with
    `agentPrivacyRequestsResponseSchema.parse({ requests })` (the same rows the person's route
    returns, dates as ISO strings; never another account's request, requester name, email or
    reviewer id);
  - record an agent event (`action: "agent.privacy_requests_read"`, success/failure) with outcome
    only — never a request id, kind, status or resolution;
  - add the `privacyRequests` dep (`{ list: (userId: number) => Promise<...> }`) to
    `SeekerAgentRouteDeps` beside `dataExport`, documented as the same store the person route uses.
- **`server/seekerAgentDeps.ts`**: import `listMyPrivacyRequests` from `./db` (`:5-12` import list)
  and wire `privacyRequests: { list: (userId: number) => listMyPrivacyRequests(userId) }` in
  `createSeekerAgentSourceDeps()` (list at `:255`); never a second query or a second status rule.
- **`server/seekerAgentPrivacyRequests.test.ts`** (new, red first; scaffold from
  `server/seekerAgentCredits.test.ts`): agent switch off → 404; missing/invalid/revoked key → 401;
  lookup-only, draft-only and send grants each read the same own list; response is `{ requests }`
  parsed by the strict shared schema with only `id`, `kind`, `status`, `resolution`, `createdAt`,
  `updatedAt`; store failure and missing dep → 503 `AGENT_ERROR.privacyRequestsUnavailable`; the
  store is always called with `grant.userId` (never another account); audit event carries no
  request id, status or resolution; rate limit 429; no-store header; no POST route exists (account
  deletion stays person-only, D-774).
- **`client/public/llms.txt`**: add reading the grant owner's own privacy requests to the acting
  sentence (`:51`) and list `/privacy-requests` in the `/api/agent/v1/*` path list and rules
  (`:66`) with its exact rules: any live grant, returns `{ requests }` with id, kind, status,
  resolution and timestamps, read-only — requesting account deletion stays in the person's own
  signed-in session (D-774), 404 when the agent switch is off.
- **`scripts/llmsTxt.test.ts`**: add a pin test beside the credits route pins for the new path, its
  rules and the truthful acting line.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1368-AGENT-ACT-privacy-requests.json`** and
  **`docs/plans/assignments.json`**: row state only.

No schema, migration, route for the person UI, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. The person's `/api/privacy/requests`
and `/api/privacy/requests/erasure` routes, `listMyPrivacyRequests`, the `privacyRequests` table and
the Settings panel stay unchanged.

## 10/10 precheck (D-437)

- **Any person acting through an assistant:** with any live grant the assistant reads the same
  privacy-requests list the Settings panel shows; without a live grant, 401; with the agent switch
  off, 404; a store error returns a typed 503 with a next step.
- **Privacy and truth:** only the grant owner's own rows leave the route, in the same strict schema;
  no requester name, email, reviewer id or admin field is exposed; the audit event carries no
  request id, status or resolution; `Cache-Control: private, no-store`; account deletion stays
  person-only (D-774).
- **Person route unchanged:** `/api/privacy/requests`, `/api/privacy/requests/erasure`,
  `listMyPrivacyRequests`, the table and the Settings panel behave exactly as today; no public
  response gains a field.
- **Failure stays honest:** agent switch off → 404; missing dep or store failure → 503 typed
  sentence; no silent drop and no invented request.

## Out of scope

Requesting account deletion (`POST /api/privacy/requests/erasure`, person-only per D-774), the
person UI, the data-export routes (`AGENT-ACT-data-export`), any admin privacy route, any MCP tool,
any new scope, any schema/migration, any switch or environment key, and any change to the person
routes or contracts.

## Status

- AGENT-ACT-privacy-requests: done — 231642035 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · c13c against main `997235691` and live web `435bda8e` / API `4e6217ac6` (`build-info.json` `targetSha`; `GET /api/health` `commitSha`) — [PR #4578](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4578) (head `b5eae5cee`, merged 2026-12-23T11:03:53Z) is merged as `231642035`, an ancestor of main and both live shas; required CI on the exact head is green (typecheck, unit shards 1-3, production build, e2e shards 1-4, release captures, unit + component + route tests, e2e journeys, CodeQL). Passed live 2026-12-24 12:35–12:52 UTC with a well-formed unusable `swa_` grant Bearer: `GET /api/agent/v1/privacy-requests` → `401 {"error":"This agent key is not valid"}` with `Cache-Control: private, no-store` (was `404 {"error":"Not found"}` on 22 Dec), same as control `GET /api/agent/v1/requests`; `POST /api/agent/v1/privacy-requests` → `404 {"error":"Not found"}` (read-only; account deletion stays person-only, D-774); `GET /api/privacy/requests` → `401 {"error":"Sign in to view privacy requests"}` and `POST /api/privacy/requests/erasure` → `401 {"error":"Sign in to request account deletion"}` (person routes unchanged); live `https://skipwait.me/llms.txt` lists `/privacy-requests` in the `/api/agent/v1/*` path list and states the exact rule (`{ requests: [{ id, kind, status, resolution, createdAt, updatedAt }] }`, newest first, any live grant, read-only, same rows as the person route, never another account's request, requester name, email or reviewer id; account deletion stays in the signed-in session; 404 when the agent switch is off). Focused tests on main `997235691`: `server/seekerAgentPrivacyRequests.test.ts` 12/12, `scripts/llmsTxt.test.ts` 64/64. Not exercised live: a 200 payload with a valid grant and the switch-off 404 (no valid grant or switch control held); both are pinned by the route tests.

## Prior evidence (earlier revisions only)

- 2026-12-22, `7759d879b`: the original build recorded 7/7 privacy-request tests, 52/52 llms.txt tests, typecheck and build passing locally.
- 2026-12-23, `11dd2cd22` with main `e35fd5720`: the previous integration recorded `server/seekerAgentPrivacyRequests.test.ts` 8/8 (distinct grant and browser owners, including an empty list), `scripts/llmsTxt.test.ts` 59/59, typecheck and build passing locally. These results do not cover the current merge.
