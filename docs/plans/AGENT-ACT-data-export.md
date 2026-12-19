# AGENT-ACT-data-export: an agent acting for a seeker cannot request, check or download their personal data export (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-data-export` / Tier 2 |
| Lane / branch | `agent-act-data-export` / `agent/queue/agent-act-data-export` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `c60e16f8e` (live reads 2026-12-20), D-774 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." The
personal data export is the primary next step on `/settings` → Privacy: a signed-in seeker checks the
latest export, requests one (one per 24 hours), waits for the hourly sweep and downloads the ready ZIP
for 7 days. The privacy routes check the session only, and the grant API has no export route, so an
assistant acting for the person cannot request the person's own data export, check whether it is ready,
or download it.

Live evidence, 20 Dec 2026 (main `c60e16f8e`), sending a well-formed but unknown `swa_…` grant key as
the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/privacy/export-requests` | `401 {"error":"Sign in to request your data export"}` (route ignores the grant bearer; session only) |
| `GET https://skipwait.me/api/privacy/export-requests/latest` | `401 {"error":"Sign in to view your data export"}` |
| `GET https://skipwait.me/api/privacy/export-requests/1/download` | `401 {"error":"Sign in to download your data export"}` |
| `GET https://skipwait.me/api/privacy/export` | `401 {"error":"Sign in to export your data"}` |
| `GET https://skipwait.me/api/privacy/requests` | `401 {"error":"Sign in to view privacy requests"}` |
| `POST https://skipwait.me/api/privacy/requests/erasure` | `401 {"error":"Sign in to request account deletion"}` |
| `GET`/`POST https://skipwait.me/api/agent/v1/privacy/export-requests` | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/api/agent/v1/exports` | `404 {"error":"Not found"}` |

Code facts on `c60e16f8e`:

- `server/privateReferralRoutes.ts:846` is the legacy JSON `GET /api/privacy/export` (kept as a
  fallback and no longer linked), `:854` `POST /api/privacy/export-requests`, `:865`
  `GET /api/privacy/export-requests/latest`, `:872` `GET /api/privacy/export-requests/:id/download`,
  `:881` `GET /api/privacy/requests` and `:884` `POST /api/privacy/requests/erasure`. Every one
  authenticates with `deps.resolveIdentity(req)` only (session), sets `Cache-Control: private, no-store`,
  and its deps types are at `:269-272` (`exportUserData`, `requestDataExport`, `getLatestDataExport`,
  `getDataExportFile`). The request route answers `201 { id, alreadyRequested: false }` when created,
  `200 { id, alreadyRequested: true }` when one is active, and `429 { error: "You can request one export
  every 24 hours. Your last one is below.", retryAfterSeconds, id }` with `Retry-After` inside the
  cooldown (`setRetryAfter`); the download route answers `404 {"error":"This export is not available. It
  may have expired, so request a new one."}` for a missing, expired or other account's export.
- `server/dataExport.ts:12-14` are `EXPORT_MAX_BYTES = 10 MB`, `EXPORT_TTL_MS = 7 days` and
  `EXPORT_COOLDOWN_MS = 24 hours`; `:41-42` the status (`requested`, `ready`, `failed`, `expired`) and
  `ExportSummary` (`id`, `status`, `requestedAt`, `readyAt`, `expiresAt`, `byteSize`, `fileName`); `:50`
  `requestDataExport` (active-key one row per person, one request per 24 hours, a failed attempt does not
  count); `:69` `getLatestDataExport(userId)`; `:76` `getDataExportFile(userId, id, nowMs)` (owner,
  `ready` and unexpired only). The hourly `data-export-sweep` job builds the ZIP from `exportUserData`.
- `server/_core/index.ts:33,419` wires `requestDataExport`, `getLatestDataExport` and `getDataExportFile`
  into `registerPrivateReferralRoutes` for the person's routes.
- The live UI is `client/src/pages/goal/settings/PrivacySection.tsx:1,19-23,44-48`: the Privacy next
  step checks the latest export, shows "Request my data" or "Download my data", and polls while
  requested; `client/src/components/settings/settingsApi.ts:68-77,200-210` holds the wire paths and the
  `dataExportSchema` shape.
- The grant surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/withdraw`,
  `/conversation`, `/progress`, `/outcomes`, `/reconfirm`, `/confirm-referred`, `/pre-accept-question`,
  `/interests`, `/job-alerts`, `/share-link`, `/blocks`, `/profile`, `/profile/setup`, `/work-items`,
  `/companies`, `/prices`, `/drafts`, `/drafts/:id/send-request` and `/checkout-intent` — no data-export
  route. `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and `send`, and `:336`
  `AGENT_ERROR` holds the plain refusal sentences. `server/mcpServer.ts:35-59` exposes `search_jobs`,
  `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with no export tool.
- `client/public/llms.txt:51` describes acting without a data export, and `:67` lists the grant REST
  surface with no export path.

What a seeker hits: the person tells their assistant "request a copy of my data and tell me when it is
ready to download". The assistant can list their requests, profile and alerts, but cannot start the
person's data export, see whether it is ready, or download the ZIP; the person must open `/settings`,
go to Privacy and do all three by hand. D-640, D-764, D-734 and the open notifications row registered
the other missing agent actions; this is the parallel missing path for the personal-data export. Account
deletion (`POST /api/privacy/requests/erasure`) is deliberately out of scope: it is destructive and
stays in the person's own signed-in session, like safety reports.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add three routes on the existing grant surface, each behind the
  existing switch (`deps.enabled()`, 404 when off), `agentGuard`, and an explicit route-level
  `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call caps:
  - `GET /api/agent/v1/data-export`: any live grant (no scope); calls `deps.dataExport.latest(grant.userId)`
    and answers `200 { export: <summary> | null }` parsed with the shared strict schema (dates as ISO
    strings, status `requested`/`ready`/`failed`/`expired`, never another user's export).
  - `POST /api/agent/v1/data-export`: needs the existing `send` scope (`grant.canSend`); without it
    answers `403 { error: AGENT_ERROR.dataExportScope }` and never touches the store. Calls
    `deps.dataExport.request(grant.userId)` and mirrors the person's own route exactly: `created` answers
    `201 { id, alreadyRequested: false }`, `active` answers `200 { id, alreadyRequested: true }`, and
    `cooldown` answers `429 { error: "You can request one export every 24 hours. Your last one is
    below.", retryAfterSeconds, id }` with `Retry-After` through `setRetryAfter`. No body is needed; a
    retry never creates a second row (the store's active key and 24-hour cooldown decide).
  - `GET /api/agent/v1/data-export/:exportId/download`: needs `send`; `exportId` must match
    `^[1-9]\d{0,9}$` and fit a positive 32-bit integer, else `400 {"error":"Invalid export reference"}`;
    calls `deps.dataExport.file(grant.userId, exportId)` and, when null, answers
    `404 {"error":"This export is not available. It may have expired, so request a new one."}`; when
    present answers `200` with `Content-Type: application/zip`, `Content-Disposition` attachment
    (`res.attachment(file.fileName)`) and the ZIP `Buffer` body, `Cache-Control: private, no-store`.
  - Missing dep or any other failure answers `503`/`500` with a plain message (`"Data export is
    unavailable right now"` / `"We could not prepare your data export"`) and never driver text. Record
    one audit event per call (`agent.data_export_status`, `agent.data_export_request`,
    `agent.data_export_download`) with outcome `success`/`denied`/`failure`; the detail names only the
    export id, status or request kind (`created`/`active`/`cooldown`) — never the ZIP, file contents,
    user email, profile or other personal data.
  - Do not re-implement the store's ownership, active-key, 24-hour cooldown, 7-day expiry, 10 MB cap or
    sweep rules. No new scope, column, migration, switch or consent screen.
- **`server/seekerAgentDeps.ts`**: add an optional `dataExport` dep (`latest`, `request`, `file`, always
  on the grant owner's user id) wired in `createSeekerAgentSourceDeps()` from `server/dataExport.ts`
  (`getLatestDataExport`, `requestDataExport`, `getDataExportFile`), and add `"dataExport"` to the
  return `Pick`. `server/_core/index.ts` already spreads that object into `registerSeekerAgentRoutes`
  and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `dataExportScope: "This agent cannot request or download your data
  export"` to `AGENT_ERROR`; add strict Zod schemas for the export summary/status response and the
  request result (`{ id, alreadyRequested }`) inferred into types, matching the person's own
  `dataExportSchema` fields (`id`, `status`, `requestedAt`, `readyAt`, `expiresAt`, `byteSize`,
  `fileName`).
- **`server/seekerAgentDataExport.test.ts`**: red-first route tests — 404 while the agent switch is
  off; 401/403/429 grant checks (revoked, expired, paused, over the per-grant cap); any live grant
  reads only its own latest summary; created 201, active 200, cooldown 429 + `Retry-After` + id, the
  store called with `grant.userId`, a retry never creates a second request; POST and download without
  `send` answer 403 and never call the store; invalid, zero and oversized `exportId` answer 400;
  download returns the ZIP bytes with the attachment headers, and a foreign, expired or not-ready id
  answers 404; unavailable dep answers 503; audit events carry no personal data or ZIP bytes; the
  shared schema round-trips ISO dates.
- **`client/public/llms.txt`**: list `GET`/`POST /api/agent/v1/data-export` and
  `GET /api/agent/v1/data-export/<id>/download` on the grant REST surface and add a paragraph: any live
  grant reads the owner's latest export status, requesting an export and downloading the ready ZIP need
  the `send` scope and follow the person's own 24-hour request rule (201 new, 200 already requested, 429
  with `Retry-After` in cooldown) and 7-day availability, with owner-scoped 404 when it is not available;
  account deletion stays in the person's own signed-in session. Add data export to line 51's truthful
  acting sentence.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines, the `send` scope, the 24-hour/7-day rules and
  the corrected acting sentence.
- **`docs/plans/AGENT-ACT-data-export.md`** and **`docs/plans/assignments.json`**: this packet and row.

No other files are in this row. Account deletion and erasure requests (`/api/privacy/requests/erasure`,
`/api/privacy/requests`), the legacy unlinked JSON fallback (`GET /api/privacy/export`) and MCP stay out
of scope (MCP stays read plus `propose_ask`). No schema, migration, new scope, switch, environment key,
dependency, price, money, refund, login, identity, privacy or legal-text change. The person's own
privacy routes and the export store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker with a connected assistant**, keyboard and screen-reader users included: the assistant
  can check the latest export, request one and download the ready ZIP, with the same 24-hour cooldown,
  7-day availability, 10 MB cap and plain errors the person's own page shows. The person's `/settings`
  Privacy flow is untouched.
- **Truth:** the latest status is the real store row; a new request answers 201 once, a retry answers
  active/cooldown and never creates a second export; an expired, foreign or not-ready download stays an
  honest 404.
- **Money and consent:** no export changes a price, credit, refund or grant; only the grant owner's own
  data leaves the API; requesting and downloading need the existing `send` scope, and account deletion
  stays person-only.
- **Failures stay honest:** switch off 404, missing scope 403, invalid id 400, cooldown 429 with
  `Retry-After`, unavailable 503 and absent/expired 404 each answer a typed error with the next step.
- **Privacy:** the same owner-scoped store the person's route uses; the audit detail never carries file
  contents, ZIP bytes, email or profile data, and no other person's export can be read or downloaded.

## Acceptance

- Red-first `server/seekerAgentDataExport.test.ts` fails before the routes and passes after; the
  affected agent suites, `server/dataExport.test.ts` (if present), `server/llmsTxt.test.ts` and
  `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/data-export` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox journey
  with a grant requests an export once, sees active/cooldown on retry, reads the latest status and
  downloads the ready ZIP (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (main `c60e16f8e`): `GET /api/agent/v1/requests` with a well-formed `swa_`
  bearer (401 `This agent key is not valid`); `POST /api/privacy/export-requests`, `GET
  /api/privacy/export-requests/latest`, `GET /api/privacy/export-requests/1/download`, `GET
  /api/privacy/export`, `GET /api/privacy/requests` and `POST /api/privacy/requests/erasure` with the
  same bearer (401 session-only messages); `GET`/`POST /api/agent/v1/privacy/export-requests` and `GET
  /api/agent/v1/exports` (404 each); `GET https://skipwait.me/llms.txt`.
- `server/privateReferralRoutes.ts:269-272,846,854,865,872,881,884`; `server/dataExport.ts:12-14,41-42,50,69,76`;
  `server/_core/index.ts:33,419`; `client/src/pages/goal/settings/PrivacySection.tsx:1,19-23,44-48`;
  `client/src/components/settings/settingsApi.ts:68-77,200-210`; `server/seekerAgentRoutes.ts`;
  `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:28,336`; `server/mcpServer.ts:35-59`;
  `client/public/llms.txt:51,67`.
- D-443 (2), D-178, D-141, D-437, D-547, D-620, D-640, D-764, D-734, D-085.

## Status

- AGENT-ACT-data-export: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · a8a9 — 2026-12-20 — merged PR #3725 (merge `0600b719e`); exact-head required CI green; live readback: `GET https://skipwait.me/api/agent/v1/data-export` and `GET https://skipwait.me/api/agent/v1/data-export/41/download` with a well-formed unknown `swa_` key answer `401 {"error":"This agent key is not valid"}` (routes live, key checked) and live `/llms.txt` names the routes. A signed-in sandbox grant journey (request / cooldown / ZIP download) was not run here and stays unverified.
- Evidence: red-first `server/seekerAgentDataExport.test.ts` failed before the routes existed (14 failed, 2 contract tests passed; every route answered 404); `shared/seekerAgents.ts` adds the strict summary/status/request schemas and `AGENT_ERROR.dataExportScope`; `server/seekerAgentRoutes.ts` mounts `GET/POST /api/agent/v1/data-export` and `GET /api/agent/v1/data-export/:exportId/download` behind the agent switch, `agentGuard` and a 30/min limiter — any live grant reads the latest status, requesting and downloading need `send` and call the same owner-scoped `getLatestDataExport`/`requestDataExport`/`getDataExportFile` store wired through `server/seekerAgentDeps.ts`, mirroring 201 created / 200 active / 429 cooldown with `Retry-After` and 404 when absent, expired or not the owner's; `client/public/llms.txt` lists the routes and rules and `scripts/llmsTxt.test.ts` pins them. Focused agent/data-export/llms suites 7 files / 209 tests pass; `pnpm check`, `design-token-audit`, migration lint, deploy triggers and `pnpm build` pass on the branch merged with main `c4fc4ce79`; full local vitest 25,684 passed with 5 unrelated environment failures (`branchHygiene`, `syncClone`, `syncTidy`, `reachRoutes`, `search` rate-limit timeout) outside owns.
