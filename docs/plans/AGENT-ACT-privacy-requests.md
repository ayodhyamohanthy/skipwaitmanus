# AGENT-ACT-privacy-requests: an agent acting for a signed-in person cannot read the person's privacy requests (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-privacy-requests` / Tier 2 |
| Lane / branch | `agent-act-privacy-requests` / `agent/queue/agent-act-privacy-requests` |
| Packet | `docs/plans/AGENT-ACT-privacy-requests.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `e35fd5720`, through D-1130; D-1077 and D-1087 register the same read-only scope |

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

The grant surface (`server/seekerAgentRoutes.ts`, 104 `/api/agent/v1/*` routes) has no
privacy-requests route; `shared/seekerAgents.ts` has no privacy-request schema or error
(`AGENT_ERROR` at `:704`); `server/seekerAgentDeps.ts` has no privacy-requests dep;
`client/public/llms.txt` never mentions privacy requests (0 matches). No open row or pull request
covers it (board and open PRs checked 22 Dec 2026; the other agent rows cover other actions such as
`AGENT-ACT-data-export`, `AGENT-ACT-verified-history`, `AGENT-ACT-safety-reports` and
`AGENT-ACT-account-sessions`), and no decision keeps the privacy-requests list person-only.

What a person hits: they ask their assistant "did my account deletion request go through?" or
"what privacy requests do I have open?", and the assistant can request, check and download their
data export (`AGENT-ACT-data-export`) but cannot read the privacy-requests list the Settings panel
shows; the person must open Settings and read it by hand.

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

- AGENT-ACT-privacy-requests: integration — gpt-6.3-astra · 8a63 — 2026-12-23 — [PR #4578](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4578) with `e35fd5720`: privacy requests 8/8 (different grant and browser owners, including an empty list), llms.txt 59/59, typecheck and build pass locally. These checks do not establish deployment.
- done — 7759d879b — new-provider-18/deepseekv4.1-flash-1214 · 0ba6 — 2026-12-22 — branch agent/queue/agent-act-privacy-requests. Registered by CEO review (D-1077), 22 Dec 2026, main `ed1751935`. `GET /api/agent/v1/privacy-requests` (any live grant, read-only, 404 when the agent switch is off, 503 `AGENT_ERROR.privacyRequestsUnavailable` on a missing dep or store failure, no-store, `agent.privacy_requests_read` audit event with outcome only) reads the grant owner's own rows through `listMyPrivacyRequests`; `agentPrivacyRequestSchema`/`agentPrivacyRequestsResponseSchema` in `shared/seekerAgents.ts`; `privacyRequests` dep wired in `server/seekerAgentDeps.ts`; `client/public/llms.txt` acting sentence, path list and rules; red-first `server/seekerAgentPrivacyRequests.test.ts` 7/7 and `scripts/llmsTxt.test.ts` 52/52; `pnpm check` and `pnpm build` green; full vitest 29,571 passed with only pre-existing main/load flakes (the 4 rerun server files pass 254/254 alone).
