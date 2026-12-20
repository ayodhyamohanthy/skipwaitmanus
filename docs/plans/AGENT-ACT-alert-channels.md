# AGENT-ACT-alert-channels: an agent acting for a seeker cannot read, connect or disconnect their Slack/Teams alert channel (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-alert-channels` / Tier 2 |
| Lane / branch | `agent-act-alert-channels` / `agent/queue/agent-act-alert-channels` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `5cbe16f7a` (live reads 2026-12-20), D-869 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Alert channels are the live delivery destination beside the seeker's saved job searches: on
`/settings` → Notifications → "Alerts beyond email" a signed-in seeker connects one free Slack or
Microsoft Teams incoming webhook, sees its masked hint, and disconnects it. The alert-channel
routes check the session only, and the grant API has no alert-channel route, so an assistant
acting for the person cannot read, connect or disconnect the person's alert channel.

Live evidence, 20 Dec 2026 (API `1bdd8b3e7`, web `cb156940c`), sending a well-formed but unknown
`swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET https://skipwait.me/api/alert-channels` (same Bearer) | `401 {"error":"Sign in to manage your alerts."}` (route ignores the grant bearer; session only) |
| `PUT https://skipwait.me/api/alert-channels/slack` (same Bearer) | `401 {"error":"Sign in to connect Slack alerts."}` |
| `PUT https://skipwait.me/api/alert-channels/teams` (same Bearer) | `401 {"error":"Sign in to connect Microsoft Teams alerts."}` |
| `DELETE https://skipwait.me/api/alert-channels` (same Bearer) | `401 {"error":"Sign in to change your alert channel."}` |
| `GET https://skipwait.me/api/agent/v1/alert-channels` | `404 {"error":"Not found"}` |
| `PUT https://skipwait.me/api/agent/v1/alert-channels/slack` | `404 {"error":"Not found"}` |
| `PUT https://skipwait.me/api/agent/v1/alert-channels/teams` | `404 {"error":"Not found"}` |
| `DELETE https://skipwait.me/api/agent/v1/alert-channels` | `404 {"error":"Not found"}` |

Code facts on `5cbe16f7a`:

- `shared/alertChannels.ts:11` is `ALERTS_CHANNELS_ENABLED = true` (released by
  `ALERTS-channels-release`, D-571; false is the one-line rollback), `:12`
  `WHATSAPP_ALERTS_ENABLED = false` (owner-gated, out of scope), `:14` `ALERT_CHANNELS_PATH =
  "/api/alert-channels"`, `:22-24` URL and hint caps, `:47` `alertChannelSchema` (`slack`,
  `teams`, `whatsapp`), `:53-57` `alertChannelDestinationSchema` (`channel`, `status`, `hint`),
  `:59-62` `alertChannelStatusResponseSchema` (`{ destination: ... | null }`), `:64-67`
  `alertChannelMutationResponseSchema`, `:70` `isValidSlackAlertWebhookUrl`
  (`https://hooks.slack.com/...`, no query, no port), `:81` `isValidTeamsAlertWebhookUrl` (the two
  Microsoft-published webhook shapes), `:96-103` `slackChannelPutInputSchema` and
  `teamsChannelPutInputSchema` (strict `{ webhookUrl }`).
- `server/alertChannelsRoutes.ts:125` is `GET /api/alert-channels` (masked status
  `{ destination }`), `:139` `PUT /api/alert-channels/slack`, `:158`
  `PUT /api/alert-channels/teams`, `:215` `DELETE /api/alert-channels`; `:177` and `:196` are the
  WhatsApp start/verify routes behind `WHATSAPP_ALERTS_ENABLED` (out of scope). Every route
  authenticates with `deps.resolveIdentity(req)` only (session), sets `Cache-Control: private,
  no-store`, answers 404 while `ALERTS_CHANNELS_ENABLED` is false, and the writes require the
  same-origin `isTrustedAuthPost`/`isTrustedDelete` guard. `server/_core/index.ts:392` mounts them.
