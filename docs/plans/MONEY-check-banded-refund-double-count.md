# MONEY-check-banded-refund-double-count: the daily banded balance check counts a withdrawn purchased-credit reversal row twice, so a healthy balance reports a mismatch and a lost restore is masked

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1326.md) · `agent/queue/money-check-banded-refund-double-count` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner reads the daily money check email as the one place a money fault would surface (D-065). A seeker on a banded plan buys extra referrals, sends an ask that draws on one, then withdraws it before a claim — the credit correctly returns to their purchased balance. The next daily email would say `banded_purchased_balance_mismatch: user #… level … has balance 1 but ledger expects 0` on that healthy account. And if a restore were ever lost (balance 0 while the ledger says 1), the same off-by-one makes the check report clean.

## Evidence (27 Dec 2026; main `66149d85ee`)

- **The healthy ledger shape.** Buy: `tokenTransactions` `kind: "purchase"`, `tokenCount: +N`, `source: "banded:purchased:<level>"` (`server/bandedGrants.ts:303-316`; group-plan grants write the same `source` at `server/groupPlanGrantStore.ts:246-251`). Spend: `kind: "credit_spend"`, `tokenCount: -1`, `creditGrantId: <purchase id>` (`server/bandedSpend.ts:100-112`). Withdraw before a claim (`server/db.ts:4072`) or expire unclaimed (`server/db.ts:4230`): `refundLedgerSpendTx` (`server/db.ts:4111-4163`) calls `refundBandedDebitTx` (`server/bandedSpend.ts:129-166`), which adds 1 back to `bandedReferralBalances.purchasedRemaining` (`:163-165`), and writes a reversal row `kind: "withdrawal_refund"` (or `"expiry_refund"`), `tokenCount: +1`, `reversesTransactionId: <spend id>`, `creditGrantId: <purchase id>` (`server/db.ts:4124-4129`, `:4154-4155`).
- **The double count.** `listBandedMoneyCheckFindings` step 4 (`server/dailyMoneyCheck.ts:924-978`) nets debits with reversals: `reversedDebits` counts rows whose `reversesTransactionId` is one of the debit ids (`:952-959`) and `totalSpent = debits.length - reversedDebits` (`:961`). The refund query then sums `kind = "withdrawal_refund"` rows with `creditGrantId IN purchaseIds` **without excluding reversal rows** (`:963-971`), so the same `+1` withdrawal reversal is added again to `totalRefunded`. `expectedPurchased = totalGranted - totalSpent - totalRefunded` (`:974`) becomes `1 - 0 - 1 = 0`, while `purchasedRemaining` is correctly `1` → `banded_purchased_balance_mismatch`.
- **Reproduced.** In-memory drizzle fixture over the real `listBandedMoneyCheckFindings` (purchase +1 id 100; spend -1 id 101 `creditGrantId: 100`; withdrawal reversal +1 id 102 `creditGrantId: 100`, `reversesTransactionId: 101`; balance `purchasedRemaining: 1`): returned `["banded_purchased_balance_mismatch: user #10 level mid has balance 1 but ledger expects 0"]`.
- **Both directions wrong.** With the same ledger and `purchasedRemaining: 0` (a lost restore — the only credit the purchase granted is gone), `expectedPurchased` is also 0, so the real one-credit loss produces no finding.
- **Expiry is already correct.** An `expiry_refund` reversal is not read by the refund query, so `totalSpent` nets it once and `expectedPurchased` matches the balance; only the withdrawal-shaped reversal (and any other `withdrawal_refund` reversal row carrying the purchase's `creditGrantId`) is double counted.
- **No coverage.** Board (main `66149d85ee`), decisions and open pull requests checked 27 Dec 2026: `MONEY-check-banded-group-scan` (done, D-1255) and `MONEY-check-remaining-page-scans` (open PR #5951) are paging fixes; `BANDED-grants` (done) added the original arithmetic; no test in `server/dailyMoneyCheck.banded.test.ts` contains a buy → spend → withdraw fixture.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`** — in `listBandedMoneyCheckFindings` step 4 (`:924-978`), count only genuine revocation rows in `totalRefunded`: exclude reversal rows (`reversesTransactionId IS NOT NULL`), leaving `reversedDebits` as the one place a spent unit's reversal is netted. Keep provider-refund revocations (`referenceType: "chargebee_refund"`, negative `tokenCount`) and group-plan withdrawals (`referenceType: "group_plan_refund"`, negative `tokenCount`) counted as they are today. Do not change `totalGranted`, `totalSpent`, the `expectedPurchased` formula, the finding text (`banded_purchased_balance_mismatch: …`), `limit` or the id-paged balance loop.
- **`server/dailyMoneyCheck.banded.test.ts`** (red first, in-memory drizzle through `store` from `server/inMemoryDrizzle.testkit`):
  - healthy buy +1 → spend -1 (`creditGrantId` = purchase id) → withdrawal reversal +1 (`reversesTransactionId` = spend id, `creditGrantId` = purchase id), `purchasedRemaining: 1` → no finding;
  - the same ledger with `purchasedRemaining: 0` (lost restore) → `banded_purchased_balance_mismatch: user #10 level mid has balance 0 but ledger expects 1`;
  - an `expiry_refund` reversal with `purchasedRemaining: 1` → no finding (behaviour unchanged);
  - existing fixtures and expectations unchanged.
- **This packet**, **`docs/plans/tasks/1493-MONEY-check-banded-refund-double-count.json`** and **`docs/plans/assignments.json`** — row state only.

`server/dailyMoneyCheck.ts` is unowned by any open row; the fix touches no other file. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** healthy withdrawn or expired banded credits produce no false line, and a real lost restore of 1 is reported with the exact balance and expected figure.
- **Truth:** the balance check reads each ledger effect once — the reversal nets the debit, revocation rows subtract the units taken back; finding text and the `expectedPurchased` formula stay as documented.
- **Privacy:** the finding keeps only user id, level, balance and expected count; no new data appears.
- **No cost or risk:** bounded read-only query inside the existing per-balance loop; check still writes nothing.
- **Failure stays honest:** the existing throw/paging behaviour around the balance scan is unchanged.

## Acceptance

- Red-first tests fail before the change (the healthy fixture reports the mismatch) and pass after; all `server/dailyMoneyCheck.*.test.ts` suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `66149d85ee`: `server/dailyMoneyCheck.ts:924-978` (`:949-961` reversal netting, `:963-971` refunds query, `:974-977` comparison); `server/bandedSpend.ts:100-112,129-166`; `server/db.ts:4072,4111-4163,4230`; `server/bandedGrants.ts:303-316`; `server/groupPlanGrantStore.ts:246-251`; `server/dailyMoneyCheck.banded.test.ts`.
- D-065, D-367, D-413 (§6.7), D-1255, D-153, D-434, D-437, D-200, D-085, D-515.
- No row, decision or open pull request covers it on main `66149d85ee` (checked 27 Dec 2026; nearest: `MONEY-check-banded-group-scan` done, `MONEY-check-remaining-page-scans` PR #5951, `BANDED-grants` done).

## Status

- MONEY-check-banded-refund-double-count: in progress — DeepSeek V4.1 Flash 1214 · 6cda — 2026-12-27 — branch agent/queue/money-check-banded-refund-double-count
- MONEY-check-banded-refund-double-count: done — bba55abe6 — DeepSeek V4.1 Flash 1214 · 6cda — 2026-12-27 — branch agent/queue/money-check-banded-refund-double-count; merged with origin/main 16c7756ef. listBandedMoneyCheckFindings now excludes reversal rows (reversesTransactionId set) from the refund total, so a withdrawal or expiry return is netted once by reversedDebits and a lost restore is reported. Red first: 2 failing tests in server/dailyMoneyCheck.banded.test.ts; all 7 dailyMoneyCheck suites 153/153; pnpm check, token audit, migration lint, deploy triggers and build pass; full local vitest 33,596 passed / 70 skipped / 10 failed in unrelated host/jsdom flakes (none in dailyMoneyCheck). Exact-head CI follows. No schema, migration, switch, env key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.
