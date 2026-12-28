# ADMIN-supply-counts: the D-064 weekly reading asks for companies with 1+ and 2+ available referrers — report those counts beside the 3+ supply bar

| Field | Value |
|---|---|
| Task / tier | `ADMIN-supply-counts` / Tier 2 |
| Lane / branch | `admin-supply-counts` / `agent/queue/admin-supply-counts` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `dc92a6ca5`, D-805 |

## Why

The D-064 weekly reading records "Companies with 1+ / 2+ / 3+ available" on every row of the founder's tracker
(`docs/SUPPLY_SPRINT.md:190`). Today the admin flow-health baseline prints only the 3+ count:

- `shared/flowBaseline.ts:57-62` defines `coverageSummary` as `{ totalCompanies, shownCompanies,
  atOrAboveThreeAvailable }`.
- `server/flowBaseline.ts:185-193` sorts `coverageRows` by waiting demand, slices the table to
  `MAX_COMPANY_ROWS = 12` (`:26,187`), and computes `atOrAboveThreeAvailable` from the full list before the slice.
- `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:23,59` prints only "Companies at or above 3
  available referrers: {corridorReady}" under the top-12 coverage table (the D-037 supply bar count from
  D-729).

The 1+ and 2+ pipeline counts are the ones outreach turns into the 3×3 bar, and they cannot be read from the
product. The public directory no longer carries availability (`openToReferrals` is not sent and the coverage
table is admin-only), so the flow-health panel is the live source for every availability column in the
tracker.

Fixture run on main `dc92a6ca5` (`buildFlowBaseline`, fixed clock 2026-12-20 12:00 UTC, 18 external companies:
12 with one available referrer and one waiting ask each, 3 with one available referrer, 2 with two available,
1 with three available; 12 waiting asks):

```
FIXTURE coverageSummary: {"totalCompanies":18,"shownCompanies":12,"atOrAboveThreeAvailable":1}
FIXTURE shown domains: waiting01.example:1,...,waiting12.example:1
```

The 12 shown rows are all 1-referrer companies because the waiting-ask sort pushes every company with no
waiting ask (including both 2-referrer companies and the 3-referrer company) below the top-12 slice. The true
counts — 18 companies with 1+ available and 3 with 2+ available — appear nowhere on the panel. The owner can
read `atOrAboveThreeAvailable: 1`, but cannot fill the 1+ and 2+ columns for this week.

### Duplicate check

The prior baseline rows are done or registered: `ADMIN-supply-bar-count` (D-729) added `coverageSummary` and
the 3+ bar count; `ADMIN-demand-summary` (D-799) adds `demandSummary` for the waiting-demand table;
`ADMIN-baseline-active-reverify` (D-794) changes the active-referrer count; `ADMIN-baseline-weekly-scope`
(D-800) scopes the weekly table. Board and open pull requests checked 20 Dec 2026: no open row or PR adds the
1+ or 2+ counts.

## What to build (`owns`)

- **`shared/flowBaseline.ts`**: add two additive optional non-negative integer fields to `coverageSummary`,
  `atOrAboveOneAvailable` and `atOrAboveTwoAvailable` (optional so an older API answer still parses); include
  zeros in `emptyFlowBaseline`. Keep `coverageSummary` itself optional and every existing field unchanged.
