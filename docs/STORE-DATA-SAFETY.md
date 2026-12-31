# Store data safety: SDK and processor inventory

**Play Data safety / Apple App Privacy inventory · 30 Dec 2026 · STORE-sdk-inventory (D-50001).**

`docs/STORE-COMPLIANCE.md` §4 requires an SDK inventory: every dependency that collects, transmits or
stores anything, what data it receives, where it is configured, whether it is consent-gated, where
`/privacy` names it, and answers to the store deletion and encryption questions. This file is that
inventory. It changes no code, copy or legal text: `/privacy`, Terms, Refund and Cancellation wording
remain the owner's (D-434 (3)).

## How this file is built and re-checked

- **Browser third parties come from the enforced CSP.** `functions/_middleware.ts:236-261` declares
  `CLARITY_HOSTS`, `MIXPANEL_SCRIPT_HOSTS`, `MIXPANEL_CONNECT_HOSTS` and `CSP_POLICY`; the policy is
  set on every page response at `functions/_middleware.ts:557`, with `CSP_ENFORCED = true`
  (`server/securityHeaders.ts:21`). Every third-party script or connection the browser can make is
  in that list or blocked by it.
- **Script loaders.** Each browser SDK's external script comes from a client file:
  `client/src/main.tsx` (Cloudflare beacon), `client/src/components/auth/DeviceAutoPrompt.tsx`
  (Google One Tap), `client/src/lib/mixpanel.ts` (Mixpanel),
  `client/src/pages/goal/employer-billing/employerBillingData.ts` (Razorpay checkout); Clarity
  (`client/src/lib/clarity.ts`) and Sentry (`client/src/lib/sentry.ts`) arrive through their npm
  packages; Umami is an inline loader in `client/index.html`.
- **Server-side processors** come from the processors `/privacy` names
  (`client/src/pages/TrustPrivacy.tsx:57,63`) plus the outbound hosts found in server code.
- **Guard test.** `scripts/storeDataSafety.test.ts` re-parses the CSP host literals and the loader
  script hosts, and fails if any host, configuring `VITE_*` variable, the deletion answer, the
  encryption answer or the §4 pointer is missing. A host added to the CSP or a loader fails the
  test until it is recorded here.
- **Re-read live before submission.** The "configured on live" column is a dated read, not a
  standing claim: re-read `GET https://skipwait.me/`, its entry bundle and `GET /privacy`, and update
  this file with the new date, bundle path and `VITE_GIT_COMMIT_SHA`.

## Live read (29 Dec 2026 21:24 UTC)

- `GET https://skipwait.me/` → 200; entry bundle `/assets/index-CIi4Yyzj.js`.
- The bundle's inlined build config carries `VITE_GIT_COMMIT_SHA`
  `508e36cb775b568aa1f4b8fca5e9971ddfae661c`; `GET https://skipwait.me/api/health` → 200 with the
  same `commitSha`.
- `GET https://skipwait.me/privacy` → 200, 41,854 bytes: "Microsoft Clarity" ×2; "Mixpanel",
  "Google" and "Umami" ×0; "Sentry" ×4, "WorkOS" ×1, "ZeptoMail" ×1, "Azure" ×2, "Wikipedia" ×1,
  "Chargebee" ×2, "Razorpay" ×2, "PayPal" ×3, "Cloudflare" ×2.
- Every "configured on live" cell below refers to this date, that bundle path and that commit.

| Config key in the live bundle | Value on 29 Dec 2026 21:24 UTC |
| --- | --- |
| `VITE_MIXPANEL_TOKEN` | set — non-empty 32-character project token |
| `VITE_GOOGLE_ONE_TAP_CLIENT_ID` | set — non-empty 70-character Google OAuth client id |
| `VITE_SENTRY_DSN` | set — non-empty DSN on `o4511355895676928.ingest.de.sentry.io` |
| `VITE_WORKOS_CLIENT_ID` | set — non-empty WorkOS client id; `VITE_WORKOS_ENABLED` is `"true"` |
| `VITE_WEB_PUSH_ENABLED` | `"true"` |
| `VITE_CLARITY_PROJECT_ID` | `""` (not configured) |
| `VITE_ANALYTICS_ENDPOINT` | `""` (not configured) |
| `VITE_ANALYTICS_WEBSITE_ID` | `""` (not configured) |

