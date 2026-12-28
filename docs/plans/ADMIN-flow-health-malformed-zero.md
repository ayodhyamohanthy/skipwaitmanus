# ADMIN-flow-health-malformed-zero: a schema-invalid 200 answer renders a zeroed D-018 funnel or "No revenue recorded yet"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2210.md) · `agent/queue/admin-flow-health-malformed-zero` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner opens `/admin/flow-health` to read the D-018 funnel and the revenue panel. The API answers 200, but a field is missing or has the wrong type (a deploy skew or schema drift). Instead of the error state and **Try again**, the page shows **Requests created 0**, **Requests claimed 0**, **Decisions recorded 0**, **Waiting for coverage 0**, "No request waiting for coverage", and **"No revenue recorded yet"** — a false empty marketplace and false empty money panel, although the page's own error copy says "No figures are shown as zero while the flow health failed to load."

## Evidence (28 Dec 2026, origin/main `7d820d3d9`; code read; temporary vitest probes on the real `loadFlowHealth` and the real `GoalAdminFlowHealth`, deleted after the run)

- **The panel's own promise.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:115-118` shows `GoalErrorState` with the server's message and "No figures are shown as zero while the flow health failed to load." when the report query failed; `flowHealth.goal.test.tsx:500-509` pins that a failed load shows the retry instead of an all-zero dashboard, and `:548-556` pins that a failed revenue read shows no "No revenue recorded yet".
- **The loader falls back to zeros/revenue-empty on any non-funnel parse error.** `client/src/pages/goal/admin-ops/adminOpsApi.ts:175-181`:
  - `const health = flowHealthSchema.safeParse(healthPayload.health);`
  - `if (!health.success && health.error.issues.some(issue => issue.path[0] === "activationFunnel")) throw new Error(FLOW_HEALTH_FALLBACK);` — only the activation funnel path throws (added by D-1154);
  - `const revenue = revenueSummarySchema.safeParse(revenuePayload.revenue);`
  - `return { health: health.success ? health.data : EMPTY_FLOW_HEALTH, baseline: baseline.success ? baseline.data : null, revenue: revenue.success ? revenue.data : EMPTY_REVENUE };`
  `EMPTY_FLOW_HEALTH` (`:159`) carries `funnel: { requestsCreated: 0, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 0 }`; `EMPTY_REVENUE` (`:160`) carries empty arrays, empty banded and `recordedAt: ""`. Neither has another caller in `client/src`.