- **`server/flowBaseline.ts`**: compute both counts from the full `coverageRows` before the top-12 slice, beside
  `atOrAboveThreeAvailable`; keep the sort, `MAX_COMPANY_ROWS`, the coverage rows and every other baseline
  metric unchanged.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: when the two new fields are present, show
  the 1+ and 2+ counts beside the existing 3+ sentence (for example: "Companies at or above 3 available
  referrers: {three}. Companies with 1 or more: {one} · 2 or more: {two}."). Keep the existing 3+ sentence and
  the D-037 sentence unchanged so existing pins still hold; when either field is missing (an older API answer),
  render exactly as today (the 3+ line and fallback only — no invented 1+/2+ count).
- **Tests (red first):** `server/flowBaseline.test.ts` (the 18-company fixture above → `coverageSummary` includes
  `atOrAboveOneAvailable: 18`, `atOrAboveTwoAvailable: 3`, `atOrAboveThreeAvailable: 1`; empty baseline reports
  zeros in all three; update the existing D-729 expectations for the new fields while keeping their 3+ intent);
  `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (all three counts render when provided; an older
  answer without the new fields renders the 3+ line only, no 1+/2+ count; existing fallback test stays green).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No schema, migration, API shape break (additive optional fields), switch, environment key, dependency, provider
call, price, money, login, identity, privacy, legal-text or ranking-order change. The panel remains aggregate
only: company domains already shown, no new identifying field.

## 10/10 precheck (D-437)

- **Any admin:** the panel shows all three D-064 tracker counts; loading, empty, error and older-API states stay
  honest.
- **Truth:** every count is computed from the same full `coverageRows` list the 3+ count uses, before the
  top-12 slice; no count is estimated or derived from the visible rows.
- **Device and inputs:** the new sentence uses the existing `text-g-meta text-g-ink-2` note style, wraps at
  1280 and 390, and adds no interactive control.
- **Failure stays honest:** a missing new field falls back to today's rendering; an empty baseline reports
  zeros.
- **No new cost or risk:** three integer filters over the existing map; no provider call, schema, migration,
  switch, dependency or environment key.

## Acceptance

- Red-first `server/flowBaseline.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; existing
  `flowBaseline`, flow-health and admin-ops suites stay green; `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; an
  admin `GET /api/admin/flow-health` readback after deploy confirms the 1+/2+/3+ counts and the panel note at
  1280 and 390.

No schema change, no migration, no API shape break, no switch, no environment key, no dependency, no provider
call, no price, money-rule, login, identity, privacy or legal-text change (aggregates only).

## Sources

- Fixture run 20 Dec 2026 on main `dc92a6ca5` (temporary vitest file, then deleted): 18 external companies,
  12 waiting asks → `coverageSummary` `{ totalCompanies: 18, shownCompanies: 12, atOrAboveThreeAvailable: 1 }`.
- Live 20 Dec 2026: `GET https://skipwait.me/api/companies?limit=1000` returns 749 companies with keys
  `blurb, domains, functions, industry, initials, location, name, slug` — no `openToReferrals` or
  `referrerPresence` (retired, D-174 public payload; `server/companyDirectory.ts:70-71` `toPublicCompany` omits
  availability).
- Code on main `dc92a6ca5`: `shared/flowBaseline.ts:57-62,219`; `server/flowBaseline.ts:26,185-193`;
  `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:22-23,59-62`; `docs/SUPPLY_SPRINT.md:190,264-265`.
- Decisions: D-064, D-018, D-729, D-624, D-704, D-710, D-174, D-153, D-437, D-434, D-515, D-085.

## Status

- ADMIN-supply-counts: done — 63006883a — new-provider-18/deepseekv4.1-flash-1214 · 03e6 — 2026-12-20 — branch agent/queue/admin-supply-counts. `shared/flowBaseline.ts` adds optional `atOrAboveOneAvailable` and `atOrAboveTwoAvailable` to `coverageSummary` (zeros in `emptyFlowBaseline`; optional so older API answers parse); `server/flowBaseline.ts` computes both from the full `coverageRows` list before the top-12 slice beside the unchanged 3+ count; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx` shows "Companies with 1 or more: {one} · 2 or more: {two}." beside the unchanged 3+ sentence when both fields are present and renders exactly as today when either is missing. Red-first `server/flowBaseline.test.ts` (18-company fixture → 1+: 18, 2+: 3, 3+: 1; empty zeros; D-729 expectations updated) and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (all three counts render; older answer shows the 3+ line only): 3 server tests failed before, 69/69 focused after. 1280/390 captures in `design/goal-ui/captures/admin-supply-counts/` (counts and legacy variants, synthetic fixtures, `PROOF.md`, `evidence.json`). `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` green; full `pnpm vitest run` 26,172 passed / 70 skipped with 5 failures: 3 known macOS script harness flakes (`branchHygiene`, `syncClone`, `syncTidy`) and 2 parallel flakes in `server/search.test.ts` that pass alone (244/244). Required CI on the exact head and the live admin `GET /api/admin/flow-health` readback remain.
