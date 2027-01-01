# AGENT-ACT-push-notifications: an agent acting for a signed-in person cannot read or change the person's device push notification settings

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1379.md) · `agent/queue/agent-act-push-notifications` · `syncedTo: D-1379` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in person turns device notifications on or off and sets quiet hours in Settings → Notifications; their assistant acting on the same account's grant cannot read those settings, change the quiet hours, or open the safe preview.

## Evidence (27 Dec 2026; main `a2d64397d`; live API `d0864f95f`)

**Web push is live for signed-in people (D-427, D-435, D-489):**

- `wrangler.jsonc:116`: `"WEB_PUSH_ENABLED": "true"`. Live `GET https://skipwait.me/api/push/state` answers `200 {"version":1,"state":"available","publicKey":"…","vapidKeyId":"…"}`.
- `client/src/components/push/WebPushControls.tsx:103` `WebPushSettings` renders the Settings → Notifications "Updates on this device" section (`client/src/pages/goal/settings/NotificationsSection.tsx:8,56`): Turn on notifications / Turn off notifications and quiet-hour start/end (`savePushPreferences`, `turnOffDevicePush`); `:293` `WebPushOffer` mounts the opt-in offer after sign-in (`client/src/main.tsx:39,223`).
- `server/pushNotificationRoutes.ts`: `:71-93` `requireActor` resolves the browser session only (`deps.resolveIdentity`) and then `resolvePushActor` (`server/pushNotificationStore.ts:65-77`), which requires the verified credential's stable session chain (`sessionChainIdFromSessionKey`, `:58-63`); `:104` `POST /api/push/subscriptions`, `:121` `DELETE /api/push/subscriptions/:subscriptionId`, `:139` `POST /api/push/preferences` (`shared/pushNotifications.ts:130-142` `pushPreferencesInputSchema`: `expectedGeneration`, `subscriptionId`, `timeZone`, `quietStartMinute`, `quietEndMinute`), `:156` `POST /api/push/preview` (the safe preview, `shared/pushNotifications.ts:149-153`), `:95` `GET /api/push/state` (public config only). `PUSH_ROUTES_ENABLED = WEB_PUSH_ENABLED` (`:183`).

**The agent surface today:**

- `server/seekerAgentRoutes.ts` carries 138 `/api/agent/v1/*` route registrations and none is a push route: `grep -ci push` over `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts` and `client/public/llms.txt` is 0, 0, 0 and 0.
- Sibling rows cover other settings and reads (`AGENT-ACT-account-preferences`, `AGENT-ACT-notifications`, `AGENT-ACT-job-alerts`, `AGENT-ACT-company-alerts`, `AGENT-ACT-alert-channels`, `AGENT-ACT-privacy-requests`), none covers device push.

