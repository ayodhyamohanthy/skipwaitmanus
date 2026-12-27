# GROUP-purchased-spend-reversal: Group Plan purchased-referral receipts never reduce `remainingUnits` on a spend, and the receipt readers count gross `credit_spend` rows without netting returning reversal rows

| Field | Value |
|---|---|
| Task / tier | `GROUP-purchased-spend-reversal` / Tier 2 |
| Lane / branch | `group-purchased-spend-reversal` / `agent/queue/group-purchased-spend-reversal` |
| Packet | `docs/plans/GROUP-purchased-spend-reversal.md` |
| Depends on | none |
| Tracked issue | none open (measured on main `ff5d6e65e`, 27 Dec 2026; D-413 §6.7, D-1326, D-034, D-147, D-065) |
| Checked | main `ff5d6e65e`, D-1318, D-1326 |

**Human:** The owner reads the daily money check email as the one place a money fault would surface. A healthy Group Plan buyer who spends one purchased extra referral would make it report a receipt mismatch, and the same buyer asking for a refund after withdrawing that ask would have the refund parked for review while the returned credit stayed spendable. Both are false alarms or leaks on correct data, not faults the check exists to find.

## Why

A Group Plan seat bought with paid `extras` receives a purchased-referral lot: `server/groupPlanGrantStore.ts:240-256` writes a `tokenTransactions` purchase row (`kind: "purchase"`, `source: "banded:purchased:<level>"`, `referenceType: "group_plan_allocation"`, `referenceId: "<allocationId>:<level>"`) and a `groupPlanGrantReceipts` row (`grantKind: "purchased"`, `ledgerTransactionId` = the purchase id, `grantedUnits = remainingUnits = quantity`, `revokedUnits = 0`), and adds the units to `bandedReferralBalances.purchasedRemaining`.

