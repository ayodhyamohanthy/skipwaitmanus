# Credentials map: names and locations only

**No value belongs in this file, and none is in it.** Every credential SkipWait uses is stored in one of four places, and this file says which. Read it before asking the owner for a key, inventing an environment-variable name, or deciding a service is not wired.

Verified against the real systems on 21 Dec 2026: repository secret and variable names read from the GitHub API (names only), Worker secret names read from the Cloudflare API (names only), and the code and workflows in this tree. Nothing here was copied from memory.

## The four stores

| Store | Holds | Who can read it |
| --- | --- | --- |
| **GitHub Actions repository secret** | Values the build and the deploy consume: Cloudflare tokens, database passwords, reviewer passwords, the browser Sentry DSN, QA provider keys | Anything inside a workflow run. Not readable by an agent, a laptop or a CLI outside Actions |
| **GitHub Actions repository variable** | Non-secret build values: database hosts and users, public client ids, public analytics tokens | Same as a secret, but the value is not sensitive and appears in logs |
| **Cloudflare Worker secret** | Values the running API reads at request time: payment keys, WorkOS keys, the server Sentry DSN, database URL | The Worker only. Write-only once set: nobody, including the owner, can read one back |
| **The owner's vault** | Service logins and API keys an agent needs in order to sign in and read something | Instinct agents, on request, one item at a time |

Two consequences worth knowing before you touch anything:

- A GitHub secret cannot help an agent doing work on this repo. Nothing outside a workflow run can read it. If an agent needs a value, the value has to be in the vault.
- A Cloudflare Worker secret cannot be recovered. If it exists nowhere else, losing it means the owner has to issue a new one at the provider.

## GitHub Actions repository secrets (`ayodhyamohanthy/skipwaitmanus`) — 19 provisioned

| Name | Consumed by | Referenced in |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | `wrangler` deploys, Pages deploys, rollbacks | `deploy-api.yml`, `deploy-pages.yml`, `rollback.yml` |
| `CLOUDFLARE_ACCOUNT_ID` | Same, plus the watchdog | `deploy-api.yml`, `deploy-pages.yml`, `deploy-watchdog.yml`, `rollback.yml`, `db-cutover-secret.yml` |
| `VITE_SENTRY_DSN` | Browser Sentry DSN, baked into the Pages bundle at build time | `deploy-pages.yml`, `rollback.yml` |
| `SKIPWAIT_NEWDB_PASSWORD` | The new database's password; combined with the `SKIPWAIT_NEWDB_*` variables into `DATABASE_URL` by `scripts/build-deploy-secrets.mjs` | `deploy-api.yml`, `db-cutover-secret.yml`, `db-rehearsal.yml` |
| `SKIPWAIT_DB_PASSWORD` | Legacy database password, rehearsal only | `db-rehearsal.yml` |
| `REVIEWER_SEEKER_PASSWORD`, `REVIEWER_REFERRER_PASSWORD`, `REVIEWER_EMPLOYER_PASSWORD`, `REVIEWER_ADMIN_PASSWORD`, `REVIEWER_SUSPENDED_PASSWORD` | Plaintext demo passwords: the signed-in QA runner signs in with them, and a protected reset derives the Worker hash bindings from them | `deploy-api.yml`, `live-qa.yml`, `live-qa-devices.yml`, `banded-test-card-qa.yml` |
| `TESTMAIL_API_KEY` | QA inbox reader. Actions only; never forwarded to the Worker or container | `live-qa.yml` |
| `TESTMAIL_NAMESPACE` | QA sandbox email routing namespace; also uploaded to the Worker | `deploy-api.yml`, `live-qa.yml` |
| `QA_CHARGEBEE_TEST_API_KEY` | Chargebee TEST-site key for banded checkout QA | `banded-test-card-qa.yml` |
| `BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY` | Real-device QA runner (the default device-cloud provider) | `live-qa-devices.yml` |
| `QA_CHARGEBEE_WEBHOOK_SECRET`, `QA_LOCAL_DB_PASSWORD`, `SKIPWAIT_QA_DB_PASSWORD`, `SKIPWAIT_QA_DB_USER`, `SKIPWAIT_QA_GATE` | Provisioned, but no reference in the current tree. Treat as retired until someone finds the consumer; do not reuse the names for something new | none |

## GitHub Actions repository variables — 8 referenced

