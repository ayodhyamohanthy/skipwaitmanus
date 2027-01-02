# MONEY-check-refund-bucket: the D-065 wallet audit reports a false purchased-balance mismatch after a provider full refund or an admin credit revocation, and the credits ledger shows those rows with no bucket

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4300.md) · `agent/queue/money-check-refund-bucket` · no dependencies.

**Human:** the owner's daily money check is the payments bar (D-065): every wallet against its ledger, one purchase credit per payment, parked refunds, stale checkouts, and one check per money-rule slice as each ships. Two live money-out paths debit a seeker's `tokenBalances.balance` and write a matching negative `tokenTransactions` row with a source the wallet audit does not recognise: a full Chargebee refund (`applyChargebeePaymentRefund`, `server/db.ts:7859`, `source: "payment_refund"`) and an admin credit revocation (`revokeCreditedPaymentCredits`, `server/db.ts:7677`, `source: "payment_credit_revocation"`). `auditLedgerWallets` counts only `source === "purchased_balance"` or legacy source-less kinds in its purchased bucket, so after either event that wallet's audit expects more than `wallet.balance` holds and the D-065 daily check emails a false `purchased_balance` mismatch on every run; `bucketOfLedgerRow` also returns `null`, so `listCreditLedger` shows the row with no bucket.

## Evidence (2 Jan 2027; origin/main `6ebd5c271a`; live API `5b2cb6eabf`; code and live probes read)