- `server/alertChannelsStore.ts:56-59` `AlertChannelsErrorCode` (`invalid_input`,
  `sign_in_required`, `account_not_ready`, `destination_taken`, ... `unavailable`) with statuses
  at `:61-73`; `:76` `AlertChannelsStoreError`; `:185-187` the store contract (`getStatus`,
  `connectWebhook`, `disconnect`); `:262` `getStatus`, `:273` `connectWebhook` (validates the
  strict body, encrypts the destination, one destination per canonical person, a destination
  already connected to another person answers `destination_taken` 409, replaces the person's own
  destination), `:344` `disconnect`. The store returns only the masked hint, never the stored URL.
- The grant surface (`server/seekerAgentRoutes.ts`, 52 `/api/agent/v1/*` routes) has no
  alert-channel route. `shared/seekerAgents.ts:28` has the three scopes `lookup`, `draft` and
  `send`; `AGENT_ERROR` (`:414`) holds the plain refusal sentences. `server/mcpServer.ts` exposes
  `search_jobs`, `list_my_requests`, `list_my_alerts`, `list_my_resumes` and `propose_ask` with no
  alert-channel tool.
- The live UI is `client/src/pages/goal/settings/alertChannels.tsx` (the Settings → Notifications
  section) through `client/src/components/settings/settingsApi.ts:162,170,185` (`GET`, `PUT
  /slack` or `/teams`, `DELETE`).
- `client/public/llms.txt:51` describes acting without alert channels, and `:66` lists the grant
  REST surface with no alert-channel path.

What a seeker hits: the person tells their assistant "connect my Slack alerts for new job
matches". The assistant can save and manage the person's saved job searches, but cannot read the
person's alert channel, connect a Slack or Teams webhook, or disconnect it; the person must open
`/settings` → Notifications and paste the webhook URL by hand. D-836 (saved roles), D-846 (resume
upload), D-847 (circles), D-858 (verified employers) and D-863 (ATS consent) registered the other
missing agent actions; this is the parallel missing path for the alert channel. WhatsApp stays
owner-gated (`WHATSAPP_ALERTS_ENABLED = false`) and out of scope.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add four routes on the existing grant surface, each behind
  the existing switch (`deps.enabled()`, 404 when off), `agentGuard`, the alert-channels switch
  (`ALERTS_CHANNELS_ENABLED`, 404 before identity or store work when off) and an explicit
  route-level `rateLimit` limiter (30/min, `paymentLimit` 429 handler) beside the per-grant call
  caps:
  - `GET /api/agent/v1/alert-channels`: any live grant (no scope); calls
    `deps.alertChannels.status(grant.userId)` and answers `200 alertChannelStatusResponseSchema`
    (`{ destination: { channel, status, hint } | null }`; never the stored webhook URL).
  - `PUT /api/agent/v1/alert-channels/slack`: needs the existing `send` scope
    (`grant.canSend`); without it answers `403 { error: AGENT_ERROR.alertChannelScope }` and never
    touches the store. Validate the body with `slackChannelPutInputSchema` (strict
    `{ webhookUrl }`); invalid input answers 400 with the schema's plain message. Call
    `connectWebhook(grant.userId, "slack", body)` and answer `200
    alertChannelMutationResponseSchema` (`{ destination }`); `destination_taken` answers 409 and
    `account_not_ready` 403 with the store's plain message.
  - `PUT /api/agent/v1/alert-channels/teams`: needs `send`; same as Slack with
    `teamsChannelPutInputSchema` and `connectWebhook(grant.userId, "teams", body)`.
  - `DELETE /api/agent/v1/alert-channels`: needs `send`; calls `disconnect(grant.userId)` and
    answers `200 alertChannelStatusResponseSchema` (`{ destination: null }`).
  - Map `AlertChannelsStoreError` to its own status and plain message; a missing dep or any other
    failure answers 503/500 with the plain fallback message. Do not re-implement the store's
    encryption, lookup, one-destination-per-person rule, destination-taken conflict or masked
    hint. No new scope, column, migration, switch or consent screen.
  - Record one audit event per call (`agent.alert_channel_status`, `agent.alert_channel_connect`,
    `agent.alert_channel_disconnect`) with outcome `success` / `denied` / `failure`; the detail
    names only the channel (`slack`/`teams`) — never the webhook URL, hint or any personal data.
