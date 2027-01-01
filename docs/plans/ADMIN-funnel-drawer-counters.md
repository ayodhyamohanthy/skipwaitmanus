# ADMIN-funnel-drawer-counters: the three FUNNEL-drawer-open counter steps are written to `funnelDaily` and never read by the activation funnel or shown to the admin

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1365.md) · `agent/queue/admin-funnel-drawer-counters` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` to see where people drop between signing in, searching, opening the ask drawer and sending a request. PR #5989 added three self-reported counter steps (`search_executed`, `ask_drawer_opened`, `ask_drafted_from_search`) and wired the jobs-results route, the drawer open and the draft save to write `funnelDaily`, saying the funnel can "finally see the person who signs up, opens the drawer and leaves". But `buildActivationFunnel` keeps only `VISIT_COUNTER_STEPS`, so all three counts are dropped on read: the panel shows previews, sign-in, drafted, request sent, seen, accepted and referred, and none of the searches, drawer opens or saved drafts the server is counting. Three live writers feed a table whose rows nobody can read.

## Evidence (27 Dec 2026; main `a620b21f6`)

- **The writer set.** `shared/activationFunnel.ts:16-30`: `FUNNEL_COUNTER_STEPS` = `landing_link_valid`, `ask_link_valid`, `search_executed`, `ask_drawer_opened`, `ask_drafted_from_search`; `VISIT_COUNTER_STEPS` = the two preview labels.
- **Writers are live.** `server/jobExplorerRoutes.ts:35` (`incrementFunnelStep("search_executed", …)`) and `:70-71` count each admitted, non-crawler search on `/api/jobs/results`; `JOBS_RESULTS_V2 = true` (`shared/jobsResults.ts:18`). `client/src/pages/explore/AskDrawer.tsx:153` reports `ask_drawer_opened` when the drawer opens; `client/src/pages/explore/useAskComposer.tsx:1119` reports `ask_drafted_from_search` after `saveDraft()` succeeds. Client reports go through `POST /api/funnel/step` (`client/src/lib/funnelStep.ts:12-28`; `server/funnelStepRoutes.ts:33,105-120`; mounted `server/_core/index.ts:664`) into `incrementFunnelStep` (`server/funnelCounter.ts:35-55`).
- **The read loads all rows.** `readFunnelDailyRows` (`server/db.ts:4879-4893`) selects every `funnelDaily` row in the 30-day window with no step filter; `getReferralFlowHealth` passes them as `visitCounts: funnelVisitRows` (`server/db.ts:4937,4959`).
- **The funnel drops non-visit labels.** `shared/activationFunnel.ts:296-326`: `stepSet = new Set(VISIT_COUNTER_STEPS)` (`:304`) and `if (!stepSet.has(row.step) …) continue;` (`:308`). `drawerCounts` does not exist; `ACTIVATION_FUNNEL_STEPS` (`:36-44`) has only the seven fixed steps; `ask_drafted` counts `ask_draft.saved` activity rows (`:328-341`), not `ask_drafted_from_search`.
- **The panel shows only visits and the seven steps.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:116-159`; preview breakdown `:139-155`; no count for searches, drawer opens or saved drafts.
- **Probe** (27 Dec 2026, main `a620b21f6`, `buildActivationFunnel` with `visitCounts` rows 3 `landing_link_valid`, 9 `search_executed`, 5 `ask_drawer_opened`, 2 `ask_drafted_from_search`): `{"visitTotal":3,"steps":[["visit",true,3],["sign_in",true,0],["ask_drafted",true,0],["request_sent",true,0],["seen_by_referrer",true,0],["accepted",true,0],["referred",true,0]]}` — the 9/5/2 rows appear nowhere.
- **Not covered.** Board rows and 107 open pull requests checked 27 Dec 2026 name none of the three counts; `ANALYTICS-funnel-visit` (D-937) and `ADMIN-funnel-ask-drafted` (D-1325) are done; no decision or packet outside code comments and the closed-list test mentions the three labels.

## What to build (`owns`)