Token, client-id and DSN values are deliberately not copied into this repo (D-059). They ship in the
public browser bundle and can be read there.

## Browser third-party inventory

Every host the enforced CSP allows, with the dependency behind it. "Consent-gated" means the
analytics cookie choice (`Accept all` / `Essential only`); sign-in and payment flows are essential and
not gated by it.

| Product | Origin host(s) | Where it loads or is called | Configuring variable → reader | Configured on live (29 Dec 2026 21:24 UTC; `/assets/index-CIi4Yyzj.js`, `508e36cb…`) | Consent-gated | Data it receives | `/privacy` naming (source line) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cloudflare Web Analytics (Insights beacon) | `static.cloudflareinsights.com` (script), `cloudflareinsights.com` (RUM POST) | `client/src/main.tsx:57-72`, `script.src` `:63` (after page load + idle) | Hardcoded `CLOUDFLARE_BEACON_CONFIG` at `client/src/main.tsx:58`; no environment variable | Yes — beacon loader is unconditional in the bundle | No | Page path/URL and Core Web Vitals / RUM measurements with technical request data | §05 line 57 names Cloudflare as host/processor ("connection and request information"); the beacon is not described separately |
| Microsoft Clarity | `clarity.ms` (from `*.clarity.ms`), `c.bing.com` | `client/src/lib/clarity.ts:1` (`@microsoft/clarity`), `Clarity.init` `:78`, called `client/src/main.tsx:90`; consent `client/src/lib/cookieConsent.ts:50-55` | `VITE_CLARITY_PROJECT_ID` → `client/src/lib/clarityConfig.ts:11-12` (`.env.example:289`) | No — `VITE_CLARITY_PROJECT_ID` is `""` | Yes — analytics storage granted only on "Accept all", denied otherwise | Page interactions, session replay, URL paths (sensitive paths excluded in `clarity.ts:8-19`), hashed internal account id (`identifyClarity`) | §05 line 58; §07 line 69 |
| Mixpanel | `cdn.mxpnl.com` (script), `api-js.mixpanel.com`, `api.mixpanel.com` (connect) | `client/src/lib/mixpanel.ts:32` (`MIXPANEL_SCRIPT_SRC`), loaded `:146-147`; initialised from `client/src/lib/cookieConsent.ts:44-49` | `VITE_MIXPANEL_TOKEN` → `client/src/lib/mixpanelConfig.ts:10-11` (`.env.example:292`) | Yes — non-empty 32-character project token | Yes — loads only after "Accept all"; "Essential only" or withdrawal opts out | Page path and journey events; no email, token, free text or person id (`mixpanel.ts:1-16`) | **Not named** — 0 occurrences on live `/privacy`; source names Clarity only |
| Google One Tap (Google Identity Services) | `accounts.google.com` (CSP `https://accounts.google.com/gsi/` in style-src, script-src, connect-src, frame-src) | `client/src/components/auth/DeviceAutoPrompt.tsx:19` (`GOOGLE_ONE_TAP_SCRIPT_SRC`), `loadGoogleScript` `:156-176`, `script.src` `:166` | `VITE_GOOGLE_ONE_TAP_CLIENT_ID` → `client/src/components/auth/DeviceAutoPrompt.tsx:283` (`.env.example:155`) | Yes — non-empty 70-character client id | No — sign-in prompt on signed-out seeker surfaces (D-510) | Google account credential (email, name, Google account id) used to sign in | **Not named** — 0 occurrences of "Google" on live `/privacy` |
| Sentry browser SDK (`@sentry/react`) | `o4511355895676928.ingest.de.sentry.io` | `client/src/lib/sentry.ts:221` (`VITE_SENTRY_DSN`), dynamic import `:226-228`, `init` `:236-259`; scheduled `client/src/main.tsx:75-81` | `VITE_SENTRY_DSN` → `client/src/lib/sentry.ts:221` (`.env.example:167`) | Yes — DSN set to the host above | No — technical error reporting; `/privacy` line 69 says essential-only does not disable it | Errors/exceptions, breadcrumbs, sampled performance traces (10%), release sha, session id; scrubbed URLs/text, `sendDefaultPii: false`, user email/ip removed (`sentry.ts:236-258`) | §05 line 57 ("Sentry records errors … with redaction …") |
| WorkOS AuthKit | `api.workos.com` | `client/src/_core/auth.tsx:4,191-203` (`@workos-inc/authkit-react`, `WorkOSAuthKitProvider`) | `VITE_WORKOS_CLIENT_ID` → `client/src/_core/auth.tsx:191` (`.env.example:151`); `VITE_WORKOS_ENABLED` (`.env.example:148`); server keys `.env.example:134-143` | Yes — client id set and `VITE_WORKOS_ENABLED` `"true"` | No — sign-in is essential | Account details and sign-in sessions (email, name, tokens) | §05 line 57 ("WorkOS runs sign-in …") |
| Chargebee | `chargebee.com` (from `*.chargebee.com`, connect-src and frame-src); custom domain `billing.skipwait.me` (`server/chargebeeCheckoutHost.ts:11-23`) | `client/src/lib/chargebeeCheckout.ts:1-3` navigates to the hosted checkout URL; checkout starts through `/api/chargebee/…` (`client/src/components/plans/PlansKitSections.tsx:127-128`, `client/src/components/plans/bandedSales.ts:11-17`, `client/src/pages/goal/skippy/GoalSkippy.tsx:13`) | Server: `CHARGEBEE_SITE`, `CHARGEBEE_API_KEY`, `CHARGEBEE_WEBHOOK_SECRET`, `CHARGEBEE_LIVE_ENABLED`, `CHARGEBEE_LIVE_SITE`, `CHARGEBEE_LIVE_DOMAIN`, `CHARGEBEE_LIVE_API_KEY`, `CHARGEBEE_LIVE_WEBHOOK_SECRET` (`.env.example:226-238`), read in `server/groupPlanProvider.ts:236,628`, `server/adminBillingCatalog.ts:65`; no `VITE_*` key | Not observable from the web bundle (server-held keys) | No — payment flow only | Card/bank details entered at the hosted checkout; transaction references, amounts, timestamps, billing email | §05 line 57; §06 line 63 |
| Razorpay | `checkout.razorpay.com` (script), `api.razorpay.com` (connect-src, frame-src), `razorpay.com` (from `*.razorpay.com`, frame-src) | `client/src/pages/goal/employer-billing/employerBillingData.ts:139-160`, `script.src` `:144` (`https://checkout.razorpay.com/v1/checkout.js`); called from `client/src/pages/goal/employer-billing/GoalEmployerBilling.tsx:95` | Server: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (`.env.example:202-207`); the client receives the order/key from the server and holds no `VITE_*` key | Not observable from the web bundle (server-held keys); the loader is in client source (`employerBillingData.ts:144`) | No — payment flow only | Order/checkout data (name, email, phone, amount) entered at Razorpay checkout | §05 line 57; §06 line 63 |
| PayPal | No direct browser host in the CSP or the client loaders; server calls `api-m.paypal.com` / `api-m.sandbox.paypal.com` | Server: `server/payments.ts:57-58,70`, `server/paymentWebhooks.ts:63`; the browser reaches PayPal through hosted checkout (`client/src/lib/paymentRoute.ts:24`) | `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET`, `PAYPAL_ENV`, `PAYPAL_WEBHOOK_ID` (`.env.example:213-220`), read in `server/payments.ts:19,57-58`, `server/paymentWebhooks.ts:63,76` | Not observable from the web bundle (server-held keys) | No — payment flow only | Order/payment details and transaction confirmations | §05 line 57; §06 line 63 |
| Umami (build-configured endpoint) | Endpoint origin from `VITE_ANALYTICS_ENDPOINT` (no fixed host; empty on live) | `client/index.html:298-322` inline loader, `script.src = endpoint + "/umami"` `:317` | `VITE_ANALYTICS_ENDPOINT`, `VITE_ANALYTICS_WEBSITE_ID` → `client/index.html:298-299`, `client/src/components/CookieConsent.tsx:29-39` (`.env.example:284-285`) | No — both `""` | Yes — loads only when stored consent is "all"; never on `/reset-password` | Page views (search string excluded via `data-exclude-search="true"`), website id, request metadata | **Not named** — 0 occurrences of "Umami" on live `/privacy` |
| Web Push (browser Push API + service worker) | Browser vendor push endpoint (no fixed third-party host in the CSP or loaders); same-origin `/sw.js` | `client/src/lib/webPush.ts:258+`; service worker registered `client/src/main.tsx:128-139`; server `server/pushNotificationRoutes.ts`, `server/pushNotificationEndpoint.ts` | `VITE_WEB_PUSH_ENABLED` → `shared/runtimeFlag.ts:51` (`.env.example:370`); server `WEB_PUSH_ENABLED`, `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_ENDPOINT_ENCRYPTION_KEY` (`.env.example:359,392-394`; `server/pushNotificationEndpoint.ts:98-101`) | Yes — `VITE_WEB_PUSH_ENABLED` is `"true"` in the bundle; server keys server-held | Notification permission prompt (browser permission), not the analytics cookie choice | Push subscription endpoint (encrypted at rest, AES-256-GCM) and keys; delivery receipts (`docs/plans/PUSH-notifications.md:182`) | **Not named** — `/privacy` does not mention push notifications or push endpoint storage |
| Usefathom (stale CSP host) | `cdn.usefathom.com` | Allowed in `script-src` and `connect-src` (`functions/_middleware.ts:253,258`), **no loader found** — `git grep "usefathom\|fathom"` matches the CSP only | None | Not loaded — no loader exists in client source | n/a | None | Not named |

