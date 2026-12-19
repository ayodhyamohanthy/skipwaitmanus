# Demo test billing release QA record (QA-demo-test-billing-release, D-393/D-481/D-641)

Status: build-ahead of the owner hold — `DeepSeek V4.1 Flash 1214 · 8590` — 2026-12-19 — branch
`agent/queue/qa-demo-test-billing-release`. The production switch stays as written:
`DEMO_TEST_BILLING_ENABLED=false` in `.env.example`, absent from `wrangler.jsonc` vars. Nothing in
this record is a release, a sandbox pass or a live proof; every item below is **pending** until the
owner provisions the TEST site secrets and webhook endpoint. Packet:
[QA-demo-test-billing-release](../plans/QA-demo-test-billing-release.md); build:
[QA-demo-test-billing](../plans/QA-demo-test-billing.md) (`server/demoTestBilling.ts`,
`server/demoTestBilling.test.ts`, `server/demoTestBillingRoutes.test.ts`).

## What the switch does (built on main)

- **Runtime selection by identity, never by request input:** the Chargebee TEST runtime is selected
  only when `DEMO_TEST_BILLING_ENABLED` is on and the canonical account's verified email is
  `seeker@reviewer.skipwait.me`; every other account, and any doubt, gets the live runtime.
- **Checkout:** for that account only, the banded offer and plan/referral checkout routes treat
  banded sales as on and open hosted pages on the TEST site, with the same frozen prices and
  idempotency; no plan, band, application or founding limit stops the demo seeker.
- **Webhooks:** a separate TEST endpoint verifies with the TEST webhook secret and applies an event
  only when its customer/subscription maps to a reviewer demo account; anything else is recorded
  once, grants nothing and alerts the owner. The live webhook route keeps refusing TEST-site events.
- **Ledger marking:** every grant, debit and refund from the TEST site carries a TEST marker; the
  daily money check flags any TEST-marked row on a non-demo account as an incident.
- **Recovery:** pending-checkout reconcile and refund recovery read the TEST site for TEST-marked
  intents only.
- **Rollback:** set `DEMO_TEST_BILLING_ENABLED` back to `"false"` in `wrangler.jsonc` vars (or
  remove it): the demo seeker's checkout uses the live runtime as before and no TEST runtime is
  selected. No price, plan content, legal text, login rule, identity or dependency change.

## Owner actions — pending (names only, never values)

1. Set the Chargebee TEST site's API key and webhook secret as production secrets through the
   release-time secrets file path (`OPS-deploy-secrets-file`; `QA_CHARGEBEE_TEST_API_KEY` already
   exists as a repository secret, D-387 (4)). **Pending — not confirmed in this session.**
2. Add the webhook endpoint the build names in the Chargebee TEST dashboard. **Pending — not
   confirmed in this session.**
3. After the sandbox QA below passes, the row flips `DEMO_TEST_BILLING_ENABLED: "true"` in
   `wrangler.jsonc` vars only (or the owner turns it on). **Pending — the switch stays as written.**

## Sandbox QA on the deployed exact SHA — pending

Run only after the owner confirms actions 1 and 2 and the release PR lands on the exact SHA:

- [ ] The demo seeker buys one plan and one extra referral with test Visa `4012 8888 8888 1881` on
      the Chargebee TEST site from skipwait.me; the grant lands.
- [ ] One paid referral is spent on a sandbox request to a real company (`QA-sandbox-requests`).
- [ ] A refund settles.
- [ ] The subscription is cancelled.
- [ ] A real account's `/plans` still reads `onSale:false`.
- [ ] Captures at 1280 and 390.
- [ ] 24 h Sentry watch recorded as monitoring (D-497, no date gate).
- [ ] Live readback recorded: canonical web/API identities, readiness/active revision, and the
      switch value on the deployed exact SHA.

## Hard limits

Never a real card, never the live site for a demo TEST checkout, never a TEST checkout for a real
account. A wrong identity, a missing secret or an unmapped TEST event fails closed and alerts; it
never falls back to the other site.
