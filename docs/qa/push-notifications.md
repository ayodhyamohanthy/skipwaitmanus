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

## Release checkpoint — 2026-12-18

**OFF (`WEB_PUSH_ENABLED=false`).** D-575 resolved the former §9 scope conflict: the §7 sandbox exclusion stands, the manual `mode=push` run checks release identity, `/api/push/state` and Settings consent at 1280/390/320 only (no source push, no subscription registration), and the composed source-notification → outbox → worker handoff → preview/click → fixed same-origin `/queue` or `/alerts` → seeker status return → quiet/offline/blocked denial → one-tap off/revoke proof runs on the isolated local stack in `PUSH-composed-proof` (`docs/qa/push-composed.md`, done 2026-12-18). No sandbox exception, dispatch or activation.

- **QA:** [#2848](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2848) merged as [abe973cd4](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/abe973cd41bfa36dee6259d13acb53e8f4a7592e). [Main CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50185558904/job/154769268606) passed 34 migration, 4 store, 3 revocation and 1 synthetic browser worker test, not real delivery.
- **Migration:** [Deploy](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48666824282/job/149587499217) at [3cd3bbc77](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/3cd3bbc773b4e4b90b40523a87ebc55342952f93/drizzle/deploy/0143_browser_push.sql) logged `apply 0143_browser_push.sql`; gate passed (1 applied). Git SHA-256 then and now: `9de2a0a883841f98475d0b5ed2730fad11b5ec78995ca092dcdc04c865684748`. No live ledger read.
- **Public probe, 2026-12-17 23:55 UTC:** API and web [edfc51a91](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/edfc51a9190c85da6a4686c4be7dad0920f873c8), before #2848. The first health read returned a non-JSON gateway disconnect (cause unknown). `/api/health` and `/api/health/ready` then returned 200 (`schemaReconciled: true`, ready). `/api/push/state` returned 200 `private, no-store`, schema-valid `unavailable` / `disabled`.

**Remaining release inputs are founder-gated (D-575, D-434 (3), D-547); none is claimed done here:**

1. **Protected key attestation (names only, never values):** `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY` and `PUSH_ENDPOINT_ENCRYPTION_KEY` provisioned through the authorized secure path and forwarded to the Worker/container; attest availability and key ID without printing values.
2. **Privacy review:** founder decision on the exact TrustPrivacy sentences and new push processing facts listed in [packet §6](../plans/PUSH-notifications.md#privacy-review-for-the-founder-d-575-d-434-3-listed-for-decision-never-edited-here). No live Privacy text edits without the founder's yes.
3. **Real device proof:** on supported desktop browser, Android Chrome and installed iOS PWA, record browser/OS versions, date, and observed result for: enable in Settings, one real provider notification received and shown (safe copy or fixed generic fallback), authorized click opens fixed same-origin `/queue` or `/alerts`, and one-tap off clears the endpoint and stops sends. Synthetic worker delivery in `PUSH-composed-proof` is not this proof.
4. **Canonical live `mode=push` run** after the switch-on deploy: release identity, `/api/push/state` available, demo seeker/referrer Settings consent at 1280/390/320 with captures; no subscription, no provider send.
5. **Flip and watch:** set only `WEB_PUSH_ENABLED=true` after items 1–4 and required CI; verify all seven release lights, exact live SHAs/readiness and the capture readback; then run the 24-hour Sentry/receipt watch as monitoring (D-497). Rollback is `WEB_PUSH_ENABLED=false`.

### Off-baseline readback — 2026-12-21 (release row, `WEB_PUSH_ENABLED=false`)

Measured from this workstation against live skipwait.me on API `d9d5eb90d` and web `1bec87b3a` (the 2026-12-18 read on API `443e9dbf5`, web `fa1d3e1e5` returned the same answers); these are the same answers the gate battery in [`docs/BUGFREE_GATE.md` §6.8](../BUGFREE_GATE.md) will re-read on every deploy:

| Probe | Answer |
|---|---|
| `GET /api/push/state` | 200, `Cache-Control: private, no-store`, `{"version":1,"state":"unavailable","reason":"disabled"}` |
| `POST /api/push/subscriptions` (same-origin, signed out) | 503 `{"version":1,"state":"unavailable","reason":"disabled"}` — fails closed on the switch before auth, storage or provider work |
| `POST /api/push/preferences` (same-origin, signed out) | 503 `{"version":1,"state":"unavailable","reason":"disabled"}` |
| `DELETE /api/push/subscriptions/:id` (same-origin, signed out, valid JSON body) | 401 `{"error":"Sign in to manage notifications on this device"}` — the authenticated off path stays available after rollback |
| `POST /api/push/subscriptions` (cross-origin) | 403 `{"error":"Use the SkipWait app to change notifications"}` |
| `POST /api/push/preview` (same-origin, signed out, valid shape) | 200 `{"version":1,"kind":"generic"}` — the fixed fallback, with no identity, database or provider read |
| `POST /api/push/preview` (cross-origin) | 403 `{"error":"Use the SkipWait app to open notifications"}` |
| `/api/health` and `/api/health/ready` | 200, `schemaReconciled: true`, state `ready` |

Mutations use the shared `isTrustedAuthPost` guard: a JSON `Content-Type` and same-origin `Origin` are required, so a curl probe without them returns 403 before the route body runs (a form POST or cross-origin JSON is refused). Nothing above is activation proof: it shows the off path is honest and closed. Items 1–5 remain the release's own evidence, and the founder-gated three (keys, Privacy, real devices) are unchanged.

