# ADMIN-supply-bar-count: the D-037 supply-bar count reads only the 12 coverage rows the table shows, so it can report 0 when the bar is met

| Field | Value |
|---|---|
| Task / tier | `ADMIN-supply-bar-count` / Tier 2 (admin metrics truthfulness) |
| Lane / branch | `admin-supply-bar-count` / `agent/queue/admin-supply-bar-count` |
| Depends on | none |
| Checked | main `a221aa7cc`, D-725 |

## Why

The D-018 baseline panel counts the D-037 supply bar from the truncated coverage list:
`const corridorReady = baseline.coverage.filter(row => row.availableReferrers >= 3).length;`
(`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:22`) and renders "Companies at or
above 3 available referrers: N. The D-037 supply bar for turning passes on is 3 such companies."
(`:58`). But `baseline.coverage` is the **top 12** rows only: `buildFlowBaseline` builds every
verified company, sorts by `waitingAsks` descending, `availableReferrers` descending, then domain,
and `.slice(0, MAX_COMPANY_ROWS)` with `MAX_COMPANY_ROWS = 12`
(`server/flowBaseline.ts:23,170-173`). A company with 3 available referrers and 0 waiting asks
sorts below every company with even 1 waiting ask, so once 12 such companies are in the table the
available-rich companies disappear and the bar count reads 0/1/2 while the bar is met.

Fixture on `a221aa7cc` (`buildFlowBaseline`, fixed clock 2026-10-16): 12 companies each with one
pending unassigned ask and one verified available referrer, plus 3 companies each with three
verified available referrers and no waiting ask:

| Reading | Actual on main |
|---|---|
| `baseline.coverage.length` | 12 (the three 3-referrer companies sliced out) |
| panel `corridorReady` (`availableReferrers >= 3` on that list) | **0** |
| companies truly at or above 3 available referrers | **3** (the D-037 bar is met; the panel says it is not) |

The same truncation also hides the total number of verified companies (the table says "Verified
coverage by company" with no "top 12" note). `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:71`
fixtures one coverage row and never tests the count above the row cap; no open row or open pull
request covers this (board and open PRs checked 19 Dec 2026; D-604/D-610/D-593/D-704/D-710 cover
other baseline fields, and PR #3529 only touches decision actions).

## What to build (`owns`)

- **`shared/flowBaseline.ts`**: add an additive optional `coverageSummary` to `flowBaselineSchema`:
  `{ totalCompanies: number; shownCompanies: number; atOrAboveThreeAvailable: number }` (all
  non-negative ints; optional so older API answers still parse). Include zero values in
  `emptyFlowBaseline`.
- **`server/flowBaseline.ts`**: keep the full sorted coverage list before slicing; compute
  `coverageSummary` from it (`totalCompanies`, `shownCompanies`, and
  `atOrAboveThreeAvailable = all.filter(row => row.availableReferrers >= 3).length`); return it
  beside the unchanged `coverage` top-12 rows. Keep sort, `MAX_COMPANY_ROWS`, demand and every
  other metric unchanged.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: read
  `baseline.coverageSummary?.atOrAboveThreeAvailable ?? baseline.coverage.filter(row => row.availableReferrers >= 3).length`
  for the supply-bar sentence; when `totalCompanies > coverage.length`, say the table shows the
  top 12 of N verified companies (so the reader knows the table is a slice while the count is the
  total). Keep layout, tokens and the rest of the copy unchanged.
- **`server/flowBaseline.test.ts`**: red-first fixture above — before the change `coverage` has
  the 12 waiting companies and no 3-referrer company; after, `coverageSummary` is
  `{ totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 }`, the coverage rows stay
  the same top 12, and an empty fixture returns all zeros.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`**: fixture baseline with
  `coverageSummary.atOrAboveThreeAvailable: 3` and a truncated `coverage` array of 12 rows with
  none at 3 available; panel renders "Companies at or above 3 available referrers: 3" and the
  "top 12 of 15" note; a response without `coverageSummary` still parses and renders.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, switch, environment key, dependency, price,
money, login, identity, privacy, legal, matching or ranking change. User-facing admin copy changes
so the build PR carries the D-528 `Gauge:`/`Agent:` lines with evidence and 1280/390 captures.

## 10/10 precheck (D-437)

- **Truth:** the D-037 supply-bar number is the real count of verified companies with at least
  three available referrers, and the table says when it is showing only the top 12 of a larger
  set. A false 0/1/2 can no longer block a decision the data supports.
- **Any admin, desktop or phone:** same panel layout and token styling; one sentence becomes
  accurate and one table note explains the slice.
- **Edge states:** empty baseline reports zeros; older API responses without `coverageSummary`
  still parse and fall back to the shown rows; exactly 12 companies shows no slice note; a company
  at 3 available inside or outside the top 12 is counted identically.
- **No new cost or risk:** one aggregate computed over rows already built; no new query, table,
  route, switch or dependency.
- **Privacy:** aggregate counts only; no company or person is added beyond the company domains
  the coverage table already shows.

## Acceptance

- Red-first `server/flowBaseline.test.ts` fixture reports `corridorReady` 0 vs actual 3 before
  the change and `coverageSummary` `{ totalCompanies: 15, shownCompanies: 12, atOrAboveThreeAvailable: 3 }`
  after; `flowHealth.goal.test.tsx` pins the panel count and slice note.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, `pnpm build`, focused tests and scope-check pass on
  the branch merged with current `main`; required CI green on the exact head.
- After deploy an administrator readback of `GET /api/admin/flow-health` and the 1280/390 panel
  show the true `coverageSummary` count; no schema, migration, switch, environment key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Sources

- Main `a221aa7cc`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:22,58`;
  `server/flowBaseline.ts:23,170-173`; `shared/flowBaseline.ts:38-81,207`;
  `server/flowBaseline.test.ts`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:71`;
  fixture run 2026-12-19 (`coverageRows 12`, `corridorReadyFromPanel 0`, actual 3).
- D-018, D-037 (3-company supply bar), D-153, D-437, D-528, D-085.

## Status

- ADMIN-supply-bar-count: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 9761 — 2026-12-19 — CEO review (D-729); build, tests and admin readback pending.
- ADMIN-supply-bar-count: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 0e05 — 2026-12-19 — branch agent/queue/admin-supply-bar-count
- ADMIN-supply-bar-count: done — e38949f35 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 0e05 — 2026-12-19 — branch agent/queue/admin-supply-bar-count (D-729). Adds optional `coverageSummary { totalCompanies, shownCompanies, atOrAboveThreeAvailable }` to `shared/flowBaseline.ts` (zeros in `emptyFlowBaseline`), computes it in `server/flowBaseline.ts` from the full coverage list before the top-12 slice (rows unchanged), and `GoalFlowBaselinePanel.tsx` uses it with the shown-rows fallback plus a "top 12 of 15 verified companies" slice note. Red-first tests: server/flowBaseline.test.ts 29/29, flowHealth.goal.test.tsx 31/31. Gate: check, token audit, migration lint, deploy triggers, scope-check and build pass; full vitest 24,921 passed / 59 skipped / 4 failures (3 known macOS script flakes, referralCircles 22/22 alone). 1280/390 captures: design/goal-ui/captures/admin-supply-bar-count/. Unverified until deploy: live admin readback.
