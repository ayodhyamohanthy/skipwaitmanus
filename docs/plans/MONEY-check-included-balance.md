# MONEY-check-included-balance: the daily money check reconciles only the banded purchased balance, never the paid plan's included monthly referrals

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1385.md) · `agent/queue/money-check-included-balance` · no dependencies. Implementation needs a separate assignment.

**Human:** A banded subscriber pays for a plan whose included referrals are granted each term into `bandedReferralBalances.includedRemaining` and spent before anything else. The daily money check promises "per-level balance reconciliation against ledger lots", but it compares only `purchasedRemaining` against `banded:purchased:<level>` rows. The included balance, which has its own matching ledger rows (`plan_grant`, `credit_spend`, reversals, `plan_credit_expiry`), is never compared: a lost or duplicated included unit is invisible to the check that is supposed to catch money drift.

## Evidence (28 Dec 2026; main `54719d35d`)

- **The check iterates every balance and compares only `purchasedRemaining`.** `server/dailyMoneyCheck.ts:826-1024` (`listBandedMoneyCheckFindings`, called from the daily job at `:1342-1345`). The balance loop `:949-961`; purchased rows `:963-971` (`source = banded:purchased:${balance.level}`); reversal netting `:974-1015`; comparison `:1017-1020` (`banded_purchased_balance_mismatch`). `includedRemaining` is not read anywhere in `server/dailyMoneyCheck.ts`.
- **Included grants write ledger rows in the same shape.** `server/bandedGrants.ts:191-227`: `upsertLevelBalance` sets `includedRemaining: count`, `includedCycleKey: cycleKey`, `includedExpiresAt`; `insertLedgerRow` writes `kind: "plan_grant"`, `tokenCount: count`, `source: banded:included:<level>`, `sourceCycleKey: cycleIdentity(cycleKey)` (`cycleIdentity` at `:31`, 16-char SHA-256 slice).
- **Spends, reversals and expiries match that key.** `server/bandedSpend.ts:31-38` selects `included` and its `cycleIdentity(balance.includedCycleKey)`; `:83-87` decrements `includedRemaining`; `:114` writes `credit_spend` with `source: banded:included:<band>` and `sourceCycleKey: source.cycleKey`. `server/bandedSpend.ts:181` restores the unit; the reversal row copies the debit's `source` and `sourceCycleKey` (`server/db.ts:4140, :4194`). Cancellation clears the balance and writes `plan_credit_expiry` (`server/bandedGrants.ts:430-453`). Group-plan grants and withdrawals write the same hash (`server/groupPlanGrants.ts:26`, `server/groupPlanGrantStore.ts:212-241, :260-273`) and term ends write `plan_credit_expiry` (`server/groupPlanRecovery.ts:631`).
- **Probe** (28 Dec 2026, main `54719d35d`, temporary vitest on `createInMemoryDrizzle`, 2/2, deleted): `listBandedMoneyCheckFindings(NOW, 50)` with `{ userId: 10, level: "mid", includedRemaining: 3, includedCycleKey: "cycle-x", includedExpiresAt: NOW + 1d, purchasedRemaining: 0 }` and one `plan_grant` (`tokenCount: 1, source: "banded:included:mid"`) returns `[]`; `{ includedRemaining: 0 }` with a `plan_grant` of 2 also returns `[]`.
- **Existing tests.** `server/dailyMoneyCheck.banded.test.ts:41,128,171,186` set `includedRemaining: 0` and carry no included ledger rows; nothing pins this comparison.
- **Not covered.** Board rows (`docs/plans/rows/`) and open pull requests checked 28 Dec 2026 name no included-balance reconciliation: `MONEY-check-banded-group-scan` (D-1255) added paging; `MONEY-check-banded-refund-double-count` (D-1326) and `GROUP-purchased-spend-reversal` (D-1358) are purchased-side and done; open PRs #5951 and #6119 touch other scans in `server/dailyMoneyCheck.ts`.

## What to build (`owns`)

