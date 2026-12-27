# BANDED-refund-after-withdraw: a Chargebee refund of an extra-referral purchase revokes 0 units when the only spend was returned to the balance, so the restored credit stays spendable after the refund

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1326.md) · `agent/queue/banded-refund-after-withdraw` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker buys extra referrals on a banded plan, spends one on an ask, withdraws the ask before a claim (the credit correctly comes back to their purchased balance), then asks for a refund of the purchase. Chargebee refunds the payment; the refund handler should take back the unspent unit it just restored. Instead it revokes 0 and leaves that unit spendable, while also parking a false "refund with credits already spent" review for the owner.

## Evidence (27 Dec 2026; main `66149d85ee`)

- **The two rows with the same kind.** A provider refund revokes available units by writing a negative `tokenTransactions` row: `kind: "withdrawal_refund"`, `tokenCount: -revokedUnits`, `referenceType: "chargebee_refund"`, `creditGrantId: <purchase id>` (`server/bandedGrants.ts:376-386`). A seeker withdrawal (or ask expiry) of a purchased-credit spend writes a **reversal** row with the same kind `withdrawal_refund` (or `expiry_refund`) and the same `creditGrantId`, but `tokenCount: +1` and `reversesTransactionId: <spend id>` (`server/db.ts:4124-4129`, `:4154-4155`; `server/bandedSpend.ts:129-166`). So `kind: "withdrawal_refund"` alone cannot tell a revocation from a reversal.
- **The bug in `refundBandedPurchaseTx`** (`server/bandedGrants.ts:330-407`, called from the Chargebee refund webhook through `applyChargebeePaymentRefund`, `server/db.ts:7309-7322`):
  - `spentUnits` sums every `credit_spend` row of the purchase with `Math.abs(tokenCount)` (`:351-356`) and never nets the reversal rows that already returned those units;
  - `priorRevokedUnits` sums `Math.abs(tokenCount)` of every `withdrawal_refund` row for the purchase (`:358-363`), which counts the `+1` reversal row as if it were a prior revocation, and never sees `expiry_refund` reversals at all;
  - `availableUnspent = Math.max(0, granted - spentUnits - priorRevokedUnits)` (`:365-366`) therefore undercounts available units by 2 per returned unit (withdrawal) or by 1 (expiry).
