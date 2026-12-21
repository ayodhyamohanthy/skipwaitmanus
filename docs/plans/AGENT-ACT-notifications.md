# AGENT-ACT-notifications: an agent acting for a seeker cannot read or mark read their private updates (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-notifications` / Tier 2 |
| Lane / branch | `agent-act-notifications` / `agent/queue/agent-act-notifications` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `336b9b0a8` (live API `7a3c6408f`, 2026-12-19), D-878 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path." A seeker
can read their private updates (`GET /api/notifications`) and mark one read
(`POST /api/notifications/:notificationId/read`). Those routes are session-only, and the agent API has
no notifications route, so an assistant acting for the seeker cannot check what is new or clear an
update the person has seen.

Live evidence, 19 Dec 2026 (API `7a3c6408f`), with a well-formed but unknown `swa_…` grant key as the
Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/interests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `GET /api/notifications` (same Bearer) | `401 {"error":"Sign in to view your private updates"}` (route checks the session only) |
| `POST /api/notifications/1/read` with `Origin: https://skipwait.me` (same Bearer) | `401 {"error":"Sign in to update your private notifications"}` |
| `GET /api/agent/v1/notifications` | `404 {"error":"Not found"}` (no agent notifications route) |

Code facts on `336b9b0a8`:

- `server/privateReferralRoutes.ts:527` `GET /api/notifications` and `:569`
  `POST /api/notifications/:notificationId/read` resolve the session through `deps.resolveIdentity`
  only, so a grant bearer answers 401. The list route whitelists `{ id, category, title, body, readAt,
  createdAt, kind, refId, requestWithdrawn }` (`:534`); the read route validates a positive integer
  `notificationId` and calls `deps.markNotificationRead(identity.account.id, notificationId)` (`:576`).
- `server/db.ts:5793` `listNotifications(userId)` returns the user's own rows newest first with
  `requestWithdrawn`; `:5804` `markNotificationRead(userId, notificationId)` updates `readAt` where the
  notification id and `userId` both match, so it is own-only and idempotent (a second call sets the same
  state and never touches another user's row).
- `drizzle/schema.ts:1957` `notifications` has `id`, `userId`, `category` (`referral`, `message`,
  `status`, `system`), `title` (180), `body`, `eventKey`, `kind` (32), `refId`, `readAt`, `createdAt`.
- The agent surface (`server/seekerAgentRoutes.ts`) registers `/me`, `/requests`, `/withdraw`,
  `/conversation`, `/progress`, `/outcomes`, `/reconfirm`, `/confirm-referred`, `/pre-accept-question`,
  `/interests`, `/job-alerts`, `/companies`, `/prices`, `/drafts`, `/send-request` and
  `/checkout-intent` — no notifications route. `client/public/llms.txt:67` lists the grant REST surface
  with no notifications path; `server/mcpServer.ts:35-59` exposes `search_jobs`, `list_my_requests`,
  `list_my_alerts`, `list_my_resumes` and `propose_ask` — no notifications tool.
- `shared/seekerAgents.ts:27` has the three scopes `lookup`, `draft` and `send`; `AGENT_ERROR` (`:285`)
  has the closed scope messages.

What a seeker hits: an assistant helping them can read their requests, conversations, outcomes and
interests, but cannot tell them what new private updates arrived or mark one read after they have seen
it; the person must open the site for both. No open row or pull request covers this.

## What to build (`owns`)

- **`server/seekerAgentRoutes.ts`**: add the notifications routes behind the existing switch
  (`deps.enabled()`, 404 when off) and `agentGuard` (live grant, allow-list, revoke/expiry/pause and
  per-grant call caps with typed 401/403/429 as the other agent routes answer):
  - `GET /api/agent/v1/notifications` — any live grant; returns the grant owner's own updates through
    `listNotifications(grant.userId)` with the same whitelist the person's route returns (`id`,
    `category`, `title`, `body`, `readAt`, `createdAt`, `kind`, `refId`, `requestWithdrawn`), newest
    first, `Cache-Control: private, no-store`; never another user's rows.
  - `POST /api/agent/v1/notifications/:notificationId/read` — needs the existing `draft` scope
    (`grant.canDraft`; 403 `AGENT_ERROR.notificationsScope` otherwise, never touching the store), the
    same scope job-search alerts use for managing the person's own saved data; `notificationId` must be
    a strict positive integer path parameter (400 otherwise); calls the same
    `markNotificationRead(grant.userId, notificationId)` the person's route calls, so own-only and
    idempotent behaviour stay single-sourced; returns `{ success: true }` (200) and never reports
    whether another user's notification id exists.
  - One audit event per call naming only the action and notification id (never the title or body);
    explicit route-level limiter beside the per-grant call cap, as the other agent routes use.
