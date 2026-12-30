# ADMIN-waiting-coverage-copy: the Waiting-for-coverage card says only companies without an available employee, but the count also includes held asks

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2100.md) · `agent/queue/admin-waiting-coverage-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** The admin opens `/admin/flow-health` to see where referral requests are stuck and reads the **Waiting for coverage** card: **17**, with "Pending requests at companies with no available verified employee yet." and the pill "17 waiting for coverage". The number also includes held requests — asks whose company already has an available verified employee but which wait because the seeker had no credit at first visibility (D-047). The sentence sends the admin toward a company that already has supply instead of the seeker's missing credit.

## Evidence (28 Dec 2026, origin/main `4a4c635c7`; code read and a tsx probe on `buildFlowHealthFunnel`)

- **The card and its sentence.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:125` renders `<OpsMetric label="Waiting for coverage" value={String(health.funnel.waitingForCoverage)} detail="Pending requests at companies with no available verified employee yet." />`; the pill at `:127-131` says `${health.funnel.waitingForCoverage} waiting for coverage` (or "No request waiting for coverage").
- **The count includes both waiting and held asks.** `server/flowHealthFunnel.ts:90` returns `realRequests.filter(request => request.status === "pending" && request.waitingForCoverage === true).length`; `server/db.ts:4906` selects `waitingForCoverage` and no coverage-state field, and `:4956` passes the rows to `buildFlowHealthFunnel`.
- **Held means an available employee existed.** `server/coverageDelivery.ts:10-18` defines the three coverage states: waiting (`waitingForCoverage=true, coverageHeldAt=null`, no referrer), held (`waitingForCoverage=true, coverageHeldAt set` — "an available referrer exists but the seeker had no credit at that moment", D-047), visible (`waitingForCoverage=false`). `server/db.ts:4652` sets `coverageHeldAt` on the `InsufficientCreditsError` branch after the hand-off found an available referrer; `:4664` clears `waitingForCoverage` only on the visible flip. `server/coverageDeliverySweep.ts:34` lists waiting asks (`waitingForCoverage=true`, `coverageHeldAt IS NULL`, no referrer) and `:50` lists held asks (`waitingForCoverage=true`, `coverageHeldAt IS NOT NULL`).
- **Probe.** A tsx run of the real `buildFlowHealthFunnel` on 28 Dec 2026 with three pending asks — one waiting (flag true, no available referrer), one held (flag true, `coverageHeldAt` set), one visible (flag false) — returns `{ requestsCreated: 3, requestsClaimed: 0, decisionsRecorded: 0, waitingForCoverage: 2 }`; the builder input has no `coverageHeldAt`, so the panel's sentence describes only the waiting half and is false for the held ask, whose company has an available verified employee.
- **Not covered** (28 Dec 2026, origin/main `4a4c635c7`; `docs/plans/rows/` and the files of the open pull requests checked): `ADMIN-waiting-coverage-flag` (D-733, done) changed the count from every pending unclaimed ask to the `waitingForCoverage` flag and introduced the detail sentence without separating held; `ADMIN-flow-health-funnel` (D-637) fixed claimed/decisions; no row, packet, decision or open PR names the held state in this card's copy.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- In `GoalAdminFlowHealth.tsx:125`, replace only the detail sentence with one that states what the count covers, for example "Pending requests not yet visible to a referrer: waiting for a company with an available verified employee, or held because the seeker had no credit when one was found." Keep the label "Waiting for coverage", the value `health.funnel.waitingForCoverage`, the status pill (`N waiting for coverage` / `No request waiting for coverage`), the other three cards and every other panel unchanged.
- Red-first test in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (`:157` currently pins the old sentence): assert the new detail sentence is rendered, the old "no available verified employee yet" sentence is gone, and keep the existing funnel numbers and pill pins (`17 waiting for coverage`, `No request waiting for coverage`) green.
- **Not in scope:** no change to the server, API shape, count, label, pill, other card copy, data, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the detail names both states the number counts (waiting for an available employee; held for the seeker's missing credit, D-047), and no other card or pill changes meaning.
- **Any admin, any device:** the sentence is short, wraps in the existing 4-column card on phone and desktop, and adds no link or control; the flow-health page is unchanged at 390, 320 and 1280.
- **Accessibility:** no new control, icon or announcement; the existing metric text stays in the same card.
- **Empty, error, offline:** untouched; the flow-health error/loading states and the "No request waiting for coverage" pill stay as they are.

## Acceptance

- Red-first pin in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`: fails before (it still shows the old "no available verified employee yet" sentence) and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `4a4c635c7`: `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:121-131`, `server/flowHealthFunnel.ts:65-92`, `server/db.ts:4638-4668,4906,4956`, `server/coverageDelivery.ts:10-18`, `server/coverageDeliverySweep.ts:34-60`.
- Probe: tsx run of `buildFlowHealthFunnel` with one waiting, one held and one visible pending ask, 28 Dec 2026.
- Related rows: D-733 (`ADMIN-waiting-coverage-flag`), D-637 (`ADMIN-flow-health-funnel`), D-047, D-018, D-054, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-waiting-coverage-copy: done — DeepSeek V4.1 Flash 1214 · d37a — 2026-12-28 — branch agent/queue/admin-waiting-coverage-copy: the Waiting for coverage detail now reads "Pending requests not yet visible to a referrer: waiting for a company with an available verified employee, or held because the seeker had no credit when one was found." (label, value, pill and other cards unchanged). Red-first `flowHealth.goal.test.tsx`: 2 failed before (old sentence still rendered, new sentence absent), 62/62 after. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with origin/main `c148e414e`; full vitest 34,641 passed / 71 skipped with 15 failures in 14 unrelated files (5 scripts env failures: /var vs /private/var, git hook templates; 9 parallel-load flakes that pass alone 295/295). Required CI on the exact head pending.