**Live probes, 27 Dec 2026, `https://skipwait.me`, with a well-formed unknown `swa_…` grant key (64 hex) as the Bearer token and `Origin: https://skipwait.me` on the POSTs:**

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/push/state` (no auth) | `200 {"version":1,"state":"available","publicKey":"…","vapidKeyId":"…"}` (push live) |
| `POST https://skipwait.me/api/push/preferences` (valid body, same Bearer) | `401 {"error":"Sign in to manage notifications on this device"}` (session-chain only) |
| `POST https://skipwait.me/api/push/preview` (valid body, same Bearer) | `401 {"error":"Sign in to open notifications"}` (session only) |
| `GET https://skipwait.me/api/agent/v1/push` (same Bearer) | `404 {"error":"Not found"}` (no agent route) |
| `POST https://skipwait.me/api/agent/v1/push/preferences` (same Bearer) | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/me` (same Bearer) | `401 {"error":"This agent key is not valid"}` (control: the bearer reaches the grant surface) |

**Not covered:** the board (`docs/plans/rows/`, main `a2d64397d`) has `PUSH-contracts`, `PUSH-migration`, `PUSH-backend`, `PUSH-integration`, `PUSH-web`, `PUSH-qa` and `PUSH-composed-proof` (done) and `PUSH-notifications` (owner, the release row); none of the `AGENT-ACT-*` rows names push. Open pull requests checked 27 Dec 2026 show PR #4203 (push release-side gate, docs) only.

## What to build (`owns`)

- **`server/pushNotificationRoutes.ts`** and **`server/pushNotificationStore.ts`** — factor the person's push settings read, quiet-hour update and safe preview behind helpers the new agent routes call (same `pushPreferencesInputSchema`, same `updatePushPreferences`, same `getSafePushPreview`, same `expectedGeneration` optimistic concurrency and `operationId` idempotency). The push actor requires a browser session chain today (`resolvePushActor`, `:65-77`); add a grant-bound actor path for the grant owner (same canonical-person and suspended checks, the grant's own identity as the credential) without weakening the session-chain rule for the web routes. Keep the person's routes, status codes, copy and encryption unchanged.
- **`shared/seekerAgents.ts`** — strict response and error contracts for the agent routes (device subscriptions summary: ids, generation, quiet hours, time zone, enabled state — never an endpoint or key; preference update input reusing `pushPreferencesInputSchema`; preview reusing `pushPreviewSchema`), plus `AGENT_ERROR.push*` sentences (for example `pushUnavailable`, `pushPreferencesInvalid`, `pushSubscriptionNotFound`). No new scope name; the route needs any live grant, like the sibling read/act routes.
- **`server/seekerAgentDeps.ts`** — add deps wired to the same push store and config read (`readPushConfig`, `WEB_PUSH_ENABLED`) the person routes use.
- **`server/seekerAgentRoutes.ts`** — add:
  - `GET /api/agent/v1/push` — the grant owner's own device subscriptions and quiet hours; 404 while `WEB_PUSH_ENABLED` is off; never endpoint, key, another person's subscription or another person's quiet hours;
  - `POST /api/agent/v1/push/preferences` — quiet hours for one of the grant owner's own subscriptions, behind the same schema and `expectedGeneration` concurrency;
  - `POST /api/agent/v1/push/preview` — the same safe preview (`referrer_request` with a company label, `seeker_update` or generic), never request text;
  - all behind `deps.enabled()` (404 off), the existing `agentGuard` and an explicit route-level limiter (like `agentActLimit`); record one audit event per call (`agent.push_read`, `agent.push_preferences`, `agent.push_preview` with outcome, never endpoint, key or company label).
  - Device subscription registration/removal (`POST/DELETE /api/push/subscriptions*`) keeps the browser's PushManager step; if mirrored, it keeps the same endpoint validation/encryption and the agent never sees endpoint keys.
- **`server/seekerAgentPushNotifications.test.ts`** (new, red first): the owner's settings read back without endpoint/key material; quiet-hour update enforces the schema and `expectedGeneration`; another account's subscription is unreachable; preview is the safe preview; flag off answers 404 before identity or store work; revoked, expired and paused grants and over-cap calls are refused as sibling agent routes refuse them; audit events name the operation and grant, never endpoint, key or company label; the person's push routes and session-chain rule stay unchanged.
- **`client/public/llms.txt`** (grant REST surface and acting sentence) — name that an assistant can read the grant owner's push settings, change quiet hours and open the safe preview; **`scripts/llmsTxt.test.ts`** — pin the new route line.
- **This packet**, **`docs/plans/tasks/1498-AGENT-ACT-push-notifications.json`** and **`docs/plans/rows/1628-AGENT-ACT-push-notifications.json`** — row state only.

Not in scope: the person's Settings/offer UI or copy, the push worker and delivery pipeline, encryption of endpoints, a second push store, any new feature, schema, migration, switch, environment key, dependency, price, money-movement, refund, login-rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-in person and their agent, desktop and phone:** the agent reads the same device subscriptions and quiet hours the person sees in Settings → Notifications and can change the quiet hours the person sees; an agent never sees another account's devices, endpoint or keys.
- **Empty, error, offline:** no subscription reads as an honest empty list; malformed preference payload → 400; another person's subscription → 404; switch off → 404; grant refused → 401/403 as sibling routes answer.
- **Truth (D-153):** the preview is the same safe preview (company label only for a referrer request, never request text); nothing claims a notification was sent or an outcome guaranteed.
- **Privacy (D-019(e), D-427):** endpoint and key material never enters an agent response, audit detail or log.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentPushNotifications.test.ts` fails before the change and passes after; the focused suites (`server/pushNotificationRoutes.test.ts`, `scripts/llmsTxt.test.ts`, the seeker-agent route tests) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/push` answers the person's same subscriptions and quiet hours; `POST https://skipwait.me/api/agent/v1/push/preferences` changes them like the person route; with an unknown `swa_` key the routes answer `401 This agent key is not valid`; with no auth `401`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-427, D-435, D-489, D-141, D-178, D-528, D-437, D-434, D-153, D-200, D-085.
- Code on main `a2d64397d`: `wrangler.jsonc:116`; `server/pushNotificationRoutes.ts:71-93,95,104,121,139,156,183`; `server/pushNotificationStore.ts:58-63,65-77`; `shared/pushNotifications.ts:106,130-142,149-153`; `client/src/components/push/WebPushControls.tsx:103,293`; `client/src/pages/goal/settings/NotificationsSection.tsx:8,56`; `client/src/main.tsx:39,223`; `server/seekerAgentRoutes.ts` (138 `/api/agent/v1/*` registrations, none for push); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts`; `client/public/llms.txt`.
- Live probes 27 Dec 2026 (`https://skipwait.me`, live API `d0864f95f`).

## Status

- AGENT-ACT-push-notifications: done — DeepSeek V4.1 Flash · c22c — 2026-12-27 — branch agent/queue/agent-act-push-notifications. Built: `server/pushNotificationStore.ts` adds the grant-bound actor (`resolvePushGrantActor`, `listPushSubscriptionSummaries`; `updatePushPreferences`/`getSafePushPreview`/`deletePushSubscription` accept `PushSettingsActor`, the digest uses the grant id, session-chain ownership unchanged for web routes); `GET /api/agent/v1/push`, `POST /api/agent/v1/push/preferences`, `POST /api/agent/v1/push/preview` in `server/seekerAgentRoutes.ts` behind `deps.enabled()`, the `WEB_PUSH_ENABLED` dep, `agentGuard` and a 30/min limiter; strict contracts + `AGENT_ERROR.push*` in `shared/seekerAgents.ts`; deps wired in `server/seekerAgentDeps.ts`; `client/public/llms.txt` + `scripts/llmsTxt.test.ts` pin. Evidence: red-first `server/seekerAgentPushNotifications.test.ts` 17 failed before / 19 pass after; focused push + agent suites 73/73; `scripts/llmsTxt.test.ts` 75/75; `pnpm check`, design-token audit, migration lint, deploy trigger check and `pnpm build` pass. Live readback with a real grant after release unverified.
