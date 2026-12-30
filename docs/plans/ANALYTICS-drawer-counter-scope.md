# ANALYTICS-drawer-counter-scope: the activation-funnel drawer counter labels say "from search" while the shared composer reports company-page and /ask draft saves too

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3200000.md) · `agent/queue/analytics-drawer-counter-scope` · no dependencies. Implementation needs a separate assignment.

**Human:** the founder reads `/admin/flow-health` to see where people drop between searching, opening the ask drawer and saving a draft (D-054, D-1365). The Activation funnel block is titled "Searches, drawer opens and drafts from search" and labels one step "Drafts saved from search", but the only writer of that step is the shared ask composer `useAskComposer.saveDraft()`, mounted by `/ask`, the company page door and the search drawer alike; the `ask_drawer_opened` step is reported by the shared `AskDrawer`, mounted by the company page door and the search drawer. A number the founder reads as search-path draft saves therefore includes company-page and `/ask` draft saves, and a drawer-open count tied to "search" includes company-page opens.

## Evidence (30 Dec 2026; origin/main `0a3c9053de`; live API/web `c3bae7e7ca`, builtAt `2026-12-30T18:13:33.056Z`; code read)

- **What the panel prints.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:36` `DRAWER_STEP_LABELS` = `{ search_executed: "Searches run", ask_drawer_opened: "Ask drawer opened", ask_drafted_from_search: "Drafts saved from search" }`. `:68-69` heading and table label "Searches, drawer opens and drafts from search". `:70` limit line: "Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted). Ask drawer opened and drafts saved from search are browser-reported after the drawer opens and after a draft save succeeds, so a missed report is not counted. Counts only — no person or query text." `:183` renders `<DrawerCounterSteps counts={health.activationFunnel.drawerCounts} />` inside the Activation funnel panel (`:139-186`).
- **The step keys and contract.** `shared/activationFunnel.ts:23` lists `ask_drawer_opened` and `ask_drafted_from_search` in `FUNNEL_COUNTER_STEPS`; `:36` `DRAWER_COUNTER_STEPS = ["search_executed", "ask_drawer_opened", "ask_drafted_from_search"]`; `:108-120` `activationFunnelDrawerStepSchema`. `server/funnelStepRoutes.ts:33` accepts only those two browser steps (`CLIENT_COUNTER_STEPS`), with a closed body (`:37-41`); `client/src/lib/funnelStep.ts:9,13-27` posts `{ step, source, device }` to `POST /api/funnel/step` where `source` is the landing referrer class and `device` the user agent class (`shared/journeyDimensions.ts`) — no stored field names the surface.
- **Draft saves are reported from every mount of the shared composer.** `client/src/pages/explore/useAskComposer.tsx:1146-1174` `saveDraft()` saves the draft and calls `reportFunnelStep("ask_drafted_from_search")` at `:1167`; `onSaveDraft` is exposed to every consumer at `:1324` (`isSignedIn && !discoveredCompany ? () => { void saveDraft(); } : null`). Mounted in production by `/ask` (`client/src/pages/Ask.tsx:83` `useAskComposer(directoryCompany, …)`, Save draft button `:218-221`), the company page door (`client/src/pages/explore/CompanyAskDrawer.tsx:26` `useAskComposer(company, { companyDoor: true })`, `onSaveDraft` passed at `:99`) and the `/explore` search drawer (`client/src/pages/explore/ExploreAskDrawer.tsx:30` `useAskComposer(company)`, `onSaveDraft` passed at `:98`). Both drawers render the Save draft control from `client/src/pages/explore/AskDrawer.tsx:243-247`. A signed-in seeker who saves a draft on `/ask` or on a company page is counted in the step labelled "Drafts saved from search".
- **Drawer opens are reported from both drawers.** `client/src/pages/explore/AskDrawer.tsx:153-158` reports `ask_drawer_opened` in a `useEffect` whenever `props.open` is true. `AskDrawer` is mounted by `CompanyAskDrawer.tsx:55` (company page door) and `ExploreAskDrawer.tsx:58` (search results), and by no other production file (grep of `client/src`).
- **Provenance.** `ADMIN-funnel-drawer-counters` (D-1365, commit `0fb062011`) added the three counts and labels; its packet put the writers out of scope. `ANALYTICS-search-executed-route` (D-1393) added the `/api/search` counter and the sentence about allowed searches; `FUNNEL-drawer-open` (PR #5989) wired `reportFunnelStep` into the then drawer-only composer.
- **Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:1045-1087` pins block name "Searches, drawer opens and drafts from search", row labels `Ask drawer opened` and `Drafts saved from search`, the limit sentence "browser-reported after the drawer opens and after a draft save succeeds", and the "Not measured" case. `shared/activationFunnel.test.ts:755` pins `DRAWER_COUNTER_STEPS`; `client/src/lib/funnelStep.test.ts:49-50` and `server/funnelStepRoutes.test.ts:24` pin the step key and route body. No surface restriction is pinned because none exists.
- **Not covered** (30 Dec 2026, origin/main `0a3c9053de`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): drawer-counter rows `ADMIN-funnel-drawer-counters`, `ADMIN-funnel-searches-run-limit-copy`, `ANALYTICS-search-executed-route` and `ANALYTICS-preview-visit-step` are all done and none names `useAskComposer.tsx`, the `AskDrawer` surfaces or the label scope; open pull requests checked add no claim on these files.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file. Display labels and limit copy only; no runtime, writer, key or count change.

