# ADMIN-bonuses-next-step — proof

Row: `ADMIN-bonuses-next-step` (Tier 3, P2; packet [QUALITY-ten.md](../../../../plans/QUALITY-ten.md#admin-bonuses-next-step-tier-3-p2)).

## Defect

`QUALITY-admin-10-evidence` (18 Dec 2026) found `/admin/bonuses` had the goal line, `AdminGoalFrame`, 42 company rows with Edit controls, axe 0, overflow 0 and 8 passing page tests, but `primaryCount 0` and `nextStepCount 0`: no `GoalNextStep` block and no `[data-g-primary]` black commit (D-150).

## Change

- `client/src/pages/goal/admin/GoalAdminBonuses.tsx`: adds one `GoalNextStep` block with one black commit, `Edit <first company> figure` (`GoalButton variant="primary"`), that opens the first listed company's Edit form and focuses its Amount field. Signed-out gets the goal heading + a sign-in next step; denied keeps the honest denial under the goal heading; loading, list-error (`Reload the company list`) and empty-list (`Open the review queue` → `/admin-review`) each keep one truthful next step. Bonus source/withdraw/report behavior, the "skipwait.me never pays referrers" copy and every existing state are preserved.
- `client/src/pages/goal/admin/adminBonuses.goal.test.tsx`: red-first goal test using `assertGoalPage` (signed-out, 403, loaded, empty, list error). On unchanged source 4 failed / 1 passed; with the fix 5/5 pass.
- `client/src/pages/goal/admin/adminSwitch.goal.test.tsx`: adds `/admin/bonuses` to the goal-route retirement check (3/3 pass).
- Existing `client/src/pages/adminBonuses.test.tsx` stays green (8/8).

## Evidence

- **Focused tests:** 16/16 pass (`adminBonuses.goal.test.tsx` 5, `adminSwitch.goal.test.tsx` 3, `adminBonuses.test.tsx` 8); `pnpm check` passes.
- **Signed-in local captures** (built app, isolated e2e database, seeded local administrator, `capture.mjs`, [`evidence.json`](./evidence.json)):
  - 390 and 1280: HTTP 200, title `Admin bonuses · skipwait.me`, h1 `Keep every published referral bonus sourced and current.`, `nextStepCount 1`, `primaryCount 1`, primary `Edit skipwait.me figure` inside "Your next step", "skipwait.me never pays referrers" present, overflow 0, axe WCAG 2.2 AA 0 violations, 0 page errors.
  - Keyboard: Tab reaches the black commit at stop 7 (both widths) with the goal focus ring; Enter opens the first company's Edit form and focuses the Amount input; no bonus write request is sent.
- **Captures:** [1280](./bonuses-1280.png) · [390](./bonuses-390.png) · [1280 edit open](./bonuses-1280-edit.png) · [390 edit open](./bonuses-390-edit.png).
- **Reproduce:** build, prepare/start the local e2e server on a dedicated port, then `QUALITY_ADMIN_BASE=http://localhost:3117 node design/goal-ui/captures/quality-admin/admin-bonuses-next-step/capture.mjs`.

No price, money, bonus-rule, login, privacy or legal-text change. Production admin Live QA stays under `QA-admin-demo-access`.
