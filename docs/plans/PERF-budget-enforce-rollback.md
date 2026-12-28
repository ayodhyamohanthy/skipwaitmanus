# PERF-budget-enforce-rollback: set `PERF_BUDGET_MODE` back to `"report"` so the phone real-page budget stops failing unrelated pull requests

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2711.md) · `agent/queue/perf-budget-enforce-rollback` · no dependencies.

**Human:** A contributor opens a pull request; a required check fails because a shared runner measured a page 90 ms slower than the same page measured an hour ago, and the pull request sits red for no fault of the change. Restoring report mode keeps the 2500 ms target measured and visible without failing the branch on the measurement noise.

## Evidence (28 Dec 2026, origin/main `06d365647`; CI logs and job metadata read)

- **The rule and its instrument.** `scripts/perf-budget.mjs:3` `export const REAL_PAGE_BUDGET_MS = 2500;`, `:5` `export const PERF_BUDGET_MODE = "enforce";` (PR #5956, merge `77e9bcc2f`, 07:58:48Z 28 Dec; before it `"report"`). `e2e/perfBudget.e2e.ts:154-155` pins `REAL_PAGE_BUDGET_MS` 2500 and `expect(report.ok, report.markdown).toBe(true)`. `e2e-shard` runs on `pull_request` and `schedule` (`ci.yml`, QUEUE-main-light 27 Dec 2026).
- **The zero-overrun sample the flip relied on** — run 52237240396 (head `6fcc5c8ff`, source `0a232cddd`, artifact `perf-budget-52237240396-1-shard1`): 6/6 valid routes, 0 integrity failures, 0 overruns — home 2252.6, explore 2469.1, requests 2300.0, referrer-home 2253.7, queue 2295.5, inbox 2204.2 ms; issue #2239 closed 02:42:35Z.
- **Since the flip, `e2e journeys (shard 1/4)` fails on pull requests that do not touch the pages:**

| Pull request | Files that could reach the pages | Run / job | When | Reading |
| --- | --- | --- | --- | --- |
| #6469 AGENT-ACT-connected-assistants | none (`server/*`, `shared/seekerAgents.ts`, `client/public/llms.txt`, tests, docs) | 52252704676 / 161598000160 | 08:31:16Z | 1 overrun: explore 2596.7 ms (home 2450.7, requests 2429.8, referrer-home 2338.4, queue 2419.1, inbox 2375.7) |
| #6480 COPY-claimed-pass-ask-words | copy-only | 52256964436 / 161601325007 | 08:41:16Z | 1 overrun: explore 2585.6 ms |
| #6476 company-seo warm priority | server warm order | 52255527798 / 161596601559 | 08:27:47Z | 1 overrun: explore 2606.4 ms |
| #6473 device-lane served-build gate | QA lane | 52254822217 / 161594336874 | 08:29:28Z | 6 overruns: home 2536.5, explore 2767.1 ms, and four more |
| #6484 perf-budget control (`fix/perf-budget-control`, head `9d0410017`) | the budget module itself | 52261647688 / 161616783016 | 09:15:50Z | control clean (`/api/health` 162/162 ms, `/manifest.webmanifest` 209/199 ms against 1500 ms; cpu 55/53 ms against 150 ms) and still 5 overruns: home 2501.8, explore 2736, requests 2512.1, referrer-home 2526.3, queue 2545.9 ms |

- **The band straddles the line.** The same routes, same job, no client-bundle change: explore 2469.1 → 2736 ms, home 2252.6 → 2536.5, queue 2295.5 → 2545.9. A clean control says the runner was not loaded. The 2500 ms line sits inside the run-to-run band (~2204-2767 ms) of these pages on the shared runner, so enforcement is a coin flip per pull request.
- **What the failure holds.** `ciStateFromRuns` (`scripts/nextTaskCore.mjs:793`) reads the branch's CI workflow; `scripts/autoLand.mjs:160,170` lands only `pr-green` rows with `ci.state === "green"`; the deploy release gate ships only a tip whose own CI ran the journeys (`GATE-e2e-shippable-tip`, `ci.yml`). #6476 and #6473 still show the completed failure and remain unmerged; AGENT-ACT-connected-assistants read `RED · pr-red` on the board at 08:15Z.
- **Not covered** (28 Dec 2026, origin/main `21cb59de3`; main's highest row 3100, open pull requests claim up to 2900; every open pull request's files checked): no row, packet, decision or pull request names `PERF-budget-control` or a rollback. `GROWTH-perf-budget` (`5fa12b506`) and `PERF-phone-budget-2500-next` are `done`. PR #6484 adds a control to refuse judgment on a loaded runner; its own clean-control run above shows the control does not make enforce stable.

## The change

- `scripts/perf-budget.mjs:5`: `export const PERF_BUDGET_MODE = "report";` — the value main had before `77e9bcc2f`. `REAL_PAGE_BUDGET_MS = 2500` (`:3`) stays.
- `scripts/perfBudget.test.ts`: restore the report-mode pins PR #5956 flipped — `expect(PERF_BUDGET_MODE).toBe("report")` at `:35` and the report-mode expectations in the "persists report mode and the unchanged 2500 ms budget" case — keeping the enforce-mode report cases testable as before `77e9bcc2f`.
- Keep the e2e test, the six routes, the throttle, readiness checks and report schema: the run still measures, writes `report.json` and screenshots, prints the summary and attaches the artifact; in report mode an overrun does not fail the workflow (as before `77e9bcc2f`).
- Leave PR #6484's control work alone; it may land separately and does not block this change.

## Acceptance

- `scripts/perfBudget.test.ts` and `scripts/perfBudgetReady.test.ts` pass; the test pins `PERF_BUDGET_MODE === "report"` and `REAL_PAGE_BUDGET_MS === 2500`.
- The e2e budget test still exercises all six routes, writes its report and screenshots and prints its summary; an overrun passes the workflow in report mode.
- Required CI on the exact head passes (D-082).
- No change to the budget, the routes, the throttle, the readiness checks, the report schema, the artifact upload or the shard plan.

## Out of scope

- Re-enforcing: only when the same instrument measures the same pages stably under 2500 ms, or the pages carry enough margin that the band fits under it.
- Raising `REAL_PAGE_BUDGET_MS`, changing the throttle, adding retries or removing routes from the set.
- PR #6484's control approach (`fix/perf-budget-control`).

## Sources

- CI logs 28 Dec 2026: runs 52252704676 (job 161598000160), 52256964436 (job 161601325007), 52255527798 (job 161596601559), 52254822217 (job 161594336874), 52261647688 (job 161616783016); sample run 52237240396.
- Code on main `06d365647`: `scripts/perf-budget.mjs:3,5`, `scripts/perfBudget.test.ts:35`, `e2e/perfBudget.e2e.ts:154-155`, `scripts/nextTaskCore.mjs:793`, `scripts/autoLand.mjs:160,170`, `.github/workflows/ci.yml` (`e2e-shard`).
- D-2711, D-451, D-1395, D-1285, D-1320, D-373 (6), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- PERF-budget-enforce-rollback: registered — DeepSeek V4.1 Flash · 96d3 — 2026-12-28 — branch docs/ceo-review-perf-budget-enforce-rollback-20261228
- PERF-budget-enforce-rollback: in progress — DeepSeek V4.1 Flash · 7238 — 2026-12-28 — branch agent/queue/perf-budget-enforce-rollback
- PERF-budget-enforce-rollback: done — 1c78e7362 — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — verification re-sync (D-986): PR #6536 merged as 1c78e7362 (head 520c0e406, all 20 checks green incl. e2e journeys (shard 1/4) and unit tests); merged main has PERF_BUDGET_MODE = "report" and REAL_PAGE_BUDGET_MS = 2500 (scripts/perf-budget.mjs:3-7) with report-mode pins in scripts/perfBudget.test.ts; perfBudget.test.ts + perfBudgetReady.test.ts 97/97 pass; e2e/perfBudget.e2e.ts still measures all six routes, writes report.json/summary.md/screenshots and attaches the artifact, and report mode passes an overrun (homeReport 99_999 ms ok true); PR #6536 diff touches only scripts/perf-budget.mjs, scripts/perfBudget.test.ts and the packet; live https://skipwait.me answers 200 and no product surface changed. Row status done; branch agent/architect/perf-budget-enforce-rollback (PR #6546).
