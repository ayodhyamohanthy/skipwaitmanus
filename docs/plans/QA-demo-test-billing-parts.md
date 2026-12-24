# QA-demo-test-billing-parts: the demo TEST billing build stops at checkout — the TEST webhook, ledger marking, recovery and report exclusions the packet names were never built

| Field | Value |
|---|---|
| Task / tier | `QA-demo-test-billing-parts` / Tier 1 (money) |
| Lane / branch | `qa-demo-test-billing-parts` / `agent/queue/qa-demo-test-billing-parts` |
| Depends on | none |
| Checked | main `899c764f6`, D-722 |

## Why

`QA-demo-test-billing` is marked done and D-641 ("the demo checkout/webhook/recovery paths" are
built) tells the owner to add the webhook endpoint in the Chargebee TEST dashboard, then run the
sandbox QA whose key step is "the grant lands" (`docs/plans/QA-demo-test-billing-release.md:7,42,56`).
Only the checkout half was built: its own build commit `26023e0e4` says "Webhook, ledger marking,
daily money check and recovery are the packet's remaining parts", and the build packet lists
those as steps 3-5 (`docs/plans/QA-demo-test-billing.md:31-38`).

On main `899c764f6`:

- `server/demoTestBilling.ts:45-56` defines `resolveDemoTestWebhookSecret`, `demoTestReference` and
  `isDemoTestReference`, but **no source file calls any of them** (only
  `server/demoTestBilling.test.ts:65-75` checks their return values).
- `server/chargebeeRoutes.ts:417-418` registers the only webhook, `POST /api/chargebee/webhook`,
  authenticated with `resolveChargebeeWebhookSecret(req.hostname)`, which in the live production
  runtime returns only the live secret (`server/chargebeeEnvironment.ts:48-50`). There is no TEST
  webhook route (`server/chargebeeRoutes.ts` has one `webhook` route; `grep -rn test-webhook`
  finds no code).
- The demo checkout persists TEST-site intents: `resolveBillingRuntimeForAccount`
  (`server/demoTestBilling.ts:36-41`) returns `{ environment: "test", ... }`, and
  `startBandedPlanCheckout` / `startBandedReferralCheckout` write `site: credentials.environment`
  to `bandedCheckoutIntents` (`server/bandedCheckout.ts:156,187` and `:255,289`). Nothing fulfills,
  refunds, cancels or reconciles a `site: "test"` intent: `server/dailyMoneyCheck.ts` and
  `server/chargebeePendingReconcile.ts` have no demo-test reference at all.
- The report side is also missing D-393 (4)'s "so reports can exclude it": `getRevenueSummary`
  sums every fulfilled `bandedCheckoutIntents` row with no `site` filter (`server/db.ts:6826`), and
  `drizzleFlowBaselineSource.loadSubscriberWallets` reads every `tokenBalances` row with no
  sandbox exclusion (`server/flowBaselineSource.ts:59`). Once a TEST purchase is fulfilled, its
  TEST-site intent and the demo seeker's plan wallet would count as real admin revenue and a
  paying subscriber (D-018 panel), against D-393 (a) and D-593.

The existing `server/demoTestBillingRoutes.test.ts` covers only offer/plan/referral checkout; no
test covers a TEST webhook, TEST ledger marking, TEST recovery or the report exclusion. No open
row or open pull request covers these missing parts (board and open PRs checked 19 Dec 2026;
D-641's `QA-demo-test-billing-release` is owner-parked and owns only `wrangler.jsonc`, config pin
and docs).

## What to build (`owns`)

- **`server/demoTestBilling.ts`** and a TEST webhook route (new `server/demoTestBillingWebhook.ts`
  or inside `server/chargebeeRoutes.ts`): `POST /api/chargebee/test-webhook` exists only while
  `demoTestBillingEnabled()` is true; verifies Basic auth with `resolveDemoTestWebhookSecret` and
  refuses 401 when the secret is missing or wrong; parses the same Chargebee events as the live
  webhook; applies an event only when its invoice, hosted page or subscription maps to a
  `site: "test"` banded intent/subscription for the fixed demo account; anything else records the
  event once through existing activity logging, grants nothing and alerts the owner. The live
  `/api/chargebee/webhook` keeps refusing TEST events.
