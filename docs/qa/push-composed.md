# Push composed proof QA (PUSH-composed-proof)

This runbook records the isolated composed push journey proved by
`e2e/push-composed.e2e.ts` (D-575, D-179, D-427/D-435). It runs on the local
stack only: real Express push routes, real server producers/store/worker, real
MySQL 8 with `0143_browser_push.sql`, fictional non-sandbox accounts, a
synthetic VAPID transport (no network call) and the shipped
`client/public/sw.js` in a real Chromium service worker. `WEB_PUSH_ENABLED`
stays `false`; no production code, switch, schema, env key, real provider call
or sandbox account is involved.

## What is proved

- **Covered request creation is atomic and keyed.** `createCompanyReferralRequest`
  (real producer) writes one in-app notice and exactly one `referrer_request`
  outbox event for the reachable verified employee, in the same transaction; the
  event's `notificationId` is that notice. A blocked colleague and a verified
  employee at another company get no event. Replaying the same idempotency key
  emits no second event or notice.
- **Worker handoff.** `drainPushNotifications` admits the pending event once,
  creates one delivery and sends one zero-body POST through the synthetic VAPID
  transport: `Authorization: vapid t=…`, `TTL: 60`, `Urgency: normal`, empty
  body. The delivery is recorded `accepted`; the event is `admitted`.
- **Shipped `sw.js` preview and click.** A real Chromium service worker runs
  `client/public/sw.js` with the opaque IndexedDB binding. A synthetic `push`
  event (with a payload canary) makes the worker POST the exact binding to
  `/api/push/preview`; the real route answers `private, no-store` 200 with
  `{ version: 1, kind: "referrer_request", companyLabel }` and the notification
  shows `New referral request at <Company>` → `/queue`. The pitch, payload
  canary, subscription id and request id never appear in the notification or the
  preview request body. A real `notificationclick` focuses/navigates the same
  origin to `/queue`; an off-origin destination falls back to `/alerts`.
- **Seeker status return.** The referrer claims and approves the request; the
  real transition enqueues one `seeker_accepted` event for the seeker. The
  worker handoff sends it, the seeker's service worker shows
  `Update on your referral request` → `/alerts`, and the click lands on
  `/alerts` where the seeker's request status reads `approved`.
- **Release path and quiet hours.** A claimed request declined by the referrer
  releases the ask to colleagues: the unblocked colleague gets one
  `referrer_released` event. With the colleague's quiet hours covering the push
  clock, the drain admits the event and defers the delivery to the exact quiet
  end (no transport call); the drain at the quiet end sends it once and records
  `accepted`.
- **Blocked / cross-company denial and hidden-company fallback.** The blocked
  colleague and the other-company employee get no event; a foreign session
  presenting another owner's subscription id gets the generic preview; a hidden
  company returns the generic preview and restoring `listed` returns the safe
  company label again.
- **Offline wake.** With the browser context offline, the worker's preview fetch
  fails and the notification falls back to `SkipWait` / `Open SkipWait to check
  your updates.` → `/alerts`.
- **One-tap off and all-device revoke.** `DELETE /api/push/subscriptions/:id`
  through the real route answers `{ version: 1, state: "off" }`; the row is
  `revoked` with the encrypted endpoint envelope and key fingerprint cleared, and
  the next wake is generic. `revokePushBindingsTx` revokes the seeker's binding
  the same way; no further transport call happens.

## Commands

```bash
node scripts/e2e-server.mjs prepare
pnpm build
pnpm exec playwright test -c e2e/playwright.config.ts e2e/push-composed.e2e.ts
```

The test builds its own in-process Express app (the real
`registerPushNotificationRoutes` with a synthetic ready config and the real
database) and serves the shipped `sw.js` plus the fixed `/queue` and `/alerts`
destinations; it does not need the real server's push switch on. The Playwright
config's web server still starts the ordinary e2e server for the shared
harness. The test seeds fictional rows with a unique suffix and removes them in
`finally`.

## Sanitized receipt (local run, 2026-12-18)

- **Stack:** local MySQL 8.0.46, prepared e2e database with
  `0143_browser_push.sql`; synthetic P-256 VAPID key pair and AES-256-GCM
  endpoint key generated per run; synthetic transport returning 201 with no
  network call; Chromium service worker running the shipped `sw.js`.
- **Result:** 1 test passed (`e2e/push-composed.e2e.ts`), 4.7 s.
- **Counts:** 4 outbox events across the journey (referrer request, seeker
  accepted, referrer released, seeker reopened), 3 synthetic transport calls
  (referrer A, seeker, referrer B after quiet end), 7 preview route hits.
- **States observed:** referrer preview `referrer_request`; seeker preview
  `seeker_update`; foreign preview `generic`; hidden-company preview `generic`;
  offline fallback `generic`; one-tap off `off`; revoke `revoked`.
- **Captures (1280×900, 390×844, 320×700):** `queue-1280.png`,
  `alerts-1280.png`, `queue-390.png`, `alerts-390.png`, `queue-320.png`,
  `alerts-320.png` under `e2e/.results/push-composed/` (gitignored local
  artifacts), with `receipt.json` beside them. No email, name, endpoint,
  subscription id or request id is recorded in the receipt.
- **Not claimed:** this proves worker and route behaviour with a synthetic
  transport only. It is not a real push service, OS display or physical-device
  proof.

## What remains with the release row

Protected VAPID/encryption key attestation (no values), founder Privacy review
of packet §4, real provider/OS delivery and click on desktop, Android and
installed iOS devices (founder-owned), canonical readiness and the seven release
lights, and the live readback. `WEB_PUSH_ENABLED` stays `false` throughout.
