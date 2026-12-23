# ALERTS-channels-release proof (2026-12-18)

Session: `DeepSeek V4.1 Flash 1214 · e3ce`
Branch: `agent/queue/alerts-channels-release` (takeover of `new-provider-14/… · d436`'s status-only draft)
Switch: `ALERTS_CHANNELS_ENABLED = true` in `shared/alertChannels.ts`; `false` is the one-line rollback (every route answers 404 before body parsing or identity work and `AlertChannelsSettings` renders nothing). `WHATSAPP_ALERTS_ENABLED` stays `false`.

## Environment

- Real Express server built from this branch (`pnpm build`), real client bundle, real MySQL 8.0.46 on an isolated local e2e schema (`scripts/e2e-server.mjs prepare` at current `origin/main` with `0172_alert_channels.sql` applied twice and the drift gate), Node 22, `NODE_ENV=test`, local dev-auth plane, no WorkOS keys, no real Slack/Teams/WhatsApp endpoint.
- Each run creates its own fictional dev-auth seeker and rows and removes them in a `finally` block. The local run used its own database `skipwait_alerts_e3ce` on `127.0.0.1:3306` and `E2E_PORT=3115` so other sessions' `skipwait` runs were untouched; CI runs the same file through `pnpm e2e` against its `skipwait` database.

## Reproduce

```bash
node scripts/e2e-server.mjs prepare
pnpm build
ALERT_CHANNELS_CAPTURE_DIR=design/goal-ui/captures/alert-channels \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/alert-channels-release.e2e.ts
```

## What `e2e/alert-channels-release.e2e.ts` proves at 1280, 390 and 320

1. **Settings section on the real server:** a signed-in seeker opens `/settings?section=notifications` and sees "Alerts beyond email" with the one-message-a-day and email-stays-on copy; WhatsApp is hidden and `POST /api/alert-channels/whatsapp/start` and `GET /api/webhooks/whatsapp` answer 404.
2. **Validation error:** an invalid Slack URL shows "Slack incoming webhooks start with https://hooks.slack.com/" without echoing the value.
3. **Slack connect:** `PUT /api/alert-channels/slack` through the real route shows "Slack connected" and only the masked hint `https://hooks.slack.com/…`; the raw URL and its path never appear in the DOM.
4. **Teams replace:** "Replace channel" → Microsoft Teams → `PUT /api/alert-channels/teams` shows "Microsoft Teams connected" and only `https://contoso.webhook.office.com/…`; the raw URL never appears in the DOM.
5. **Disconnect:** one click on "Disconnect alert channel" leaves the form and `GET /api/alert-channels` answers `{ destination: null }`.
6. **Every state passes:** 0 px horizontal overflow and 0 axe WCAG 2.2 AA findings at 1280, 390 and 320; no page error or 5xx anywhere (shared e2e fixture guard).
7. **Real store and delivery with a fake transport:** one Slack message per person per UTC day (same-day rerun skipped, no second POST); payload carries only digest facts and the `/alerts` and settings links, never the account email, raw webhook URL or an unsubscribe token; Teams Adaptive Card; zero items send nothing; a 500 is recorded `failed` and never retried the same UTC day; an active WhatsApp destination is skipped before any HTTP call while its switch is off.

## Results

- `pnpm exec playwright test -c e2e/playwright.config.ts e2e/alert-channels-release.e2e.ts`: **4 passed** (18.0 s local), three width tests plus the delivery proof.
- 12 captures, 4 states × 3 widths; `results.json` records `overflow: 0` and `a11y: []` for all 12:
  `empty`, `error`, `connected`, `teams` at 1280, 390 and 320.
- Focused contract, route, store, UI, WhatsApp and sweep tests pass with the released switch and its rollback pins.
- Full gate (check, token audit, migration lint, deploy triggers, full Vitest, production build) and required CI on the exact merged head are recorded in the pull request; the 24 h Sentry watch follows the release flip as monitoring only (D-497).

## Captures (`design/goal-ui/captures/alert-channels/`)

- `empty-{1280,390,320}.png` — the released section with no connected channel and the Slack/Teams choice.
- `error-{1280,390,320}.png` — the invalid Slack URL validation error.
- `connected-{1280,390,320}.png` — Slack connected with the masked hint and Disconnect/Replace actions.
- `teams-{1280,390,320}.png` — Microsoft Teams connected with the masked hint.
- `results.json` — per-state width, overflow and axe results.

## Unverified

- Canonical deploy of the flip and the live readback on `https://skipwait.me` (pending landing and deploy).
- Real Slack/Teams message delivery to a live workspace (the proof uses a fake transport; no real external message is sent by a session).
- WhatsApp remains owner-gated (`WHATSAPP_ALERTS_ENABLED = false`; `ALERTS-whatsapp-release`).
- The 24 h Sentry watch is post-flip monitoring only and keeps nothing open (D-497).