- **`server/paymentWebhooks.ts`**, **`server/db.ts`** and the existing banded handlers: apply
  TEST plan and extra-referral grants, refunds and cancellations with site `"test"` through the
  existing banded store/grant/refund functions (reused, not reimplemented); every grant, debit and
  refund created from the TEST site carries `demoTestReference(...)` in its ledger
  `referenceId`/idempotency key so replay stays once-only; the demo seeker's wallet plan/credits
  update exactly as the QA step expects, and a refund/cancel reverses the TEST grant once.
- **`server/chargebeePendingReconcile.ts`**: pending-checkout reconcile and refund recovery read
  the TEST runtime for `site: "test"`/TEST-marked intents only, never mixing them with live
  intents (and live recovery never reads TEST intents).
- **`server/dailyMoneyCheck.ts`**: flag any TEST-marked ledger row on a non-demo account as an
  incident; keep the demo account's TEST activity out of real money findings.
- **`server/db.ts`** (`getRevenueSummary`) and **`server/flowBaselineSource.ts`**
  (`loadSubscriberWallets`): filter fulfilled banded intents to `resolveBillingEnvironment()`
  (live in production) and exclude the two fixed sandbox accounts from subscriber wallets
  (null-safe SQL filter using the shared `isSandboxAccount`/fixed emails), so TEST money and a
  demo TEST plan never enter admin revenue or the D-018 paying-subscriber count.
- **Tests**: red-first `server/demoTestBillingWebhook.test.ts` (switch off, missing/wrong secret,
  mapped TEST plan and referral grant + idempotent replay, unmapped or real-account TEST event
  grants nothing and alerts, TEST refund/cancel, live route still refuses TEST event,
  `demo-test:` ledger marker on every write), `server/demoTestBillingRecovery.test.ts`
  (TEST pending intent reconciled on the TEST runtime only; live recovery ignores it),
  `server/dailyMoneyCheck.test.ts` (TEST-marked row on a non-demo account is an incident;
  demo TEST activity is not a real finding), `server/adminRevenueBanded.test.ts` (a fulfilled
  TEST-site intent is excluded from banded totals while a live one is counted) and
  `server/flowBaselineSource.test.ts` (sandbox seeker/referrer wallets are excluded from
  `loadSubscriberWallets`, a real paid wallet is counted); existing suites stay green.
- **`docs/plans/QA-demo-test-billing-release.md`**: note the build dependency and that the owner
  QA runs after this row lands.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state; `QA-demo-test-billing-release` gets
  `dependsOn: ["QA-demo-test-billing-parts"]` and `syncedTo: "D-723"`.

No other files are in this row. No price, plan content, legal text, login rule, identity,
dependency or schema change; the existing `CHARGEBEE_SITE`, `CHARGEBEE_API_KEY` and
`CHARGEBEE_WEBHOOK_SECRET` keys stay as declared; `DEMO_TEST_BILLING_ENABLED` stays off on main
and is flipped only by the release row after the owner's QA.

## 10/10 precheck (D-437)

- **Truth:** the TEST webhook, grants, refunds and recovery behave like the live ones for the
  fixed demo account only; a real account can never reach the TEST site or grant; real admin
  revenue and paying-subscriber counts never include TEST money.
- **Any path:** the demo checkouts already open on the TEST site; the missing endpoint completes
  the same journey the release packet's QA describes, once, with a replay-safe ledger.
- **Edge states:** switch off or missing TEST secret refuses before any write; unmapped, real or
  live events record once and alert; TEST recovery never touches live intents; SQL filters keep
  users with a null email unaffected.
- **No new cost or risk:** existing TEST site, keys, events and banded functions; no new table,
  migration, price, dependency or external service.
- **Privacy:** no address or personal row leaves the server; only the fixed demo account can map
  a TEST event.

## Acceptance

- Red-first tests fail on main (no TEST webhook route/marker/recovery; TEST intent counted in
  `getRevenueSummary`; sandbox wallet counted in `loadSubscriberWallets`) and pass after.
