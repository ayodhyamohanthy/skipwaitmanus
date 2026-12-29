# ADMIN-flow-health-signup-recheck: every Re-check duplicates the Signup attribution panel and never refreshes it

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4000.md) · `agent/queue/admin-flow-health-signup-recheck` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner opens `/admin/flow-health` (the D-018/D-054/D-065 money and funnel panel) and presses "Re-check the flow" to make the picture current. Each click instead adds another copy of the "Signup attribution" panel — one showing 5 signups, the next 9, the next 13 — with the same heading and accessible name, and the panel's own read is never refreshed by the re-check the page promises refreshes the aggregates.

## Evidence (28 Dec 2026, origin/main `775750d41`; code read and a jsdom probe)

- **The duplicate key.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:202` renders `<GoalSignupAttributionPanel key={userId} className="mt-5" />` and `:204` renders `<UnmatchedCompanyDomains key={userId} />`: two sibling children of the same JSX children array share the key `userId`. React warns "Encountered two children with the same key, `admin-a`. Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version."
- **The two panels.** `GoalSignupAttributionPanel` (`client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx:20-32`) mounts `useQuery({ queryKey: ["admin-signup-attribution", userId, range.from, range.to], enabled: Boolean(isSignedIn && userId), retry: false, queryFn: ... })` behind `<div role="region" aria-label="Signup attribution">` and renders the `Signups` total and the experiment/channel splits (D-1245, the D-054 analytics read). `UnmatchedCompanyDomains` (`client/src/pages/goal/admin-ops/UnmatchedCompanyDomains.tsx:17-28`) mounts `useQuery({ queryKey: [...adminKeys.companies, "unmatched-domains", userId], enabled: isSignedIn && online, gcTime: 0, retry: false, refetchOnWindowFocus: false, queryFn: ... })` behind `<div role="region" aria-label="Unmatched work domains">`, with its own `Reload domains` button (`:112`).
- **What `recheck` does.** `GoalAdminFlowHealth.tsx:99-103`:
  ```
  const recheck = () => {
    void report.refetch();
    if (reach.enabled && reach.online) void reach.query.refetch();
    if (COMPANY_RESPONSE_TIME_ENABLED) void responseTime.refetch();
  };
  ```
  It never refreshes the Signup attribution or Unmatched work domains reads. `:109` says "Nothing here changes a request or a payment. Re-check pulls the same aggregates again, so the picture is current before you act on it." The Signup attribution panel offers `Reload signup attribution` only in its error branch (`GoalSignupAttributionPanel.tsx:47-51`); a ready panel has no refresh control of its own.
- **Probe on the real page** (28 Dec 2026, origin/main `775750d41`, temporary vitest jsdom probe of the real `GoalAdminFlowHealth` with `isSignedIn: true`, `userId: "admin-a"` and `fetch` stubbed for `/api/admin/flow-health`, `/api/admin/revenue`, `/api/admin/signup-attribution`, `/api/admin/companies/unmatched-domains`; deleted after the run): at load 1 `role=region` named "Signup attribution" (Signups 5) and 1 "Unmatched work domains". Setting the next `/api/admin/signup-attribution` total to 9 and clicking "Re-check the flow" fetched flow-health and revenue twice and `/api/admin/signup-attribution` twice, and left **2** `Signup attribution` regions (Signups 5 and Signups 9); `Unmatched work domains` stayed 1. Setting the total to 13 and clicking again left **3** `Signup attribution` regions (5, 9, 13). The duplicate-key warning fired at mount and on the Re-check update. With `key={`signup-attribution-${userId}`}` and `key={`unmatched-domains-${userId}`}` temporarily applied, the same probe kept exactly 1 `Signup attribution` region after each Re-check and `/api/admin/signup-attribution` was called only once (mount only) — proving both parts: the duplicate key causes the duplication, and `recheck` does not refresh either panel.
- **Existing tests miss it.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:110-121` `stub()` answers only `/api/admin/flow-health` and `/api/admin/revenue` and returns `404 { error: "unexpected" }` for every other path (the error branch still renders the `Signup attribution` region, so it duplicates there too); `stubWithAnswers` (`:829-838`) delegates to `stub()`. The Re-check case "on: one Re-check refreshes the page's reports and the first-answer figures together" (`:872-884`) asserts only the flow-health, revenue and company-response-time call counts (`:880-883`); no test counts the `Signup attribution` regions or checks its read after Re-check.
- **Not covered** (28 Dec 2026, origin/main `775750d41`; `docs/plans/rows/` and the files of every open pull request checked): no row, packet, decision or open pull request names the duplicate `key={userId}` at `GoalAdminFlowHealth.tsx:202,204`, the duplicated Signup attribution panel, or the missing Signup attribution / Unmatched work domains refresh in `recheck` (`:99-103`). Same-page landings cover other defects: `ADMIN-funnel-conversion-coverage-copy` (D-1551), `ADMIN-funnel-searches-run-limit-copy`, `ADMIN-funnel-drawer-counters` (D-1365), `ADMIN-waiting-coverage-copy` (D-2100), `ADMIN-decision-wording` (D-1409), `ADMIN-baseline-paid-plans-copy` (D-1511/D-1595); open rows `ADMIN-baseline-plan-mix-labels` (D-2301) and `ADMIN-flow-health-malformed-zero` (D-2210) own other parts of the page.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- In `GoalAdminFlowHealth.tsx:202,204`, replace the shared `key={userId}` with two distinct keys — `key={`signup-attribution-${userId}`}` on `GoalSignupAttributionPanel` and `key={`unmatched-domains-${userId}`}` on `UnmatchedCompanyDomains` — so React keeps each panel's identity on every re-render and never duplicates the Signup attribution subtree.
- In `recheck` (`:99-103`), also refresh the Signup attribution and Unmatched work domains reads, for example with `useQueryClient()` from `@tanstack/react-query` and:
  - `void queryClient.invalidateQueries({ queryKey: ["admin-signup-attribution"] });`
  - `void queryClient.invalidateQueries({ queryKey: [...adminKeys.companies, "unmatched-domains"] });` (import `adminKeys` from `@/components/admin/adminApi`).
  Keep the rest of `recheck` as it is (`report.refetch()`, Reach when enabled and online, company response time when enabled) and include the two extra reads' `isFetching` states in the button's `busy` value (`:110`) so "Re-checking…" stays truthful while they refetch. Keep every panel's loading, empty, error and quote/table states, and the panels' own `Reload signup attribution` / `Reload domains` buttons, unchanged.
