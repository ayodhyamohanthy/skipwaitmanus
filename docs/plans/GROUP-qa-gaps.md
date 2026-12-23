# GROUP-qa-gaps: the nine QA gaps blocking GROUP-release have no open queue row

| Field | Value |
|---|---|
| Task / tier | `GROUP-qa-gaps` / Tier 2 |
| Lane / branch | `group-qa-gaps` / `agent/queue/group-qa-gaps` |
| Packet | `docs/plans/GROUP-qa-gaps.md` |
| Checked | main `51102d20f`, D-949 |
| Depends on | none |

## Why

`GROUP-release` is parked at `owner` (D-760, D-826) with two questions: the owner's one-line yes
to the exact Group sales and consent wording (D-434 (3), D-542 (3)) and the nine QA gaps recorded
in `docs/qa/group-plan-acceptance.md` § "Remaining gaps (blocking a real-provider or live
release)". The owner's yes is the owner's; the nine gaps are engineering work, and no open queue
row covers any of them: the 22 GROUP build rows are done (the picker board shows GROUP 22/23 done,
1 PR = `GROUP-release`), and `GROUP-quote` is `todo` in `assignments.json` but the picker treats
it as done via its merged PR. The gaps are:

1. **Multi-seat shared plan component cannot grant the second candidate.** Both seats share one
   recurring plan component and one provider subscription id, while `tokenBalances.subscriptionId`
   has a unique index (`token_balances_subscription_unique`); the second candidate's wallet update
   fails with `ER_DUP_ENTRY` (pinned in `e2e/group-plan.e2e.ts`).
2. **Real Chargebee adapter refuses plan/recurring components** (`unsupported_composition` in
   `validatedOrder`, `server/groupPlanProvider.ts`), so a real plan checkout stops there.
3. **Production quote witness refused `group_terms_unconfirmed`** — closed 21 Dec 2026. The owner
   decided the pooling basis is the order's total extras, and the production witness declares
   `volumeDiscountBasis: "order"` (commit f340d289e); it refuses `group_terms_unconfirmed` only for a
   witness that declares the basis `unconfirmed`. `institutionApproved: false` remains, so the
   institution 10% is not applied until an order is approved in the admin store.
4. **Activation email enqueue is only reachable through admin retry** (`retryAllocation`); no
   automatic enqueue after settlement/claim in the mounted composition.
5. **`recoverRefund` has no mounted route or job caller**; the journey calls the recovery service
   directly.
6. **Candidate proposal view exposes the numeric `buyerId` and proposal `idempotencyKey`**
   (already flagged by the GROUP-send review).
7. **Banded plan wallets resolve to Free entitlements** (`planEntitlementsFor` falls back to
   `FREE_PLAN`; `openRequests` 3), so a banded-plan candidate can hold at most three open
   requests; needs a ruling.
8. **Term starts at payment** (the component's provider term), not at candidate claim as D-413 (4)
   states.
9. **Claim route returns the numeric activation-outbox id**, not the allocation UUID (named gap
   from GROUP-candidate-ui).
10. **The positive claim path has never been exercised.** Allocations are created `pending_payment`,
    only a provider payment moves a row to `paid`, and `groupPlanClaim` only claims a `paid` row, so
    a real purchase is the only current route to a claimable row. `GROUP_PLAN_ENABLED` therefore
    stays off: turning it on would let somebody pay for seats and then be unable to claim them. It
    goes on after a test-only paid fixture exercises the claim end to end and shows a seat going from
    `paid` to `claimed`.

What a reader hits: `GROUP-release` cannot flip even after the owner's yes, because the QA
acceptance doc says the composed journey must be re-run "after the multi-seat grant fix and the
real provider mapping land" and no lane is assigned those fixes.

## What to build (`owns`)

- **`server/groupPlanProvider.ts`**, **`server/groupPlanCheckout.ts`**, **`server/groupPlanRoutes.ts`**,
  **`server/groupPlanQuote.ts`**, **`server/groupPlanNotifications.ts`**, **`server/groupPlanRecovery.ts`**
  (or the owning modules the gaps name), **`server/db.ts`** (wallet binding only if needed),
  **`shared/groupPlan*.ts`** contracts: fix gaps 1–6, 8 and 9 with red-first tests; gap 7 needs a
  recorded ruling before code (recommend: banded plan entitlements apply to the candidate's
  wallet, recorded in `docs/DECISIONS.md`).
- **`e2e/group-plan.e2e.ts`** and **`e2e/group-plan-fixtures.ts`**: flip the pinned multi-seat
  assertion and re-run the composed journey on the exact candidate SHA; record the evidence in
  `docs/qa/group-plan-acceptance.md`.
- **`docs/qa/group-plan-acceptance.md`**, **`docs/plans/GROUP-plan-split.md`**: update the gaps
  table and the release readiness section.
- Keep `GROUP_PLAN_ENABLED` and `GROUP_DELEGATED_SEND_ENABLED` false and `VITE_GROUP_PLAN` false;
  no price, legal, login, identity, privacy or money-rule change. The owner's one-line yes to the
  sales/consent wording stays with the owner (D-434 (3), D-542 (3)).

## Acceptance

- Each gap 1–9 is fixed with a focused test or has a recorded ruling and a named follow-up; the
  composed journey passes on the exact candidate SHA with the switches off; the QA acceptance doc
  lists no remaining blocking gap.
- `GROUP-release` then has only the owner's wording question left.

## Resolution (2026-12-21, new-provider-18/deepseekv4.1-flash-1214 · dc53)

- Gap 1: a group seat binds its wallet by plan and term dates, never the shared provider
  subscription id (`server/groupPlanGrants.ts`, `server/groupPlanGrantStore.ts`,
  `server/bandedSpend.ts`); the journey grants both seats.
- Gap 2: the real adapter opens one hosted page per component — `checkout_new_for_items` for a
  recurring plan component (first-invoice-only discount) and `checkout_one_time_for_items` for a
  one-time referrals component (`server/groupPlanProvider.ts`, `server/groupPlanCheckout.ts`).
- Gap 3: production witness prices identically-priced orders under both open pooling readings and
  resolves the institution 10% from the admin institution-approval store (migration 0177,
  `server/groupPlanInstitutionApprovals.ts`, admin route `POST /api/admin/group-plans/institutions`).
- Gap 4: a settled payment enqueues the activation email automatically; the reconcile batch
  enqueues any paid allocation with no obligation (`enqueueMissingPaid`).
- Gap 5: admin route `POST /api/admin/group-plans/refunds` calls `recoverRefund`; the journey uses it.
- Gap 6: the candidate proposal view and list omit `buyerId` and `idempotencyKey`.
- Gap 7: D-968 ruling — banded plan wallets resolve to their banded label and paid open-request
  cap (8/15/30), catalog-only features at Free level.
- Gap 8: the seat term starts at candidate claim and runs one full calendar month (D-413 (4)).
- Gap 9: the claim route returns the allocation UUID, not the numeric activation-outbox id.

## Status

- `GROUP-qa-gaps`: done — PR #4134 — new-provider-18/deepseekv4.1-flash-1214 · dc53 — 2026-12-21 — branch agent/queue/group-qa-gaps
