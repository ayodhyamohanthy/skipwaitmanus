# OWNER-batch-20261230: the 34 owner-parked rows, one line each

Status: registered by CEO review D-1000000 under D-434 (3) (the owner is asked in one batch for a one-line yes).
No new owner-reserved decision is made here; each row stays at `owner` until the owner answers. Each answer is one
line: yes, no, or the edit. The exact wording, steps and evidence are in each row's packet, named below.

The 7 rows of the 18 Dec batch (`docs/plans/OWNER-batch-20261218.md`, D-586) are still unanswered and appear in
these tables too: `REACH-dashboard`, `PRIVACY-erasure-release`, `ALERTS-whatsapp-release`, `AGENT-PAY-release`,
`REASONS-coach-release`, `GROWTH-assistant-listings` and `EXTENSION-store-publish`.

## (1) One-line decisions (owner-reserved, D-434 (3))

| Row | One-line ask | On yes | Packet |
|---|---|---|---|
| `LEGAL-banded-plans-copy` | Approve the proposed `/terms`, `/refunds` and `/cancellations` sentences for the banded plans (plans on sale: Early to Mid and Mid to Senior can be bought, Senior to Executive by application; extra referrals by level with volume discounts; legacy packs paused; no price stated). | Apply only the approved wording red-first and land. | `docs/plans/LEGAL-banded-plans-copy.md` |
| `REACH-dashboard` | Approve the §6a Privacy sentence: count a company pick (never what was typed), the 8-day daily signed-in searcher code and the 90-day invitation-arrival note. | Add the sentence to Privacy §05 in PR #3151 and land on green CI. | `docs/plans/REACH-dashboard.md` |
| `JOIN-coverage-notice-release` | Read the two join-notice sentences (`shared/joinCoverageNotice.ts:20-27`) and say yes or give your words. | Add `JOIN_COVERAGE_NOTICE_ENABLED`, run the D-393 sandbox proof and live read-back. | `docs/plans/JOIN-coverage-notice-release.md` |
| `PRIVACY-erasure-release` | Record the provider-side erasure disposition and name the disposable test account for the live erasure check. | Return the row to todo for the live check. | `docs/plans/PRIVACY-erasure-workflow.md` |
| `PRIVACY-self-serve-account-deletion` | Name the same disposable test account for the signed-in self-serve deletion check. | Return the row to todo for the signed-in deletion check. | `docs/plans/PRIVACY-self-serve-account-deletion.md` |
| `REASONS-coach-release` | Approve the dated provider terms with a zero-cash hard stop, the coach-only keys/funded pool and the switch word. | Return to todo for the funded-provider proof, journeys, 1280/390 captures and live check. | `docs/plans/REASONS-coach-release.md` |
| `ALERTS-whatsapp-release` | Approve a Meta WhatsApp Business Cloud API account/credentials, the template, a monthly budget cap and the Privacy wording. | Set the provider secrets, run the fake-transport and 1280/390 proofs, then flip on green CI. | `docs/plans/ALERTS-channels.md` |
| `ANALYTICS-umami-release` | Choose: provision Umami (endpoint + website id and the Privacy wording) or remove the dead loader and its keys. | Provision: prove live at 1280/390 and update Privacy. Decline: remove the dead loader and record it. | `docs/plans/ANALYTICS-umami-release.md` |
| `DEVICE-preview-origin` | Yes or no to buying a preview origin with its own database (a second DB, container, secrets and migrations) instead of seeding production for device journeys. | Yes: a build row is registered from what you approve. No: the row closes with that answer. | `docs/plans/DEVICE-preview-origin.md` |
| `EXTENSION-store-publish` | Approve the $5 one-time Chrome Web Store developer fee and publishing the verified extension under SkipWait. | The founder pays and uploads; the row closes on the store URL. | `docs/plans/EXTENSION-refer-me.md` |
| `GROWTH-assistant-listings` | Per-item yes to submit the drafted AI-assistant directory and MCP-listings entries in the company's name. | The founder submits; the row closes on the submitted URLs. | `docs/plans/GROWTH-playbook.md` |
| `GROUP-release` | Approve the exact Group sales and consent wording before the flip (D-542 already gives activation authority). | Flip on green QA and run the live 1280/390 check. | `docs/plans/GROUP-plan-split.md` |
| `GROUP-provider` | Decide the Chargebee catalog change for the Credit Grants ledger funding route: a credit unit and a credit-grant item price (new SKU/price/term). | Return to todo for the §6.2 TEST proof; no activation. | `docs/plans/GROUP-plan-split.md` |
| `I18N-hindi` | Founder-batch human review of the Hindi catalogue (money, credit, legal and trust keys). | Flip `reviewed: true` on the last commit and land. | `docs/plans/QUALITY-ten-gaps.md` |
| `FREE-credits-card-release` | Record your yes on the verified-card free-allowance rule after the Chargebee TEST-site proof. | Record the yes and the live read-back. | `docs/plans/FREE-credits-card-release.md` |
| `QA-verify-fixed-bug-issues` | Confirm #2935 and #2914 with the Google account picker on Android (#2890 and #2850 are already closed on GitHub, 22 Dec 2026). | Close the two open issues. | `docs/plans/QA-verify-fixed-bug-issues.md` |

