# ADMIN-demand-full-list: the D-064 demand list says the companies beyond the top 12 are on the live panel, but the admin panel also shows only the top 12

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1351.md) · `agent/queue/admin-demand-full-list` · no dependencies. Implementation needs a separate assignment.

**Human:** Every Monday the founder opens the admin flow-health panel and reads "Waiting demand by company" to choose the next D-064 supply corridor ("choose a corridor from this, never from a guess", `GoalFlowBaselinePanel.tsx:100`). The D-064 Monday supply email lists the top 12 waiting-demand companies and says the rest (`N more`) "are on the live panel". He opens the panel and it also stops at the top 12 with a note that it is showing 12 of more; there is no link, page or control that lists the remaining companies, so companies ranked 13th and lower by waiting demand — where the next uncovered company may be — cannot be read from the product.

## Evidence (27 Dec 2026; main `8851f97b85b89363c384e8918efc6c5f375aff4e`)

- **The Monday email's promise.** `server/flowBaselineEmail.ts:30`: `Companies with waiting demand: ${demand.totalCompanies} (showing the top ${baseline.demand.length} by waiting requests; ${demand.totalCompanies - baseline.demand.length} more are on the live panel)`. `server/flowBaselineEmail.test.ts:91` pins `"Companies with waiting demand: 14 (showing the top 1 by waiting requests; 13 more are on the live panel)"` for a fixture with `demandSummary { totalCompanies: 14, shownCompanies: 1 }`. The email's last line (`formatSupplyReadingEmail`, `:44`) points to `https://skipwait.me/admin/flow-health` as the "Live panel".
- **The baseline slices the full list before returning it.** `server/flowBaseline.ts:229` computes `const demand = demandRows.slice(0, MAX_COMPANY_ROWS)` (`MAX_COMPANY_ROWS = 12`, `:26`); `demandSummary` (`:231-234`) keeps only `{ totalCompanies: demandRows.length, shownCompanies: demand.length }`. The full sorted `demandRows` is never returned or stored.
- **The panel renders only the sliced array.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:103` maps `baseline.demand` into the `Waiting demand by company` table; `:104-106` shows the note `Showing the top {baseline.demand.length} of {demandSummary.totalCompanies} companies with waiting demand.` only while `totalCompanies > demand.length`. No link, button, route or second table reaches the omitted rows.
- **No other admin surface carries them.** `client/src/components/admin/UnlistedDemandView.tsx` (mounted in `GoalAdminOverview.tsx:112`) shows `GET /api/admin/company-demand/unlisted`, which lists only domains that are not owned by any listed or hidden company (`server/companyDemand.ts:56-70` calls `countUnlistedDemand`); it is not the listed-company waiting-demand list. `/api/company-demand` is public and k-anonymous (no waiting counts, no coverage, no oldest-waiting).
- **A fixture already hides three real rows.** `server/flowBaseline.test.ts:286-296` builds 15 companies with one pending ask each (`demand15.example` 15 days old down to `demand01.example` 1 day old) and asserts `baseline.demand` has 12 rows (`domains.slice(3).reverse()`, i.e. `demand15.example` … `demand04.example`) and `demandSummary` `{ totalCompanies: 15, shownCompanies: 12 }`. `demand01.example`, `demand02.example` and `demand03.example` exist only in the unreturned `demandRows`. `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:256-267` pins the panel's `Showing the top 12 of 15 companies with waiting demand.` note and no control to show the other three.
- **The contract has no full-list field.** `shared/flowBaseline.ts:76-83` is `demand: z.array(...)` with the top-12 slice; `demandSummary` (`:72-75`); `emptyFlowBaseline` (`:329`) sets `demand: []`. There is no `demandAll`/full-list property.
- **Live 27 Dec 2026:** `GET https://skipwait.me/api/admin/flow-health` answers `403 {"error":"Administrator access is required"}` signed out (no admin session), so the panel was not read live; the source, fixture and panel-test evidence above stand.

## What to build (`owns`)