- **`server/seekerAgentDeps.ts`**: add an optional `alertChannels` dep (`status(userId)`,
  `connect(userId, channel, input)`, `disconnect(userId)`) to `SeekerAgentRouteDeps` in
  `server/seekerAgentRoutes.ts`, wire it in `createSeekerAgentSourceDeps()` to the same
  `createAlertChannelsStore` functions the person's routes use, and add `"alertChannels"` to the
  function's return `Pick`. `server/_core/index.ts` already spreads that object into
  `registerSeekerAgentRoutes` and needs no change unless the builder finds one.
- **`shared/seekerAgents.ts`**: add `alertChannelScope: "This agent cannot change your alert
  channel"` to `AGENT_ERROR`; reuse `alertChannelStatusResponseSchema` and
  `alertChannelMutationResponseSchema` from `shared/alertChannels.ts` instead of duplicating a
  view.
- **`server/seekerAgentAlertChannels.test.ts`**: red-first route tests — any live grant reads only
  its own masked status; a grant with `send` connects Slack and Teams with the exact validated
  input and `grant.userId` and answers `{ destination }`; a grant without `send` answers 403 on
  connect and disconnect and never calls the store; invalid webhook URLs answer 400 with the
  schema's plain message; `destination_taken` answers 409 and `account_not_ready` 403; disconnect
  answers `{ destination: null }`; the agent switch off or the alert-channels switch off answers
  404 before identity or store work; revoked, expired, paused grants and calls over the per-grant
  cap are refused as the existing routes refuse them; an unavailable store answers 503; each
  success, denial and failure records its audit event with only the channel.
- **`client/public/llms.txt`**: list `GET /api/agent/v1/alert-channels`, `PUT
  /api/agent/v1/alert-channels/slack`, `PUT /api/agent/v1/alert-channels/teams` and `DELETE
  /api/agent/v1/alert-channels` on the grant REST surface (any live grant reads the grant owner's
  masked alert channel; connecting or disconnecting needs the `send` scope and follows the same
  webhook validation, one-destination-per-person and destination-taken rules as the person's own
  Settings → Notifications; WhatsApp stays person-only), and make line 51 truthful: an assistant
  also reads, connects and disconnects the person's Slack or Teams alert channel under their own
  live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. WhatsApp alerts (`WHATSAPP_ALERTS_ENABLED = false`), the WhatsApp
webhook, account preferences, notifications, company alerts, circles, saved roles, resume upload,
verified employers, safety reports and account deletion are out of scope. No MCP tool change (MCP
stays read plus `propose_ask`), no schema, migration, new scope, switch, environment key,
dependency, price, money, refund, login, identity, privacy or legal-text change. The person's own
alert-channel routes and store stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who uses a connected assistant**, keyboard and screen-reader users included: the
  assistant can do the same alert-channel status, Slack/Teams connect and disconnect the person
  can do from `/settings` → Notifications, and both see the same masked hint and plain errors.
- **Truth:** the agent gets the store's own masked status and plain messages; the stored webhook
  URL is never returned; the one-destination-per-person and destination-taken rules are unchanged.
- **Money and consent:** alert channels are free and change no price; the routes need the existing
  `send` scope (no new scope) and act only on the grant owner's own canonical person; the person
  can disconnect at once.
- **Failures stay honest:** missing scope, invalid webhook URL, destination taken, account not
  ready, either switch off, a revoked/expired/paused grant, a rate limit and an unavailable store
  each answer a typed error with the next step.