## (2) Owner account, credential or setting actions

| Row | Owner action | What it unblocks | Packet |
|---|---|---|---|
| `QA-device-cloud` | (1) Confirm BrowserStack privacy/no-charge and dispatch `live-qa-devices.yml` with `free_confirmed` for the native share/paste and per-role passkey journeys; (2) apply the suspended fixture (`scripts/seed-suspended-reviewer.ts --apply`). | Native share/paste/passkey device proof and the suspended-account journey on both phones. | `docs/plans/FINAL-open-all.md` §4.1 |
| `SUSPENDED-signin-ios-form` | Apply `scripts/seed-suspended-reviewer.ts --apply` against the production database (dry run first). | The next ios-large run proves the suspended notice. | `docs/plans/SUSPENDED-signin-ios-form.md` |
| `GROUP-buyer-ui` | Turn on the Group release switches (with `GROUP-release`: `GROUP_PLAN_PAGES_ENABLED`, `GROUP_PLAN_ENABLED`, `VITE_GROUP_PLAN`) so the signed-in 1280/390 buyer journeys can run; the three recorded repair items stay on the fresh carrier. | The signed-in quote/consent, payment, progress, recovery and add-one journeys at 1280/390. | `docs/plans/GROUP-plan-split.md` |
| `QA-demo-test-billing-release` | Provision the Chargebee TEST-site secrets and the webhook endpoint. | The sandbox demo seeker buys, spends and refunds on the TEST site at the exact deployed SHA. | `docs/plans/QA-demo-test-billing-release.md` |
| `OFFER-early-bird-pricing-ui` | On the Chargebee TEST site, keep SkipWait items in one product family, then dispatch `banded-test-card-qa.yml` (`mode=provision` and `mode=handshake`, TEST only, no charge). | The Claim-to-hosted-page handshake and the early-bird pricing UI proof. | `docs/plans/OFFER-early-bird-claim.md` |
| `AUTH-reset-two-emails` | In WorkOS, set the Password reset URL to `https://skipwait.me/reset-password` and switch off the WorkOS reset email. | Prove one email, one working link, the honest expired panel. | `docs/plans/AUTH-reset-two-emails.md` |
| `ANALYTICS-clarity-live` | Add the public Clarity project id as the repository secret `VITE_CLARITY_PROJECT_ID`. | Return to todo for the live 1280/390 consent-gated replay proof. | `docs/plans/ANALYTICS-clarity-live.md` |
| `PROCESS-decision-id-assign-push-blocked` | Settings > Actions > General > Workflow permissions: allow GitHub Actions to create and approve pull requests. | The scheduled Decision id assign workflow can push its convergence PR again. | `docs/plans/PROCESS-decision-id-assign-push-blocked.md` |
| `PROCESS-merge-group-queue-checks` | Make a merge queue available (organization-owned repo/plan) and add the two contexts to ruleset 25433342 after a `merge_group` run. | Both queue checks can be required on `merge_group`. | `docs/plans/PROCESS-merge-group-queue-checks.md` |
| `AGENT-PAY-release` | Complete the Chargebee TEST-site sandbox proof path (zero real money). | 1280/390 captures, `llms.txt` sync and the 24 h Sentry watch; the switch is already on. | `docs/plans/TOP-ten-ten-gaps.md` |
| `PUSH-notifications` | Complete the protected key/Privacy wording and the real-device proof (desktop browser, Android Chrome, installed iOS PWA). | The 24 h Sentry watch after the already-on switch; false is the rollback. | `docs/plans/PUSH-notifications.md` |
| `D-057-referrer-continuity.release` | Provide the real WorkOS password/inbox and Google attestations for the same-account later sign-in check. | Exact-release verification and the 24 h Sentry watch; both switches are already on. | `docs/plans/D-057-referrer-continuity-release.md` |
| `BILLING-checkout-host` | Complete a live checkout on `billing.skipwait.me` and confirm Razorpay's written website approval names that origin. | Close the row. | `docs/plans/BILLING-checkout-host.md` |
| `DEPLOY-sw-cache-header-middleware` | In the skipwait.me Cloudflare zone, set Browser Cache TTL to "Respect Existing Headers" (it is currently the 4 h default). | Return to todo for the live `/sw.js` and `/sw-prefetch.js` header check. | `docs/plans/DEPLOY-sw-cache-header-middleware.md` |
| `JOBS-index-seed-boards-5` | Fund the Firecrawl credits on the owner's account. | Finish the company-by-company board discovery and add the proven boards to the seed (unblocks `JOBS-sources-open-lists`). | `docs/plans/JOBS-engine.md` §3.10 |
| `JOBS-official-feeds-wire` | Admin live read-back: create a Swedish public-agency company and a `jobtech` source on production, then read back `/api/jobs/results` and the company page. | Close the row. | `docs/plans/JOBS-official-feeds-wire.md` |
| `P1-job-source-create-bounded` | One admin `POST /api/admin/job-sources` for a slow board (422 within 20 s, writes nothing). | Close the row. | `docs/plans/rows/1405-P1-job-source-create-bounded.json` |
| `PROCESS-deploy-lag-structural` | Read the decision brief and pick one: batch merges into one deploy, speed CI, or accept ~15 minutes behind as the definition of live. | No code change today; the brief records which option. | `docs/plans/PROCESS-deploy-lag-structural.md` |