- **`shared/activationFunnel.ts`**
  - Export the three self-reported labels as a closed list (`DRAWER_COUNTER_STEPS` or similar) next to `VISIT_COUNTER_STEPS`; keep `FUNNEL_COUNTER_STEPS` and `VISIT_COUNTER_STEPS` unchanged.
  - Add an additive, optional `drawerCounts` to `activationFunnelSchema`: `null` when the `funnelDaily` read is absent/failed (not measured, never zero); otherwise `{ measured: true, steps: [{ key, count, bySource, byDevice }] }` for the three labels, computed from the same `visitRows` with the same closed source/device validation and UTC-day window used for `visitCounts`.
  - Keep `visitCounts` (previews only), `ask_drafted` (from `ask_draft.saved`, D-1325), the seven `steps`, their order and every `conversionPct` unchanged.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`**
  - Inside the Activation funnel panel, show the three counts with plain labels (searches run, ask drawer opened, drafts saved from search) and the honest limits: searches are counted on admitted `/api/jobs/results` calls before the store read; the drawer steps are browser-reported after the drawer opens and after a draft save succeeds, so a missed report is not counted; counts only, no person or query text.
  - When `drawerCounts` is absent/null (older payload or failed read) render "Not measured", never zero; keep the seven funnel rows and the preview source/device tables unchanged.
- **`shared/activationFunnel.test.ts`** (red first) — rows for all five labels: visit total 3 and preview `bySource`/`byDevice` unchanged; `drawerCounts` 9/5/2 with their source/device breakdown; a null `visitCounts` input leaves `drawerCounts` null; invalid labels and out-of-window rows ignored; `ask_drafted` still comes from `draftSaves` only.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** (red first) — renders the three counts and limits sentence; absent/null `drawerCounts` renders "Not measured"; the existing seven-step table and preview tables stay unchanged.
- **`docs/plans/ADMIN-funnel-drawer-counters.md`** and **`docs/plans/rows/1628-ADMIN-funnel-drawer-counters.json`** — row state only.

**Not in scope:** no change to the writers (`server/funnelStepRoutes.ts`, `server/jobExplorerRoutes.ts`, `client/src/lib/funnelStep.ts`, `AskDrawer.tsx`, `useAskComposer.tsx`), `server/funnelCounter.ts`, `funnelDaily`, `readFunnelDailyRows`, `server/db.ts`, the closed step list, any copy of the seven existing steps, or any server API shape beyond the additive field, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** every number shown is a count the server already stores for a closed label; the panel says what each source counts and what it can miss; "Not measured" when the read failed, never zero.
- **Any admin reader, desktop and phone:** the block sits in the existing Activation funnel panel, reads in document order after the funnel table, and uses the panel's existing table/label components at 1280, 390 and 320.
- **Empty, error, offline:** no rows in the window shows zeros only when the read returned an empty list; a null read shows "Not measured"; the panel keeps its existing load/error/retry behaviour.
- **Privacy:** closed labels and whole counts only; no person, query text, email or user agent enters the contract.

## Acceptance

- Red-first `shared/activationFunnel.test.ts` and `flowHealth.goal.test.tsx` fail before the change (no `drawerCounts`; no counts rendered) and pass after; existing `shared/activationFunnel.test.ts`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and the frozen step-list test stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm vitest run shared/activationFunnel.test.ts client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 1280/390/320 on the admin flow-health page after deploy, or state plainly it is unverified live; a real-device pass through the BrowserStack lane names its session id (AGENTS.md).
- No writer, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `a620b21f6`: `shared/activationFunnel.ts:16-44,93,165,296-341,366`; `server/db.ts:4879-4893,4937,4959`; `server/funnelStepRoutes.ts:33,105-120`; `server/funnelCounter.ts:35-55`; `server/jobExplorerRoutes.ts:20,35,70-71`; `shared/jobsResults.ts:18`; `client/src/lib/funnelStep.ts:9-28`; `client/src/pages/explore/AskDrawer.tsx:153`; `client/src/pages/explore/useAskComposer.tsx:1119`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:116-159`; `server/_core/index.ts:664`.
- Tests: `shared/activationFunnel.test.ts` (closed counter step set), `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` (visit counts block).
- Packets and rows: `ANALYTICS-funnel-visit` (D-937), `ADMIN-funnel-ask-drafted` (D-1325), `D-054-activation-funnel`; D-054, D-937, D-1325, D-153, D-437, D-434, D-200, D-085, D-515.
- Pull request #5989 (`feat(funnel): count the drawer opening and the draft being saved`).

## Status

- ADMIN-funnel-drawer-counters: in progress — DeepSeek V4.1 Flash · aa44 — 2026-12-27 — branch agent/queue/admin-funnel-drawer-counters
- ADMIN-funnel-drawer-counters: done — 0fb062011 — DeepSeek V4.1 Flash · aa44 — 2026-12-28 — closed `DRAWER_COUNTER_STEPS` and additive `drawerCounts` (`measured: true`, per-step `count`/`bySource`/`byDevice`, same closed validation and UTC-day window as `visitCounts`; null on absent/failed read) in `shared/activationFunnel.ts`; `GoalAdminFlowHealth` renders Searches run, Ask drawer opened, Drafts saved from search with their honest limits and Not measured when absent/null; red-first 7 shared + 2 component tests failed before, 61/61 activationFunnel + 56/56 flowHealth.goal after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; live readback pending release.