- **Provider full refund debits balance + writes a sourced row.** `applyChargebeePaymentRefund` (`server/db.ts:7795`), called from the Chargebee webhook (`server/chargebeeRoutes.ts:696-699`; wired `server/_core/index.ts:834`), sets `paymentFulfillments.status = "refunded"`, debits `tokenBalances.balance` by `row.tokenCount`, and inserts `tokenTransactions` with `tokenCount: -row.tokenCount`, `kind: "admin_adjustment"`, `source: "payment_refund"`, `referenceType: "payment_fulfillment"`, `referenceId: String(row.id)`, `idempotencyKey: "payment-refund-<id>"` (`server/db.ts:7859`). Anything partial, spent or unreadable is parked for review and moves no money.
- **Admin revocation has the same shape.** `revokeCreditedPaymentCredits` (`server/db.ts:7661`), route `POST /api/admin/payments/review/:paymentId/revoke-credits` (`server/privateReferralRoutes.ts:2508-2521`), debits `tokenBalances.balance` by `row.tokenCount` and inserts `tokenTransactions` with `tokenCount: -row.tokenCount`, `kind: "admin_adjustment"`, `source: "payment_credit_revocation"`, `referenceType: "payment_fulfillment"`, `referenceId: String(paymentId)`, `idempotencyKey: "payment-revoke-<paymentId>"` (`server/db.ts:7677`).
- **The wallet audit excludes both sources.** `auditLedgerWallets` (`server/db.ts:5290`) computes the purchased expectation at `:5293` from rows whose `source === "purchased_balance"` or legacy source-less kinds (`purchase`, `admin_adjustment`, `company_coverage_reward`, `personal_referral_reward`, `invite_reward_granted` with `!row.source`). A negative `admin_adjustment` row with `source: "payment_refund"` or `"payment_credit_revocation"` matches neither branch while `wallet.balance` was debited by exactly that amount, so for a wallet without a legacy no-source spend `purchased !== wallet.balance` (`server/db.ts:5296`) fires.
- **It becomes a daily owner finding.** D-065 takes `auditWallets` (`server/dailyMoneyCheck.ts:147`; default `getFullCreditLedgerAudit` at `:1970`), and `server/dailyMoneyCheck.ts:2009-2010` pushes every mismatch into the findings as `wallet mismatch: {...}`. `getFullCreditLedgerAudit` (`server/db.ts:5337-5356`) pages every wallet through `auditLedgerWallets`; the admin audit `getCreditLedgerAudit` (`server/db.ts:5316`) reports the same. One legitimate refund or revocation leaves that wallet raising a false finding every morning.
- **The credits ledger shows no bucket.** `bucketOfLedgerRow` (`shared/creditSpend.ts:69-74`) maps only the six `BUCKET_SOURCES` values and legacy null-source kinds; both pairs return `null`, so `listCreditLedger` (`server/db.ts:7257`) returns `bucket: null` (`creditLedgerEntrySchema` permits nullable bucket, `shared/creditLedger.ts:115-123`) although the wallet spends `wallet.balance` from the purchased bucket (`spendableBuckets`, `shared/creditSpend.ts:53-58`). The admin billing ledger's display map (`server/adminBillingLedger.ts:54`) does not feed either the audit or the credits ledger.
- **Contrast.** The refund-review writer records its negative `admin_adjustment` row with `source: "purchased_balance"` (`server/db.paymentReview.test.ts:115`) and reconciles. `payment_credit_revocation` occurs only at `server/db.ts:7677`; `payment_refund` only at `server/db.ts:7859` plus the display map. No test covers the purchased sum with either source.
- **Live probes, 2 Jan 2027, `https://skipwait.me`** (`/api/health` commitSha `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`): `GET /api/credits/ledger` signed out → `401`; `POST /api/admin/payments/review/1/revoke-credits` signed out → `403 {"error":"Administrator access is required"}`. The Chargebee webhook (`POST /api/chargebee/webhook`, `server/chargebeeRoutes.ts:373`) is a provider callback and was not probed.
- **Not covered** (2 Jan 2027, origin/main `6ebd5c271a`; rows, decisions and every open PR's files read): no row, packet, decision or open PR names the purchased-bucket handling of `payment_refund` or `payment_credit_revocation`. Open PR #8221 (`MONEY-check-invite-rewards`) changes the same predicate and `bucketOfLedgerRow` only for `action_gated_reward` / `admin_recovery`; `MONEY-check-banded-refund-double-count` (done) and `MONEY-check-included-balance` are banded-balance checks.

## What to build (`owns`)

`server/db.ts` (only the `auditLedgerWallets` purchased predicate), `shared/creditSpend.ts` (only `bucketOfLedgerRow`), `server/db.creditLedger.test.ts`, this packet and its row file.

1. **Count both reversal sources in the purchased bucket.** In `auditLedgerWallets` (`server/db.ts:5293`) include in the purchased sum a negative `admin_adjustment` row whose `source` is `"payment_refund"` or `"payment_credit_revocation"` (they debit `tokenBalances.balance`, which the audit treats as purchased credit). If PR #8221 has landed first, extend its predicate and bucket map rather than replacing them.
2. **Label both rows in the credits ledger.** In `bucketOfLedgerRow` (`shared/creditSpend.ts:69-74`) map `(kind: "admin_adjustment", source: "payment_refund")` and `(kind: "admin_adjustment", source: "payment_credit_revocation")` to `"purchased"`. The read rules must cover rows already written; the writers are not changed.
3. **Red-first test** in `server/db.creditLedger.test.ts`: a wallet whose balance is a 10-credit `purchased_balance` row minus a 10-credit `admin_adjustment` row with `source: "payment_refund"`, and the same with `source: "payment_credit_revocation"`, reports a `purchased_balance` mismatch before the change and `mismatches: []` after, and its `listCreditLedger` row reads `bucket: "purchased"`. A partial purchase/refund still reconciles to its remaining balance; unrelated sources stay unchanged.
4. **Validate.** `server/db.creditLedger.test.ts`, the adjacent `server/dailyMoneyCheck.employer*.test.ts` / `server/dailyMoneyCheck.test.ts` wallet-audit pins, `pnpm check`, `pnpm build`, and required CI on the exact head.

**Not in scope:** any change to the refund, revocation, redemption or review writers or their source names, payment or refund rules, `tokenBalances`/`tokenTransactions` writers, `shared/creditLedger.ts`, the admin billing ledger copy, `/api/admin/money-check/status`, schema, migrations, switches, environment keys, dependencies, prices, money rules, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

In `server/db.creditLedger.test.ts` a wallet with one `+10` `purchase`/`purchased_balance` row and one `-10` `admin_adjustment`/`payment_refund` row (balance 0) reports `purchased_balance` expected 10 / actual 0 before the predicate fix and `mismatches: []` after; the same fixture with `payment_credit_revocation` behaves the same, and both rows list with `bucket: "purchased"` only after the `bucketOfLedgerRow` change.

## 10/10 precheck (D-437)

- **Any owner reading the daily email:** a wallet that had a legitimate full refund or an admin credit revocation stops raising a false `purchased_balance` mismatch, so real findings are not buried.
- **Any seeker reading their ledger:** the refund or revocation row is labelled `purchased`, the bucket it actually debits.
- **Truth (D-153):** the audit arithmetic matches the writers: both sources debit `tokenBalances.balance` in the same transaction as their ledger row.
- **Privacy and fairness:** ids, amounts and bucket only; no name, email or request content; no money, price or spend-rule change.
- **No new cost or risk:** two read-rule corrections and one test; no provider call, no schema, migration, switch or dependency.

## Acceptance

- Red-first pin fails before the change and passes after; `server/db.creditLedger.test.ts`, the adjacent money-check wallet-audit suites, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- A wallet whose only non-purchase row is a `payment_refund` or `payment_credit_revocation` reversal reports no `purchased_balance` mismatch in `getFullCreditLedgerAudit` / daily check findings, and its `listCreditLedger` entries read `bucket: "purchased"`.
- No change to refund, revocation, redemption or review writers, their source names, payment rules, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `6ebd5c271a`: `server/db.ts:5290-5296,5316,5337-5356,7257,7661,7677,7795,7859`; `server/dailyMoneyCheck.ts:147,1970,2009-2010`; `shared/creditSpend.ts:53-58,69-74`; `shared/creditLedger.ts:71-78,115-123`; `server/chargebeeRoutes.ts:373,696-699`; `server/_core/index.ts:834`; `server/privateReferralRoutes.ts:2508-2521`; `server/adminBillingLedger.ts:54`; `server/db.paymentReview.test.ts:115`.
- Decisions and plans: D-065, D-437, D-153, D-434, D-200, D-085, D-515; `docs/plans/MONEY-check-invite-rewards.md` (open PR #8221, other sources); `docs/plans/MONEY-check-banded-refund-double-count.md`; `docs/plans/MONEY-check-included-balance.md`.
- Live probes, 2 Jan 2027: https://skipwait.me `/api/health` (`5b2cb6eabff9c4207d8f6b41eb8bf94524052576`), `GET /api/credits/ledger` `401`, `POST /api/admin/payments/review/1/revoke-credits` `403`.

## Status

- MONEY-check-refund-bucket: in progress — DeepSeek V4.1 Flash 1214 · 2d71 — 2027-01-02 — branch agent/queue/money-check-refund-bucket.