- Red-first tests in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`:
  - extend `stub()` (`:110-121`) to answer `/api/admin/signup-attribution` with a valid split (e.g. `{ split: { from, to, total: 5, experiments: [...], channels: [...] } }`) and `/api/admin/companies/unmatched-domains` with `{ domains: [], secondaryDomainReferrers: 0 }`, keeping the existing `health`/`revenue` answers;
  - a test renders the page, waits for the `Signup attribution` region, asserts exactly one region there, clicks "Re-check the flow" with the stub now answering a different `total` (e.g. 9), waits for the panel to show 9, and asserts there is still exactly one `role=region` named "Signup attribution" (fails before: two regions, the first still showing 5); click Re-check once more with another total and assert still one region (fails before: three regions);
  - keep every existing flow-health case green (`pnpm vitest run client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`).
- **Not in scope:** no change to the server, API contract, `adminOpsApi.ts` query shapes, `GoalSignupAttributionPanel.tsx`, `UnmatchedCompanyDomains.tsx`, other pages, routes, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** one "Signup attribution" panel per page, always the latest split after "Re-check the flow"; the sentence "Re-check pulls the same aggregates again, so the picture is current before you act on it." becomes true for the whole page.
- **Any entry path and account:** `/admin/flow-health` at 390, 320 and 1280; repeated Re-check clicks keep one panel; a failed Signup attribution or Unmatched work domains read still shows its own error state and retry.
- **Accessibility:** one named `Signup attribution` region instead of duplicated regions with the same accessible name; the button's busy label stays accurate.
- **Privacy:** no new read, field or identifier; the existing aggregate reads are unchanged.

## Acceptance

- Red-first tests in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` fail before (2 and 3 `Signup attribution` regions after Re-check; stale total) and pass after; the other flow-health cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `775750d41`: `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:99-103,109-110,202,204`; `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx:20-32,47-51`; `client/src/pages/goal/admin-ops/UnmatchedCompanyDomains.tsx:17-28,112`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:110-121,829-838,872-884`; `client/src/pages/goal/admin-ops/adminOpsApi.ts`; `shared/signupAttribution.ts`.
- D-054, D-1245, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-flow-health-signup-recheck: in progress — ZCode · e94a — 2026-12-28 — branch agent/queue/admin-flow-health-signup-recheck
- ADMIN-flow-health-signup-recheck: done — 7f5876ef8 — ZCode · e94a — 2026-12-28 — distinct panel keys keep one Signup attribution region at load and after two Re-checks; recheck also invalidates the signup-attribution and unmatched-domains reads and their isFetching states feed the busy label; red-first flowHealth.goal.test.tsx failed 3 (2 regions, stale total, unmatched domains) and passes 68/68. Gate: pnpm check 0 · design-token audit OK · migration lint OK · deploy triggers OK · focused vitest 68/68 · pnpm build 0. No server/API/schema/switch/env/dependency/money/login/privacy/legal change.
