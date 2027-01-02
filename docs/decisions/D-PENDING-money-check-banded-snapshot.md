---
id: D-PENDING
date: 2027-01-02
status: active
affects: MONEY-check-banded-snapshot
---
**Register `MONEY-check-banded-snapshot`: read the banded money reconciliation's related rows on one repeatable-read, read-only snapshot so a concurrent atomic purchase cannot generate a false balance mismatch.**

CEO review under D-085/D-515, money and funnel focus, with D-065 and the existing read-only money-check contract. Base `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`, 2 January 2027. Registration only; no balance, ledger, provider or production write.

`listBandedMoneyCheckFindings` in `server/dailyMoneyCheck.ts` captures all balance pages at lines 1041-1053, then reads purchase, debit, reversal, refund and included-cycle ledger rows at 1055-1131 through separate selects. `fulfillBandedExtraReferralsTx` updates the level balance and inserts its purchase ledger row atomically (`server/bandedGrants.ts:294-316`, transaction adapter in `server/db.ts:7481,7512-7522`). The employer and supply-reward checks in this module already use repeatable-read, read-only transactions to avoid this measurement race.

A deterministic mocked SELECT scheduler executed the actual TypeScript function transpiled in memory. Before a synthetic purchase, coherent balance/ledger 0/0 produced zero findings. Committing the purchase atomically immediately after the captured balance read left coherent stored balance/ledger 1/1 but produced one `banded_purchased_balance_mismatch` (captured balance 0, later ledger 1). Starting after that same purchase produced zero findings. A red assertion expecting no finding fails on this source. This proves a mixed-snapshot false alarm; it establishes neither production occurrence nor lost money.

Complete coverage review: 2,168 row JSON files (including metadata), 922 decision files, 1,504 root plan Markdown files, and 189 open PRs with complete changed-file lists. Only #8221 (invite rewards) and #3588 (housekeeping) change `server/dailyMoneyCheck.ts`; their patches do not repair banded snapshot reads. Existing banded tests have 17 static cases and no concurrent-read regression. #8284 registers refund-bucket arithmetic, a distinct issue.

The [packet](../plans/MONEY-check-banded-snapshot.md) registers a Tier 2 row with no output dependency. Coordinate and integrate the overlapping `MONEY-check-invite-rewards` work (#8221); sharing a module alone adds no dependency under D-314/D-315. It requires one repeatable-read/read-only snapshot for the banded reconciliation, preserves paging and all genuine findings, and adds purchase/spend/refund interleaving controls. It changes measurement consistency only.

Rated **7/10**: the owner must be able to distinguish an actual ledger defect from an ordinary concurrent purchase. Same-instrument target: zero false findings across before/interleaved/after schedules, while a deliberately inconsistent stored balance still generates its finding. Strongest counterargument: the daily check may seldom overlap a purchase, and a broad read transaction can run longer than independent selects. Frequency is unmeasured; use a read-only consistent snapshot without row locks, retain pagination and bound the existing work. Do not hide or retry away an actual mismatch.

No change to prices, grants, charges, refunds, balances, ledger semantics, identity, legal text, provider configuration, schema or release gates. Implementation requires a separate picker assignment.