## (3) What waits on the owner's own access or on an owner row

These rows are `todo` and not handed out by the picker: the owner holds the access their closure needs (`needsAccess`, D-1028) or they depend on an `owner` row. They are not in tables (1)–(2), so one read of this page covers them too.

### (3a) Rows carrying `needsAccess` (10)

| Row | `needsAccess` | What only the owner can supply | What it unblocks | Packet |
|---|---|---|---|---|
| `QA-test-inbox-signin` | `testmail-inbox` | Check the Testmail namespace plan/quota/delivery (`TESTMAIL_NAMESPACE` on the Worker and the Actions `TESTMAIL_API_KEY` read the same namespace; sends return 200, the poll sees 0 matches in 120 s since 24 Dec) | Live `inbox-signin` proof 8/8 | `docs/plans/FINAL-open-all.md` §4.2.2 |
| `QA-test-inbox` | `testmail-inbox` | The same Testmail delivery check | `live-qa.yml mode=inbox` run and redacted summary | `docs/plans/FINAL-open-all.md` §4.2.3 |
| `REFER-otp-landing-repeat` | `testmail-inbox` | The same delivery check (the fixed sandbox referrer's inbox receives a code) | Live same-tab check at 1280/390 after a work-email code sign-in | `docs/plans/REFER-otp-landing-repeat.md` |
| `JOBS-coverage-report` | `admin-session` | One administrator session on production and a test send of the Monday ops email | Signed-in live admin panel/API readback, account change/recovery, keyboard/screen-reader, 1280/390/320 captures, ops email | `docs/plans/JOBS-global-search.md` §4.7 |
| `JOBS-company-registries-wire` | `admin-session` | One administrator session for the import preview readback; the Companies House key | `POST /api/admin/companies/import` registry-match readback; Companies House stays `no_key` until the key is set | `docs/plans/JOBS-company-registries-wire.md` |
| `AUDIT-chat-money-guard` | `demo-accounts` | The D-393 sandbox demo accounts (repository secrets) and a sandbox conversation | 1280/390 captures of the money-request notice and the one-tap report reaching the admin queue | `docs/plans/GAPS-dec9.md` |
| `OUTCOME-capture-wire` | `demo-accounts` | The live demo accounts (or a seeded due-stage conversation) | 1280/390 captures of the outcome-capture prompt at a due stage | `docs/plans/OUTCOME-capture-wire.md` |
| `REFER-inbox-home-stepup` | `demo-personal-login` | A personal-login verified-referrer account and credentials | Live 1280/390 step-up code and both surfaces open with the referring side visible | `docs/plans/REFER-inbox-home-stepup.md` |
| `JOURNEY-referrer-10` | `founder-device-and-referral-evidence` | The founder's own device for the real VoiceOver/TalkBack traversal, his work-inbox code and one genuine confirmed employer referral | Closure of the referrer 10/10 journey | `docs/plans/GROWTH-playbook.md` |
| `MOBILE-assetlinks-signing-keys` | `play-app-signing-fingerprint` | The two signing-certificate SHA-256 values (Play Console App integrity and the upload keystore) | Add the second fingerprint to `/.well-known/assetlinks.json` with a red-first pin | `docs/plans/MOBILE-assetlinks-signing-keys.md` |

### (3b) Rows waiting on an owner row (5)

| Row | Waits on | What it unblocks once that row frees | Packet |
|---|---|---|---|
| `SEARCH-universal` | `QA-device-cloud` (owner) | The remaining device evidence; nothing left to build ahead of it | `docs/plans/SEARCH-universal.md` |
| `JOURNEY-seeker-10` | `SEARCH-universal` → `QA-device-cloud` | The signed-in seeker 10/10 journey | `docs/plans/GROWTH-playbook.md` |
| `D-057-referrer-continuity.employment-release` | `D-057-referrer-continuity.release` (owner) | The release proof (switches already on) | `docs/plans/D-057-referrer-continuity-employment-release.md` |
| `PAYFORWARD-ui-release` | `D-057-referrer-continuity.employment-release` | The Pay-It-Forward card proof and `PAY_FORWARD_INSIDER_ENABLED` flip | `docs/plans/NETWORK-growth-and-zero-begging.md` |
| `PROCESS-decision-id-allocation` | `PROCESS-decision-id-assign-push-blocked` (owner) | The placeholder-on-main proof | `docs/plans/PROCESS-decision-id-allocation.md` |

## Why one batch

D-434 (3) reserves spending, real payments, live prices, Terms and Privacy text, anything done in the owner's
name, and the founder-locked sign-in rule and super administrator to the owner, and asks him in one batch for a
one-line yes; steps that need his own devices or accounts are his too. On main `e95d853997` the owner holds 49 of
the 55 open rows: 34 are parked at `owner` in tables (1)–(2), 10 are `todo` with `needsAccess` in (3a), and 5 are
`todo` rows that wait on an `owner` row in (3b). This page puts each ask, its outcome and its packet in one place
so one owner read can free them.

## Unchanged

No code, switch, price, money, login, identity, privacy or legal-text change; no row leaves `owner` until the
owner answers. The rows' packets and open PRs stay as they are. `docs/plans/OWNER-batch-20261218.md` stays as
history (its 7 rows are repeated above so one read covers all 34).
