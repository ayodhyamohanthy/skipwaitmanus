# ADMIN-revenue-settlement-review: keep settled receipts visible during refund review

**Registration only · 3 Jan 2027 · todo · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-money-funnel-361c.md). Branch `agent/queue/admin-revenue-settlement-review`; no dependencies. Implementation follows a separate picker assignment.

An administrator needs settled receipts and applied refunds to remain visible while a later refund waits for investigation. The current employer revenue read removes both facts when that later event changes the payment's status to `requires_review`. This hides the money the administrator needs to reconcile.

## Binding rules and scope

D-018 requires the revenue panel; D-065 requires money reconciliation; D-153 requires truthful results. D-004, D-031 and D-434 keep payment authority and reserved owner choices unchanged. This is a bounded correction under D-200. It qualifies the original [ADMIN-revenue-employer](ADMIN-revenue-employer.md) packet's blanket review-status exclusion: a never-settled review row remains excluded, while a receipt already settled before a later refund review remains settled. It changes no price, entitlement or refund rule.

Owned paths: `server/db.ts` (only `getRevenueSummary` and its employer summary comments), `server/adminRevenueBanded.test.ts`, this packet and its row. The API shape, route and client already carry the employer block.

## Reproduction and measured target

Code read at `09bff72660b2aba94f9f6585f3a2cc02c6ac0bf7`; independently rerun at `a6202ffacd` on 3 Jan 2027 (2 Jan UTC). `server/db.ts:7799–7800` filters both employer aggregate reads to `status = credited`. `applyEmployerUnlockRefund` at `:9286–9297` parks an amount/currency mismatch by changing a previously credited fulfillment to `requires_review`; it retains `creditedAt`, `amount` and the previously applied `refundedAmount`.

Instrument: Vitest 4.1.12, real `applyEmployerUnlockRefund` followed by real `getRevenueSummary`, in-memory Drizzle fixture, one employer account and one starter receipt. A temporary test ran with `pnpm exec vitest run server/__ceoRevenue361c.test.ts --maxWorkers=1`; the probe is removed before this documentation commit. No database or provider connection was used. All amounts below are synthetic INR minor units, not business figures or proposed prices.

| State on the same receipt | Current gross / receipts | Current applied refunds / receipts | Correct target |
|---|---:|---:|---|
| Settled | 2900 / 1 | 0 / 0 | Unchanged |
| Valid INR 1000 refund applied | 2900 / 1 | 1000 / 1 | Unchanged |
| Later USD 1 refund parked | 0 / 0 | 0 / 0 | Gross 2900 / 1; refunds 1000 / 1 |
| Separate run: later INR 1901 refund parked (cumulative 2901 > 2900) | 0 / 0 | 0 / 0 | Gross 2900 / 1; refunds 1000 / 1 |

Both lifecycle cases fail all three desired aggregate assertions (currency gross, pack gross, applied refunds). The two controls, never-settled `pending` and `requires_review` rows with null `creditedAt`, pass with empty aggregates. Result: **2 failed, 2 passed**. The first lifecycle was also reproduced in the earlier single-case probe. The comparator is the same fixture's immutable settlement and applied-refund facts; target error is exactly zero. Production incidence, real revenue and UI/device behavior are unmeasured.

## Implementation and red-first proof

1. Share one employer settlement predicate across both queries: retain currently credited rows; also include a `requires_review` row only when its non-null `creditedAt` proves earlier crediting. Do not admit never-credited review rows or broaden creating, pending, processing, expired or canceled rows. Keep aggregate-only output and stable sorting.
2. Gross still sums the captured `amount` once per settled fulfillment; recorded refunds still sum only its cumulative applied `refundedAmount` when positive. A parked refund's requested amount contributes zero. Do not derive a new net-sales field.
3. Add lifecycle regressions to `server/adminRevenueBanded.test.ts`: credited → valid partial refund → wrong-currency review; credited → partial refund → cumulative over-refund review; settled review with no applied refund; never-settled review and pending controls; credited controls, full applied refund, multiple packs/currencies and legacy/banded shapes. Call the actual refund writer in the lifecycle tests but do not change it.
4. Update the summary comments that currently say every review row is non-revenue. The existing tests exclude review rows with null `creditedAt`, so preserve their meaning and add the missing settled case.

Out of scope: `applyEmployerUnlockRefund`, fulfillment/webhook behavior, wallet balances or debt, daily money-check rules, client layout/copy, schema, migrations, switches, environment keys, dependencies, prices, money policy, auth, identity, privacy, legal text and ranking. A writer defect discovered during implementation needs its own evidence and assignment.

## Acceptance and handoff

- Red-first lifecycle tests produce the table's current values before the fix and exact target values afterward, using the same fixture and instrument. Preserve unsettled exclusions and the old API fields.
- Run the affected revenue/refund tests, project-config typecheck, build and required checks on the integrated head. Required CI and current main must be green for squash landing. No real payment or refund.
- A source/fixture result proves the read's arithmetic only. If reporting a rendered-screen result, use the default BrowserStack lane and name its session/build; this registration has no UI or device proof.
- Record before/after numbers in the implementation PR. No runtime repair or deployment is claimed here.

**Rating: 8/10.** It keeps already settled money available for investigation. Strongest counterargument: quarantining a suspicious fulfillment can be deliberate, and production incidence is unknown. Here the later suspect event never reverses the prior settlement or valid refund, so deleting those facts from the aggregate is misleading; the daily check continues to expose the review.
