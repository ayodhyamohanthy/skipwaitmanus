# ADMIN-supply-reading-totals: the D-064 weekly reading's "Verified" and "Available now" columns have no total in the admin baseline or the Monday supply email

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [D-1335](../decisions/D-1335.md) · `agent/queue/admin-supply-reading-totals` · no dependencies. Implementation needs a separate assignment.

**Human:** Every Monday the founder fills the D-064 tracker's `Verified` and `Available now` columns — outside referrers verified, and referrers available now — from the admin flow-health panel (`docs/SUPPLY_SPRINT.md:166,187-189`). The panel shows per-company rows only for the top 12 companies and counts of companies with 1+ / 2+ / 3+ available referrers; the Monday supply email prints `Verified companies: N` (a count of companies, not referrers). Once more than 12 companies have a verified referrer, neither column can be read from the product, so the founder's weekly supply reading is incomplete or has to be added by hand.

## Evidence (27 Dec 2026, main `21d9c6585`)

- **D-064's tracker asks for totals.** `docs/SUPPLY_SPRINT.md:166` — "Every Monday, record messages sent, outside referrers verified and available referrers at the focus company (D-064)". The checkpoint table at `:187-189` has `Verified`, `Available now`, `Available at the focus company`, `Companies with 1+ / 2+ / 3+ available`, `Active outside referrers, 7 days` and `Median time to first decision`, with the line above it naming the panel as the source ("Panel numbers for outside companies only"). `Verified` and `Available now` are total referrer counts; `Available at the focus company` is the per-company row.
- **No total exists in the baseline contract.** `shared/flowBaseline.ts:58-66`: `coverageSummary` is `{ totalCompanies, shownCompanies, atOrAboveOneAvailable?, atOrAboveTwoAvailable?, atOrAboveThreeAvailable }`; `emptyFlowBaseline` (`:323`) sets only those. `server/flowBaseline.ts:207` slices `coverage` to `MAX_COMPANY_ROWS = 12` and `:212-220` computes `coverageSummary` from the full `coverageRows` list; each row carries `verifiedReferrers`, `availableReferrers` and `pausedOrFull`, but no code sums them.
- **A 15-company fixture already hides referrers.** `server/flowBaseline.test.ts:171-189` (D-729): 12 waiting companies with one available referrer each plus 3 companies with three available referrers each — 15 verified companies, 21 verified referrers, 21 available — and `coverageSummary` equals `{ totalCompanies: 15, shownCompanies: 12, atOrAboveOneAvailable: 15, atOrAboveTwoAvailable: 3, atOrAboveThreeAvailable: 3 }`. The 3 hidden companies hold 9 of the 21 referrers; no field reports 21.
- **The panel renders no total.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:59-70` prints the top-12 coverage table, the supply-bar counts from `coverageSummary`, the 1+/2+ line, and "Showing the top 12 of N verified companies by waiting demand". `External referrers active, 7 days` (`:49`) counts referrers who acted, not verified or available supply. No line prints total verified referrers, total available referrers or total paused or full.
- **The Monday supply email has the same gap.** `server/flowBaselineEmail.ts:17-25` prints `Verified companies: <coverage.totalCompanies>` and `Companies with 1+ / 2+ / 3+ available referrers: …`; the demand lines carry per-company counts only for the top 12 demand rows. D-1219's packet (`docs/plans/ADMIN-supply-reading-email.md`, "Not in scope") explicitly left the baseline maths, `shared/flowBaseline.ts`, the admin panel and its copy out of its scope.
- **Live, 27 Dec 2026:** `GET https://skipwait.me/api/companies?limit=1000` answers 875 listed companies; `GET https://skipwait.me/api/admin/flow-health` answers `403 {"error":"Administrator access is required"}` signed out, so the panel was not read live (no admin session).
- **No row or open pull request covers it:** `docs/plans/assignments.json` on main `21d9c6585` (1,616 rows) has no row or packet naming these totals; the open pull requests checked 27 Dec 2026 that touch `server/flowBaseline.ts` / `flowBaseline.test.ts` (#3588, #3593) are old unrelated rows. D-729 (supply-bar count), D-799 (demand total), D-805 (1+/2+ company counts) and D-1219 (Monday email) added company counts or email lines only.

## What to build (`owns`)

- **`shared/flowBaseline.ts`**: add optional non-negative integer fields `totalVerifiedReferrers`, `totalAvailableReferrers` and `totalPausedOrFull` to `coverageSummary` (optional so older API answers still parse, like the 1+/2+ fields); set all three to 0 in `emptyFlowBaseline`.
- **`server/flowBaseline.ts`**: sum the three counts over every `coverageRows` entry **before** the `MAX_COMPANY_ROWS` slice and include them in `coverageSummary`; the sort, slice, per-company rows and `atOrAbove*` counts stay unchanged.
- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`**: beside the supply-bar line in the Verified coverage panel, print `Verified referrers: X · Available now: Y · Paused or full: Z` from `coverageSummary`; when an older answer omits a value, print `not reported` for that value, never 0.
- **`server/flowBaselineEmail.ts`**: print `Verified referrers: <totalVerifiedReferrers>` and `Available now: <totalAvailableReferrers>` (and `Paused or full: <totalPausedOrFull>` when present) beside the existing `Verified companies` / 1+/2+/3+ lines; a missing optional count prints `not reported`, like the existing 1+/2+/3+ line; an invalid or missing baseline still prints only the unavailable sentence.
- **Tests (red first):**
  - `server/flowBaseline.test.ts`: the 15-company fixture asserts `totalVerifiedReferrers: 21`, `totalAvailableReferrers: 21`, `totalPausedOrFull: 0` while `coverage.length` stays 12; update the existing pinned `coverageSummary` expectations at `:187,191,218,242,794` and any others to include the new fields.
  - `server/flowBaselineEmail.test.ts`: the Monday text contains `Verified referrers: 21` and `Available now: 21`; an answer without the new fields prints `not reported`; an invalid or missing baseline still prints only the unavailable sentence and no counts; no name, email, user id or request text appears.
  - `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: the panel shows the three totals when present, and `not reported` when the answer omits them; existing panel expectations stay green.
- **This packet**, **`docs/plans/tasks/1496-ADMIN-supply-reading-totals.json`** and **`docs/plans/rows/1617-ADMIN-supply-reading-totals.json`**: row state only.

## Never

- No change to the coverage maths, the top-12 slice, the sort, the per-company rows, the demand tables, `atOrAbove*` counts or the supply-bar rule.
- No schema, migration, API route or response shape break (fields are additive and optional), switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.
- Aggregate counts and company domains only; no person, email, user id or request text in the panel or the email.

## Acceptance

- Red-first tests fail before the change and pass after: a baseline with more than 12 verified companies reports totals over all of them while the table stays at 12; the panel shows the three totals (or `not reported` on an older answer); the Monday email carries the verified and available totals (or `not reported`); existing baseline, email and panel tests stay green after their pinned summary fixtures are updated.
- `pnpm check`, the focused `server/flowBaseline.test.ts`, `server/flowBaselineEmail.test.ts`, `server/dailyOpsCheck.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` suites, and required CI pass on the exact head (D-082).
- No schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- `docs/SUPPLY_SPRINT.md:166,187-189`; `shared/flowBaseline.ts:58-66,323`; `server/flowBaseline.ts:207,212-220`; `server/flowBaseline.test.ts:171-191,218,242,794`; `server/flowBaselineEmail.ts:17-25`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:49,59-70`; `docs/plans/ADMIN-supply-reading-email.md` ("Not in scope").
- Live 27 Dec 2026: `GET https://skipwait.me/api/companies?limit=1000` (875 companies); `GET https://skipwait.me/api/admin/flow-health` 403 signed out.
- D-1335, D-064, D-018, D-153, D-437, D-434, D-200, D-085, D-515, D-729, D-799, D-805, D-1219.

## Status

- ADMIN-supply-reading-totals: done — 3b2622ce2 — DeepSeek V4.1 Flash 1214 · 29e5 — 2026-12-27 — branch agent/queue/admin-supply-reading-totals. Added optional `totalVerifiedReferrers`, `totalAvailableReferrers` and `totalPausedOrFull` to `coverageSummary`, summed over every coverage row before the top-12 slice (`server/flowBaseline.ts`), and printed them in `GoalFlowBaselinePanel.tsx` and the Monday supply email with `not reported` for older answers. Red-first: focused tests failed 11/113 before the change and pass 142/142 after (`server/flowBaseline.test.ts`, `server/flowBaselineEmail.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `server/dailyOpsCheck.test.ts`); `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; full local vitest 33,835 passed / 8 failed (4 macOS git-hook/path script tests, `decisionIdAssign.test.ts` on main's pending decision files, and 4 rate-limit/UI tests that pass 144/144 focused on this branch); required CI and live readback pending.
