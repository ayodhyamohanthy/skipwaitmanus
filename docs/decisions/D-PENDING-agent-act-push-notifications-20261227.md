---
id: D-PENDING
date: 2026-12-27
status: active
affects: AGENT-ACT-push-notifications
---
**CEO review (agent readiness, D-443; D-427, D-435, D-489, D-141, D-178, D-153, D-437, D-434, D-200, D-085): an agent acting for a signed-in person cannot read or change the person's device push notification settings — `POST /api/push/preferences` and `POST /api/push/preview` answer `401 {"error":"Sign in to manage notifications on this device"}` and `401 {"error":"Sign in to open notifications"}` to a well-formed unknown `swa_…` grant key (the routes check the browser session and its session chain only), `GET /api/agent/v1/push` and `POST /api/agent/v1/push/preferences` answer `404 {"error":"Not found"}`, and the grant API has no push route while web push is live (`WEB_PUSH_ENABLED=true`, `wrangler.jsonc:116`; live `GET /api/push/state` answers `200 {"version":1,"state":"available",…}`) — register Tier 2 row `AGENT-ACT-push-notifications` to give the grant the person's own push settings, quiet hours and safe preview on the same push store and contracts (changeable; rated 5/10).**

CEO review under D-085 and D-515 (stand-in, agent readiness: a person's action with no agent path), with D-443, D-427, D-435, D-489, D-141, D-178, D-153, D-437, D-434 and D-200. Register only; registration is not a release or a change in authority.

No row or open pull request covers it: the board (`docs/plans/rows/`, main `a2d64397d`) has `PUSH-contracts`, `PUSH-migration`, `PUSH-backend`, `PUSH-integration`, `PUSH-web`, `PUSH-qa`, `PUSH-composed-proof` (all done) and `PUSH-notifications` (owner, the release row); none of the `AGENT-ACT-*` rows names push. The open pull requests checked 27 Dec 2026 show PR #4203 (push release-side gate, docs) only.

## (1) Evidence, 27 Dec 2026 (main `a2d64397d`, live API `d0864f95f`)

**Web push is live for signed-in people:**

- `wrangler.jsonc:116`: `"WEB_PUSH_ENABLED": "true"`. Live `GET https://skipwait.me/api/push/state` answers `200 {"version":1,"state":"available","publicKey":"…","vapidKeyId":"…"}` (27 Dec 2026).
- `client/src/components/push/WebPushControls.tsx:103` `WebPushSettings` renders the Settings → Notifications "Updates on this device" section (`client/src/pages/goal/settings/NotificationsSection.tsx:8,56`): **Turn on notifications / Turn off notifications**, and quiet-hour start/end (`savePushPreferences`, `turnOffDevicePush`); `:293` `WebPushOffer` mounts the same opt-in offer after sign-in (`client/src/main.tsx:39,223`).
- The person routes (`server/pushNotificationRoutes.ts`): `:71-93` `requireActor` resolves the browser session only (`deps.resolveIdentity`), then `resolvePushActor` (`server/pushNotificationStore.ts:65-77`) requires the verified credential's stable session chain (`sessionChainIdFromSessionKey`, `:58-63`); `:104` `POST /api/push/subscriptions`, `:121` `DELETE /api/push/subscriptions/:subscriptionId`, `:139` `POST /api/push/preferences` (`shared/pushNotifications.ts:130-142` `pushPreferencesInputSchema`: `expectedGeneration`, `subscriptionId`, `timeZone`, `quietStartMinute`, `quietEndMinute`), `:156` `POST /api/push/preview` (the safe preview, `shared/pushNotifications.ts:149-153`: `referrer_request` with a company label or `seeker_update` or generic), `:95` `GET /api/push/state` (public config only). `PUSH_ROUTES_ENABLED = WEB_PUSH_ENABLED` (`:183`).

**The agent surface today has no push route:**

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

## (2) Ruling

Register Tier 2 row `AGENT-ACT-push-notifications` (lane `agent-act-push-notifications`, branch `agent/queue/agent-act-push-notifications`, packet `docs/plans/AGENT-ACT-push-notifications.md`, `syncedTo: D-PENDING`, `dependsOn: []`, owns `server/pushNotificationRoutes.ts`, `server/pushNotificationStore.ts`, `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentPushNotifications.test.ts`, `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, the packet, `docs/plans/tasks/1498-AGENT-ACT-push-notifications.json` and the row file):

- in `server/pushNotificationRoutes.ts` / `server/pushNotificationStore.ts`, factor the person's push settings read, quiet-hour update and safe preview behind helpers the new agent routes call (same `pushPreferencesInputSchema`, same `updatePushPreferences`, same `getSafePushPreview`, same `expectedGeneration` optimistic concurrency and `operationId` idempotency). The store's push actor today requires a browser session chain (`resolvePushActor`); the build adds a grant-bound actor path for the grant owner (same canonical-person/suspended checks) without weakening the session-chain rule for the web routes;
- in `server/seekerAgentRoutes.ts`, behind `deps.enabled()`, `agentGuard` and a route-level limiter: `GET /api/agent/v1/push` (the grant owner's own device subscriptions and quiet hours — ids, generation, quiet start/end and time zone only, never an endpoint or key), `POST /api/agent/v1/push/preferences` (quiet hours for one of the owner's own subscriptions), `POST /api/agent/v1/push/preview` (the same safe preview, never request text). Device subscription registration/removal keeps the browser's PushManager step; if mirrored, it keeps the same endpoint validation/encryption and the agent never sees endpoint keys;
- strict contracts and `AGENT_ERROR.push*` sentences in `shared/seekerAgents.ts`, deps in `server/seekerAgentDeps.ts`, the route line and acting sentence in `client/public/llms.txt` pinned by `scripts/llmsTxt.test.ts`;
- red-first `server/seekerAgentPushNotifications.test.ts`: the owner's own settings read back without endpoint/key material; quiet-hour update enforces the schema and `expectedGeneration`; another account's subscription is unreachable; preview is the safe preview; flag off → 404; revoked/expired/paused/over-cap grants refused as sibling routes refuse them; audit events name the operation and grant, never endpoint, key or company label; the person routes and session-chain rule stay unchanged;
- no schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 5/10, and the case against

Web push is live (`WEB_PUSH_ENABLED=true`), the Settings → Notifications control and the post-sign-in offer expose a real signed-in action (turn device notifications on or off, change quiet hours, open a safe preview), and an assistant acting for the person can do none of it: the routes resolve the browser session and its session chain only and the grant API has no push route (138 agent routes, none for push). D-443 is literal ("every action a signed-in person can take has an agent path"), and the store already has strict contracts, safe previews and a fenced update path.

**Strongest counterargument:** a browser push subscription is a device capability — the browser's PushManager holds the endpoint; an external agent has no device to receive a push, so the only agent-doable part is small (reading the person's settings, quiet hours and preview), and the session-chain binding in `resolvePushActor` exists to stop legacy or ambiguous sessions touching push. Answer: quiet hours and the person's device settings are plain account state, not the device itself, and an agent acting on the person's own grant can legitimately say "quiet my notifications until 7am" or read whether a device is subscribed; the build keeps the endpoint/key boundary and the session-chain rule for the web routes intact while adding the grant-bound actor path, so the cost is one additive route group rather than new product logic. Rated 5, not higher, because the feature is opt-in and device-bound and the agent-facing value is modest.

Affects tasks: AGENT-ACT-push-notifications

## Unchanged

No product behaviour, scope, owner, runtime, price, money, login, identity, privacy or legal text.
