# WhatsApp alerts: what was asked, what already existed, what is new

Written 2026-12-24. Covers the two things main asked for: build the parts that need nothing
from the founder, and say whether the per-request page gap blocks the templates.

**Three things a successor cannot infer from the code:**

1. **The daily digest is v1, and per-event referral alerts are not built** — nothing in this directory or the repo sends an alert for a referral event.
2. **The number question is open with the founder** — moving 9513064808 onto the API erases the WhatsApp Business app on the support line published on /contact; putting a spare number on the API leaves support working.
3. **Nothing has been submitted to Meta**, so template acceptance is unproven and the two definitions here are validated against Meta's documented rules, not approved by Meta.

## The headline

Most of what was asked for is **already built in the repo and switched off**. Building it
again would have been duplicate work, so this run verified it instead and filled the one real
hole.

| Asked for | Reality |
| --- | --- |
| `/api/whatsapp/webhook` with the verify handshake | **Already exists.** `server/whatsappAlertWebhook.ts`: GET answers `hub.challenge` only against the configured token, POST checks `X-Hub-Signature-256` HMAC-SHA256 over the bounded raw body before parsing, acts only on STOP/UNSUBSCRIBE, logs no phone or body. Path is `/api/webhooks/whatsapp`, not `/api/whatsapp/webhook` — that is why the live probe 404'd, and it would 404 anyway while the flag is off. Tested by `server/whatsappAlertWebhook.test.ts`. |
| the send path behind the permanent token | **Already exists.** `server/whatsappAlertDelivery.ts`: two sends (`sendDigest`, `sendVerificationCode`), 10 s timeout, fails closed before any HTTP call when the token, phone number ID, template name or monthly cap is blank, no logging of keys or numbers. Tested by `server/whatsappAlertDelivery.test.ts`. |
| the two templates as code, one command to submit | **Did not exist.** The code reads `WHATSAPP_ALERT_TEMPLATE_NAME` and `WHATSAPP_VERIFY_TEMPLATE_NAME` but no file anywhere said what those templates contain. That is the gap this run filled: `meta-templates.mjs` + `submit-templates.mjs`. |

Everything sits behind `WHATSAPP_ALERTS_ENABLED = false` in `shared/alertChannels.ts`, which is
the owner gate for `ALERTS-whatsapp-release` (`docs/plans/ALERTS-channels.md` §9,
`docs/qa/alert-channels.md`).

## What is new here

- **`meta-templates.mjs`** — the two Meta template definitions, written to match the send
  payloads the code already produces, plus a validator encoding Meta's documented creation
  rules (dangling parameters, sequential numbering, header/footer limits, button label length,
  the URL variable having to sit at the end, authentication-template shape).
- **`submit-templates.mjs`** — `node submit-templates.mjs` validates and prints the exact JSON;
  `--apply` creates whatever is missing against
  `POST /<WHATSAPP_BUSINESS_ACCOUNT_ID>/message_templates`. Idempotent: it lists existing
  templates first and leaves a matching name+language alone, so a re-run after a partial
  failure is safe. Never prints the token.
- **`parity.test.mjs`** — eight tests. The important ones load the shipping
  `shared/alertChannels.ts` (its two imports stubbed at load time) and the shipping
  `server/whatsappAlertDelivery.ts` straight from the repo, and call `buildWhatsAppDigestTemplate`,
  then assert its parameter count, order, language and button value equal the template
  definition. A drift in either direction fails the test rather than failing every live send
  after Meta has approved the template.
- **No vendored copies.** The lane this came from ran against copies under `vendor/`; they are
  gone, so the test reads the files that ship. A copy that can drift from the code is exactly
  what this test exists to catch. Run it from the repo root:
  `node --test docs/whatsapp/parity.test.mjs`.

Run:

```bash
cd /workspace/skipwait-whatsapp
node --test parity.test.mjs          # 6/6 pass, real builder executed
node submit-templates.mjs            # dry run, prints both POST bodies
```

## The per-request page question

**Not a blocker. Do not delay the templates for it.**

The URL button on the digest template points at `https://skipwait.me{{1}}` and the code sends
`/alerts`. `client/src/pages/Alerts.tsx` exists, so the button lands on a real page. The
per-request route gap I flagged earlier only matters for per-event referral alerts, which are
not what is built. Nothing about these two templates depends on a request-detail page.

## Findings that change the plan