1. **A healthy spend produces a false `group_plan_grant_receipt_mismatch`.** Spending draws from `bandedReferralBalances.purchasedRemaining` and attributes the debit to the oldest purchase row whose net available units cover it (`server/bandedSpend.ts:90-110`; the group-plan purchase row matches, so its id becomes the `credit_spend` row's `creditGrantId`, `:112`). Nothing on that path updates `groupPlanGrantReceipts.remainingUnits`: the only writers are the grant insert (`groupPlanGrantStore.ts:240-256`), receipt revocations (`:194-198`, `:277`; `groupPlanRecovery.ts:532-536`, `:636-641`) and the check reads it. So after one healthy spend the stored `remainingUnits` is still the granted count. `listGroupPlanMoneyCheckFindings` (`server/dailyMoneyCheck.ts:1107-1121`) sums the `credit_spend` rows for the receipt (`:1114-1116`, gross, no reversal netting) and compares `expectedRemaining = Math.max(0, granted - revoked - spent)` (`:1117`) with stored `remainingUnits` (`:1108`, `:1118-1120`). `remaining !== expectedRemaining`, so the daily money check (D-065) emails `group_plan_grant_receipt_mismatch: purchased receipt #<id> has <granted> remaining but <granted> granted - 0 revoked - 1 spent = <granted-1>` on healthy data. The existing fixture models exactly this state and expects the finding (`server/dailyMoneyCheck.group.test.ts:163-178` adds a spend without touching `remainingUnits`). The same check reads every group-plan receipt at every site (no `site` filter, `server/dailyMoneyCheck.ts:1095-1106`).

2. **The same state is misread by every refund and withdrawal decision.** When a pending ask is withdrawn or expires unclaimed, `refundBandedDebitTx` (`server/bandedSpend.ts:129-166`) returns the unit to `purchasedRemaining` (`:163`) and `refundLedgerSpendTx` writes a reversal row (`kind: "withdrawal_refund"` or `"expiry_refund"`, `reversesTransactionId` = spend id, `creditGrantId` = purchase id, `server/db.ts:4150-4194`, insert at `:4194`). But the receipt facts count `spentUnits` as the gross sum of `credit_spend` rows with that `creditGrantId`, with no subtraction of those reversal rows, in `server/groupPlanGrantStore.ts:120-124` and `server/groupPlanRecovery.ts:455-459`:
   - `planGroupGrantWithdrawal` (`server/groupPlanGrants.ts:298-324`) computes `available = Math.min(Math.max(0, granted - spentUnits - revokedUnits), purchasedRemaining)` (`:317`) and sets `shortfall = true` whenever `spentUnits > 0` (`:318`). For granted 1, spent 1, then withdrawn: `spentUnits = 1`, `available = 0`, status `nothing`, `shortfall = true` (`:378-383` records `reason: "spent_shortfall"`), so the restored unit is never revoked.
   - `buildGroupPlanRefundEvidence` (`server/groupPlanRecovery.ts:240-248`) computes `unspent = Math.max(0, granted - revokedUnits - spentUnits)` (`:243`); `assessGroupPlanRefund` (`server/groupPlanRefunds.ts:104`) returns `requiresReview("spent_units")` unless `unspentUnits === grantedUnits - revokedUnits` (`:139-140`). The spend-then-withdraw state parks the buyer's full refund for review instead of revoking the restored unit, so the unit stays spendable after a refund.
   - `groupPlanGrantStore.ts:287` and `groupPlanRecovery.ts:531` compute `nextRemaining = granted - spentUnits - revoked` from the same gross figure.

This is the same error D-1326 fixed for the banded readers (`listBandedMoneyCheckFindings` step 4 and `refundBandedPurchaseTx`); the Group Plan receipt readers kept the gross spend and the receipt never follows a spend.

Group Plan is dark (`GROUP_PLAN_ENABLED: "false"`, `wrangler.jsonc:111`; `GROUP-release` is owner-held), so no live customer money is exposed today; this is a pre-release defect in built money code that the daily check already reads. No live probe is possible while the switch is off.

No row or open pull request covers it (board `docs/plans/rows/` and open PRs checked 27 Dec 2026 20:35-20:50 UTC): #4575 is the older group-plan scan registration, #5951 pages three bounded scans, MONEY-check-banded-group-review-scans (D-1255) is paging only, GROUP-release is the owner switch, and D-1326 names banded reads only.

## What to build (`owns`)

- **One net-spent rule** for a purchased receipt (`ledgerTransactionId`):
  `netSpentUnits = max(0, sum(|tokenCount|) of credit_spend rows with creditGrantId = ledgerTransactionId − sum(max(0, tokenCount)) of reversal rows with reversesTransactionId IS NOT NULL and kind in (withdrawal_refund, expiry_refund) with the same creditGrantId)`.
  Put it in one helper and use it in: `server/dailyMoneyCheck.ts` purchased-receipt check; `server/groupPlanGrantStore.ts:120-124` receipt facts; `server/groupPlanRecovery.ts:455-459` receipt facts and `:243` unspent; any `nextRemaining` computation that currently subtracts gross `spentUnits`.
- **Keep stored `remainingUnits` in step.** When `spendBandedReferralTx` (`server/bandedSpend.ts:65-113`) attributes a spend to a purchase row whose `referenceType === "group_plan_allocation"`, decrement that lot's `groupPlanGrantReceipts.remainingUnits` by 1 in the same transaction (guarded on the row's current `remainingUnits`/`revokedUnits`). When `refundBandedDebitTx` (`:129-166`) returns a unit for such a lot, increment `remainingUnits` by 1, never above `grantedUnits - revokedUnits`. Non-group banded purchases, their balance rules, the ledger row shape, idempotency keys, lock order and every existing finding text stay unchanged. A simpler single source that still holds both invariants (stored `remainingUnits = granted - revoked - netSpent` after any spend or reversal, and a refund after a returned spend revokes the restored unit) is acceptable if the packet records why.
- **Daily check** (`server/dailyMoneyCheck.ts:1107-1121`): compare stored `remainingUnits` with `granted - revoked - netSpent`; keep the finding text, paging and all other checks unchanged.
- **Refund and withdrawal** (`server/groupPlanGrants.ts:317-318`, `server/groupPlanRecovery.ts:243`, `:531`, `server/groupPlanRefunds.ts:139-140`): a spend that was returned by a withdrawal or expiry no longer counts as spent, so a refund after it revokes the restored unit and raises neither `spent_units` nor `spent_shortfall`; a genuinely spent unit (no reversal) still raises the shortfall/`spent_units` review and stays spent (D-147).
- **Red-first tests:**
  - `server/dailyMoneyCheck.group.test.ts`: a healthy buy → spend (spend row `creditGrantId` = receipt `ledgerTransactionId`, balance decremented, receipt `remainingUnits` decremented) → no finding; the existing corrupt-receipt fixture (spend without `remainingUnits` following) still reports `group_plan_grant_receipt_mismatch`; buy → spend → withdrawal reversal (`+1`, `reversesTransactionId`, same `creditGrantId`) → receipt `remainingUnits` restored and no finding.
  - `server/bandedSpend.test.ts` / `server/groupPlanGrantStore.test.ts`: a spend attributed to a group-plan purchase lot decrements its receipt's `remainingUnits`; a spend on a non-group purchase leaves every receipt unchanged; a reversal restores the group-plan receipt's `remainingUnits`.
  - `server/groupPlanGrants.test.ts`: `planGroupGrantWithdrawal` for granted 1, spent then reversed, balance 1 withdraws 1 with `shortfall: false`; genuinely spent stays `shortfall: true` and not withdrawable.
  - `server/groupPlanRecovery.test.ts`: a refund after a returned spend revokes the restored unit with no `spent_units` review; a genuinely spent unit still requires review.
