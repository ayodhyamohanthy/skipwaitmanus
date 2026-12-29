# PROCESS-decision-id-width

Tier 2 · ROADMAP · `agent/queue/process-decision-id-width` · D-1275, D-1289

## Why this blocks new decisions

On 29 Dec 2026 IST, the highest decision on main `b014664f8e` was D-9999.
The next ID under D-1275 and D-1289 is D-10000. Every lane using the allocator now
gets an ID that fails the four-digit ceiling in the unit suite. This is a P0 shared
blocker under D-509. The picker already accepts three or more digits following
`PROCESS-decision-id-4digit`. The two register tests still cap the width at four.

Both five-digit decision files in a snapshot of 122 open PRs hit the same assertion
at `scripts/decisionFileShape.test.ts:26` on shard 1. These are historical heads.

- [#6724, 461c6d77d3](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52372072159/job/161990574251) failed on D-10050 for the seeker's Share Hub phone controls.
- [#6730, cd993dec27](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/52376656348/job/162006311560) failed on D-11000 for the employee's return to the referral queue.

## Reproduction and target

Run both Vitest files below together with one worker. Use a temporary copy of
`docs/DECISIONS.md` and `docs/decisions/` from `b014664f8e` with the tests and their
imports. Start each variant from a clean copy. Invoke the repository's
`scripts/decision-id-assign.mjs` in that directory for each pending case. Repeat
three times using the same register snapshot for the before and after runs.

| Variant | 29 Dec, three runs each, worst pass count | Target |
| --- | --- | --- |
| Unmodified register through D-9999 | 1,379/1,379 | All pass |
| Add a valid D-PENDING-fixture.md, assigned D-10000 | 1,379/1,380 | All pass |
| Append a valid legacy D-PENDING row, assigned D-10000 | 1,379/1,380 | All pass |

In each failing run the only failure was the ID width assertion. Use the picker's
`parseDecisionFile` and `parseDecisionRegister` as the reference for accepted widths.

## Build and acceptance

1. In `scripts/decisionFileShape.test.ts` and `scripts/decisionsTable.test.ts`, exercise
   the actual ID assertion with D-9999 and D-10000. Keep the lower bound and
   anchored numeric format covered with D-10 and D-10000x as negative cases.
   Demonstrate the failure before aligning both assertions with `/^D-\d{3,}$/`.
2. Preserve the filename match, required metadata, title, table round-trip and
   duplicate checks. Keep all synthetic decisions in test fixtures or temporary
   directories. The existing allocator, workflow permissions and product stay
   outside the fix. The separate workflow hold is documented in D-1363.
3. Repeat the three variants and record the counts. Run `pnpm check`, both suites,
   the assignment and ID checks, and required CI on the build head. Revert the
   test change if the guards accept malformed IDs.

## Assessment

9/10 under D-200. A seeker sharing a request and an employee returning to the
queue both depend on fixes that encountered this gate. The employer receives
no new data. The effect on referral completions and payments is unmeasured.
The strongest alternative is to reuse gaps below D-9999. That would take manual
coordination on each branch and conflict with the next-ID rule. This fix lets
the existing rule work for every lane.

## Status

- PROCESS-decision-id-width: done — 81dc4fe814 — DeepSeek V4.1 Flash · 631c — 2026-12-29 — branch agent/queue/process-decision-id-width — both register guards now use the picker's `/^D-\d{3,}$/` width through one shared `expectDecisionId` assertion (D-004, D-9999, D-10000 accepted; D-10, D-10000x, xD-10000 rejected); reproduction on the `b014664f8e` register snapshot, three runs each: before the fix base 1379/1379, pending file assigned D-10000 1379/1380 and pending row assigned D-10000 1379/1380 (only the ID width assertion failed); after the fix base 1391/1391, pending file 1392/1392, pending row 1392/1392, all passing; `pnpm check`, `decision-id-assign.mjs --check`, `decision-id-check.mjs` and the four decisionId* suites (53 tests) pass; merged with origin/main 0469267314 (keeping the wider assertion over main's five-digit cap); required CI and live proof pending.