- **`shared/flowBaseline.ts`** — add an optional additive `demandAll` array to `flowBaselineSchema` using the same row object shape as `demand` (`companyDomain`, `waitingAsks`, `oldestWaitingDays`, `verifiedReferrers`, `availableReferrers`, `pausedOrFull`), optional so older API answers still parse; add `demandAll: []` to `emptyFlowBaseline`.
- **`server/flowBaseline.ts`** — return the full sorted `demandRows` as `demandAll` beside the unchanged top-12 `demand`, `demandSummary`, same sort order, coverage, totals and every other metric. Do not change the sort, `demandRows` construction or the top-12 slice for `demand`.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — render the `Waiting demand by company` table rows from `demandAll ?? demand`; when `demandAll` is present and covers more than `demand`, every company with waiting demand is listed (the panel's existing note stays accurate for older answers that omit `demandAll`; with `demandAll` present show all rows, and show the top-12 note only when the answer lacks the full list — or adjust the note to "All N companies with waiting demand" when the full list is shown). Keep the empty state, the table columns, the domain-family note and every other panel unchanged.
- **Tests (red first):**
  - `server/flowBaseline.test.ts` — the 15-company fixture asserts `baseline.demandAll` has length 15 in the same order as `demandRows` (`demand15.example` … `demand01.example`), while `baseline.demand` stays 12 and `demandSummary` stays `{ totalCompanies: 15, shownCompanies: 12 }`; `emptyFlowBaseline(NOW).demandAll` is `[]`; existing demand tests stay green.
  - `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` — an answer carrying `demandAll` with 15 rows renders all 15 company domains in the Waiting demand table; an answer without `demandAll` keeps the existing "Showing the top 12 of 15 companies with waiting demand." note; no person, email or request text appears.
- **This packet** and **`docs/plans/rows/1624-ADMIN-demand-full-list.json`** — row state only.

**Not in scope:** no change to `formatSupplyReadingEmail` or its copy/tests (its "more are on the live panel" sentence becomes true when the panel lists them), no change to the demand maths, eligibility rules, sort order, top-12 `demand` slice, `demandSummary`, coverage tables, `atOrAbove*` counts or supply bar; no new API route, schema/migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; aggregate counts and company domains only.

## 10/10 precheck (D-437)

- **Truth (D-153):** the Monday email's "more are on the live panel" is true: every company in the full waiting-demand list is visible in the panel; older API answers without `demandAll` keep their honest top-12 disclosure.
- **Any admin, desktop and phone:** the Waiting demand table shows all companies when the answer carries them; the table stays readable and scrollable at 390; no horizontal overflow; empty state unchanged.
- **Empty, error, old answer:** `demandAll: []` behaves like `demand: []`; a missing `demandAll` falls back to `demand` and the existing note; a failed or unavailable baseline keeps the existing retry/unavailable state; aggregate counts and company domains only, never a person or request text.

## Acceptance

- Red-first tests fail before the change (`demandAll` absent, panel shows only 12 of 15) and pass after; focused `server/flowBaseline.test.ts`, `server/flowBaselineEmail.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and `server/dailyOpsCheck.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after release where an admin credential exists (otherwise state it is unverified live and give the fixture/component tests): the flow-health panel lists every company with waiting demand, including rows beyond the first 12.
- No schema, migration, route contract break (additive optional field), switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `8851f97b8`: `server/flowBaseline.ts:26,225-234`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:100-108`; `server/flowBaselineEmail.ts:28-33,44`; `shared/flowBaseline.ts:72-83,329`; `client/src/components/admin/UnlistedDemandView.tsx`; `client/src/pages/goal/admin/GoalAdminOverview.tsx:112`; `server/companyDemand.ts:56-70`.
- Tests: `server/flowBaseline.test.ts:286-300`; `server/flowBaselineEmail.test.ts:88-93`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:256-267`.
- Live 27 Dec 2026: `GET https://skipwait.me/api/admin/flow-health` → 403 signed out.
- Rows/decisions: D-064, D-018, D-153, D-437, D-434, D-200, D-085, D-515, D-729, D-799, D-805, D-1335; `docs/plans/ADMIN-demand-summary.md`, `docs/plans/ADMIN-supply-reading-totals.md`, `docs/plans/ADMIN-supply-reading-email.md`.

## Status

- ADMIN-demand-full-list: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 5050 — 2026-12-27 — branch agent/queue/admin-demand-full-list.
- ADMIN-demand-full-list: registered by CEO review (D-085, D-515 stand-in, referrer supply at the companies seekers ask for most — D-064) on `docs/ceo-review-demand-full-list-20261227`; `todo`, no implementation yet.