- **`GoalAdminFlowHealth.tsx:36` `DRAWER_STEP_LABELS`** — `ask_drawer_opened: "Ask drawer opened (search or company page)"`; `ask_drafted_from_search: "Drafts saved (search, company page or /ask)"`. Keep `search_executed: "Searches run"` and every stored step key unchanged.
- **`GoalAdminFlowHealth.tsx:68-69`** — block heading and table label: "Searches, drawer opens and drafts saved".
- **`GoalAdminFlowHealth.tsx:70`** — keep the first sentence ("Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted).") byte-identical, and replace the rest with: "Ask drawer opened is browser-reported whenever the shared ask drawer opens on search results or a company page, and Drafts saved whenever the shared composer's Save draft succeeds in that drawer or on /ask, so a missed report is not counted. Counts only — no person or query text."
- **`flowHealth.goal.test.tsx:1045-1087`** — red-first pins for the two new labels, the new heading/region name and the new limit sentence; keep the searches sentence assertions (`:1064-1065`), the "Not measured" test and every other assertion green.
- **This packet** and its row file.

**Not in scope:** the writers (`client/src/pages/explore/useAskComposer.tsx`, `AskDrawer.tsx`, `Ask.tsx`, `CompanyAskDrawer.tsx`, `ExploreAskDrawer.tsx`, `client/src/lib/funnelStep.ts`), `server/funnelStepRoutes.ts`, `server/funnelCounter.ts`, `shared/activationFunnel.ts`, `DRAWER_COUNTER_STEPS`, `FUNNEL_COUNTER_STEPS`, `funnelDaily`, the stored step keys, the counts, the source/device breakdown, the visit counters, the seven activation-funnel steps, the `/api/search` and `/api/jobs/results` counting, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

- New assertions in `flowHealth.goal.test.tsx` fail on today's `GoalAdminFlowHealth.tsx` (old labels "Ask drawer opened" / "Drafts saved from search", old heading "Searches, drawer opens and drafts from search", old sentence "drafts saved from search are browser-reported…") and pass after; the searches-run sentence and the "Not measured" cases stay green before and after.

## 10/10 precheck (D-437)

- **Truth (D-153):** the three labels say what the steps count (a drawer open on search results or a company page; a draft save from that drawer or `/ask`), and every stored historical row becomes accurately described without touching it.
- **Any device and reader:** admin-only copy in one panel; no layout, control, route or data change.
- **Privacy and truth:** counts, source/device labels, closed step keys and the public counter route are unchanged; no person, query text or new field enters the panel.
- **No new cost or risk:** copy and four pins only; no runtime, provider, schema or money-path change.

## Acceptance

- Red-first pins fail before and pass after; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` is green and the other activation-funnel and drawer-counter tests stay green; `pnpm check` and required CI on the exact head pass (D-082).
- No change to the writers, stored step keys, `shared/activationFunnel.ts`, `server/funnelStepRoutes.ts`, `server/funnelCounter.ts`, `funnelDaily`, the counts, the visit counters, the seven funnel steps, the search counting, schema, migration, switch, environment key, dependency, price, money rule, login rule, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `0a3c9053de`: `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:36,62-73,139-186`; `client/src/pages/explore/useAskComposer.tsx:1146-1174,1324`; `client/src/pages/explore/AskDrawer.tsx:153-158,243-247`; `client/src/pages/Ask.tsx:83,218-221`; `client/src/pages/explore/CompanyAskDrawer.tsx:26,55,99`; `client/src/pages/explore/ExploreAskDrawer.tsx:30,58,98`; `client/src/lib/funnelStep.ts:9-27`; `shared/activationFunnel.ts:23,36,108-120`; `server/funnelStepRoutes.ts:33-41`; `server/funnelCounter.ts:35-55`; `shared/journeyDimensions.ts:14-18,39-77`.
- Tests on origin/main `0a3c9053de`: `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:1045-1087`; `shared/activationFunnel.test.ts:755`; `client/src/lib/funnelStep.test.ts:49-50`; `server/funnelStepRoutes.test.ts:24`.
- Docs: `docs/decisions/D-3200000.md`; `docs/decisions/D-1365.md`; `docs/decisions/D-1393.md`; `docs/plans/ADMIN-funnel-drawer-counters.md`; `docs/plans/ANALYTICS-search-executed-route.md`; `D-054`, `D-153`, `D-437`, `D-434`, `D-200`, `D-085`, `D-515`.
- Live readback 30 Dec 2026: `https://skipwait.me/api/health/ready` → `commitSha` `c3bae7e7ca5c4d7f139ec71fe67d4ff9aa98698c`; `https://skipwait.me/build-info.json` → `targetSha` the same, `builtAt` `2026-12-30T18:13:33.056Z`.

## Status

- ANALYTICS-drawer-counter-scope: todo — registered by D-3200000 (30 Dec 2026); no build yet.
