# ADMIN-supply-bar-count — proof (D-729)

Row: `ADMIN-supply-bar-count` (Tier 2, P1; packet [ADMIN-supply-bar-count.md](../../../../docs/plans/ADMIN-supply-bar-count.md), decision D-729).

## Defect on main

`GoalFlowBaselinePanel.tsx` computed the D-037 supply-bar count as
`baseline.coverage.filter(row => row.availableReferrers >= 3).length`, but `buildFlowBaseline`
sorts coverage by waiting asks and slices to `MAX_COMPANY_ROWS = 12`. Fixture (12 companies with
one waiting ask and one available referrer each, plus 3 companies with three available referrers
and no waiting ask): `coverage` holds 12 rows with no 3-referrer company, the panel reads **0**,
while the true count is **3** and the table never says it is a slice.

## Fix

- `shared/flowBaseline.ts`: additive optional `coverageSummary { totalCompanies, shownCompanies, atOrAboveThreeAvailable }`; `emptyFlowBaseline` carries all zeros.
- `server/flowBaseline.ts`: keep the full sorted coverage list before the top-12 slice; `coverage` rows and sort are unchanged; `coverageSummary` is computed from the full list.
- `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`: read `coverageSummary.atOrAboveThreeAvailable` with the old shown-rows fallback, and when `totalCompanies > coverage.length` add "Showing the top 12 of 15 verified companies by waiting demand. The supply-bar count above covers all 15."

## Evidence

- **Red first:** `server/flowBaseline.test.ts` new fixtures failed before the fix with `coverageSummary` `undefined` while the coverage assertions passed (12 rows, none at 3 available); `flowHealth.goal.test.tsx` summary test failed to find "Companies at or above 3 available referrers: 3." (panel read 0).
- **After:** `server/flowBaseline.test.ts` 29/29; `flowHealth.goal.test.tsx` 31/31; `adminFlowHealth.test.tsx` 5/5 (`65/65` together). New fixtures: 15 total / 12 shown / 3 at-or-above; a company at 3 available inside and outside the top 12 counted identically (4); empty baseline zeros; older answer without `coverageSummary` falls back to shown rows; exactly-fitting table shows no slice note.
- **Gate on branch merged with main:** `pnpm check` 0; `design-token-audit.mjs` OK; `lint-deploy-migrations.sh` OK; `check-deploy-triggers.mjs` OK; `scope-check.mjs ADMIN-supply-bar-count` 7 owned paths plus the capture evidence folder (D-370 notice); `pnpm build` 0.
- **Full vitest:** 24,921 passed, 59 skipped, 4 failed — the 3 known macOS script harness flakes (`branchHygiene`, `syncClone`, `syncTidy`) and one parallel flake in `server/referralCircles.test.ts`, which passes alone (22/22).
- **Local 1280/390 captures** (built app, synthetic fixtures served in the browser; no admin session or real data; branch build head `319bd87f8`, script [`capture.mjs`](./capture.mjs), [`evidence.json`](./evidence.json)):
  - [summary 1280](./admin-flow-health-summary-1280.png) · [summary 390](./admin-flow-health-summary-390.png): "Companies at or above 3 available referrers: 3." and "Showing the top 12 of 15 verified companies by waiting demand. The supply-bar count above covers all 15."; 12 coverage rows; document overflow 1280/1280 and 390/390; no page errors or unmatched API.
  - [legacy 1280](./admin-flow-health-legacy-1280.png) · [legacy 390](./admin-flow-health-legacy-390.png): older answer without `coverageSummary` renders "Companies at or above 3 available referrers: 1." from the shown rows with no slice note; overflow 0.
- **Reproduce:** `pnpm build && node design/goal-ui/captures/admin-supply-bar-count/capture.mjs`.

Unverified until deploy: live admin readback of `GET /api/admin/flow-health` (no admin credentials in this session); required CI on the exact head.
