---
id: D-PENDING
date: 2026-12-27
status: active
affects: ADMIN-baseline-paid-subscribers
---
**Register `ADMIN-baseline-paid-subscribers`: the D-018 baseline's "Paying subscribers" count and plan mix count a cancelled or lapsed banded-plan wallet forever, because `server/flowBaseline.ts:233` counts every wallet whose `plan` is not `free` and a banded wallet keeps its plan id after its paid term ends — the row D-1271 registered in PR #5631, which has sat open and conflicting since 25 Dec 2026 and never reached the queue.**

CEO review under D-085, D-515 (stand-in, the money and funnel numbers focus: D-018 panel, D-054 analytics, D-065 money check), D-437, D-434, D-153, D-509, D-200. Registers [ADMIN-baseline-paid-subscribers](../plans/ADMIN-baseline-paid-subscribers.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (origin/main `91dc60d58`)

- `server/flowBaseline.ts:233` computes `paidWallets = wallets.filter(wallet => wallet.plan !== "free")`, reported as `subscribers.paid` (`:242`) and `subscribers.byPlan` (`:235`); the panel renders it as "Paying subscribers" / "Paid plans — Any plan other than Free." (`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:76-78`). `server/flowBaselineSource.ts:18,64` reads only `plan`, `trialEndsAt` and `subscriptionCurrentTermEnd`, not `subscriptionStatus` or the term start.
- A banded-plan wallet (the plans on sale: `BANDED_SALES_ENABLED: "true"`, `wrangler.jsonc:106`; ids `early_to_mid`, `mid_to_senior`, `senior_to_executive`, `shared/planFamily.ts:26`) keeps its plan id after its paid term ends, so `plan !== "free"` stays true for good:
  - on cancellation the webhook keeps the plan and the paid-through dates (PAY-cancel-keeps-term, owner 22 Dec 2026): `plan: expectedPlan, subscriptionId: null, subscriptionStatus: "cancelled"` (`server/db.ts:7571-7592`);
  - the seeker wallet reconcile returns from its banded branch (`server/creditCycles.ts:182-193`) and the cycle patch it writes carries only the allowance, credits and cycle key (`server/creditLedger.ts:30` `CyclePatch`), never `plan`; the `paidPlanLapsed` reset to `plan: "free"` (`server/creditCycles.ts:211-215`) is only reached for non-banded kit plans;
  - the only banded reset to `free` (`server/bandedGrants.ts:456-459`) is `cancelBandedSubscriptionTx`, which has no production caller (only `server/bandedGrants.test.ts:377` and `e2e/banded-grants.e2e.ts:228`).
- The rest of the product already treats a lapsed banded wallet as Free: `activeBand` stops the spend at the term end (`server/bandedSpend.ts:14-24`) and `isPaidPlanActive` requires an active/non-renewing status and `subscriptionCurrentTermEnd > now` (`shared/planEntitlements.ts:133-137`). Only the D-018 subscriber numbers still call it paid. `paid_wallet_without_term` (`server/flowBaseline.ts:258`) does not catch it because the term end is present (in the past).
- Reproduced in a Vitest run against `buildFlowBaseline` with a fixture source, 27 Dec 2026: wallets `mid_to_senior` ending `NOW + 10 d` and `early_to_mid` ending `NOW - 5 d` report `{"paid":2,"trialing":0,"byPlan":[{"plan":"early_to_mid","count":1},{"plan":"mid_to_senior","count":1}]}` — the ended banded wallet is counted as paying. The existing test (`server/flowBaseline.test.ts:493-508`) has no ended paid term.
- Why it matters: banded is the plan on sale, and PAY-cancel-keeps-term deliberately leaves the plan id in place after a cancellation, so after the first banded subscriber cancels or lapses the owner's "Paying subscribers" count and plan mix overstate forever and can only ratchet up — against the measurement rule (every number says what it claims) and D-153.

**The earlier registration never landed.** PR [#5631](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5631) (branch `docs/ceo-review-paid-subscribers-20261225-a116`, opened 25 Dec 2026) carries the same finding and packet, but it is `CONFLICTING` and its required check `queue checks (no two pull requests claim the same decision id)` fails because it adds `docs/decisions/D-1271.md`, and main's D-1271 (25 Dec, later) is the unit-aggregate-gate decision. `ADMIN-baseline-paid-subscribers` is not in `docs/plans/assignments.json` (1,587 rows on `91dc60d58`) and no other row or open pull request covers the subscriber count.

## (2) Ruling

Register Tier 2 row `ADMIN-baseline-paid-subscribers` (lane `admin-baseline-paid-subscribers`, branch `agent/queue/admin-baseline-paid-subscribers`, packet `docs/plans/ADMIN-baseline-paid-subscribers.md`, `syncedTo: D-1293`, dependsOn none) with owns `server/flowBaseline.ts`, `server/flowBaselineSource.ts`, `server/flowBaseline.test.ts`, `server/flowBaselineSource.test.ts`, `shared/flowBaseline.ts`, the packet, its task row file `docs/plans/tasks/1486-ADMIN-baseline-paid-subscribers.json` and `docs/plans/assignments.json`:

- select `subscriptionStatus` and `subscriptionCurrentTermStart` in `loadSubscriberWallets` and widen `BaselineWalletRow`;
- add one exported predicate in `shared/flowBaseline.ts` for a paid plan actually in force: a banded plan counts while the `activeBand` rule holds (`subscriptionStatus` active, non_renewing or cancelled; term start `<= now`; term end `> now`), a catalog plan counts while `isPaidPlanActive` is true, and any other stored plan is not paid;
- compute `paidWallets`, `byPlan` and the `paid_wallet_without_term` data-quality row from that rule, keeping `paid_wallet_without_term` over stored non-free wallets with a null term end (flagged, and not counted as active);
- red-first tests in `server/flowBaseline.test.ts` and `server/flowBaselineSource.test.ts`: a cancelled banded wallet past its term end is not counted, a cancelled banded wallet inside its term is counted (PAY-cancel-keeps-term), an active banded wallet is counted, a lapsed catalog wallet is not counted, and a stored non-free plan with no term end stays flagged and is not counted; update the existing subscribers fixture at `:493-508` to pass `subscriptionStatus`.

No panel copy, schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change; the wallet state itself is not reset (read-side metric fix only). PR #5631 is superseded by this decision; it can be closed once this lands. No schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

## (3) Why 7/10

The panel is admin-only and no money moves wrongly, but "Paying subscribers" is the number the owner reads for money decisions, banded is the only plan on sale, and every churned banded subscriber stays in it forever — so the number can only overstate and the plan mix lies with it. The fix is one projection and a pure predicate with red-first tests in an existing suite.

**Strongest counterargument:** with few banded subscribers today the absolute error is small, and the panel's own label says "Any plan other than Free", so one could call the count consistent with its definition. Answer: the entitlement engine (`isPaidPlanActive`, `activeBand`) already treats a lapsed banded wallet as Free, so the panel and the product disagree; the label is the bug, not the defence, and the error is permanent and monotonic.

Affects tasks: ADMIN-baseline-paid-subscribers

## Unchanged

No product behaviour, scope, owner, runtime, price, money, login, identity, privacy or legal text.
