# ADMIN-schema-results-overflow — proof

Row: `ADMIN-schema-results-overflow` (Tier 3, P2; packet [QUALITY-ten.md](../../../../plans/QUALITY-ten.md#admin-schema-results-overflow-tier-3-p2)).

## Defect

On the local signed-in administrator capture (`QUALITY-admin-10-evidence`, [`../PROOF.md`](../PROOF.md#adminschema)), `/admin/schema` at 390 had `scrollWidth 749` against 390 (**359 px horizontal overflow**) and a **156,401 px tall** document (1280: 156,213 px). The schema API returns 1,874 per-statement results and `client/src/pages/goal/admin-ops/GoalAdminSchema.tsx` rendered every one inside `ul.mt-4.grid.gap-2`; the grid's auto track expanded to the min-content of the long unbroken allowlisted keys (~732 px, each `li` 716 px in a 324 px panel).

## Change

`client/src/pages/goal/admin-ops/GoalAdminSchema.tsx`:

- The result grid, its `<li>` rows and the statement paragraph carry `min-w-0`; the monospace statement span uses `[overflow-wrap:anywhere]`, so the auto grid track can shrink to the panel width and long check keys wrap instead of widening the phone layout.
- A summary line counts what ran: `1,907 statements checked · 1,907 ran · 0 failed` (comma-grouped).
- Failing statements are always listed first under "Failed statements", each with its `Failed` dot+text and error.
- Passed statements render directly when there are 10 or fewer; a longer list collapses behind a named `Show N passed statements` toggle (`aria-expanded`) and pages 100 at a time with `Show more passed statements (N remaining)`, so every result stays reachable without rendering all 1,907 at once.

`client/src/pages/goal/admin-ops/schema.goal.test.tsx`: two red-first tests —
`constrains the result list and wraps long statements so they cannot widen the phone layout` (list/li `min-w-0`, statement `[overflow-wrap:anywhere]`) and
`puts the summary and failures first and keeps every passed statement reachable without rendering all at once` (summary counts, failure first, 250 passed collapsed, 100 → 200 → 250 pages, last statement reachable).
No server, SQL, allowlist, API, money, login or legal change.

## Evidence

- **Red first:** before the change, the two new tests failed (missing `schema-results-summary` / `schema-results-failed`, 13 total: 2 failed, 11 passed). After: 13/13 pass; related `adminSchema.test.tsx`, `schema.goal.test.tsx`, `adminOpsSwitch.goal.test.tsx` 26/26 pass; `pnpm check` green.
- **Local composed capture** (built branch app on isolated `skipwait_adminqa`, seeded admin `qa.admin@example.com`, real `/api/admin/schema/reconcile` snapshot with 1,907 results and `reconciled: true`; script [`capture.mjs`](./capture.mjs), facts [`results.json`](./results.json)):
  - **390×844:** `overflow 0` (was 359), `bodyHeight 947` (was 156,401), axe WCAG 2.2 AA **0 violations**, 0 page errors, summary `1,907 statements checked · 1,907 ran · 0 failed`, toggle `Show 1,907 passed statements` collapsed. After expanding: 100 statements rendered, `overflow 0`, `Show more passed statements (1,807 remaining)`, `Hide passed statements`.
  - **1280×900:** `overflow 0`, `bodyHeight 900` (was 156,213), axe **0**, 0 page errors, same summary and toggle. After expanding: 100 statements rendered, `overflow 0`, same remaining count.
- **Captures:** [390 collapsed](./admin-schema-390.png) · [390 expanded](./admin-schema-390-expanded.png) · [1280 collapsed](./admin-schema-1280.png) · [1280 expanded](./admin-schema-1280-expanded.png).
- **Reproduce:** prepare `skipwait_adminqa` with `E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait_adminqa node scripts/e2e-server.mjs prepare`, start it on `E2E_PORT=3106` (see `capture.mjs` header), then `pnpm build && node design/goal-ui/captures/quality-admin/schema-overflow-20261218/capture.mjs`.

Local build proof on the branch head; required CI and the live exact-release check follow.
