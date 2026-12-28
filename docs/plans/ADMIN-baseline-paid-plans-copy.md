# ADMIN-baseline-paid-plans-copy: the D-018 baseline's "Paid plans" metric still states the old "Any plan other than Free." rule after the count was narrowed to plans in force

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-PENDING-ceo-review-baseline-paid-plans-copy-20261227.md) · `agent/queue/admin-baseline-paid-plans-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder opens `/admin/flow-health` to read the D-018 baseline's "Paying subscribers" panel. The "Paid plans" metric shows a whole count and the sentence "Any plan other than Free." After `ADMIN-baseline-paid-subscribers` landed, that sentence is no longer what the number counts: a cancelled or lapsed banded wallet still carries a paid plan id (for example `mid_to_senior`) and is not counted, because the count now includes only plans in force now. The founder reads a definition that contradicts the number beside it.

## Evidence (27 Dec 2026; main `8851f97b8`)

- **The sentence.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:82` — `<OpsMetric label="Paid plans" value={number(baseline.subscribers.paid)} detail="Any plan other than Free." />`, inside the panel titled "Paying subscribers" (`:80`, subtitle `"Wallets on a paid plan."` or the trial variant).
- **The count it describes was changed on 27 Dec 2026.** `server/flowBaseline.ts:239` now computes `const paidWallets = wallets.filter(wallet => isPaidWalletInForce(wallet, nowMs));` and builds `byPlan` from the same set (`:240-241`). This is commit `db36b7c9e`, merged on main as PR [#5981](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5981) (`c18ebe3a4`, `ADMIN-baseline-paid-subscribers`).
- **The rule the number follows.** `shared/flowBaseline.ts:167-182` — `isPaidWalletInForce`: a banded plan counts only while its status is `active`, `non_renewing` or `cancelled` and its term runs `start <= now < end`; a catalog plan counts only while `isPaidPlanActive`; "Any other stored plan (Free, retired Pro/Max, reserved ids) is not paid." So the count is "plans in force now", not "any plan other than Free".
- **A non-Free plan the old sentence would count is now excluded.** A banded wallet keeps its plan id after its paid term ends: the cancel branch of `applySubscriptionEvent` keeps `plan: expectedPlan`, `subscriptionStatus: "cancelled"` and the term dates (`server/db.ts:7571-7592`; PAY-cancel-keeps-term, owner 22 Dec 2026), and the banded branch of `reconcileSeekerWalletTx` returns before the `paidPlanLapsed` reset to `free` (`server/creditCycles.ts:182-215`). Main's own test (`server/flowBaseline.test.ts:513-539`) pins that a cancelled `early_to_mid` wallet whose term ended 5 days earlier, a lapsed active banded wallet and a retired `pro` wallet are not counted in `subscribers.paid`, while a cancelled wallet inside its term is.
- **The fix's packet kept the copy unchanged by choice.** `docs/plans/ADMIN-baseline-paid-subscribers.md` §"What to build" says: "The panel copy and `shared/flowBaseline.ts`'s `subscribers` schema shape stay unchanged." That left the metric's own detail line stating the pre-fix rule.
- **Not covered:** board (`docs/plans/rows/` on main `8851f97b8`, 1,6xx rows) and open pull requests checked 27 Dec 2026 name the panel sentence nowhere; `ADMIN-baseline-paid-subscribers` is `done`; no row or PR covers the panel copy.

## What to build (`owns`)

- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — replace the "Paid plans" `detail` at `:82` with the rule the count follows, in plain words, for example "A paid plan in force now: an active plan or a cancelled one still inside its paid term." Keep the "Paying subscribers" panel title, the "Paid plans" metric label, the `number(baseline.subscribers.paid)` value and the `byPlan` chips (`:88`). Keep the trial metric and the D-051 `showTrial` rule (`:86`) unchanged. Do not change the subtitle copy unless a test shows it is needed.
- **`client/src/pages/adminFlowHealth.test.tsx`** (red first) — in the existing D-018 baseline panel suite, assert that "Paying subscribers" renders the in-force definition and that `queryByText("Any plan other than Free.")` is null; keep the existing plan-chip and reverse-trial assertions green.
- **`docs/plans/ADMIN-baseline-paid-plans-copy.md`** and its row file **`docs/plans/rows/1621-ADMIN-baseline-paid-plans-copy.json`** — row state only.

Not in scope: the count and its predicate (`server/flowBaseline.ts`, `shared/flowBaseline.ts`, `server/flowBaselineSource.ts`), the plan-chip labels, the trial rule, the API shape, `/admin/flow-health` layout, any server route, schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any admin reading the money panel:** the "Paid plans" metric states the definition its number follows; a cancelled inside-term wallet counts, a lapsed or retired one does not, and the sentence says so.
- **Truth (D-153):** the copy never claims a plan outside the count is included; the number, title and chips are unchanged.
- **No regression:** the reverse trial metric and its D-051 rule, the plan chips and the rest of the baseline panel render as before; an empty subscriber list still says "No paid plan is active yet."
- **Desktop and phone:** one copy string inside an existing metric card; no layout, control or API change.

## Acceptance

- Red-first test in `client/src/pages/adminFlowHealth.test.tsx` fails before the edit (the old sentence is still rendered) and passes after; the focused file and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the required CI on the exact head pass on the branch merged with latest main (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Main `8851f97b8`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:80,82,86,88`; `server/flowBaseline.ts:236-250`; `shared/flowBaseline.ts:160-182`; `server/flowBaseline.test.ts:513-539`; `server/db.ts:7571-7592`; `server/creditCycles.ts:182-215`; `docs/plans/ADMIN-baseline-paid-subscribers.md`.
- Commits: `db36b7c9e` (ADMIN-baseline-paid-subscribers fix), merged as PR [#5981](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5981) (`c18ebe3a4`).
- D-018, D-054, D-065, D-1315, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-baseline-paid-plans-copy: done — 7ed648ecf — DeepSeek V4.1 Flash · c22c — 2026-12-28 — branch agent/queue/admin-baseline-paid-plans-copy. Built: `GoalFlowBaselinePanel` "Paid plans" detail is now "A paid plan in force now: an active plan or a cancelled one still inside its paid term." (was "Any plan other than Free."); label, value, `byPlan` chips, trial metric and `showTrial` rule unchanged. Evidence: red-first `adminFlowHealth.test.tsx` new case failed before (old sentence rendered) and passes after; `adminFlowHealth.test.tsx` + `flowHealth.goal.test.tsx` 64/64; `pnpm check`, design-token audit, migration lint, deploy trigger check and `pnpm build` pass. Live readback after release unverified.
