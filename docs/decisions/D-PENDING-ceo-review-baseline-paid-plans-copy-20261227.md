---
id: D-PENDING
date: 2026-12-27
status: active
affects: ADMIN-baseline-paid-plans-copy
---
**Register `ADMIN-baseline-paid-plans-copy`: the D-018 baseline's "Paying subscribers → Paid plans" metric still tells the reader "Any plan other than Free.", but after `ADMIN-baseline-paid-subscribers` landed (PR #5981, main `c18ebe3a4`) the count includes only plans in force now, so a cancelled or lapsed banded wallet keeps a non-Free plan id and is not counted although the panel's own sentence says it is — replace the false definition with the rule the number follows (changeable; rated 6/10).**

CEO review under D-085, D-515 (stand-in, money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), D-1315, D-018, D-153, D-437, D-434 and D-200. Registers [ADMIN-baseline-paid-plans-copy](../plans/ADMIN-baseline-paid-plans-copy.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `8851f97b8`)

- **The panel sentence.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:82` renders `<OpsMetric label="Paid plans" value={number(baseline.subscribers.paid)} detail="Any plan other than Free." />` inside the "Paying subscribers" panel (`:80`).
- **The number now follows a narrower rule.** `server/flowBaseline.ts:239` filters `wallets.filter(wallet => isPaidWalletInForce(wallet, nowMs))`, and `byPlan` is built from that same set (`:240-241`). `shared/flowBaseline.ts:175-182` counts a banded wallet only while its status is active, non_renewing or cancelled and its paid term covers now; a catalog plan only while `isPaidPlanActive`; any other stored plan (Free, retired Pro/Max, reserved ids) not at all (`:167-173`). The fix is commit `db36b7c9e`, merged as PR [#5981](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5981) (`c18ebe3a4`); its packet `docs/plans/ADMIN-baseline-paid-subscribers.md` deliberately kept the panel copy unchanged.
- **A non-Free plan is now excluded.** A banded wallet keeps its plan id after its paid term ends: the cancel branch keeps `plan: expectedPlan` with `subscriptionStatus: "cancelled"` and the term dates (`server/db.ts:7571-7592`), and the banded branch of `reconcileSeekerWalletTx` returns before the `paidPlanLapsed` reset to `free` (`server/creditCycles.ts:182-215`). Main's own test (`server/flowBaseline.test.ts:513-539`) pins that a cancelled `early_to_mid` wallet whose term ended 5 days earlier, a lapsed active banded wallet and a retired `pro` wallet are not counted; every one of them is a plan other than Free.
- **What the reader sees.** The admin opens `/admin/flow-health` and reads "Paid plans 3 — Any plan other than Free." A cancelled `mid_to_senior` wallet whose term ended last week still has a plan other than Free, yet it is not in the 3. The sentence describes the old `plan !== "free"` rule that the fix replaced.
- **No coverage.** The board (`docs/plans/rows/` on main `8851f97b8`) and open pull requests checked 27 Dec 2026 name the panel sentence nowhere; `ADMIN-baseline-paid-subscribers` is `done`; this registration is the carrier.

## (2) Ruling

Register Tier 2 row `ADMIN-baseline-paid-plans-copy` (lane `admin-baseline-paid-plans-copy`, branch `agent/queue/admin-baseline-paid-plans-copy`, packet `docs/plans/ADMIN-baseline-paid-plans-copy.md`, row file `docs/plans/rows/1621-ADMIN-baseline-paid-plans-copy.json`, `syncedTo: "D-1342"`, `dependsOn: []`, owns `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, `client/src/pages/adminFlowHealth.test.tsx`, the packet and its row file):

- In `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, replace the "Paid plans" detail (`:82`) with the rule the number follows: a paid plan in force now, including a cancelled plan inside its paid term, and not a lapsed or retired plan. Keep the "Paying subscribers" title, the metric title and value, and the `byPlan` chips; keep the trial metric and the D-051 rule unchanged.
- Red-first test in `client/src/pages/adminFlowHealth.test.tsx`: "Paying subscribers" renders the in-force definition and no longer renders "Any plan other than Free."; keep the existing trial and plan-chip assertions green.
- No change to the count itself (`server/flowBaseline.ts`, `shared/flowBaseline.ts`), the API shape, the trial, operator rules, any API, schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order rule.

## (3) Why 6/10, and the case against

The D-018 baseline is the owner's own money reading, and its paid-subscriber sentence is now the opposite of what the number counts: the fix that stopped counting lapsed banded wallets as paying subscribers left the metric explaining itself with the old rule. An admin reading the panel cannot tell that a cancelled wallet inside its term counts and a lapsed one does not. The fix is one sentence in the panel plus a pinning test, on the same surface the paid-subscriber fix just touched. Rated 6 not higher because the number itself is now correct — only its explanatory sentence is stale, the panel subtitle "Wallets on a paid plan." is still broadly true, and no data or money is wrong.

**Strongest counterargument:** the detail line is a short gloss, not the contract, and the packet for the fix said the panel copy stays unchanged, so one could argue the copy was intentionally left as a loose description. Answer: D-153 requires a displayed number to state what it counts, and "Any plan other than Free." now names a set (every stored non-Free plan) that the count deliberately excludes; a reader comparing the panel with the wallet's own plan id sees a contradiction, and the one-line change costs a single copy edit and a test.

Affects tasks: ADMIN-baseline-paid-plans-copy

## Unchanged

No product behaviour, count, scope, owner, runtime, schema, migration, switch, environment key, dependency, price, money-movement, login rule, identity, privacy or legal text beyond the panel's definition sentence.