- **This packet:** Status line and evidence.
- **Its row file:** `docs/plans/rows/1626-GROUP-purchased-spend-reversal.json` (status only when landing).

No other files are in this row. It shares `server/dailyMoneyCheck.ts` with `MONEY-check-ask-cost-reference-shape` (D-1355, todo; a different check, `listAskCostMismatches`): merge current `main` normally and keep that row's lines. The person routes, UI, feature switch (`GROUP_PLAN_ENABLED` stays `false`), pricing, ledger row shapes and every money rule stay unchanged. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Owner reading the daily money check:** a healthy Group Plan extra that was spent (and optionally returned by a withdrawal) produces no false line; a corrupt receipt still produces the mismatch line; the check stays the one automated money-safety net (D-065).
- **Truth:** one net-spent definition everywhere; a returned unit is not counted as spent in the daily check, the withdrawal plan, the refund assessment or the `nextRemaining` computation.
- **Money safety:** a refund after a withdrawn/expired spend revokes the restored unit; a genuinely spent unit stays spent and raises the existing review (D-147); no non-group banded purchase or balance changes.
- **Privacy:** no new fields; ids, amounts and statuses only, as the check already reports.
- **Failures stay honest:** a page or read that fails still throws and is reported by the existing unavailable path; no partial clean result is introduced.

## Acceptance

- Red-first tests in `server/dailyMoneyCheck.group.test.ts`, `server/bandedSpend.test.ts`, `server/groupPlanGrantStore.test.ts`, `server/groupPlanGrants.test.ts` and `server/groupPlanRecovery.test.ts` fail before the change (healthy spend reports a false receipt mismatch; a returned spend still counts as spent) and pass after; the existing suites in those files and `server/groupPlanRefunds.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change; `GROUP_PLAN_ENABLED` stays `false` and no release is claimed.

## Sources

- Main `ff5d6e65e`: `server/groupPlanGrantStore.ts:116-131` (receipt facts `spentUnits`), `:194-198` (revokeReceipt), `:240-256` (purchase ledger row and receipt insert), `:277-288` (purchased withdrawal `nextRemaining`); `server/bandedSpend.ts:65-113` (spend and purchase attribution; `:103-105` already nets reversals for availability), `:129-166` (refund restores `purchasedRemaining`); `server/db.ts:4150-4194` (reversal row shape, `reversesTransactionId` and `creditGrantId`); `server/groupPlanRecovery.ts:240-248` (`buildGroupPlanRefundEvidence` unspent), `:455-466` (receipt facts), `:531-536` (`nextRemaining`); `server/groupPlanRefunds.ts:139-140` (`spent_units` review); `server/groupPlanGrants.ts:298-324` (`planGroupGrantWithdrawal`), `:378-383` (`spent_shortfall`); `server/dailyMoneyCheck.ts:1095-1121` (paged receipts and purchased-receipt check); `server/dailyMoneyCheck.group.test.ts:163-178` (existing fixture); `wrangler.jsonc:111` (`GROUP_PLAN_ENABLED: "false"`).
- D-413 §6.7, D-1326, D-034, D-147, D-065, D-1255, D-153, D-437, D-434, D-200, D-085.
- No row or open pull request covers it on main `ff5d6e65e` (board `docs/plans/rows/` and open PRs checked 27 Dec 2026 20:35-20:50 UTC; #4575, #5951, #4768, #4193 are other Group Plan / money-check rows).

## Status

- GROUP-purchased-spend-reversal: todo — registered by CEO review (D-1358; money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check) on 27 Dec 2026, main `ff5d6e65e`; build pending.
- GROUP-purchased-spend-reversal: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 65eb — 2026-12-27 — branch agent/queue/group-purchased-spend-reversal
- GROUP-purchased-spend-reversal: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 65eb — 27 Dec 2026 — `netPurchasedSpentUnits` in `server/groupPlanGrants.ts` (credit_spend less withdrawal/expiry reversal rows) now feeds the daily money check's purchased-receipt check, `groupPlanGrantStore`/`groupPlanRecovery` receipt facts (and their unspent/`nextRemaining` readers), and `planGroupGrantWithdrawal`; `spendBandedReferralTx` decrements and `refundBandedDebitTx` restores the linked Group Plan purchased receipt's `remainingUnits` (bigint, guarded). Red first: new tests failed 5/5 before the change; 261 focused tests pass (`bandedSpend`, `dailyMoneyCheck.group`, `dailyMoneyCheck.test`, `groupPlanGrants`, `groupPlanGrantStore`, `groupPlanRecovery`, `groupPlanRefunds`); `pnpm check`, token audit, migration lint, deploy triggers and build pass; live probe not applicable while `GROUP_PLAN_ENABLED` is false.