- `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and scope-check pass on
  the branch merged with current `main`; required CI green on the exact head.
- After the owner provisions the TEST site secrets and the owner QA in
  `QA-demo-test-billing-release` runs on the deployed exact SHA: the demo checkout produces a
  fulfilled TEST plan/referral with `demo-test:` ledger references, one paid sandbox referral can
  spend it, a TEST refund settles and cancellation works; a real account's `/plans` still reads
  `onSale:false`; admin revenue and baseline paying subscribers do not move; 1280/390 captures and
  the 24 h watch recorded there.
- No schema, migration, new environment key, dependency, price, money, login, identity, privacy
  or legal-text change.

## Sources

- Main `899c764f6`; build commit `26023e0e4` ("Webhook, ledger marking, daily money check and
  recovery are the packet's remaining parts");
  `docs/plans/QA-demo-test-billing.md:31-38`; `docs/plans/QA-demo-test-billing-release.md:7,24,42,56,70`;
  `server/demoTestBilling.ts:36-56`; `server/bandedCheckout.ts:156,187,255,289`;
  `server/chargebeeRoutes.ts:417-418`; `server/chargebeeEnvironment.ts:48-50`;
  `server/demoTestBillingRoutes.test.ts`; `server/demoTestBilling.test.ts:65-75`;
  `server/dailyMoneyCheck.ts`; `server/chargebeePendingReconcile.ts`;
  `server/db.ts:6826`; `server/flowBaselineSource.ts:59`;
  `docs/plans/QA-demo-test-billing-release.md:56`; repo grep for `demoTestReference`/`test-webhook`
  on 19 Dec 2026.
- D-393 (a), D-393 (4) (TEST-marked ledger rows), D-387 (4), D-481, D-593, D-641, D-018, D-153,
  D-437, D-085.

## Status

- QA-demo-test-billing-parts: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 9761 — 2026-12-19 — CEO review (D-723); build, tests and owner QA pending.
- QA-demo-test-billing-parts: done — DeepSeek · 15b5 — 2026-12-19 — branch agent/queue/qa-demo-test-billing-parts (D-393, D-723, D-641). Added `POST /api/chargebee/test-webhook` (`server/demoTestBillingWebhook.ts`, mounted by `registerChargebeeRoutes`, only while `DEMO_TEST_BILLING_ENABLED` is true; Basic auth with `resolveDemoTestWebhookSecret` / `CHARGEBEE_WEBHOOK_SECRET`; same parsers as the live webhook; applies only a `site: "test"` banded intent or subscription of the fixed demo seeker; unmapped/non-demo/refused events are recorded once and alert the owner). TEST plan grants, extra-referral purchases, refunds and cancellations apply through the existing banded handlers with `site: "test"` (optional `site` on `fulfillChargebeePayment`, `applyChargebeePaymentRefund`, `applyChargebeeSubscriptionEvent`; `resolveBillingEnvironment()` stays the live default); a `bandedGrantDbForSite` wrapper adds `demo-test:` to every ledger `referenceId` written from the TEST site (plan_grant, purchase, withdrawal_refund, plan_credit_expiry) and hides the marker from the banded prefix lookups; a live process never applies a TEST intent (subscription `demo_test_event_on_live_site`, payment `unknown_checkout`, refund no unmarked row). `chargebeePendingReconcile` now also reconciles pending TEST banded intents on the TEST runtime (`createDemoTestPendingReconcile`, enabled only with the demo switch), while live `listPendingSubscriptionCheckoutIntents` skips TEST banded plan intents. `dailyMoneyCheck` flags any `demo-test:` ledger row on a non-demo account and ignores the demo seeker's own rows. `getRevenueSummary` filters fulfilled banded intents to `resolveBillingEnvironment()`; `drizzleFlowBaselineSource.loadSubscriberWallets` excludes the two fixed sandbox accounts (null-safe SQL). Proof: `server/demoTestBillingWebhook.test.ts` (route switch/secret/mapping/alerts/refund/plan/referral + site:"test" real-handler grants, markers, replay and live refusal, 14 tests), `server/demoTestBillingRecovery.test.ts` (6 tests incl. live listing excludes TEST plan intent), `server/dailyMoneyCheck.test.ts` (+2), `server/adminRevenueBanded.test.ts` (+1), `server/flowBaselineSource.test.ts` (new, 1); 13 focused suites / 205 tests pass on the branch merged with current main; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and scope-check (19 owned paths) pass. Unverified until the owner provisions the TEST secrets and webhook endpoint and runs `QA-demo-test-billing-release` on the deployed exact SHA.
