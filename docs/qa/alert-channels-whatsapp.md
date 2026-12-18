# WhatsApp alert channel: owner release ask and proof plan (ALERTS-whatsapp-release, D-428, D-571)

Session: `DeepSeek V4.1 Flash · 098b`, branch `agent/queue/alerts-whatsapp-release`, base `main` `a52a4c7cd` (2026-12-18).
Row: Tier 1, `owner`, packet `docs/plans/ALERTS-channels.md`. Built ahead of its hold (D-399): this branch carries the
owner ask and the release proof plan only. No switch is flipped, no paid account is created, no message is sent and no
legal text is edited by a session.

Switches and rollback (D-571 (4), (8), (9)):

- `WHATSAPP_ALERTS_ENABLED = false` in `shared/alertChannels.ts` until this release lands its flip; `false` is the one-line rollback.
- `ALERTS_CHANNELS_ENABLED = false` in `shared/alertChannels.ts` until `ALERTS-channels-release` flips the free Slack/Teams section; both switches must be `true` for any WhatsApp route, UI or send.
- `WHATSAPP_MONTHLY_MESSAGE_CAP` blank/0 refuses every send (`not_configured`/`budget_exhausted`) before any HTTP call.

## Current state (2026-12-18, verified on `origin/main` `a52a4c7cd`)

- On `main`, none of the `ALERTS-channels` rows is merged yet: `shared/alertChannels.ts`, `server/alertChannelsStore.ts`,
  `server/alertChannelsRoutes.ts`, `server/whatsappAlertDelivery.ts`, `server/whatsappAlertWebhook.ts` and
  `client/src/pages/goal/settings/alertChannels.tsx` do not exist, and `drizzle/deploy/` has no alert-channel migration
  (last file `0170_referral_proof_links.sql`).
- Dependency rows are in progress on their own branches:
  `ALERTS-channels-contracts` (validators, switches, masked hints, payload builders in `shared/alertChannels.ts`),
  `ALERTS-channels-migration` (`0172_alert_channels.sql` plus prove-it-twice e2e), `ALERTS-channels` (backend store,
  routes, delivery, WhatsApp sender/webhook, config keys) and `ALERTS-channels-ui` (settings section behind the dark
  switches).
- Therefore no composed proof can run on this branch yet. Everything under "Release-day proof" below is **UNVERIFIED**
  until `ALERTS-channels` and `ALERTS-channels-ui` merge and this row runs it on the merged tree.

## The seeker moment (D-434, D-454)

- **Who and when:** a signed-in seeker who saved a job search or watches a company and already lives in WhatsApp, where
  email is easy to miss; they choose WhatsApp explicitly in Settings, verify their own phone, and can stop it at once.
- **Want, fear, expect:** wants the same real daily digest facts (a verified insider at a watched company, or new
  matching jobs), at most one message a day; fears spam, a number exposed in logs or a third-party chat, and SkipWait
  sharing their name, resume, request text or employer secrets. Expects that connecting is optional, that email stays
  the authoritative record, and that `STOP` or Disconnect works immediately.
- **Principle:** real-value hook loop and uncertainty reduction (D-455; Eyal 2014; Hirsh, Mar & Peterson 2012) plus
  autonomy (Ryan & Deci 2000): the person opts in, sees exactly what leaves SkipWait, and can stop it in one action.
  No fake triggers, counts or urgency.
- **Would they thank us?** Yes, if the message is a concise mirror of the real digest, carries only digest facts and a
  link to `https://skipwait.me/alerts`, never a token or private field, and `STOP` stops the next message.
- **Loop (D-087):** L4 (return on a real alert at the right moment) and L6 (saved progress/return on a real match).

## What the owner is asked to approve (owner-reserved, D-031, D-428, D-434)

One paid item: **Meta WhatsApp Business Cloud API** (a Meta Business portfolio with a WhatsApp Business Account and a
dedicated phone number registered to the Cloud API). A session never creates the account, enters payment details, sends
a live message or spends anything.

| Item | Exact value the owner provides |
| --- | --- |
| Provider account and phone | Meta Business portfolio, WhatsApp Business Account, Cloud API phone number; `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_CLOUD_API_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` |
| Approved templates (`en_US`) | `WHATSAPP_VERIFY_TEMPLATE_NAME`: authentication template with the six-digit code parameter (10-minute expiry, at most five attempts, resend at most once per 60 s and 3 per person per day). `WHATSAPP_ALERT_TEMPLATE_NAME`: utility digest template carrying only digest facts (up to 10 matched jobs and watched-company insider arrivals) and a link to `https://skipwait.me/alerts` |
| Spending limit | A provider-side spending limit/budget cap in Meta Billing **and** a positive integer `WHATSAPP_MONTHLY_MESSAGE_CAP`; blank/0 refuses every send before any HTTP call |
| Privacy disclosure | Approval of any required processor wording for Meta WhatsApp Business Cloud API before the switch flips (owner-reserved; no session edits Trust & Privacy or Terms) |
| Provider secrets | Stored through the approved release secret path only, never in the repo or logs (D-059); all seven keys are declared blank in `.env.example`, forwarded in `src/worker.ts`/`wrangler.jsonc`, and pinned in `server/configContract.test.ts` by `ALERTS-channels` |

### Public price with source and date (D-087)

- **Source:** Meta, WhatsApp Business Platform pricing, <https://developers.facebook.com/docs/whatsapp/pricing>
  (fetched 2026-12-18). The page's **USD list rates** rate card is titled "Cost per message in USD on the WhatsApp
  Business Platform, effective October 1, 2026" (USD list rate card, downloaded 2026-12-18).
- **Digest template (utility category):** India **$0.0014** per delivered message (list tier 0-25,000,000/month);
  North America **$0.0034** per delivered message (list tier 0-80,000/month). Other markets are on the same card.