- **The baseline already has the honest path.** `baseline` parse failure returns `null` → `GoalFlowBaselinePanel.tsx:13-18` renders "The baseline is unavailable in this session. Nothing is estimated or filled in — reload to try again." (pinned by `flowHealth.goal.test.tsx:474-478`). `health` and `revenue` have no equivalent.
- **Probe on the real loader** (`loadFlowHealth`, main `7d820d3d9`): a valid answer returns `requestsCreated: 7`; `health` with `instrumentation: {}` returns funnel `{"requestsCreated":0,"requestsClaimed":0,"decisionsRecorded":0,"waitingForCoverage":0}`; `revenue` with `totalsByCurrency: "bad"` returns the empty summary.
- **Probe on the real page** (jsdom, `GoalAdminFlowHealth` with `fetch` stubbed): the malformed `health` answer renders "Requests created" with six `0` cells and no `role="alert"`; the malformed `revenue` answer renders "No revenue recorded yet" and no `role="alert"`.
- **Not covered** (28 Dec 2026, `docs/plans/rows/` and every open pull request's files checked): no row, packet, decision or open pull request names this fallback. `ADMIN-coverage-gaps-summary` (D-820) and `ADMIN-instrumentation-health-window` (D-1406) only extended `EMPTY_FLOW_HEALTH`; `ADMIN-activation-conversion-cohort` (D-1154) added the `activationFunnel`-only throw; no open pull request touches `adminOpsApi.ts`.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/adminOpsApi.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `client/src/pages/goal/admin-ops/unmatchedCompanyDomains.test.tsx` (owns widened: its `mount()` helper answered 200 `/api/admin/flow-health` with the malformed `{error:"Access denied"}` body and relied on the old `EMPTY_FLOW_HEALTH` fallback to render the page; it now answers a valid 200 health payload, keeping the 403 case), this packet and its row file.

- In `loadFlowHealth` (`adminOpsApi.ts:175-181`): when `flowHealthSchema.safeParse(healthPayload.health)` fails for **any** path, throw `new Error(FLOW_HEALTH_FALLBACK)` (replacing the `activationFunnel`-only branch); when `revenueSummarySchema.safeParse(revenuePayload.revenue)` fails, throw `new Error(REVENUE_FALLBACK)`. Keep the honest `baseline: null` path, and keep every optional schema field (`coverageGapsSummary`, `signInCodes`, `activationFunnel`, `drawerCounts`, `windowDays`, `banded`) so older valid answers still parse. Remove `EMPTY_FLOW_HEALTH` / `EMPTY_REVENUE` if nothing else imports them (check first).
- Red-first tests in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`:
  - a 200 `/api/admin/flow-health` with `health.instrumentation` missing a required field shows the error state with "We could not load referral flow health" and a Try again button, never "Requests created" and never a `0` funnel cell (fails before: the zeroed funnel renders with no alert);
  - a 200 `/api/admin/revenue` with `revenue.totalsByCurrency: "bad"` shows the revenue error with Try again and never "No revenue recorded yet" (fails before: the note renders with no alert);
  - a valid earlier-generation answer (no optional `windowDays`, `coverageGapsSummary`, `activationFunnel`, `signInCodes`) still renders its funnel;
  - the existing baseline-unavailable, loading, 500, 403 and revenue-error tests stay green.
- **Not in scope:** no change to the server, API contract, routes, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a schema-invalid 200 answer shows the failed-load state and Try again; it never prints zeros or "No revenue recorded yet" as measured facts.
- **Any entry path:** `/admin/flow-health` at 390 and 1280, signed-in admin; the error state is the page's existing `GoalErrorState`.
- **Accessibility and phone rules:** no new control or layout; the existing retry button and alert state are reused.
- **Privacy:** no new link, parameter, read, stored field or person-level data.

## Acceptance

- Red-first tests in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` fail before (zeroed funnel / "No revenue recorded yet" with no alert) and pass after; all existing `flowHealth.goal.test.tsx` cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused Vitest on `flowHealth.goal.test.tsx` and `pnpm build` pass on the branch merged with current main; required CI green on the exact head (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `7d820d3d9`: `client/src/pages/goal/admin-ops/adminOpsApi.ts:134-181`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:115-131,212-259`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:13-18`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:474-509,548-556`.
- Temporary probe 28 Dec 2026 on main `7d820d3d9`: `loadFlowHealth` returns the zeroed funnel for malformed `health` and the empty summary for malformed `revenue`; rendered `GoalAdminFlowHealth` shows six `0` cells / "No revenue recorded yet" with no `role="alert"`.
- Decisions: D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515; D-820, D-1154, D-1406 (existing `EMPTY_FLOW_HEALTH` changes).
- Checked 28 Dec 2026: `docs/plans/rows/` and every open pull request's changed files.

## Status

- ADMIN-flow-health-malformed-zero: done — f744af3c9 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · dcd4 — 2026-12-28 — branch agent/queue/admin-flow-health-malformed-zero — `loadFlowHealth` now throws `FLOW_HEALTH_FALLBACK` / `REVENUE_FALLBACK` on any `flowHealthSchema` / `revenueSummarySchema` parse failure (activationFunnel-only throw and `EMPTY_FLOW_HEALTH` / `EMPTY_REVENUE` removed; baseline-null path and optional fields kept); owns widened to `unmatchedCompanyDomains.test.tsx` (its `mount()` helper relied on the old fallback: a 200 malformed health payload now renders the error; the helper answers a valid 200 health payload, 403 case unchanged); red-first `flowHealth.goal.test.tsx`: 2 new tests failed before (zero funnel / "No revenue recorded yet") and pass after; `flowHealth.goal.test.tsx` + `unmatchedCompanyDomains.test.tsx` 2 files / 75 tests pass on head merged with main `c2a6df41f`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI and live readback pending (unverified).