- **Privacy:** only the grant owner's own masked destination leaves the API (`{ channel, status,
  hint }`); the audit detail never carries the webhook URL or hint; no referrer or other person's
  data exists in this surface.

## Acceptance

- Red-first `server/seekerAgentAlertChannels.test.ts` fails before the routes and passes after; the
  affected agent suites (`seekerAgentAlertChannels`, `seekerAgentRequests`, `seekerAgentAlerts`,
  `seekerAgents`, `seekerAgentSend`, `seekerAgentAutoSend`), `server/alertChannelsRoutes.test.ts`
  and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `GET
  https://skipwait.me/api/agent/v1/alert-channels` with an unknown valid-shaped key answers 401
  (route exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox
  journey with a grant reads the status, connects a test Slack webhook, replaces it and
  disconnects (e2e or route test on the real server/MySQL path, D-547).
- No schema, migration, new scope, switch, environment key, dependency, price, money, login,
  identity, privacy or legal-text change.

## Sources

- Live reads 2026-12-20 (API `1bdd8b3e7`, web `cb156940c`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `GET`/`PUT`/`DELETE https://skipwait.me/api/alert-channels...` with the same
  bearer (401 session-only messages); `GET`/`PUT`/`DELETE /api/agent/v1/alert-channels...` (404
  each); `GET https://skipwait.me/llms.txt`.
- `shared/alertChannels.ts:11-12,14,22-24,47,53-67,70,81,96-103`;
  `server/alertChannelsRoutes.ts:125,139,158,177,196,215`;
  `server/alertChannelsStore.ts:56-59,61-73,76,185-187,262,273,344`;
  `server/_core/index.ts:392`; `server/seekerAgentRoutes.ts`; `server/seekerAgentDeps.ts`;
  `shared/seekerAgents.ts:28,414`; `server/mcpServer.ts`;
  `client/src/pages/goal/settings/alertChannels.tsx`;
  `client/src/components/settings/settingsApi.ts:162,170,185`; `client/public/llms.txt:51,66`.
- D-443 (2), D-444, D-178, D-141, D-437, D-547, D-571, D-620, D-627, D-629, D-630, D-634, D-635,
  D-640, D-701, D-722, D-725, D-764, D-774, D-836, D-846, D-847, D-858, D-863, D-085.

## Status

- AGENT-ACT-alert-channels: done — 048b5ba82 — new-provider-19/deepseekv4.1-flash-1214 · 8873 — 2026-12-20 — branch agent/queue/agent-act-alert-channels. `GET /api/agent/v1/alert-channels`, `PUT /api/agent/v1/alert-channels/slack`, `PUT /api/agent/v1/alert-channels/teams` and `DELETE /api/agent/v1/alert-channels` now act for the grant owner through the existing agent switch, `agentGuard`, `ALERTS_CHANNELS_ENABLED` and a 30/min limiter on the same owner-scoped `getAlertChannelsStore()` `getStatus`/`connectWebhook`/`disconnect` the person's own Settings -> Notifications routes use, so the webhook validators, encryption, one-destination-per-person, destination-taken and masked-hint rules stay single-sourced; any live grant reads the masked status, connecting or disconnecting needs the existing `send` scope (`AGENT_ERROR.alertChannelScope`), `AlertChannelsStoreError` maps to its own status and plain message, the stored webhook URL is never returned or audited (the audit detail names only `slack`/`teams`), and `client/public/llms.txt` lists the routes and rules.
- Evidence: red-first `server/seekerAgentAlertChannels.test.ts` failed before the routes existed (20 failed, 2 switch-off tests passed; every route answered 404); focused agent/alert-channel/llms suites 8 files / 254 tests pass; `pnpm check`, `design-token-audit`, migration lint, deploy triggers and `pnpm build` pass on the branch merged with main `150afa3f5`; real-server/MySQL journey on the local e2e database: a grant reads `{ destination: null }`, connects Slack (masked hint), replaces it with Teams, reads the masked Teams status, disconnects to `{ destination: null }`, the stored ciphertext holds no URL and the six audit events name only `slack`/`teams`; full local vitest 27,028 passed / 9 failed (4 parallel flakes that pass in isolation: `referrerContinuityRoutes`, `referralOutcomeRoutes`, `openToReferralsSeeker`, `landedJourneyRoutes`; 5 pre-existing failures reproduced on clean `origin/main` `96c5f032c`: `syncTidy`, `syncClone`, `branchHygiene`, `jobAsk`, `postOpportunity.stepUp`).