- **`server/dailyMoneyCheck.ts`** — inside the existing per-balance loop (`:962-1021`), after the purchased comparison:
  - When `includedCycleKey` is null/absent, expected included remaining is 0; otherwise compute `cycleIdentity(balance.includedCycleKey)` (import from `server/bandedGrants.ts:31`) and sum the signed `tokenCount` of `tokenTransactions` rows with `userId = balance.userId`, `role = "job_seeker"`, `source = banded:included:${balance.level}`, `sourceCycleKey = <cycle hash>`, `kind` in `["plan_grant", "credit_spend", "withdrawal_refund", "expiry_refund", "plan_credit_expiry"]` (grants and reversals positive, spends and expiries negative, as stored).
  - Compare `Number(balance.includedRemaining)` with the expected value and append `banded_included_balance_mismatch: user #${balance.userId} level ${balance.level} has included balance ${balance.includedRemaining} but ledger expects ${expected}` on a mismatch.
  - Keep the purchased reconciliation, other checks, ordering, paging, `findings.slice(0, limit)` and read-only behaviour unchanged.
- **`server/dailyMoneyCheck.banded.test.ts`** (red first) — a clean included cycle (grant, spend, reversal and expiry rows summing to the balance) reports nothing; drift high (balance 3, grant 1) and drift low (balance 0, grant 2) each report `banded_included_balance_mismatch`; rows for another cycle hash, another level or another source are ignored; a null cycle key with balance 0 stays clean; existing fixtures stay green.
- **`docs/plans/MONEY-check-included-balance.md`** and **`docs/plans/rows/1630-MONEY-check-included-balance.json`** — row state only.

**Not in scope:** no change to the grant, spend, refund, cancel or group-plan writers; no new table, index, migration, route, API shape, switch, environment key or dependency; no change to the email wording beyond the new finding line; no change to any other money check.

## 10/10 precheck (D-437)

- **Truth (D-153):** the finding names the user id, level, stored balance and ledger expected value, the same ids-only wording as the sibling purchased finding; no name, email or request text.
- **Any money reader:** the line rides in the existing daily money check email and its `findings.slice(0, limit)`; a clean state adds nothing.
- **Empty, error, offline:** a user with no included cycle has expected 0 and stays clean; a failed read still fails the job as today.
- **Privacy:** aggregate/id-only counts, read-only; nothing leaves the database beyond ids and numbers already in the email.

## Acceptance

- Red-first `server/dailyMoneyCheck.banded.test.ts` fails before the change (no `banded_included_balance_mismatch`) and passes after; existing banded and daily money check suites stay green.
- `pnpm check`, focused `pnpm vitest run server/dailyMoneyCheck.banded.test.ts server/dailyMoneyCheck.test.ts`, and required CI on the exact head pass (D-082).
- No schema, migration, switch, environment key, dependency, price, money-rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `54719d35d`: `server/dailyMoneyCheck.ts:826-1024, :949-961, :963-971, :974-1015, :1017-1020, :1342-1345`; `server/bandedGrants.ts:31, :191-227, :430-453`; `server/bandedSpend.ts:31-38, :83-87, :114, :181`; `server/db.ts:4140, :4194`; `server/groupPlanGrants.ts:26`; `server/groupPlanGrantStore.ts:212-241, :260-273`; `server/groupPlanRecovery.ts:631`; `shared/bandedGrants.ts:113-123`.
- Tests: `server/dailyMoneyCheck.banded.test.ts`.
- Decisions: D-065, D-065-C, D-367, D-1255, D-1326, D-1358, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- MONEY-check-included-balance: done — DeepSeek V4.1 Flash 1214 · 9777 — 2026-12-28 — PR #6204; `listBandedMoneyCheckFindings` now compares each balance's `includedRemaining` with its cycle's `banded:included:<level>` ledger rows (`plan_grant`, `credit_spend`, `withdrawal_refund`, `expiry_refund`, `plan_credit_expiry`) under `cycleIdentity(includedCycleKey)` and flags `banded_included_balance_mismatch`; red-first tests 1968d3062, fix 4d08ada9c; focused money-check tests 165/165, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; required CI on the exact head follows.
