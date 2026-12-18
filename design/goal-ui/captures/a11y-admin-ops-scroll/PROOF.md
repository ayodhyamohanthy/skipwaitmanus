# A11Y-admin-ops-scroll-region — proof

Row: `A11Y-admin-ops-scroll-region` (Tier 3, P2; packet [QUALITY-ten.md](../../../../docs/plans/QUALITY-ten.md#a11y-admin-ops-scroll-region-tier-3-p2)).

## Defect

The 18 Dec 2026 local signed-in administrator capture ([`quality-admin/PROOF.md`](../quality-admin/PROOF.md)) answered `/admin/flow-health` 200 at 390 but axe WCAG 2.2 AA reported one serious violation: `scrollable-region-focusable` on the `.overflow-x-auto` wrapper (`data-testid="ops-table-scroll"`, `client/src/pages/goal/admin-ops/goalOpsParts.tsx`) around the 520 px "Verified coverage by company" table. The wrapper had `tabIndex -1`, no role and no accessible name, and the table had no focusable child. At 1280 the table fits and axe was 0. `ActivityTable.tsx` and `PersonRequestHistory.tsx` had the same bare `.overflow-x-auto` wrapper.

## Change

- `client/src/pages/goal/admin-ops/goalOpsParts.tsx`: `OpsTable` accepts an optional `label` (default `Table: <columns>`) and renders the scroll wrapper as `role="region" aria-label={name} tabIndex={0}` with the goal focus ring (`focus-visible:shadow-g-focus focus-visible:outline-none`); the table gets a matching `aria-label` (not new visible text, so headings and existing text queries stay unique).
- `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx` and `GoalFlowBaselinePanel.tsx`: the five callers pass table names tied to their panels ("Credit-pack payments by provider", "Company coverage gaps", "Baseline by UTC week", "Verified coverage by company", "Waiting demand by company"). These two caller files sat outside the declared `owns`; D-370 full edit rights apply and the change is one prop per table.
- `client/src/pages/goal/admin-ops/ActivityTable.tsx`: wrapper is a named focusable region (`Operational activity table`, default label prop), table `aria-label` `Operational activity`.
- `client/src/pages/goal/admin-ops/PersonRequestHistory.tsx`: wrapper is a named focusable region (`Referral request history table`), table `aria-label` `Referral request history`.
- Audit of the other admin table scroll wrappers: `client/src/pages/goal/admin/GoalAdminSupport.tsx` had two bare wrappers (wallet ledger and last 90 days activity), also fixed as named focusable regions with table labels (`Wallet and referral ledger table`, `Recent activity table`). The same capture exposed a 474 px horizontal document overflow at 390 from the failure meta line using `.g-num` (`white-space: nowrap`); it now wraps (`span.g-num` date, `font-g-mono [overflow-wrap:anywhere]` action, plain outcome). `GoalEmails.tsx`'s template nav scroller already contains focusable tab buttons and `JobsCoverageTables.tsx` has no scroll wrapper; both were checked and left unchanged.

## Evidence

- **Red first:** the added component tests failed before the fix (`Unable to find an accessible element with the role "region" and name ...`) across `flowHealth.goal.test.tsx`, `activity.goal.test.tsx` and `adminSupport.goal.test.tsx`: 3 failed / 44 passed. With the fix: **47 passed** in those three files (`pnpm vitest run ... --maxWorkers=1`).
- **Local axe + keyboard pass** (built app, `dist/public`, headless Chromium, `@axe-core/playwright` with the `scripts/liveQaA11y.mjs` `WCAG_TAGS`, [`capture.mjs`](./capture.mjs), [`evidence.json`](./evidence.json), branch head `b285d2eb8`):
  - `/admin/flow-health` — axe **0** violations at 390 and 1280, document overflow 0; all five table regions are `role="region"`, named, `tabindex="0"`, with the `focus-visible:shadow-g-focus` class and matching table `aria-label`s. At 390 they are reached at Tab stops 9–13 and ArrowRight scrolls them 196–239 px (Baseline table 682/324 px, coverage tables 520/324 px).
  - `/admin/activity?person=41` — axe **0** at 390 and 1280, overflow 0; `Operational activity table` (799/356 px, Tab stop 21, ArrowRight 240 px) and `Referral request history table` (640/356 px, Tab stop 23, ArrowRight 240 px) are reachable, named and focused with ring `0 0 0 2px #fff, 0 0 0 4px #0a0a0a`.
  - `/admin/users/7/support` — axe **0** at 390 and 1280, overflow 0 (was 474 px at 390 from the nowrap failure meta line); `Wallet and referral ledger table` (520/356 px, Tab stop 10, ArrowRight 164 px) and `Recent activity table` (606/356 px, Tab stop 12, ArrowRight 240 px) are reachable and named.
- **Captures (synthetic fixtures, no real admin session or data):** [flow-health 390](./flow-health-390.png) · [flow-health 390 focused](./flow-health-390-focus.png) · [flow-health 1280](./flow-health-1280.png) · [activity 390](./activity-390.png) · [activity 390 focused](./activity-390-focus.png) · [activity 1280](./activity-1280.png) · [user-support 390](./user-support-390.png) · [user-support 390 focused](./user-support-390-focus.png) · [user-support 1280](./user-support-1280.png).
- **Reproduce:** `pnpm build && node design/goal-ui/captures/a11y-admin-ops-scroll/capture.mjs`.

This is local build proof on the branch head; required CI, landing, the live axe re-scan and exact-release verification follow.