- **`server/seekerAgentDeps.ts`**: wire the new optional deps (`listNotifications`,
  `markNotificationRead`) from `server/db.ts` in `createSeekerAgentSourceDeps`, following the existing
  optional-dep pattern so an older caller answers 503 honestly.
- **`shared/seekerAgents.ts`**: add the closed `AGENT_ERROR.notificationsScope` message.
- **`client/public/llms.txt`** and **`scripts/llmsTxt.test.ts`**: list the two notifications routes in
  the grant REST surface paragraph and pin them.
- **`server/seekerAgentRequests.test.ts`** (or a new focused `server/seekerAgentNotifications.test.ts`
  if the builder prefers; keep it in `owns`): red-first tests for both routes — 404 while the agent
  switch is off, 401/403/429 grant checks, 403 without the `draft` scope on mark-read, the grant owner's
  own rows only (a second user's notification is never listed and marking it read changes nothing),
  invalid notification id 400, idempotent second mark-read, 503 when the store is unavailable, and the
  audit event naming no title or body.
- **`docs/plans/AGENT-ACT-notifications.md`** and **`docs/plans/assignments.json`**: this packet and row.

## What not to change

No MCP tool, schema, migration, new scope, switch, env key, dependency, price, money, refund, login,
identity, privacy or legal-text change. Notification creation, email delivery, preferences and the
person's own routes stay as they are; the agent never sends a notification, never changes a preference
and never reads another user's updates.

## Verification

- Red-first route tests as above; `pnpm check`; `git diff --check`; the full gate on the branch merged
  with current `origin/main`; exact-head required CI; live readback after deploy with a real grant key
  (the sandbox proof stays with the existing agent release rows).
- Update `client/public/llms.txt` and its pin in the same change; no other doc changes.

## Status

- AGENT-ACT-notifications: done — ebbd3d784 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b1c8 — 2026-12-21 — branch agent/queue/agent-act-notifications. Built: `server/seekerAgentRoutes.ts` adds `GET /api/agent/v1/notifications` (any live grant lists the grant owner's own updates newest first with the person's exact whitelist, `private, no-store`) and `POST /api/agent/v1/notifications/:notificationId/read` (needs the `draft` scope, `403 AGENT_ERROR.notificationsScope`, strict positive integer id `400 Invalid notification reference`, same `markNotificationRead(grant.userId, notificationId)`, `200 { success: true }`, same answer for another user's id without changing it) behind `deps.enabled()`, `agentGuard` and a 60/min route limiter; one audit event per call (`agent.notifications_list`, `agent.notification_read`) names only the action and notification id, never a title or body; `server/seekerAgentDeps.ts` wires `listNotifications`/`markNotificationRead`; `shared/seekerAgents.ts` adds `notificationsScope`; `client/public/llms.txt` lists `/notifications` and `/notifications/<id>/read` and the acting sentence names private updates; `scripts/llmsTxt.test.ts` pins them.
- Evidence: tests-first `server/seekerAgentNotifications.test.ts` (12 of 14 failed before the routes existed; 14/14 pass after, including own-rows-only, another user's id leaving its row unchanged, missing `draft` scope, invalid id, idempotent second read, 503 unavailable/unwired and audit detail); affected suites (`seekerAgentNotifications`, `notificationRoutes`, `seekerAgents`, `seekerAgentRequests`, `llmsTxt.test.ts`) 5 files / 188 tests pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main; full local vitest 28,377 passed / 70 skipped with 10 failures (6 parallel flakes pass alone; `scripts/classifyCiChange` times out alone at its 400-commit git fixture; 3 script tests hit this macOS host's git-hooks template and `/private/var` path — all unrelated). Live post-deploy readback (`GET /api/agent/v1/notifications` 401 unknown key, `/llms.txt` routes) unverified until deploy.
- 19 Dec 2026: registered by CEO review D-878 (agent readiness focus, D-443); no implementation yet.