1. **The built feature is a daily digest, not per-event referral alerts.** The code sends at
   most one alert per person per UTC day, built from digest facts (watched companies, new job
   matches). Per-event referral alerts ("someone asked you for a referral") do not exist in
   any channel, not just WhatsApp. If that is the intended use, it is new work: new templates,
   new call sites, and the request-detail route.
2. **The verification template has to be `authentication`, not `utility`.** It sends a 6-digit
   OTP, which is an authentication message; Meta fixes the body text for those and expects an
   OTP button. The code's send payload (`sub_type: "url"`, `index: "0"`, code as the parameter,
   code appearing twice) is exactly Meta's copy-code shape, so the code is right and only the
   template definition had to be classified correctly. `code_expiration_minutes: 10` matches
   `WHATSAPP_VERIFY_CODE_TTL_MS`.
3. **The digest template carries a real categorisation risk.** It is submitted as `utility`.
   Meta re-categorises a utility template as marketing when the content looks promotional, and
   marketing costs several times more. A recurring digest of job matches sits close to that
   line. Mitigations already in the copy: no offers, no upgrade nudge, no "join now", and it
   only fires when new items actually match. Worth watching the quality rating after the first
   week rather than discovering it at the first invoice.
4. **One code tweak worth making** (`shared/alertChannels.ts`, `summaryLine`): the generated
   summary already reads `SkipWait daily alert: …`, so the template body has to lead with
   something else to avoid saying the same thing twice. Dropping the prefix from `summaryLine`
   would let the template open on the summary itself. Recommended, not required.
5. **The STOP footer is safe to ship** because the webhook already handles STOP and
   UNSUBSCRIBE by deactivating the destination. The duty exists and is met.
6. **Env vars the release needs**, all already declared blank in `.env.example` and pinned in
   `server/configContract.test.ts`: `WHATSAPP_CLOUD_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
   `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (already in the vault),
   `WHATSAPP_ALERT_TEMPLATE_NAME=skipwait_alerts_digest`,
   `WHATSAPP_VERIFY_TEMPLATE_NAME=skipwait_verify_code`, `WHATSAPP_MONTHLY_MESSAGE_CAP`.

## What is unverified

- Nothing has been submitted to Meta. Both templates are validated locally against Meta's
  documented rules and match the code, but Meta's reviewer is the only authority on acceptance.
- The URL button `https://skipwait.me{{1}}` with the variable as the whole path is the shape
  the code implies. It satisfies the documented rule (variable at the end) but a reviewer can
  still refuse it; the fallback is a full URL with a query variable, which needs a one-line
  code change.
- No message has been sent, and the digest categorisation risk above is a judgement, not a
  measurement.
- The repo was read, not built: `parity.test.mjs` executes the shipping `alertChannels.ts` and
  `whatsappAlertDelivery.ts` directly, which is strong evidence for the builders, but the
  repo's own vitest suite was not run here.

---

## Release decisions taken 2026-12-24

**Scope: the daily digest is v1.** It fires only when new items match, it is already built and
tested, and it is enough to prove the channel. **Per-event referral alerts are explicitly
deferred** and are the next step after the digest is live and its quality rating is known.
Nothing in this directory builds them.

**`patches/0001-summaryline-whatsapp-lead.patch`** stops the message naming SkipWait twice. It
gives `summaryLine` a default prefix argument and passes `""` from the WhatsApp builder only,
so the released Slack and Teams messages are byte-identical. The template body now opens
`Today on SkipWait: {{1}}`, which renders as "Today on SkipWait: 2 watched companies with a
verified insider and 3 new job matches". The patch is applied to the shipping code in this
change, so `parity.test.mjs` tests the pair: template and code together.

**`check-template-health.mjs`** is the week-one watch, and it prints numbers rather than
impressions: each template's status, category and quality score, then the phone number's
quality rating and display-name status. It exits 1 if the digest is held as anything but
UTILITY or either template is not APPROVED, so it can run as a scheduled check.

```bash
WHATSAPP_CLOUD_API_TOKEN=... WHATSAPP_BUSINESS_ACCOUNT_ID=... WHATSAPP_PHONE_NUMBER_ID=... \
  node check-template-health.mjs
```

The number to report is `quality_score` on the digest template and `quality_rating` on the
number. The category field is the early warning: if it reads MARKETING, Meta re-categorised it
and every message costs several times more.