Non-secret. If one is missing the build gets an empty string and fails quietly rather than loudly.

| Name | Consumed by |
| --- | --- |
| `SKIPWAIT_NEWDB_HOST`, `SKIPWAIT_NEWDB_USER` | `DATABASE_URL` construction, migrations |
| `SKIPWAIT_DB_HOST`, `SKIPWAIT_DB_NAME`, `SKIPWAIT_DB_PORT`, `SKIPWAIT_DB_USER` | Legacy database, rehearsal |
| `VITE_MIXPANEL_TOKEN` | Mixpanel project token, baked into the Pages bundle (public by design) |
| `VITE_GOOGLE_ONE_TAP_CLIENT_ID` | Google One Tap audience for the browser build (public by design) |

## Cloudflare Worker secrets — `skipwaitmanus` — 27 provisioned

The API Worker, account `71102e7a2d820fb4ca21119099163dfc`. Each is read from `process.env` by the server at request time.

| Name | Consumed by |
| --- | --- |
| `DATABASE_URL` | MySQL connection for the whole API. Built from the `SKIPWAIT_NEWDB_*` variables and `SKIPWAIT_NEWDB_PASSWORD` at release time |
| `JWT_SECRET` | Session and OTP signing |
| `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `WORKOS_WEBHOOK_SECRET` | AuthKit sign-in, session-cookie encryption, WorkOS webhook verification (`WORKOS_CLIENT_ID` is a plain `wrangler.jsonc` var) |
| `SENTRY_DSN` | Server-side error reporting |
| `ZEPTOMAIL_API_KEY` | Transactional email |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay orders and webhook signature checks |
| `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET`, `PAYPAL_ENV`, `PAYPAL_WEBHOOK_ID` | PayPal orders and webhook verification |
| `CHARGEBEE_LIVE_API_KEY`, `CHARGEBEE_LIVE_WEBHOOK_SECRET` | Chargebee live site: hosted checkout and fulfilment webhook |
| `REVIEWER_SEEKER_PASSWORD_HASH`, `REVIEWER_REFERRER_PASSWORD_HASH`, `REVIEWER_EMPLOYER_PASSWORD_HASH`, `REVIEWER_ADMIN_PASSWORD_HASH`, `REVIEWER_SUSPENDED_PASSWORD_HASH`, `REVIEWER_LOGIN_ENABLED` | Reviewer sign-in at `/reviewer-sign-in` (the suspended demo's hash is forwarded to the container so its sign-in answers the suspension notice) |
| `ADMIN_SMOKE_SECRET` | Admin smoke fixture |
| `BILLING_LEDGER_READ_TOKEN` | Read-only `x-billing-ledger-token` access to `/api/admin/billing/ledger` |
| `WORK_EMAIL_HMAC_KEY` | Work-email fingerprint, so rotating it does not rotate `JWT_SECRET` |
| `COMPANIES_HOUSE_API_KEY` | UK company lookups in the job index |
| `USAJOBS_API_KEY`, `USAJOBS_USER_AGENT` | USAJobs listings |
| `TESTMAIL_NAMESPACE` | QA sandbox email routing, fails closed when absent |

## Cloudflare Worker secrets — `skipwait-watchdog` — 1 provisioned

| Name | Consumed by |
| --- | --- |
| `ZEPTOMAIL_API_KEY` | The watchdog's alert email. `GITHUB_ISSUES_TOKEN` is optional and absent, so the watchdog alerts by email only |

## The vault, by service

Entry labels as an agent sees them. Two of them are the agent's own seats rather than the owner's accounts, and the email addresses in labels are trimmed here.

| Service | Vault entries |
| --- | --- |
| Sentry | `Sentry dashboard - skipwait agent`, `SkipWait Sentry DSN`, `SkipWait webapp Sentry DSN` |
| Cloudflare | `Cloudflare dashboard login`, `Cloudflare API token v2 (SkipWait scoped)`, `SkipWait Cloudflare deploy API token`, `Cloudflare R2 access key ID - SkipWait`, `Cloudflare R2 secret access key - SkipWait`, `Cloudflare Workers Observability read token (SkipWait)`, plus the agent's own Cloudflare seat |
| Chargebee | `Chargebee dashboard`, `Chargebee live API write key`, `Chargebee live webhook secret`, `Chargebee skipwait-test site API key`, `Chargebee team member (Instinct agent)` |
| Razorpay | `Razorpay dashboard`, `Razorpay live Key ID`, `Razorpay live Key Secret`, `Razorpay live webhook secret`, `Razorpay TEST mode key secret`, `Razorpay team member (Instinct agent)` |
| PayPal | `PayPal dashboard`, `PayPal sandbox client secret`, `PayPal sandbox buyer account` |
| ZeptoMail and Zoho | `ZeptoMail API key - skipwait.me`, `ZeptoMail dashboard - skipwait.me`, `Zoho skipwait.me`, `Zoho support@skipwait.me` |
| WorkOS | `WorkOS Production API key`, `WorkOS dashboard - skipwait` |
| Azure and MySQL | `Azure portal password`, `Azure MySQL admin password (skipwait-prod-db)`, `SkipWait Azure service principal`, `SkipWait production DATABASE_URL`, plus the agent's own Azure guest seat |
| GitHub | `GitHub durable fine-grained PAT - SkipWait and portfolio`, `GitHub fine-grained token - skipwaitmanus Actions`, `GitHub fine-grained token - skipwaitmanus (Pull requests + Administration write)`, `GitHub classic PAT - repo workflow`, `GitHub web login - fresh` |
| Honeybadger | `Honeybadger agent` (the agent's own seat) |
| Resend | `Resend API key - skipwait.me` (fallback only; ZeptoMail is primary and Resend is not in the Worker) |

## Referenced in code or workflows, provisioned nowhere

| Name | Where it is referenced | State |
| --- | --- | --- |
| `VITE_CLARITY_PROJECT_ID` | `deploy-pages.yml` build env | Missing. The build injects an empty id and Microsoft Clarity stays off. Needs the project id from the owner's Clarity dashboard |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | `server/feedbackScreenshotR2.ts` | Missing from the Worker. The provider returns `null` when any is absent, so R2-backed uploads are disabled rather than broken |
| `GITHUB_ISSUES_TOKEN` | `deploy-watchdog.yml` | Optional, absent. Watchdog emails only |
| `LT_USERNAME`, `LT_ACCESS_KEY` | `live-qa-devices.yml` | Optional alternate device provider. BrowserStack is the default and is provisioned |
| `SENTRY_READ_TOKEN` | `.env.example`, admin Skippie | Optional, absent |
| `SENTRY_DSN` as a GitHub secret | — | Not needed: the server DSN is a Worker secret, the browser DSN is `VITE_SENTRY_DSN` |
| `RESEND_API_KEY` | `.env.example` | Not in the Worker by design; ZeptoMail is the primary sender |
| `CHARGEBEE_API_KEY`, `CHARGEBEE_WEBHOOK_SECRET` (TEST site) | `.env.example` | Not in the Worker; production runs the `CHARGEBEE_LIVE_*` pair. The TEST-site key exists only as the `QA_CHARGEBEE_TEST_API_KEY` repo secret |
| `WORKOS_COOKIE_PASSWORD`, `COMPANIES_HOUSE_API_KEY`, `USAJOBS_API_KEY`, `USAJOBS_USER_AGENT`, `WORK_EMAIL_HMAC_KEY`, `BILLING_LEDGER_READ_TOKEN`, `ADMIN_SMOKE_SECRET` | Worker only | Present in the Worker and nowhere else. Write-only, so a rebuild needs a new value from the provider or the owner |
| Any Linear API key | — | None. Our Linear access is an OAuth connection, which another agent or a CLI cannot use |

## Adding a credential

1. **Build or deploy consumes it** → GitHub Actions repository secret. Set it in Settings → Secrets and variables → Actions, or with `gh secret set`. Never in a commit, a workflow input, a log or an artifact (D-059).
2. **The running API consumes it** → Cloudflare Worker secret (`wrangler secret put`, or the release-time secrets file built by `scripts/build-deploy-secrets.mjs`). It is write-only from the moment it is set.
3. **An agent needs it to sign in somewhere** → the owner's vault, one entry per service, with a note saying which account and which project it belongs to.
4. **A flag or a public id** → `wrangler.jsonc` `vars` for the server, `deploy-pages.yml` env for the client. Not a secret.

A secret that exists in only one write-only store and nowhere else is a rebuild risk. When you add one, tell the owner to keep a copy in the vault.
