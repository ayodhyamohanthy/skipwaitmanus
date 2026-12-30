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
| `QA-verify-fixed-bug-issues` | Confirm #2935, #2914, #2890 and #2850 with the Google account picker on Android. | Close the four issues. | `docs/plans/QA-verify-fixed-bug-issues.md` |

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

## Why one batch

D-434 (3) reserves spending, real payments, live prices, Terms and Privacy text, anything done in the owner's
name, and the founder-locked sign-in rule and super administrator to the owner, and asks him in one batch for a
one-line yes; steps that need his own devices or accounts are his too. On main `e84d6b9dc` every open P0/P1 row
that is not held by another session or waiting on a dependency is parked at `owner`: these 34 rows are the only
items the queue cannot start without him. This page puts each ask, its outcome and its packet in one place so one
owner read can free them.

## Unchanged

No code, switch, price, money, login, identity, privacy or legal-text change; no row leaves `owner` until the
owner answers. The rows' packets and open PRs stay as they are. `docs/plans/OWNER-batch-20261218.md` stays as
history (its 7 rows are repeated above so one read covers all 33).
