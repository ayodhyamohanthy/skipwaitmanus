# SkipWait — WhatsApp Cloud API runbook

Number: **+91 95130 64808** (API form `919513064808`)
Brand: SkipWait / skipwait.me · legal operator: Breakthrough Labs (sole proprietorship)
Purpose: transactional referral alerts only — utility templates, no marketing.

**Status: nothing exists at Meta.** No Meta app, no WhatsApp Business Account (WABA), no
registered number, no templates. The app side, however, is already built and switched off:
see the correction at the head of section 4. Rebuilt 2026-12-24 from Meta's current public docs
(`developers.facebook.com/documentation/business-messaging/whatsapp/…`, index at
`…/whatsapp/llms.txt`). Registration is free; sending is charged per delivered message.

---

## 1. What already exists, checked live 2026-12-24

| Thing | State |
| --- | --- |
| Facebook / Meta session in any cloud browser config | **None.** Four configs available; the one that reached facebook.com last (29 h ago) closed **not signed in**. The others have never signed in there. |
| Vault entry `WhatsApp webhook verify token - skipwait.me` | Exists (username + password set). Keep it; the webhook step uses it. |
| Webhook endpoint on the live app | **Already built, switched off.** `server/whatsappAlertWebhook.ts` registers `GET`/`POST /api/webhooks/whatsapp` (verify challenge, HMAC check, STOP handling) but answers 404 while `WHATSAPP_ALERTS_ENABLED = false` in `shared/alertChannels.ts`. |
| Meta app / WABA / phone number ID / templates | None. |
| Code that sends a WhatsApp message | None. |

So the console is unreachable without him. There is no password I hold, and I will not
attempt a sign-in I cannot complete.

---

## 2. What only he can supply, in the order it is needed

Two of these are credentials. Two are his data and his money, which no credential can stand in for.

### The decision that sets the shape (answer first)

Everything Meta needs sits behind his personal Facebook login. There is no session saved.
Two ways through:

- **Option A — he drives the console (recommended).** Four screens in his own browser,
  about ten minutes, no password leaves his machine, no automated sign-in on his account.
  He hands back one token and two IDs. This is what the rest of this runbook assumes.
- **Option B — he hands over the login.** He sends the Facebook email address in chat and
  the password through a vault link, and I drive `business.facebook.com`. Faster for him,
  but Facebook flags automated sign-ins from a server and the penalty lands on his
  **personal** account (checkpoint lock, and in the worst case a disabled account).
  Platform guidance is to avoid operating facebook.com through a browser I drive. I would
  only do this if he says so knowing that.

### The list

| # | Item | Why it is needed | How it reaches me |
| --- | --- | --- | --- |
| 1 | **His yes on taking 9513064808 off the WhatsApp Business app** | Meta will not accept a number that is live on WhatsApp or the WhatsApp Business app. Removing it **erases that app's chat history and business profile on that number**. He does the removal on his own phone (WhatsApp Business → Settings → Account → Delete my account). Nothing else can proceed until this is done. | One line in chat |
| 2 | **The SMS or voice code sent to 9513064808** | Proves he owns the number when it is added to the WABA. | He types it into the Meta screen himself under Option A, so I never need it. Under Option B he sends it to me the moment it arrives (ephemeral, one use) |
| 3 | **The permanent system-user token** | The only credential the app needs. Sends messages and manages templates forever, with no user present. | He pastes it into a vault link I send. Never into chat |
| 4 | **Messaging account ID and phone number ID** | Two numbers shown on the API Setup screen. With them I create templates and register the number. | Copy-paste in chat (not secrets). If he misses one I can recover both from the token |
| 5 | **A payment method in Billing Hub** | As of **1 Oct 2026** Meta charges for utility messages sent outside a 24-hour customer-service window, which is exactly what a referral alert is. Meta's own notice: businesses with no payment method on file stop receiving delivery of the newly charged categories. Registration stays free; this only pays for messages actually delivered. | He adds the card himself. **His money, his card** — I will not add one |
| 6 | **The display name for the number** | Shown as the sender. Must follow Meta's display-name guidelines or approval is refused. I recommend **SkipWait**. | One word in chat, or silence = SkipWait |

