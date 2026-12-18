# ADMIN-revenue-banded: admin revenue summary omits the live banded plan and extra-referral purchases (D-018)

| Field | Value |
|---|---|
| Task / tier | `ADMIN-revenue-banded` / Tier 2 |
| Lane / branch | `admin-revenue-banded` / `agent/queue/admin-revenue-banded` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `57d81b78b`, D-599 |

## Why

The live sale is banded (`BANDED_SALES_ENABLED=true` in `wrangler.jsonc:80`; AGENTS.md released
sales configuration; legacy packs off, `CREDIT_PACKS_ON_SALE=false`). Banded plan purchases are
recorded in `bandedCheckoutIntents` (`kind` plan/referral, `status` fulfilled, `expectedTotal`,
`currency`, `planId`, `fulfilledAt`, `invoiceId`; `drizzle/schema.ts:2799-2828`) and
`tokenTransactions` (`referenceType: "chargebee_invoice"`, `kind: "purchase"`;
`server/bandedGrants.ts:184-260, 300-340`). Banded plan grants also set `tokenBalances.plan` to the
banded plan id (`server/bandedGrants.ts:184`), so the D-018 baseline's "Paying subscribers" counts
them.

Code facts on `57d81b78b`:

- The admin flow-health revenue panel (`GoalAdminFlowHealth.tsx:107-127`) is titled "Credit-pack
  payments" and reads `GET /api/admin/revenue` (`server/privateReferralRoutes.ts:2354`) →
  `getRevenueSummary` (`server/db.ts:6680`), which reads only `paymentFulfillments` (the legacy
  credit-pack fulfillment table) where status is credited or refunded.
- So the owner's money panel can show paying subscribers from banded plans while revenue shows only
  legacy packs (or "No revenue recorded yet" when only banded sales exist). The live banded sale's
  revenue is absent from the admin revenue summary.
- No admin revenue read aggregates `bandedCheckoutIntents` (`expectedTotal` appears only in
  checkout, grants, daily money check and schema reconcile code), and no open row or PR covers it.
- Banded refunds are recorded as `withdrawal_refund` tokenTransactions without a stored amount
  (`server/bandedGrants.ts:330-405`), so a banded refund total cannot be summed from existing rows
  without a schema change.

## What to build (`owns`)

- **`server/db.ts`**: extend `getRevenueSummary` additively with fulfilled banded purchases from
  `bandedCheckoutIntents` (`status = "fulfilled"`): totals by currency and by kind/planId (`plan`
  vs `referral`), count, alongside the existing `paymentFulfillments` credited/refunded totals.
  Read-only aggregate; no personal data; no schema change. Do not invent a banded refund total:
  banded refunds are reconciled by the daily money check and billing ledger; keep the existing
  refunded totals for legacy packs and label them as such.
- **`server/privateReferralRoutes.ts`**: `/api/admin/revenue` returns the additive fields
  (admin-gated; keep existing fields unchanged).
- **`client/src/pages/goal/admin-ops/adminOpsApi.ts`** and **`client/src/components/admin/adminApi.ts`**:
  extend the revenue schema with the additive banded block (optional so an older API answer still
  parses).
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`**: show plan and extra-referral
  revenue beside credit-pack payments, with the panel title/subtitle naming both (D-153 plain
  words), currency totals and counts; honest empty state; the refund line names legacy-pack refunds
  only.
- **Tests**: the revenue summary/route test (banded fulfilled intents counted by currency/kind,
  legacy packs unchanged, refunds unchanged, no personal fields),
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (panel renders both, honest empty,
  error state).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money-rule, login, identity, privacy, legal or API-shape change (additive fields only). No real
payment or provider call.

## 10/10 precheck (D-437)

- **Any admin:** the revenue panel shows the live banded plan and extra-referral revenue beside
  legacy credit-pack payments, with the currency and count; the empty state is honest; loading and
  error states are explicit.
- **Truth:** numbers come from fulfilled banded intents (`expectedTotal`) and credited/refunded
  `paymentFulfillments`; no invented refund total; the panel names what is included.
- **Privacy:** aggregate totals only; no person, email, invoice id or per-payment row in the
  response or panel; admin-gated.
- **No new cost or risk:** read-only aggregate over existing tables; no migration, no provider call.
- **Failure stays honest:** a failed read shows the error state, never zeros.

## Acceptance

- Red-first tests fail before the summary/panel change and pass after; existing revenue, flow-health
  and admin-ops suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; live admin readback shows the banded totals beside
  credit-pack payments; captures at 1280/390.
- No schema, migration, switch, environment key, dependency, price, money-rule, login, identity,
  privacy or legal-text change.

## Sources

- `server/db.ts:6680`; `server/privateReferralRoutes.ts:2354`;
  `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:107-127`;
  `drizzle/schema.ts:2799-2828`; `server/bandedGrants.ts:184,242,300-405`;
  `server/flowBaseline.ts:173-185`; `wrangler.jsonc:80` (`BANDED_SALES_ENABLED`).
- D-018, D-219, D-367, D-153, D-434, D-085.

## Status

- ADMIN-revenue-banded: done — e37199929 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8a4b — 2026-12-19 — branch agent/queue/admin-revenue-banded — `/api/admin/revenue` returns the additive `banded` block (fulfilled `bandedCheckoutIntents` totals by currency, kind and plan, with counts) beside the unchanged legacy credit-pack and refund totals; the `/admin/flow-health` panel shows banded plans and extra referrals with currency totals, counts, honest empty states and a legacy-only refund line; red-first server summary/route and client panel tests pass; exact-head CI, landing, live admin readback and 1280/390 captures pending.