- **Reached in this flow:** purchase +1 (`source: "banded:purchased:mid"`, `inv_rw_1:mid`) → `credit_spend` -1 (`creditGrantId` = purchase id) → seeker withdraws the pending ask → `refundBandedDebitTx` restores `purchasedRemaining` to 1 and `refundLedgerSpendTx` writes the `+1` `withdrawal_refund` reversal → Chargebee refunds the purchase → `refundBandedPurchaseTx` computes `spentUnits = 1`, `priorRevokedUnits = 1`, `availableUnspent = 0` → `revoked: 0`; because `spentUnits > 0` it also queues `partial_refund_already_spent` with `spent: 1, revoked: 0` (`:391-406`). The Chargebee refund is recorded as `{ handled: true, revoked: 0 }` and the restored credit remains spendable.
- **Reproduced.** A `BandedGrantDb` fixture over the real `refundBandedPurchaseTx` with the rows above returned `{"handled":true,"revoked":0}`, left `purchasedRemaining: 1`, and enqueued `{"reason":"partial_refund_already_spent","metadata":{"invoiceId":"inv_rw_1","refundId":"ref_rw","level":"mid","granted":1,"spent":1,"revoked":0}}`.
- **Same result for an expiry reversal:** `kind: "expiry_refund"` is not in the `priorRefunds` query, while the gross debit still counts, so `availableUnspent` is 0 and the restored unit again survives the refund.
- **No coverage.** Board (main `66149d85ee`), decisions and open pull requests checked 27 Dec 2026: `BANDED-grants` (done) added the function and the 4-granted/1-spent/3-revoked test; `MONEY-check-banded-group-scan` (done, D-1255) and `MONEY-check-remaining-page-scans` (open PR #5951) are paging fixes; no row, decision or test covers a reversal row in `refundBandedPurchaseTx`.

## What to build (`owns`)

- **`server/bandedGrants.ts`** — in `refundBandedPurchaseTx` (`:346-406`):
  - compute **net spent** for the purchase: the `credit_spend` units minus the units returned by its reversal rows (`reversesTransactionId` set, kinds `withdrawal_refund` and `expiry_refund`) — e.g. read all `creditGrantId: purchase.id` rows and classify locally, since `BandedGrantDb.listTransactions` returns full rows;
  - compute **prior revoked** only from negative revocation rows (`withdrawal_refund` with `tokenCount < 0`: provider-refund revocations at `:376-386` and group-plan withdrawals at `server/groupPlanGrantStore.ts:274-283`), never from the positive reversal rows;
  - `availableUnspent = Math.max(0, granted - netSpent - priorRevoked)`, `revokedUnits = availableUnspent`; queue `partial_refund_already_spent` only when **net spent** is greater than 0 (metadata `spent: netSpent`);
  - keep the idempotency key, the revocation ledger row shape (`tokenCount: -revokedUnits`, `kind: "withdrawal_refund"`, `referenceType: "chargebee_refund"`, `creditGrantId: purchase.id`), the balance update and the `{ handled, revoked, reason }` return contract unchanged.
- **`server/bandedGrants.test.ts`** (red first, `BandedGrantDb` mock as in the existing refund test):
  - buy +1 → spend -1 (`creditGrantId` = purchase id) → withdrawal reversal +1 (`reversesTransactionId` = spend id, `creditGrantId` = purchase id) with `purchasedRemaining: 1` → `refundBandedPurchaseTx` revokes `1`, `purchasedRemaining` becomes `0`, and **no** `partial_refund_already_spent` review is queued;
  - the `expiry_refund` variant likewise revokes `1` and queues no review;
  - the existing partial-refund test (granted 4, spent 1, revoked 3, one review) and a replay of the same refund id still produce the same result (no second revocation).
- **This packet**, **`docs/plans/tasks/1494-BANDED-refund-after-withdraw.json`** and **`docs/plans/assignments.json`** — row state only.

`server/bandedGrants.ts` is unowned by any open row; the fix touches no other runtime file. No schema, migration, switch, environment key, dependency, price, money-movement rule, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Seeker and owner:** a refunded extra-referral purchase takes back the unit it just restored, and the owner no longer sees a false "credits already spent" review for a returned unit.
- **Truth:** revocation counts only units that are actually available and unrevoked; a genuinely spent unreversed unit still queues `partial_refund_already_spent` and is not revoked.
- **Privacy:** unchanged — ledger ids and amounts only.
- **No cost or risk:** one in-transaction read per purchase row; idempotent by the existing key; replay writes nothing new.
- **Failure stays honest:** unknown invoices and the partial-refund review path are unchanged.

## Acceptance

- Red-first tests fail before the change (`revoked: 0`, balance stays 1) and pass after (`revoked: 1`, balance 0, no false review); `server/bandedGrants.test.ts` and the related banded spend/refund suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `66149d85ee`: `server/bandedGrants.ts:330-407` (`:351-366` spent/prior-refund arithmetic, `:376-386` revocation ledger row, `:391-406` shortfall review); `server/db.ts:4111-4163` (`:4124-4129`, `:4154-4155` reversal row), `:4072`, `:4230`, `:7297-7322`; `server/bandedSpend.ts:129-166`; `server/groupPlanGrantStore.ts:274-283`; `server/bandedGrants.test.ts` (refund test near `:320-360`).
- D-367, D-413 (§6.7), D-065, D-153, D-434, D-437, D-200, D-085, D-515.
- No row, decision or open pull request covers it on main `66149d85ee` (checked 27 Dec 2026; nearest: `BANDED-grants` done, `MONEY-check-banded-group-scan` done, `MONEY-check-remaining-page-scans` PR #5951).

## Status

- BANDED-refund-after-withdraw: done — 5830b3871 — DeepSeek V4.1 Flash · 0c78 — 2026-12-27 — branch agent/queue/banded-refund-after-withdraw; refundBandedPurchaseTx now nets reversal rows (withdraw/expiry) out of net spent and counts only negative revocation rows as prior revoked, so a refund revokes the restored unit (1 → balance 0) and queues no false review. Red first: withdraw and expiry tests failed revoked 0 vs 1; server/bandedGrants.test.ts 8/8, bandedSpend 13/13, dailyMoneyCheck.banded 11/11; pnpm check, token audit, migration lint, deploy triggers, build pass; full local vitest 33,597 passed / 9 failed in unrelated host/jsdom/git-hook flakes (none in bandedGrants; 6 of 9 pass in isolation). Exact-head CI follows. No schema, migration, switch, env key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.