Not on this list, deliberately:

- **Business verification (GST / incorporation documents) is not needed to go live.** A new
  business portfolio starts at **250 unique recipients per rolling 24 hours**, shared across
  the portfolio, which is far above referral-alert volume. Verification is one route to
  2,000 and can wait.
- **No card for the Meta app itself**, no setup fee, no per-number fee.
- **Templates are mine to create** over the API once the token exists.

---

## 3. Click path — business.facebook.com to a registered number

Menu labels are moving: Meta is splitting the old WABA into a **WhatsApp account** (holds the
number) and a **Messaging account** (holds templates and billing). Labels may read either way
depending on where his portfolio sits in that rollout. Both names mean the same box on screen.

**Step 1 — create the app.** `developers.facebook.com/apps` → **Create App** → app name
(`SkipWait Alerts`) and contact email → use case **"Connect with customers through WhatsApp"**
→ Next → select the business portfolio (Breakthrough Labs, or create it here) → Next →
review → **Create app**. He lands on *Customize use case → Connect on WhatsApp → Quickstart*.

**Step 2 — connect the Messaging account.** Click **Start using the API** → API Setup page.
Under *connect your app to a Messaging account*: pick an existing one or **Create a WhatsApp
Business account** (name it `SkipWait`, category *Business*). **Copy the Messaging account ID**
shown in the panel.

**Step 3 — add the production number.** Still on API Setup: **Add phone number** → display name
`SkipWait`, business category, description → number `9513064808` → choose **SMS** or **voice
call** → enter the code → the number appears with a **Phone number ID**. Copy that ID.
(Meta offers a free test number too; ignore it — it can only message five verified
recipients.)

If Meta refuses the number, it is still on the WhatsApp Business app. That is item 1.

**Step 4 — register the number (API, mine).** A number added to a WABA is not usable until it
is registered. This cannot be done in WhatsApp Manager; it is an API call only:

```bash
curl -X POST 'https://graph.facebook.com/v23.0/<PHONE_NUMBER_ID>/register' \
  -H 'Authorization: Bearer <SYSTEM_USER_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{"messaging_product":"whatsapp","pin":"<6_DIGIT_PIN>"}'
```

`pin` is the number's two-step-verification PIN: if 2FA is already on, it must be the existing
PIN; if not, whatever 6 digits are sent become the PIN. I will generate the 6 digits, store
them in the vault as their own entry, and report that they exist — not the digits themselves.
Meta allows **10 registration attempts per number per 72 hours**; after that the number is
locked for 72 hours, so the PIN is checked before the call, not retried after a failure.

**Step 5 — the permanent system-user token.** `business.facebook.com/settings` → **System
users** → **Add** → name `skipwait-alerts`, role **Admin** → **Assign assets**:
- the app → *Manage app*, **Full control**
- the WhatsApp account → *Manage WhatsApp Business accounts*, **Full control**
- the Messaging account → *Manage*, **Full control**

Reload until the app shows *Full control*, then **Generate token** → select the app →
**Token expiration: Never** → tick `business_management`, `whatsapp_business_management`,
`whatsapp_business_messaging` → **Generate token** → copy it once (Meta never shows it again).

That is the single credential the product needs. If he only ever has patience for one step,
this is the one.

**Step 6 — billing.** WhatsApp Manager → **Account tools → Billing** (Billing Hub) → add the
payment method, currency **INR**. India billing localization means INR accounts must exist
before 1 Jan 2027 anyway.

**Step 7 — templates (mine, via API).** Section 4. Review usually lands inside an hour and can
take up to 24; approval email goes to the portfolio's admins.

**Step 8 — webhook (mine, code).** Build `POST https://skipwait.me/api/whatsapp/webhook`,
verify with the existing vault token, subscribe to the `messages` field. Needed to see
delivered / read / failed statuses, inbound replies, and STOP opt-outs. Nothing exists today.

---

## 4. The two utility templates