## Server-side processor inventory

These run behind the API container and never load in the browser. Their live configuration is
server-held and not readable from the public bundle; the web bundle only shows whether the browser
half is switched on.

| Processor | Host(s) | Where it is called | Configuring variable → reader | Live state (29 Dec 2026) | Consent-gated | Data it receives | `/privacy` naming (source line) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WorkOS (server) | `api.workos.com`, callback `/api/auth/workos/callback` | `server/_core/workosAuth.ts:66,133,360,384,434`; `server/_core/workosLinkProof.ts:80`; `server/workosWebhooks.ts:54` | `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_WEBHOOK_SECRET`, `WORKOS_REDIRECT_URI` (`.env.example:134-143`) | Server-held; client half configured (table above) | No — sign-in essential | Account details, sign-in sessions, password management (WorkOS holds passwords, D-494) | §05 line 57 ("WorkOS runs sign-in …") |
| ZeptoMail | `api.zeptomail.com` | `server/emailDelivery.ts:60-75` (`fetch` `:69`) | `ZEPTOMAIL_API_KEY`, `ZEPTOMAIL_FROM_EMAIL`, `ZEPTOMAIL_FROM_NAME` (`.env.example:56-58`) | Server-held | No | Email address and message content | §05 line 57 ("ZeptoMail delivers verification and notification emails …") |
| Resend (legacy email fallback) | `api.resend.com` | `server/emailDelivery.ts:96-109`; `server/billingReviewOutbox.ts:38` | `RESEND_API_KEY`, `ERROR_ALERT_FROM_EMAIL` (`.env.example:161-162`) | Server-held | No | Email address and message content | **Not named** — only ZeptoMail is named on `/privacy` |
| Microsoft Azure Database for MySQL | Host from `DATABASE_URL` | `server/db.ts:351-365`; `drizzle.config.ts:8-22` | `DATABASE_URL` (`.env.example:30`), read `server/db.ts:352`, `server/_core/env.ts:4` | Server-held; production database | No | Account, referral, message, ledger and other application rows | §05 line 57 ("Microsoft Azure stores account and referral data in our database") |
| Microsoft Azure OpenAI / AI helper provider | `AI_PROVIDER_BASE_URL` origin (server-held); code fallback `https://forge.manus.im/v1/chat/completions` | `server/_core/modelRouter.ts:61-102`; `server/_core/llm.ts:221-226,425,468-473` | `AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, `AI_MODEL` (`.env.example:263-265`); legacy `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY` (`server/_core/env.ts:8-9`) | Server-held; not observable from the web bundle | No | Helper input text such as a role, note or résumé parts (`/privacy` line 57) | §05 line 57 ("Microsoft (Azure OpenAI) writes the suggestions …") |
| Wikipedia / Wikidata (Wikimedia Foundation) | `www.wikidata.org`, `en.wikipedia.org` | `server/companyDiscoverySources.ts:8-9`; `server/companyDiscovery.ts:25-26` | None — fixed URLs | Server-side | No | Company name search text only, sent from the server (`/privacy` line 57) | §05 line 57 ("Wikipedia and Wikidata … look up company names typed into company search") |
| Sentry (server) | Ingest host from `SENTRY_DSN` | `server/sentry.ts:181`; `server/_core/index.ts:24` | `SENTRY_DSN` (`.env.example:166`), `SENTRY_READ_TOKEN` (`.env.example:85`) | Server-held | No | Technical error details, scrubbed | §05 line 57 ("Sentry records errors …") |
| Cloudflare (hosting, CDN, edge, R2 document storage) | `skipwait.me` edge; `*.r2.cloudflarestorage.com` (`server/storageCloudflare.ts:29`) | `server/storageCloudflare.ts:18-33`; `server/_core/index.ts:53` selects R2, then Forge, then DB storage; deployment (`wrangler.jsonc`, `.github/workflows/deploy-pages.yml`) | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (`.env.example:41-44`); no environment variable for hosting | Production hosting live (`/api/health` `service: skipwait-api`); R2 configuration server-held | No | Connection/request information; uploaded documents in R2 (the code path decrypts browser-encrypted uploads, validates them, and stores them through the selected storage backend, `server/privateReferralRoutes.ts:451-456,463-473`) | §05 line 57 ("Cloudflare hosts and delivers the site …"); R2 document storage is not named separately (§02 says resumes stay private) |

## Deletion answer

**Store requirement.** Play Data safety requires a deletion path reachable from inside the app plus a
web link, declared in Data safety; Apple 5.1.1(v) requires a signed-in person to be able to initiate
deletion in the app and to state what is deleted, what is kept and for how long
(`docs/STORE-COMPLIANCE.md` §2).

**Answer to record in the store declaration today (30 Dec 2026): deletion is request-based, not
self-serve.** A signed-in person can start a deletion request at `/settings` > Delete account; it
files a deletion review request (`POST /api/privacy/requests/erasure`) and its confirmation states it
does not immediately delete the account, resume, payments or security records
(`client/src/pages/TrustPrivacy.tsx:73,77`; `docs/plans/PRIVACY-self-serve-account-deletion.md`
evidence). Requests are reviewed, then the existing erasure workflow runs the eight audited,
idempotent steps (`server/privacyErasure.ts`, `server/privacyErasureSteps.ts`; `ERASURE_COMPLETION_ENABLED`
is on in `wrangler.jsonc`), keeping ledger/payment/refund/invoice records with only an opaque erased
id and refusing the founder (D-400). The Play listing form has not been filled (D-1237), so no
declaration has been submitted.

**What stays open (owner-held).** The self-serve flow is row `PRIVACY-self-serve-account-deletion`
(`docs/plans/PRIVACY-self-serve-account-deletion.md`, D-2023), which builds the in-app self-serve
step, the session-only `POST /api/privacy/account/delete` route, and the public `/account-deletion`
page; it has not landed. `docs/STORE-COMPLIANCE.md` §2 records that the self-serve part fails today.
The retention sentence for records kept after erasure is owner-approved wording; no agent invents it
(D-434 (3)).

**Declaration fields this inventory supports:** deletion available = **Yes (request/review)**;
self-serve deletion = **No**; deletion URL = **none yet** (`/account-deletion` does not exist — the
`PRIVACY-self-serve-account-deletion` row adds it); data deletion requests are started inside the app
at `/settings`.

## Encryption answer

**In transit.**

- Every public page and API response is served over HTTPS; responses carry HSTS
  `max-age=15552000; includeSubDomains` (`functions/_middleware.ts:550` for Pages and API proxy,
  `functions/api/[[path]].ts:38`, and `server/securityHeaders.ts:7-17,40-42` on the API origin).
  HSTS preload is off (`HSTS_PRELOAD = false`, `server/securityHeaders.ts:10`; enabling or submitting
  preload needs the owner's approval there).
- The database connection uses TLS: Azure Database for MySQL enforces TLS and the client passes
  `ssl` explicitly (`server/db.ts:352-365`; `drizzle.config.ts:8-22`). The client uses
  `rejectUnauthorized: false`, so the channel is encrypted but the server certificate chain is not
  verified by this repo's code.
- Resume/document uploads are additionally encrypted in the browser with AES-256-GCM and decrypted
  server-side before validation and storage (`server/privateReferralRoutes.ts:451-456,763-789`).

**At rest.**

- Application data is stored in Microsoft Azure Database for MySQL (`/privacy` line 57; `server/db.ts`).
  At-rest encryption for stored rows is the Azure managed-database default (Microsoft-managed keys);
  this repository has no application-level row encryption for account/referral rows and no setting
  that overrides the Azure at-rest encryption. The owner confirms the Azure portal at-rest setting
  before submission.
- Web Push subscription endpoints are envelope-encrypted at rest with native AES-256-GCM under
  `PUSH_ENDPOINT_ENCRYPTION_KEY`, with the key not stored in the row
  (`docs/plans/PUSH-notifications.md:182`, `:86`; `server/pushNotificationEndpoint.ts:2-5`).
- Slack/Teams alert destinations are encrypted at rest (`docs/plans/ALERTS-channels.md:15,88`).
- Invite tokens are stored hashed at rest (`docs/SYSTEM_MAP.md:57`), and the WorkOS session cookie is
  encrypted with `WORKOS_COOKIE_PASSWORD` (`.env.example:136-137`).
- Uploaded documents are stored through the selected storage backend (`server/_core/index.ts:53`):
  Cloudflare R2 when configured (`R2_*`, `.env.example:41-44`), otherwise the legacy Forge store or DB
  blobs. The repo does not encrypt the stored document object itself after the server decrypts the
  upload; storage-provider encryption applies.
- Payment card data is never stored by skipwait.me: card and bank details are entered only on the
  provider's hosted checkout (`/privacy` §06 line 63; §04 line 42). Passwords are held by WorkOS
  (D-494), not in this database.

**Declaration fields this inventory supports:** data encrypted in transit = **Yes**; data encrypted at
rest = **Yes for the managed Azure database (Azure default) and the named encrypted fields**; the
owner confirms the Azure portal setting; no card data is stored.

## Live-vs-policy findings (for the owner)

| # | Finding | Evidence (29 Dec 2026 21:24 UTC unless dated) | Owner-reserved fix |
| --- | --- | --- | --- |
| 1 | **Mixpanel is configured live and not named on `/privacy`.** | `VITE_MIXPANEL_TOKEN` set (32 chars) in `/assets/index-CIi4Yyzj.js` @ `508e36cb…`; live `/privacy` has "Mixpanel" ×0; source names Clarity only (`client/src/pages/TrustPrivacy.tsx:58,69`). The analytics choice loads it after "Accept all" (`client/src/components/CookieConsent.tsx:213`, `client/src/lib/mixpanel.ts:146`). | Add Mixpanel to the Privacy wording (legal text, D-434 (3)). `ANALYTICS-mixpanel-live` (D-962) is done; the wording is not. |
| 2 | **Google One Tap is configured live and not named on `/privacy`.** | `VITE_GOOGLE_ONE_TAP_CLIENT_ID` set (70 chars) in the bundle; live `/privacy` has "Google" ×0; the script loads from `accounts.google.com/gsi/client` (`client/src/components/auth/DeviceAutoPrompt.tsx:19,166,283`). | Add Google One Tap/Google to the Privacy wording (legal text, D-434 (3)). |
| 3 | **Microsoft Clarity is named on `/privacy` and not configured live.** | `VITE_CLARITY_PROJECT_ID` is `""` in the bundle; `/privacy` names "Microsoft Clarity" twice (`client/src/pages/TrustPrivacy.tsx:58,69`). | `ANALYTICS-clarity-live` (D-1034) is owner-held: the project id has not been supplied. The policy already names it. |
| 4 | **Umami loader is present and not configured.** | Inline loader in `client/index.html:298-322`; both `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID` are `""` in the bundle; live `/privacy` has "Umami" ×0. | `ANALYTICS-umami-release` (D-4702) is owner-held. If it is turned on, its host must be allowed in the CSP and its provider named on `/privacy` (legal text, D-434 (3)). |
| 5 | **`cdn.usefathom.com` is allowed by the CSP with no loader.** | `functions/_middleware.ts:253,258`; `git grep "usefathom\|fathom"` matches the CSP only. | None blocking; removing the host is a separate CSP change. Recorded here as the packet requires ("allowed, no loader found"). |
| 6 | **`checkout.razorpay.com` is loaded by a client loader but is not allowed by the enforced `script-src`.** | `client/src/pages/goal/employer-billing/employerBillingData.ts:144` loads `https://checkout.razorpay.com/v1/checkout.js`; `functions/_middleware.ts:253` lists no Razorpay script host (`api.razorpay.com` and `*.razorpay.com` appear only in connect-src `:258` and frame-src `:259`). | Separate CSP/loader fix; not changed in this row (CSP host change out of scope). Recorded so the employer-billing Razorpay checkout is not mistaken for working under the enforced policy. |
| 7 | **The legacy Resend email fallback exists in code and `/privacy` names only ZeptoMail.** | `server/emailDelivery.ts:96-109` posts to `api.resend.com`; `server/billingReviewOutbox.ts:38` does the same; `/privacy` line 57 names ZeptoMail only. Live server configuration is not observable from the public bundle. | Confirm on the server whether `RESEND_API_KEY` is set on live; if it can send, add Resend to the Privacy processor list or remove the fallback (legal text / server change, owner). |
| 8 | **The AI helper provider is configured by `AI_PROVIDER_BASE_URL` while `/privacy` names Microsoft (Azure OpenAI).** | `server/_core/modelRouter.ts:61-102`; `server/_core/llm.ts:221-226,468-473` falls back to `https://forge.manus.im/v1/chat/completions`; `/privacy` line 57 names "Microsoft (Azure OpenAI)". Live server configuration is not observable from the public bundle. | Confirm the production provider base URL is Azure OpenAI as the policy states; if it is not, the Privacy wording or the server config is corrected (legal text / server setting, owner). |
| 9 | **Web Push is enabled (`VITE_WEB_PUSH_ENABLED` `"true"`, server `WEB_PUSH_ENABLED`) and `/privacy` does not mention push notifications or push endpoint storage.** | Bundle flag `"true"`; `shared/runtimeFlag.ts:51`; `/privacy` has no push/notification wording; `docs/plans/PUSH-notifications.md:86` and `docs/KIT_V4_BUILD_PLAN.md:525` both state the Privacy wording for push is owner-approved and not yet added. | Owner-approved Privacy wording for push (legal text, D-434 (3)). |

