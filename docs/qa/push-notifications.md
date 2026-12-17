# Push notifications QA (PUSH-qa)

This runbook records what PUSH-qa proves, how to repeat it, and what remains
with the release row. It never turns `WEB_PUSH_ENABLED` on and never sends a
real provider push.

## What is proved here

- **Worker unit matrix** — `pnpm vitest run server/webPushWorker.test.ts`
  executes the shipped `client/public/sw.js` in an isolated sandbox: zero-body
  wake ignores push payload, only `POST /api/push/preview` is called with the
  exact bounded opaque binding and `credentials: "include"`, the four input
  classes (`referrer_request` with a safe public company label, `seeker_update`,
  `generic`, and fallback) produce fixed copy with no canary or identifier,
  malformed/HTTP-error/unsafe-label/timeout/offline previews fall back to the
  generic copy, a missing or malformed IndexedDB binding skips the preview, the
  4-second deadline aborts a hanging request, and `notificationclick` focuses
  only a same-origin window and routes only to `/queue` or `/alerts` (any other
  destination becomes `/alerts` or a fixed `openWindow`).
- **Composed browser + routes + MySQL** — `pnpm exec playwright test -c
  e2e/playwright.config.ts e2e/web-push.e2e.ts` runs the built worker in a
  real Chromium service worker context (`serviceWorkers: "allow"`, installed
  shell assets present) against the real Express push routes and a real MySQL 8
  database built from `drizzle/deploy/0143_browser_push.sql`. It seeds a
  synthetic VAPID/encryption key set, an active subscription, an admitted
  `referrer_request` event and a private-note canary, then:
  - delivers a synthetic `push` event and proves the worker POSTed the exact
    binding to `/api/push/preview`, the route answered `private, no-store`
    200, the shown notification is `New referral request at Acme` →
    `/queue`, and the payload, private-note, subscription id and request id
    never appear in the notification or request body;
  - switches the session cookie to a second account and shows the old owner's
    binding falls back to the generic copy (never the company name);
  - hides the company and shows a generic fallback;
  - dispatches real `notificationclick` events and waits for the page to
    navigate to `/queue`, then to `/alerts` for an unsafe off-origin
    destination;
  - turns notifications off through the real store
    (`deletePushSubscription`), proves the row is `revoked` with the encrypted
    envelope and key fingerprint cleared, and the next wake shows generic copy
    with no further company disclosure.
- **Manual canonical mode** — `Live QA (signed in)` workflow dispatch with
  `mode=push`. It is manual-only (never scheduled, never runs on a deploy),
  masks the existing demo seeker/referrer secrets, and fails closed while push
  is off (`push_unavailable`) before sign-in or browser launch. When push is
  available it checks the canonical API/web SHAs, `GET /api/push/state`, demo
  seeker/referrer sign-in, and the Settings "Updates on this device" consent
  row at 1280/390/320 with `Notification.permission === "default"` (no
  permission request on load), no horizontal overflow, and screenshots under
  `live-qa/push/`. It never registers a subscription, never calls a push
  provider, and closes its browser contexts in `finally`.
- **UI captures** — `design/goal-ui/captures/push/` holds the 1280/390/320
  Settings consent states captured from the local preview build (fictional
  local session and synthetic push state; not signed-in or production proof).

## Commands

```bash
pnpm vitest run server/webPushWorker.test.ts scripts/liveQaPush.test.ts scripts/liveQaWorkflows.test.ts
pnpm exec playwright test -c e2e/playwright.config.ts e2e/web-push.e2e.ts
gh workflow run live-qa.yml --ref main -f mode=push
```

The manual mode writes `live-qa/push/summary.json` plus
`push-<audience>-settings-<width>.png` and uploads them as the
`live-qa-push-<web_sha>` artifact. `summary.json` is sanitized and carries the
certification string; `completenessProblems` rejects a partial, non-default
permission, missing-capture or failed summary.

## Honest limits (not claimed here)

- Synthetic push injection into a headless Chromium service worker proves the
  worker, preview request and shown-notification arguments; it is **not** a
  real push-service delivery, OS notification display or click on a physical
  device. Headless Chromium reports `Notification.permission === "denied"` and
  refuses `WindowClient.focus()` without user activation, so the browser e2e
  spies `showNotification` and wraps only `focus` for the synthetic click;
  real `navigate` still runs.
- Permission grant, real `PushSubscription`, provider acceptance (201), OS
  display/click on desktop, Android and installed iOS, VAPID/encryption secret
  provisioning, Privacy wording approval, the 24-hour Sentry watch and turning
  `WEB_PUSH_ENABLED` on remain the parent `PUSH-notifications` release row's
  evidence. No production switch, secret, provider send or demo registration
  is changed by this row.
- Rollback remains `WEB_PUSH_ENABLED=false` in `shared/pushNotifications.ts`;
  revocation, preview generic fallback and endpoint cleanup stay available
  when off as covered by `server/pushNotification*.test.ts`,
  `e2e/push-store.e2e.ts`, `e2e/push-revocation.e2e.ts` and the composed test
  above.
