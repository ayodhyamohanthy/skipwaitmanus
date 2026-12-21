# GROUP-qa acceptance proof — 2026-12-19

Composed Group Plan journey on the real Express routes, real MySQL stores and the real referral
creator. Only Chargebee (checkout pages, invoice/subscription/credit-note reads) and the
transactional email sender are mocked. Fictional people and companies only; no real recipient,
payment, production SQL or activation.

## Tested state

- Branch `agent/queue/group-qa`, code commit `3f967ea48`, merged current main `b85262346`.
- Schema: prepared local e2e database (`scripts/e2e-server.mjs prepare`), migration
  `0128_group_plan.sql` (nine group tables) plus the applied deploy migrations.
- Policy `group-d413-v1`, catalog `banded-d219-v1`; fixture witness `volumeDiscountBasis: "order"`,
  `institutionApproved: false` (named fixture assumption).
- Shipped flags pinned off: `GROUP_PLAN_ENABLED=false`, `GROUP_DELEGATED_SEND_ENABLED=false`.
- Command: `LANG=en_US.UTF-8 pnpm exec playwright test -c <throwaway DB-only config>` (no web server).

## Result

```
Running 3 tests using 1 worker

  ✓  1 e2e/group-plan.e2e.ts:141:1 › GROUP-qa: shipped flags stay off and recovery keeps working while creation is off (D-042) (162ms)
  ✓  2 e2e/group-plan.e2e.ts:191:1 › GROUP-qa: purchase, partial payment, claim, grant, on-behalf send, spend buckets, privacy, decline and revocation (732ms)
  ✓  3 e2e/group-plan.e2e.ts:550:1 › GROUP-qa: refund before claim, unspent-lot revocation, spent-shortfall review and recovery after a process restart (273ms)

  3 passed (4.1s)
```

## Ledger and request evidence (fictional run)

- Nine on-behalf sends through the real creator, each one request and one −1 debit:
  - candidateA: `banded:included:early` ×3 (included early 3 → 0)
  - candidateC: `banded:included:mid` ×1 + `banded:free:mid` ×2 (included mid 1 → 0, free 3 → 1)
  - candidateD (free allowance already used): `banded:included:mid` ×1 + `banded:purchased:mid` ×2
    (included mid 1 → 0, purchased mid 2 → 0)
- Every request carries the candidate's own final note and own resume; the buyer's draft note never
  reaches the request. Audit rows name the buyer as proposer and the candidate as sender, never an
  agent.
- Redacted provider receipts (mock, fictional): plan invoice `inv_plan_<suffix>`, subscription
  `sub_group_<suffix>`, referrals invoice `inv_ref_<suffix>`; refund credit notes
  `cn_unclaimed_<suffix>`, `cn_unspent_<suffix>`, `cn_spent_<suffix>` with refund ids
  `rf_unclaimed_<suffix>`, `rf_unspent_<suffix>`, `rf_spent_<suffix>`.
- Refunds: before claim → `prevent_activation` (allocation `refunded`, claim refused `not_paid`);
  unspent purchased lot → `revoked` 2 units once, replay `duplicate`; spent shortfall →
  `requires_review` `spent_units`, balance unchanged and non-negative.
- Restart recovery: fresh app instance + `jobs.reconcile()` completes a claimed, ungranted
  allocation once (two receipts; second run no duplicates); `jobs.email()` and
  `jobs.activation()` report zero failures.

## 1280/390 screen evidence

The buyer and candidate screens in these states are captured at 1280 and 390 in
`design/goal-ui/captures/groups/buyer/` (28 files, `manifest.json`) and
`design/goal-ui/captures/groups/candidate/` (16 files, `results.json`): plans, quote, checkout
pending/refused, progress active/partial, recipients empty/validation, signed-out, error, offline;
claim signed-out/confirm/claimed, permissions proposals/detail/delegation/off. Both manifests record
0 overflow, 0 page errors and 0 unmocked routes. QA did not re-capture the live browser journey
because the production quote witness refuses and the real Chargebee adapter refuses plan components
(see `docs/qa/group-plan-acceptance.md` gaps 2–3).

## Remaining gaps

See `docs/qa/group-plan-acceptance.md` § Remaining gaps: multi-seat shared-subscription grant
defect (pinned in the test), real provider refusal of plan components, production quote witness
refusal, admin-retry-only activation email enqueue, unmounted `recoverRefund`, candidate view
numeric `buyerId`/`idempotencyKey`, banded plan resolving to Free open-request entitlements, term
starting at payment rather than claim, and the claim route's numeric outbox id.