No legal text, loader, CSP host, consent code, environment key, switch, route, API, schema,
migration, dependency, price, money, login rule, identity or ranking order is changed by this
inventory.

## Sources

- Code (this branch): `functions/_middleware.ts:236-261,550,557`; `functions/api/[[path]].ts:38`;
  `server/securityHeaders.ts:7-21,40-42`; `client/src/main.tsx:57-96,128-139`;
  `client/src/components/auth/DeviceAutoPrompt.tsx:19,156-176,283`;
  `client/src/lib/mixpanel.ts:32,146-147`; `client/src/lib/mixpanelConfig.ts:10-11`;
  `client/src/lib/clarity.ts:1,78`; `client/src/lib/clarityConfig.ts:11-12`;
  `client/src/lib/cookieConsent.ts:41-55`; `client/src/lib/sentry.ts:221-259`;
  `client/src/_core/auth.tsx:4,191-203`;
  `client/src/pages/goal/employer-billing/employerBillingData.ts:139-160`;
  `client/src/pages/goal/employer-billing/GoalEmployerBilling.tsx:95`;
  `client/src/components/CookieConsent.tsx:213`; `client/src/pages/TrustPrivacy.tsx:20,57,58,63,69,73,77`;
  `client/index.html:298-322`; `client/src/lib/webPush.ts:258+`;
  `server/emailDelivery.ts:60-75,96-109`; `server/payments.ts:19,57-58,70`;
  `server/paymentWebhooks.ts:63,76`; `server/groupPlanProvider.ts:236,628`;
  `server/adminBillingCatalog.ts:65`; `server/companyDiscoverySources.ts:8-9`;
  `server/companyDiscovery.ts:25-26`; `server/sentry.ts:181`; `server/db.ts:351-365`;
  `server/storageCloudflare.ts:18-33`; `server/_core/index.ts:53`; `server/_core/env.ts:4,8-9`;
  `server/_core/modelRouter.ts:61-102`; `server/_core/llm.ts:221-226,425,468-473`;
  `server/_core/workosAuth.ts:66,133,360,384,434`; `server/_core/workosLinkProof.ts:80`;
  `server/workosWebhooks.ts:54`; `server/pushNotificationRoutes.ts`; `server/pushNotificationEndpoint.ts:98-101`;
  `server/privateReferralRoutes.ts:451-456,463-473,763-789`; `shared/runtimeFlag.ts:51`;
  `.env.example:30,41-44,56-58,85,134-143,148,151,155,161-162,166-167,202-207,213-220,226-238,263-265,284-285,289,292,359,370,392-394`.
- Live reads: 29 Dec 2026 21:24 UTC, `GET https://skipwait.me/`, `GET https://skipwait.me/assets/index-CIi4Yyzj.js`,
  `GET https://skipwait.me/privacy`, `GET https://skipwait.me/api/health`.
- Decisions: D-50001, D-153, D-437, D-434, D-200, D-085, D-515, D-1237, D-962, D-1034, D-4702, D-527,
  D-2023, D-059, D-400, D-494.
- Plans: `docs/STORE-COMPLIANCE.md` §4; `docs/plans/PRIVACY-self-serve-account-deletion.md`;
  `docs/plans/PUSH-notifications.md:86,182`; `docs/plans/ALERTS-channels.md:15,88`.
