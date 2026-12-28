# ADMIN-funnel-searches-run-limit-copy: the "Searches run" limit line must match the merged two-route counter

**Registration only · 28 Dec 2026 · `todo` · Tier 3 · ROADMAP.** [Decision](../decisions/D-1561.md) · `agent/queue/admin-funnel-searches-run-limit-copy` · depends on `ADMIN-funnel-drawer-counters`.

| Field | Value |
|---|---|
| Task / tier | `ADMIN-funnel-searches-run-limit-copy` / Tier 3 |
| Lane / branch | `admin-funnel-searches-run-limit-copy` / `agent/queue/admin-funnel-searches-run-limit-copy` |
| Depends on | `ADMIN-funnel-drawer-counters` (open PR #6161) |
| Checked | origin/main `381cc2796`; PR #6161 head `03ee91c6a`; D-1393 / PR #6253 `cf40bbb5c` |

## Why

The drawer-counter panel added by open PR #6161 (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:69` on its head) tells the founder:

> Searches run counts admitted /api/jobs/results calls before the store read. Ask drawer opened and drafts saved from search are browser-reported after the drawer opens and after a draft save succeeds, so a missed report is not counted. Counts only — no person or query text.

That rule changed when PR #6253 (D-1393) merged on `main` (`cf40bbb5c`):

- `server/searchRoutes.ts` counts one `search_executed` per admitted, non-crawler `GET /api/search` — the landing bar / `/explore` one-box route, which the old line never named.
- `server/jobExplorerRoutes.ts` (`startsJobSearch`) counts `/api/jobs/results` only when `offset` is 0, `explore !== "1"`, and `q` is non-empty or a filter is set — continuation pages (`offset` 50, 100), the bare `/jobs` browse and the Explore paged read (`explore=1`) no longer count, so "admitted calls before the store read" is false for them.

The owner reads "Searches run" as the first app-reported activation step (D-054, D-1365); this sentence is the only place that says what it counts, so it must match the counting (D-153). D-1393 ruled the admin panel and its copy out of scope for the counting row; the owner row `ADMIN-funnel-drawer-counters` (1628, `todo`, PR #6161) still carries the old rule. No other row or open PR names this sentence (`ADMIN-funnel-conversion-coverage-copy` D-1551 and `ADMIN-funnel-drafted-conversion-cohort` D-1530 cover other funnel copy).

## What to do (`owns`)

- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — change only the "Searches run" limit sentence in the drawer-counter section to:
  "Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted)."
  Keep the rest of the paragraph ("Ask drawer opened and drafts saved from search are browser-reported… Counts only — no person or query text.") and the muted style unchanged.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — pin the rendered limit line: it says each search counts once across `/api/search` and first-page `/api/jobs/results`, names the non-counted continuation pages/bare browse, and keeps "Counts only — no person or query text."; existing flow-health cases stay green.
- Build only after `ADMIN-funnel-drawer-counters` lands: merge current main first and keep both changes (PR #6161 and the other funnel-copy rows touch the same panel).
- **`docs/plans/ADMIN-funnel-searches-run-limit-copy.md`** and **`docs/plans/rows/1722-ADMIN-funnel-searches-run-limit-copy.json`** — Status line and row state only.

No change to the counts, `shared/activationFunnel.ts`, `server/searchRoutes.ts`, `server/jobExplorerRoutes.ts`, `server/funnelCounter.ts`, any other copy, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. If PR #6161 itself updates this sentence to the truthful one before landing, close this row as already done.

## 10/10 precheck (D-437)

- Truth: the limit line describes exactly what the server counts after D-1393 — one `search_executed` per admitted `/api/search` search and per first-page `/api/jobs/results` search with words or a filter; continuation pages and the bare `/jobs` browse are named as not counted.
- Any reader: the founder sees one truthful sentence where "Searches run" is shown; no other screen or label changes.
- Privacy: unchanged ("Counts only — no person or query text.").
- Failure/empty states: unchanged; this is a copy-only change.

## Acceptance

- The limit sentence in `GoalAdminFlowHealth.tsx` states the two-route first-page rule; `flowHealth.goal.test.tsx` pins it; existing flow-health tests stay green.
- `pnpm check`, focused `pnpm vitest run client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and required CI on the exact head pass (D-082); docs-only/copy-only otherwise.

## Status

- ADMIN-funnel-searches-run-limit-copy: todo — registered by CEO review (D-085, D-515 stand-in), 28 Dec 2026, origin/main `381cc2796`; waits for `ADMIN-funnel-drawer-counters`.
- ADMIN-funnel-searches-run-limit-copy: done — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — branch agent/queue/admin-funnel-searches-run-limit-copy: `GoalAdminFlowHealth.tsx` drawer-counter limit sentence now reads "Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted)." with the rest of the paragraph unchanged; red-first assertion in `flowHealth.goal.test.tsx` failed on the old sentence then 61/61; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI and live readback pending.
