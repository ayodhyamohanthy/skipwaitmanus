# ADMIN-baseline-plan-mix-labels: the D-018 plan mix names plans by their storage ids

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2301.md) · `agent/queue/admin-baseline-plan-mix-labels` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner opens `/admin/flow-health` to read the D-018 money numbers. The "Paying subscribers" plan mix shows "early to mid 1", "keep warm 1", "momentum 1" — raw storage ids with underscores turned into spaces — while the same page's banded revenue table and `/plans` and `/billing` name the same plans "Early to Mid", "Keep warm", "Momentum".

## Evidence (28 Dec 2026, origin/main `06d365647`; code read)

- **The plan mix list.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:89-93` renders `baseline.subscribers.byPlan` as `<li>` chips with `{row.plan.replace(/_/g, " ")}` and the count. `baseline.subscribers.byPlan` carries the stored `tokenBalances.plan` ids of wallets in force (`server/flowBaseline.ts:233-242`): banded ids `early_to_mid`, `mid_to_senior`, `senior_to_executive` (`shared/planFamily.ts:76-78`) and catalog ids `keep_warm`, `start`, `momentum`, `land_focus`, `land_sprint`, `land_concierge` (`shared/planCatalog.ts:147-152`). The panel therefore prints "early to mid 1", "keep warm 1", "momentum 1" — lowercase storage ids, not plan names.
- **The names the rest of the product uses.** `billingPlanLabel(plan)` (`shared/billingCatalog.ts:167-169`, via `planEntitlementsFor` → `planDisplayName` / `fromBanded`) returns "Early to Mid", "Mid to Senior", "Senior to Executive" for the banded ids and "Keep warm", "Start", "Momentum", "Land Focus", "Land Sprint", "Land Concierge" for the catalog ids; `/billing` uses it for the plan label (`GoalBilling.tsx:146`). The same admin page's banded revenue table already maps plan ids through `bandedPlanLabel` (`GoalAdminFlowHealth.tsx:30,235` → `PLAN_FAMILY.find(...).label`). The baseline panel's plan mix is the one place that shows raw ids.
- **What existing tests pin.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:81` carries `subscribers.byPlan: [{ plan: "momentum", count: 2 }]` as fixture data and no assertion names the rendered chip text; the older panel test `client/src/pages/adminFlowHealth.test.tsx:94-95` pins the raw labels (`getByText("momentum")` / `getByText("keep warm")`) and is updated to the plan names with this change.
- **Not covered** (28 Dec 2026, origin/main `06d365647`; `docs/plans/rows/` and the files of the open pull requests checked): `ADMIN-baseline-paid-subscribers` (D-1315, row 1604, done) fixed which wallets count as paid; `ADMIN-baseline-paid-plans-copy` (D-1511/D-1595, row 1621, done) fixed the "Paid plans" definition sentence; no row, packet, decision or open pull request names the plan mix chip labels or `GoalFlowBaselinePanel.tsx:91`.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `client/src/pages/adminFlowHealth.test.tsx`, this packet and its row file.

- In `GoalFlowBaselinePanel.tsx:91`, render the plan name with `billingPlanLabel(row.plan)` from `@shared/billingCatalog` instead of `row.plan.replace(/_/g, " ")`, keeping the count, chip order, key and every other panel figure and sentence unchanged.
- Red-first test in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: with `byPlan: [{ plan: "momentum", count: 2 }, { plan: "early_to_mid", count: 1 }]`, the plan mix list shows "Momentum" and "Early to Mid" and not "momentum" or "early to mid" (fails before); keep every existing flow-health case green.
- Update the older raw-label pin in `client/src/pages/adminFlowHealth.test.tsx:94-95` to "Momentum" and "Keep warm" (the same counts), keeping that panel case green.
- **Not in scope:** no change to the API, server, `flowBaseline.ts`, copy elsewhere, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the plan mix names each plan the way `/plans` and `/billing` do; the counts are unchanged.
- **Any entry path and account:** the admin `/admin/flow-health` baseline panel on 390, 320 and 1280; the chips stay the same size and order.
- **Accessibility:** the chip text is the plan name; no new control, link or role.
- **Privacy:** no new read, field or identifier.

## Acceptance

- Red-first test in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` fails before (the chip shows "momentum") and passes after; the other flow-health cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `06d365647`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:89-93`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:30,235`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:81`; `server/flowBaseline.ts:233-242`; `shared/planFamily.ts:76-78`; `shared/planCatalog.ts:147-152,269-271`; `shared/billingCatalog.ts:167-169`; `shared/planEntitlements.ts:145-180`; `client/src/pages/goal/plans/GoalBilling.tsx:146`.
- D-1315, D-1511, D-1595, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-baseline-plan-mix-labels: registered — DeepSeek V4.1 Flash 1214 · 1214 — 2026-12-28 — branch docs/ceo-review-baseline-plan-mix-labels-20261228
- ADMIN-baseline-plan-mix-labels: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · d02a — 2026-12-28 — branch agent/queue/admin-baseline-plan-mix-labels
- ADMIN-baseline-plan-mix-labels: done — ceefb1a57 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2da5 — 2026-12-28 — D-986 verification re-sync of PR #6563 (merged, 18 checks pass, 2 skipped): merged tree renders `billingPlanLabel(row.plan)` at GoalFlowBaselinePanel.tsx:92 with pins at flowHealth.goal.test.tsx:445-455 and adminFlowHealth.test.tsx:94-95, focused vitest 72/72 passed; owned-files-only diff, no server/API/switch/money/privacy/legal change; no live admin-session capture (packet names no live acceptance leg).
