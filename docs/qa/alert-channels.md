# Alert channels QA (ALERTS-channels-release)

This runbook records the composed proof for the released free alert channels
(Slack and Microsoft Teams) and what remains with the owner-gated WhatsApp row
(D-571, D-497). `ALERTS_CHANNELS_ENABLED = true` in `shared/alertChannels.ts`;
setting it back to `false` is the one-line rollback (every route answers 404
before body parsing or identity work and the settings section renders nothing).
`WHATSAPP_ALERTS_ENABLED` stays `false`: its routes answer 404 and the settings
section shows no WhatsApp option.

## What is proved

- **Settings on the real server and client bundle** (`e2e/alert-channels-release.e2e.ts`,
  real Express server, real client bundle, real MySQL 8 with `0172_alert_channels.sql`
  applied twice by `scripts/e2e-server.mjs prepare`): a signed-in seeker opens
  `/settings?section=notifications`, sees the "Alerts beyond email" section with
  the one-message-a-day and email-stays-on copy, and connects a Slack incoming
  webhook through `PUT /api/alert-channels/slack`. Only the masked hint
  (`https://hooks.slack.com/…`) is shown; the raw URL never appears in the DOM.
  Replacing with a Microsoft Teams webhook through `PUT /api/alert-channels/teams`
  shows only `https://contoso.webhook.office.com/…`. An invalid URL shows the
  validation error without echoing the value. Disconnect (`DELETE /api/alert-channels`)
  is one action and leaves `{ destination: null }`. WhatsApp is hidden and
  `POST /api/alert-channels/whatsapp/start` and `GET /api/webhooks/whatsapp`
  answer 404 while its switch is off.
- **Captures and accessibility:** 12 captures at 1280×900, 390×844 and 320×700
  for the `empty`, `error`, `connected` (Slack) and `teams` states under
  `design/goal-ui/captures/alert-channels/`; `results.json` records `overflow: 0`
  and `a11y: []` (axe WCAG 2.2 AA) for every state and width.
- **Real store and delivery with a fake transport** (same e2e file, real MySQL
  tables `alertChannelDestinations` and `alertChannelDeliveries`, real
  `createAlertChannelDelivery`, fake `fetch` returning 200/500 — zero real
  external messages): a Slack destination receives exactly one message per
  person per UTC day; the same-day rerun is `skipped` with no second POST; the
  payload carries the digest facts (company name, job title, location, links)
  and the `/alerts` and settings links, never the account email, the raw
  webhook URL or an unsubscribe token; a Teams destination receives an Adaptive
  Card (`application/vnd.microsoft.card.adaptive`); zero items send nothing; a
  500 response is recorded `failed` and never retried the same UTC day; an
  active WhatsApp destination is `skipped` before any HTTP call while
  `WHATSAPP_ALERTS_ENABLED` is false.
- **Focused suites:** `shared/alertChannels.test.ts`, `server/alertChannels.test.ts`,
  `client/src/pages/goal/settings/alertChannels.test.tsx`,
  `server/whatsappAlertDelivery.test.ts`, `server/whatsappAlertWebhook.test.ts`,
  `server/seekerJobAlerts.test.ts` and the settings suites pass with the
  released switch and its rollback pins (`ALERTS_CHANNELS_ENABLED = true`,
  `WHATSAPP_ALERTS_ENABLED = false`).

## Commands

```bash
node scripts/e2e-server.mjs prepare
pnpm build
ALERT_CHANNELS_CAPTURE_DIR=design/goal-ui/captures/alert-channels \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/alert-channels-release.e2e.ts
pnpm vitest run shared/alertChannels.test.ts server/alertChannels.test.ts \
  client/src/pages/goal/settings/alertChannels.test.tsx server/whatsappAlertDelivery.test.ts \
  server/whatsappAlertWebhook.test.ts server/seekerJobAlerts.test.ts
```

The e2e test creates its own fictional dev-auth seeker and rows and removes them
in `finally`; it never calls a real Slack, Teams or WhatsApp endpoint.

## Sanitized receipt (local run, 2026-12-18)

- **Stack:** local MySQL 8.0.46 with `0172_alert_channels.sql` applied twice
  (fresh base + drift gate), built Express server and client bundle, Node 22,
  `NODE_ENV=test`, dev-auth plane, fake transport returning 200/500.
- **Result:** `e2e/alert-channels-release.e2e.ts` — 4 tests passed (3 widths +
  the delivery proof), 18.0 s.
- **Captures:** `empty`, `error`, `connected`, `teams` at 1280/390/320 (12 PNGs)
  and `results.json` with `overflow: 0`, `a11y: []` for all 12.
- **Delivery proof:** Slack sent once then skipped on the same UTC day; Teams
  Adaptive Card sent; zero items skipped; a 500 recorded `failed` and not
  retried; WhatsApp skipped before HTTP; no raw destination, email or
  unsubscribe token in any payload or activity metadata.
- **Not claimed:** no real Slack, Microsoft Teams or WhatsApp message was sent;
  the WhatsApp provider, template, budget cap and Privacy disclosure remain
  owner-reserved for `ALERTS-whatsapp-release`.

## Rollback

Set `ALERTS_CHANNELS_ENABLED = false` in `shared/alertChannels.ts`: every
`/api/alert-channels` route answers 404 before body parsing or identity work and
`AlertChannelsSettings` renders nothing. Stored destinations and delivery rows
remain for erasure; email digest, referrer Slack review alerts, Web Push and
saved-search CRUD are unchanged. The 24 h Sentry watch follows the flip as
monitoring only (D-497).
