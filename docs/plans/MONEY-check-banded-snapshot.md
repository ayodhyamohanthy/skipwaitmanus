# MONEY-check-banded-snapshot

Registration only, 2 January 2027. Tier 2, ROADMAP. The matching decision is registered alongside this packet; its id is assigned at landing. Branch `agent/queue/money-check-banded-snapshot`. No output dependency. Coordinate and integrate the shared module with `MONEY-check-invite-rewards` (#8221); D-314/D-315 permits separate worktrees in parallel.

The daily money check must compare one committed state. An atomic purchase between its balance and ledger reads must not look like lost referrals.

## Evidence

Base `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`. `server/dailyMoneyCheck.ts:1041-1053` collects balance pages without a transaction; `:1055-1131` subsequently reads each balance's purchase/debit/reversal/refund/included-cycle ledger rows. The purchase writer updates both sides in one transaction (`server/db.ts:7481,7512-7522`, `server/bandedGrants.ts:294-316`). The employer (`dailyMoneyCheck.ts:1657`) and supply-reward (`:1804`) slices already use `isolationLevel: repeatable read` and `accessMode: read only` for this reason.

The temporary probe transpiles the actual function in memory, substitutes SELECT results using actual Drizzle table identities and schedules a coherent atomic purchase after the balance read. No provider or database is called.

| Fixed read schedule | Final synthetic balance / ledger | Findings before repair | Target |
| --- | --- | --- | --- |
| Before purchase | 0 / 0 | 0 | 0 |
| Atomic purchase after balance capture | 1 / 1 | 1 false mismatch | 0 |
| After purchase | 1 / 1 | 0 | 0 |

The interleaved finding reads captured balance 0 against ledger expectation 1. A regression assertion expecting zero fails on the pinned source. Three consecutive runs returned identical results for all three schedules. Reproduce this with the normal module test harness; the scratch transpilation probe is evidence, not the final test design. Production frequency and financial impact are unmeasured.

Coverage set: 2,168 row JSON files, 922 decision files, 1,504 root packet Markdown files and all 189 open PRs with complete changed-file lists. #8221 adds the invite-reward slice; #3588 changes housekeeping; neither changes banded snapshot consistency. #8284's refund-bucket accounting repair is separate and must remain compatible. Existing `dailyMoneyCheck.banded.test.ts` has 17 static cases with no concurrent-read assertion.

## Build

Own `server/dailyMoneyCheck.ts`, `server/dailyMoneyCheck.banded.test.ts`, this packet and the row file. Read `docs/PAYMENTS_TEST_RUNBOOK.md` first.

1. Add a deterministic red-first test that commits a coherent purchase between the logical balance read and its ledger read. Stable before/after states are controls. Assert the reader uses one transaction with repeatable-read isolation and read-only access, and reads the related balance and ledger pages through its transaction handle.
2. Run the banded slice's related reads on one consistent snapshot, using the existing employer/supply slice pattern. Retain all paging, finding limits, stale-intent time checks, duplicate checks and reconciliation arithmetic. No `FOR UPDATE`, writes, provider calls, retry-until-clean loop or dropped findings.
3. Cover a concurrent spend, reversal/refund and included-cycle change, with coherent before/after snapshots. A deliberately inconsistent stored balance must still emit its existing finding. Include multi-page data so the snapshot spans every page, not only the first select. Keep transaction failure observable to the existing failure path; do not turn it into an empty clean result.
4. Integrate the preceding invite-reward work and any landed refund-bucket repair. This row changes the read boundary; it must not reverse their accounting fixes.

## Verification and release

- Record the deterministic red result and before/after schedule table. Target zero false findings across every coherent schedule, with genuine mismatch controls still detected. Unit tests establish reader structure and snapshot semantics of the mock; do not describe that as a live MySQL concurrency experiment.
- Run the banded suite and `server/dailyMoneyCheck*.test.ts`, typecheck, build, normal repository gates and required CI on the exact landing head.
- Verify the API deployment includes the implementation commit under `docs/DEPLOY.md`. A source probe alone is not release inclusion. No real payment, production balance mutation or manufactured live incident is allowed.
- No screen is changed. If a browser journey is claimed later, BrowserStack is the default and its session id must be recorded; this arithmetic probe proves no device journey.

## Limits and precheck

The change makes a read-only measurement consistent. It preserves actual mismatches, labels, alert wiring and per-user privacy. The target is one committed state across the related reads; the employer/supply checks provide an existing transaction-structure example, but their concurrent-read behavior was not measured by this probe. Snapshot cost and production overlap frequency remain unmeasured; retain the current bounded batches and avoid locks. No prices, money movement, grants, refunds, schema, migration, switch, environment key, dependency, login, identity or legal-text change.

## Status

- Registered by `GPT-6 · 0fb8`, CEO review (D-085/D-515), 2 January 2027; implementation unassigned. Source probe and its failing clean assertion were independently reproduced outside tracked files.