- **Verification-code template (authentication category):** India **$0.0014** per delivered message (list tier
  0-750,000/month); North America **$0.0034** per delivered message (list tier 0-100,000/month).
- **Volume tiers** apply to utility and authentication messages, aggregated at business-portfolio level per market
  category and reset monthly; marketing and service have no tiers. Meta's page also lists a later USD card effective
  2027-01-01 in which rates decrease for India and Indonesia — confirm the live card at provisioning time. If the
  account is billed in INR, use Meta's INR card at purchase time; no INR figure is quoted here.
- **What the app-side cap bounds:** at `WHATSAPP_MONTHLY_MESSAGE_CAP = N`, the most digest messages sent in one UTC
  month is N, at a worst-case list cost of N × $0.0014 (India) or N × $0.0034 (North America) on the utility rate,
  with the owner's provider-side spending limit as the backstop. The cap counts `status='sent'` rows in
  `alertChannelDeliveries` for the current UTC month by `sentAt`; verification-code sends during opt-in are bounded
  separately by the resend rule (one per 60 s, at most 3 per person per day) and the same provider-side limit.
  No card is charged by any session, and no real WhatsApp message is sent in QA or tests (D-428, D-547).

### The one action

In Meta Business (WhatsApp Manager and Cloud API): register the dedicated phone number, create and get approval for the
two `en_US` templates above, set the provider-side spending limit, then provide the seven values
(`WHATSAPP_CLOUD_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`,
`WHATSAPP_ALERT_TEMPLATE_NAME`, `WHATSAPP_VERIFY_TEMPLATE_NAME`, `WHATSAPP_MONTHLY_MESSAGE_CAP`) through the release
secret/config path and confirm the Privacy processor wording. The release row then runs the proof below and flips
`WHATSAPP_ALERTS_ENABLED = true`.

## Prerequisites before the flip (none done yet)

1. `ALERTS-channels-contracts`, `ALERTS-channels-migration`, `ALERTS-channels` and `ALERTS-channels-ui` merged to `main`.
2. `ALERTS-channels-release` landed with `ALERTS_CHANNELS_ENABLED = true`; `WHATSAPP_ALERTS_ENABLED` is still `false` on `main`.
3. Owner action above completed: provider account, approved templates, credentials, spending limit, cap positive
   integer, Privacy wording approved.
4. `WHATSAPP_ALERTS_ENABLED = false` refuses WhatsApp route, UI and send (dark until this row flips it).

## Release-day proof (must be captured on the exact merged head; all UNVERIFIED today)

1. **Focused fake-transport tests** (no real HTTP): `server/whatsappAlertDelivery.test.ts`,
   `server/whatsappAlertWebhook.test.ts`, `server/alertChannels.test.ts`, `server/seekerJobAlerts.test.ts`,
   `shared/alertChannels.test.ts` prove: `WHATSAPP_ALERTS_ENABLED = false` refuses route/send/UI; missing provider config
   or blank/0 `WHATSAPP_MONTHLY_MESSAGE_CAP` refuses without calling `fetch`; a successful send increments the durable
   monthly count and stops at the cap; start sends one fake template, stores only a hash of the six-digit code with a
   10-minute expiry and at most five verify attempts, resends only after 60 s and at most 3/day; verify activates only on
   a matching unexpired code; webhook GET verifies `hub.verify_token` only; POST rejects a bad/missing
   `X-Hub-Signature-256`, an oversized body and non-`STOP` messages, deactivates on valid `STOP`/`UNSUBSCRIBE`, logs no
   phone or code and sends no auto-reply; one message per canonical person per UTC day; erasure deletes destination and
   delivery rows; no raw phone, webhook URL or code in API responses, logs, audit metadata or Sentry.
2. **Composed proof with fake sender** on MySQL 8 (apply-twice migration, zero real external messages): connect phone,
   verify code, digest delivery at most once per UTC day, STOP and disconnect, cap-at-limit refusal, one failing channel
   never blocks email or another person.
3. **Captures and accessibility:** `design/goal-ui/captures/alert-channels-whatsapp/` at 1280 and 390 of the connected,
   pending-verification, verified and error states, 0 px horizontal overflow, 44 px phone targets, visible focus and
   accessible names; axe WCAG 2.2 AA clean.
4. **Exact-head required CI** green on the merged head and `main` green.
5. **The flip:** `WHATSAPP_ALERTS_ENABLED = true` in `shared/alertChannels.ts` with the pin updated in
   `shared/alertChannels.test.ts`, both flags checked together, exact-head CI green, land by merge commit (D-082,
   D-370), post-flip live readback and 24 h Sentry watch as monitoring only (D-497). Rollback is setting
   `WHATSAPP_ALERTS_ENABLED = false` (WhatsApp route, UI and send stop; `ALERTS_CHANNELS_ENABLED = false` hides the whole
   section). Deliveries stay for the monthly cap until erasure; the provider-side spending limit is the backstop.

## Verification receipt for this branch

- Current `origin/main` at claim: `a52a4c7cd`; rows `ALERTS-channels-contracts`, `ALERTS-channels-migration`,
  `ALERTS-channels`, `ALERTS-channels-ui`, `ALERTS-channels-release` are `todo` and `ALERTS-whatsapp-release` is `owner`
  in `docs/plans/assignments.json`; `git ls-remote` shows each row's branch exists with in-progress commits.
- D-571 and the packet read in full; D-572/D-573 read; no newer decision changes this row.
- Price row and rate-card title read from Meta's public pricing page and its USD list rates card on 2026-12-18.
- **Unverified:** all proof steps above (dependencies unmerged), owner provisioning, templates, Privacy wording, cap
  value and the flip itself.
