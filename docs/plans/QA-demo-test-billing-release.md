# QA-demo-test-billing-release: release demo test billing after the owner provisions the TEST site

| Field | Value |
|---|---|
| Task / tier | `QA-demo-test-billing-release` / Tier 1 |
| Lane / branch | `qa-demo-test-billing-release` / `agent/queue/qa-demo-test-billing-release` |
| Depends on | none (owner-provisioned TEST site secrets and webhook endpoint) |
| Tracked issue | none open |
| Checked | main `c1745c118`, D-640 |

## Why

The D-481 focus "a switched-off feature with no finishing row" found one built feature still dark
with no carrier: `DEMO_TEST_BILLING_ENABLED` (D-393, `QA-demo-test-billing`). The build is on main:
`server/demoTestBilling.ts` (runtime selection by identity, never by request input: the Chargebee
TEST runtime only when the switch is on and the canonical account's verified email is
`seeker@reviewer.skipwait.me`), the demo checkout/webhook/recovery paths, `server/demoTestBilling.test.ts`,
`server/demoTestBillingRoutes.test.ts` and the config contract (`server/configContract.test.ts:172-173`
pins `.env.example` false and the Worker passthrough). The row `QA-demo-test-billing` is done, but
`DEMO_TEST_BILLING_ENABLED=false` in `.env.example`, the key is absent from `wrangler.jsonc` vars,
and no queue row or open pull request flips it. The packet's owner actions are the only missing
inputs: set the TEST site's API key and webhook secret as production secrets through the
release-time secrets file path (`OPS-deploy-secrets-file`; `QA_CHARGEBEE_TEST_API_KEY` already
exists as a repository secret, D-387 (4)); add the webhook endpoint the build names in the
Chargebee TEST dashboard; turn `DEMO_TEST_BILLING_ENABLED` on after QA.

Every other off switch is deliberate or has a row: `REFERRER_ACCEPT_REWARDS_ENABLED` off for good
(D-055), `PASS_SALES_ENABLED` off (D-219), `REFERRER_PURCHASES_ENABLED` unimplemented and unsold
(D-219 (7)), `SKIPPIE_PURCHASE_ENABLED` off (D-540), `CREDIT_PACKS_ON_SALE` false (D-219),
`COMPANY_RESPONSE_SIGNAL_ENABLED` deliberately not registered (D-619), `PROMO_GRANTS_ENABLED` off
until the #35 rebuild (D-079), `ENABLE_ADMIN_BOOTSTRAP` off by design, and the remaining off
switches have their own release rows (`AGENT-PAY-release`, `ALERTS-whatsapp-release`,
`ATS-EMPLOYER-release`, `PRIVACY-erasure-release`, `PUSH-notifications`, `REACH-dashboard`,
`REASONS-coach-release`, `PAYFORWARD-ui-release`, `SEEKER-wait-expectation`,
`D-057-referrer-continuity.release`, `D-057-referrer-continuity.employment-release`, `GROUP-release`).

## Owner actions (named, not done by sessions)

1. Set the Chargebee TEST site's API key and webhook secret as production secrets through the
   release-time secrets file path (`OPS-deploy-secrets-file`; `QA_CHARGEBEE_TEST_API_KEY` already
   exists as a repository secret, D-387 (4)).
2. Add the webhook endpoint the build names in the Chargebee TEST dashboard.
3. After the sandbox QA below passes, the row flips `DEMO_TEST_BILLING_ENABLED` on (or the owner
   turns it on).

## What to do (`owns`)

- **`wrangler.jsonc`**: set `DEMO_TEST_BILLING_ENABLED: "true"` in vars only (`.env.example` stays
  `false`; setting it back to `false` or removing it is the one-line rollback: the demo seeker's
  checkout uses the live runtime as before and no TEST runtime is selected).
- **`server/configContract.test.ts`**: update the release pin (`.env.example` false, `wrangler.jsonc`
  true, Worker forwards the key).
- **`docs/qa/demo-test-billing-release.md`** (new): record the owner-provisioned secrets/webhook
  confirmation (names only, never values), the sandbox QA on the deployed exact SHA (the demo
  seeker buys one plan and one extra referral with test Visa 4012 8888 8888 1881 on the TEST site
  from skipwait.me, the grant lands, one paid referral is spent on a sandbox request to a real
  company, a refund settles, the subscription is cancelled; a real account's `/plans` still reads
  `onSale:false`; captures at 1280 and 390; 24 h Sentry watch) and the live readback.
- **`docs/plans/FINAL-open-all.md`**: record the release row and its state.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.
- **`docs/DECISIONS.md`**, **`AGENTS.md`**: release record and the switch description.

No price, plan content, legal text, login rule, identity or dependency change. Never a real card,
never the live site for a demo TEST checkout, never a TEST checkout for a real account; a wrong
identity, a missing secret or an unmapped TEST event fails closed and alerts.

## Acceptance

- The owner-provisioned TEST site secrets and webhook endpoint are confirmed (names only).
- Sandbox QA on the deployed exact SHA passes every step above, with 1280/390 captures and the
  24 h Sentry watch recorded; a real account's `/plans` still reads `onSale:false`.
- `DEMO_TEST_BILLING_ENABLED: "true"` in `wrangler.jsonc` vars only, `.env.example` false, config
  pin updated; `pnpm check`, focused tests, token audit, migration lint, deploy-trigger check,
  `pnpm build` and required CI green on the exact head; live readback recorded.
- No price, plan, legal, login, identity or dependency change.

## Sources

- `docs/plans/QA-demo-test-billing.md`; `server/demoTestBilling.ts`; `server/demoTestBilling.test.ts`;
  `server/demoTestBillingRoutes.test.ts`; `server/configContract.test.ts:172-173`;
  `.env.example:18`; `src/worker.ts:24`; `docs/PAYMENTS_TEST_RUNBOOK.md`; D-393, D-387 (4), D-481,
  D-619, D-079, D-042, D-055, D-219, D-540, D-434, D-085.

## Status

- QA-demo-test-billing-release: in progress — DeepSeek V4.1 Flash 1214 · 8590 — 2026-12-19 — branch agent/queue/qa-demo-test-billing-release — build-ahead of the owner hold (D-399): prepared the pending QA checklist and recorded the release row; the production switch stays as written. **Owner question:** please set the Chargebee TEST site API key and webhook secret as production secrets through the release-time secrets file path (`OPS-deploy-secrets-file`; `QA_CHARGEBEE_TEST_API_KEY` already exists as a repository secret, D-387 (4)) and add the TEST webhook endpoint in the Chargebee TEST dashboard, then confirm; the sandbox QA on the deployed exact SHA and the `DEMO_TEST_BILLING_ENABLED` flip follow.