> **CORRECTION, 2026-12-24.** The two referral-event templates first drafted in this section
> were wrong: they duplicated a feature that is not what the code sends. The channel that is
> already built (`shared/alertChannels.ts`, `server/whatsappAlertDelivery.ts`) sends exactly
> two templates, and neither is a referral event:
>
> | Runtime name | Category | What it is |
> | --- | --- | --- |
> | `WHATSAPP_ALERT_TEMPLATE_NAME` | utility | the once-a-day seeker digest (watched companies + new job matches + a link to /alerts) |
> | `WHATSAPP_VERIFY_TEMPLATE_NAME` | **authentication** | the 6-digit phone-verification code |
>
> Their exact Meta definitions now live in `meta-templates.mjs` beside this file, are checked
> by `parity.test.mjs` against the real code, and are submitted with
> `node submit-templates.mjs --apply`. Per-event referral alerts ("someone asked you for a
> referral") are a different, unbuilt thing: they need new templates, new call sites, and a
> request-detail route. Do not create the two payloads below.
>
> The reference below is kept only for the mechanics it explains (the URL button variable, the
> dangling-parameter rule, the sample values).


Both are `category: utility`, language `en`, positional parameters (`{{1}}` style), no
marketing language, body starts and ends on text rather than a parameter (Meta rejects
dangling parameters). Submit with the sample values below — Meta requires an example for
every variable.

**Template 1 — `referral_request_received`** (to the referrer: someone asked you for a referral)

```json
{
  "name": "referral_request_received",
  "language": "en",
  "category": "utility",
  "components": [
    {
      "type": "header",
      "format": "text",
      "text": "New referral request"
    },
    {
      "type": "body",
      "text": "Hi {{1}}, someone asked you for a referral to {{2}} for the {{3}} role. Review the ask and accept, decline, or reply with a question.",
      "example": {
        "body_text": ["Rahul", "Wipro", "Product Designer"]
      }
    },
    {
      "type": "footer",
      "text": "skipwait.me · Reply STOP to opt out"
    },
    {
      "type": "buttons",
      "buttons": [
        {
          "type": "url",
          "text": "Review the ask",
          "url": "https://skipwait.me/inbox?ask={{1}}",
          "example": ["01JQ4Z8X2K9M3N7P"]
        }
      ]
    }
  ]
}
```

**Template 2 — `referral_request_answered`** (to the seeker: the referrer responded)

```json
{
  "name": "referral_request_answered",
  "language": "en",
  "category": "utility",
  "components": [
    {
      "type": "header",
      "format": "text",
      "text": "Your referral request"
    },
    {
      "type": "body",
      "text": "Hi {{1}}, your referral request to {{2}} is now {{3}}. Open skipwait.me to see what they said and what happens next.",
      "example": {
        "body_text": ["Ayu", "Wipro", "accepted"]
      }
    },
    {
      "type": "footer",
      "text": "skipwait.me · Reply STOP to opt out"
    },
    {
      "type": "buttons",
      "buttons": [
        {
          "type": "url",
          "text": "See what they said",
          "url": "https://skipwait.me/requests?ask={{1}}",
          "example": ["01JQ4Z8X2K9M3N7P"]
        }
      ]
    }
  ]
}
```

### The URL button variable, precisely

- A template URL button carries **exactly one** variable, and it must sit **at the end** of the
  URL string: `https://skipwait.me/inbox?ask={{1}}`. Meta appends the send-time value to that
  prefix. It cannot go in the middle of a path.
- At creation, `example` is a one-element array holding a **sample value of the variable only**
  (`["01JQ4Z8X2K9M3N7P"]`), not the whole URL.
- At send time the value is percent-encoded by the caller. A space becomes `%20`, `:` becomes
  `%3A`. An unencoded character fails URL validation and the send errors.
- Button label is capped at 25 characters. Both labels above fit.

**Honest caveat on the destination.** `/inbox` and `/requests` are real routes on skipwait.me
(they appear in `robots.txt`), but the app has no per-request page yet: `app/src/routes/thread.tsx`
is a hard-coded preview with no route parameter. So the `ask=` value is carried for the app to
pick up later; until a request-detail route exists the button lands on the right list, not the
right row. Worth fixing in the app rather than changing the template, because changing a URL
button means resubmitting it for review.

---

## 5. Send payloads

**Template 1, to a referrer:**

```bash
curl -X POST 'https://graph.facebook.com/v23.0/<PHONE_NUMBER_ID>/messages' \
  -H 'Authorization: Bearer <SYSTEM_USER_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{
    "messaging_product": "whatsapp",
    "recipient_type": "individual",
    "to": "919876543210",
    "type": "template",
    "template": {
      "name": "referral_request_received",
      "language": { "code": "en" },
      "components": [
        { "type": "body", "parameters": [
            { "type": "text", "text": "Rahul" },
            { "type": "text", "text": "Wipro" },
            { "type": "text", "text": "Product Designer" }
        ]},
        { "type": "button", "sub_type": "url", "index": "0", "parameters": [
            { "type": "text", "text": "01JQ4Z8X2K9M3N7P" }
        ]}
      ]
    }
  }'
```

**Template 2, to a seeker:**

```bash
curl -X POST 'https://graph.facebook.com/v23.0/<PHONE_NUMBER_ID>/messages' \
  -H 'Authorization: Bearer <SYSTEM_USER_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{
    "messaging_product": "whatsapp",
    "recipient_type": "individual",
    "to": "919876543210",
    "type": "template",
    "template": {
      "name": "referral_request_answered",
      "language": { "code": "en" },
      "components": [
        { "type": "body", "parameters": [
            { "type": "text", "text": "Ayu" },
            { "type": "text", "text": "Wipro" },
            { "type": "text", "text": "accepted" }
        ]},
        { "type": "button", "sub_type": "url", "index": "0", "parameters": [
            { "type": "text", "text": "01JQ4Z8X2K9M3N7P" }
        ]}
      ]
    }
  }'
```

`to` is the recipient in full international form, digits only, no `+`. Body parameters are
positional and must be sent in template order; button `index` `"0"` is the first button.

---

## 6. Rules the product has to respect

- **Opt-in is mandatory.** WhatsApp policy requires permission before messaging, obtained with
  the business named and the kind of message stated. The app needs a WhatsApp opt-in — a phone
  number field plus a tick box on the seeker and referrer profiles, not a silently reused
  sign-in number.
- **Utility, not marketing.** No offers, no "join SkipWait", no upgrade nudges in these
  messages. Meta re-categorises a utility template containing promotional text as marketing,
  which costs about eight times more and risks the template being paused.
- **The STOP footer creates a duty.** If the footer says reply STOP, the webhook has to catch
  STOP and suppress that number. Do not ship the footer before the handler exists.
- **A 24-hour customer-service window** opens whenever the user messages the number. Utility
  messages inside that window are still charged from 1 Oct 2026, so there is no free shortcut
  worth engineering.
- **Direct Send is not available to us.** It sends utility messages with no pre-approved
  template, but it requires a messaging limit of 100,000 or unlimited. A new portfolio starts
  at 250. Templates it is.
- **Keeping the WhatsApp Business app alongside the API ("coexistence") is not available to
  us either.** It requires being a Tech Provider or Solution Partner. That is why the number
  has to leave the app.

---

## 7. Costs

Registration is free. Sending is charged per delivered message, by category and by the
recipient's country, and only when delivered. Utility messages to India sit on Meta's INR rate
card; the figure quoted to him on 23 Dec was about 11 paise a message, and Meta updated 40
rates on 1 Oct 2026, so the exact current rate should be read off the INR card at setup rather
than assumed. At referral-alert volume this is a few rupees a month. Inbound messages from
users are free.

---

## 8. What happens the moment the token lands

1. `GET /<MESSAGING_ACCOUNT_ID>/phone_numbers` — confirm the number and its `id`, `verified_name`, `name_status`.
2. `POST /<PHONE_NUMBER_ID>/register` with the vaulted PIN.
3. Create both templates; poll `message_template_status_change` until `APPROVED`.
4. Build and deploy the webhook, verify against the vault token, subscribe to `messages`.
5. Send template 1 to his own number as the first live message, then to mine, and report what
   arrived with a screenshot of the phone.

Roughly forty minutes once the token exists, plus Meta's template review.

---

## 9. Open decisions

- Option A or Option B for the console (section 2).
- Display name `SkipWait` — confirm or replace.
- His yes on removing the number from the WhatsApp Business app, which erases that app's chats.
- Payment method in Billing Hub — his card, his call.
