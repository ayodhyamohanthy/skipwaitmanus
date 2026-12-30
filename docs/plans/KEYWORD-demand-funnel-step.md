# KEYWORD-demand-funnel-step: the "Refer me here" save is counted nowhere in the D-054 funnel

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-16000000.md) · `agent/queue/keyword-demand-funnel-step` · no dependencies. Implementation needs a separate assignment.

**Human:** an operator reading `/admin/flow-health` sees searches run, ask-drawer opens and drafts saved, but not how many people pressed the new "Refer me here" control (which landed today on the company page presence line, `/ask` and the ask drawer). The wish row (`company_referral_demand.request`) is kept and ranked per company, but it has no daily funnel counter, no source or device split, and no replay rule — so the growth input D-064 says tells us where to recruit a first referrer cannot be measured like the rest of the funnel.

## Evidence (31 Dec 2026; origin/main `7f015d3b25`; live API `eda94951fa8b11dde9d1d72426732c5a40d66cf4`; code read)

- **The control that records the wish.** `client/src/components/goal/CompanyReferMeHere.tsx` (on main via PR #7290 + #7302) posts `POST /api/company-referral-demand` and its `onSuccess` (`:79`) only stores the message; grep finds no `reportFunnelStep`, `trackClarityEvent` or analytics call in it. `server/companyReferralDemandRoutes.ts:57-81` writes one `operationalActivityLogs` row per person and company (action `company_referral_demand.request`, metadata `{ source, roleUrl, companyName }`); the response is `{ companySlug, alreadySaved, message }` (`shared/companyReferralDemand.ts:25-30`); the admin panel (`CompanyReferralDemandPanel.tsx`) shows the current per-company distinct-seeker ranking, not a daily, source or device count.
- **The D-054 funnel's closed counter sets do not carry it.** `shared/activationFunnel.ts:16-27` `FUNNEL_COUNTER_STEPS` = `landing_link_valid`, `ask_link_valid`, `search_executed`, `ask_drawer_opened`, `ask_drafted_from_search`; `:30` `VISIT_COUNTER_STEPS` = the two visit steps only; `:36` `DRAWER_COUNTER_STEPS` = the three drawer steps; the drawer counters read from that set at `:356,392-396`. `server/funnelStepRoutes.ts:33-38` accepts only `CLIENT_COUNTER_STEPS` = `ask_drawer_opened`, `ask_drafted_from_search` through `POST /api/funnel/step`. `client/src/lib/funnelStep.ts:9-11` `ClientFunnelStep`/`reportFunnelStep` carry only those two. No `demand_saved` or demand label exists in any set.
- **What the admin sees today.** `/admin/flow-health` renders `DrawerCounterSteps` from `health.activationFunnel.drawerCounts` (`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:63-66,187`) with `DRAWER_STEP_LABELS` (`:37`) naming the three steps. The demand ranking panel sits beside it but shows no day, source or device count.
- **Tests today.** `shared/activationFunnel.test.ts:755-757` pins `DRAWER_COUNTER_STEPS` as the three and that each is in `FUNNEL_COUNTER_STEPS` while visit steps are not; `server/funnelStepRoutes.test.ts` pins the closed client step set and refusals; `client/src/lib/funnelStep.test.ts` pins the client step; `server/jobLinkPreview.test.ts:58` loops the three steps; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` pins the drawer counter rendering; none names a demand step.
- **Not covered** (31 Dec 2026, origin/main `7f015d3b25`; `docs/plans/rows/`, `docs/decisions/` and open pull request files checked): no row, decision or packet names a demand funnel step; the nearest done rows are `FUNNEL-drawer-open`, `KEYWORD-demand-seeker-control`, `KEYWORD-demand-admin-ranking`, `KEYWORD-demand-join-email` and the analytics rows (`ANALYTICS-*`, `ADMIN-funnel-*`), none of which counts demand saves.

## What to build (`owns`)

`shared/activationFunnel.ts`, `server/funnelStepRoutes.ts`, `client/src/lib/funnelStep.ts`, `client/src/components/goal/CompanyReferMeHere.tsx`, `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`, `shared/activationFunnel.test.ts`, `server/funnelStepRoutes.test.ts`, `client/src/lib/funnelStep.test.ts`, `server/jobLinkPreview.test.ts`, `client/src/components/goal/CompanyReferMeHere.test.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`shared/activationFunnel.ts`** — add `"demand_saved"` to `FUNNEL_COUNTER_STEPS` and `DRAWER_COUNTER_STEPS` (never `VISIT_COUNTER_STEPS`); keep the seven activation steps and the visit total unchanged; update the comments that call the drawer set "three".
- **`server/funnelStepRoutes.ts`** — add `"demand_saved"` to `CLIENT_COUNTER_STEPS` so the closed body schema accepts it (same 204-always, closed source/device labels, per-client window, bot drop).
- **`client/src/lib/funnelStep.ts`** — add `"demand_saved"` to `ClientFunnelStep`; `reportFunnelStep` already classifies source and device from the document and user agent.
- **`client/src/components/goal/CompanyReferMeHere.tsx`** — on a successful save call `reportFunnelStep("demand_saved")` only when `alreadySaved === false` (a replay is not a new wish; the route's idempotency keeps one count per person and company); never on a failure; the report is fire-and-forget and never blocks or changes the save.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — add `demand_saved: "Refer me here saves"` to `DRAWER_STEP_LABELS`.
- **Tests** — update the existing pins for the fourth step (`DRAWER_COUNTER_STEPS` equals the four, every drawer step is in `FUNNEL_COUNTER_STEPS`, visit steps are not; the closed client body accepts `demand_saved`; the visit total is unchanged) and add red-first pins: a first save reports `demand_saved` once, a replayed save (`alreadySaved: true`) reports nothing, a failed save reports nothing; the flow-health drawer counter line shows the label, its count, and "Not measured" when absent.

**Not in scope:** the demand route, contract, store or admin ranking panel; the joined email; the seven activation funnel steps or the visit total; any new analytics provider, consent change, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

New cases in `client/src/components/goal/CompanyReferMeHere.test.tsx`, `server/funnelStepRoutes.test.ts`, `client/src/lib/funnelStep.test.ts`, `shared/activationFunnel.test.ts` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` fail on main `7f015d3b25` (no `demand_saved` in any set; the control reports nothing) and pass after; the existing funnel, drawer and admin-ops suites stay green.

## 10/10 precheck (D-437)

- **Any operator opening `/admin/flow-health`:** sees the `demand_saved` line beside the three existing drawer counters, by count or "Not measured", with its plain label.
- **Truth (D-153):** one count per first save; a replay, a 400/503/network failure and a signed-out press count nothing; the daily row carries no person, company, email or request text (closed step, source and device labels only).
- **Privacy:** the report is the existing anonymous `POST /api/funnel/step` with the closed set; no identity is sent or stored; consent rules unchanged.
- **No new cost or risk:** one closed label through the existing counter, no table, endpoint, provider or dependency.

## Acceptance

- Red-first pins fail before and pass after; `shared/activationFunnel.test.ts`, `server/funnelStepRoutes.test.ts`, `client/src/lib/funnelStep.test.ts`, `server/jobLinkPreview.test.ts`, `client/src/components/goal/CompanyReferMeHere.test.tsx` and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` are green; `pnpm check` and required CI on the exact head pass (D-082).
- A first save increments `demand_saved` once; a replay and every failure increment nothing; the visit total and activation steps are unchanged; the panel shows the label, count or "Not measured".
- No change to the demand route, contract, store or admin ranking panel; no new provider, consent change, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `7f015d3b25`: `shared/activationFunnel.ts:16-36,356,392-396`; `server/funnelStepRoutes.ts:33-38`; `client/src/lib/funnelStep.ts:9-11`; `client/src/components/goal/CompanyReferMeHere.tsx:79`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:37,63-66,187`; `shared/companyReferralDemand.ts:25-30`; `server/companyReferralDemandRoutes.ts:57-99`; tests `shared/activationFunnel.test.ts:755-757`, `server/funnelStepRoutes.test.ts`, `client/src/lib/funnelStep.test.ts`, `server/jobLinkPreview.test.ts:58`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`.
- PR #7290 (merged `231afe991e`) and PR #7302 (merged `b73b586457`): `KEYWORD-demand-seeker-control`.
- Live 31 Dec 2026 ~21:20 UTC: `GET https://skipwait.me/api/health/ready` → `eda94951fa8b11dde9d1d72426732c5a40d66cf4`.
- D-16000000, D-054, D-018, D-064, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- KEYWORD-demand-funnel-step: done — ef79f69e0 — DeepSeek · 9f01 — 2026-12-31 — branch agent/queue/keyword-demand-funnel-step — added demand_saved to FUNNEL_COUNTER_STEPS and DRAWER_COUNTER_STEPS (never VISIT_COUNTER_STEPS) in shared/activationFunnel.ts, to CLIENT_COUNTER_STEPS in server/funnelStepRoutes.ts and ClientFunnelStep in client/src/lib/funnelStep.ts; CompanyReferMeHere reports reportFunnelStep('demand_saved') once on a successful first save only (alreadySaved === false), never on a replay, failure or signed-out press; DRAWER_STEP_LABELS names it 'Refer me here saves' and the admin drawer description states the rule; red-first pins in shared/activationFunnel.test.ts, server/funnelStepRoutes.test.ts, client/src/lib/funnelStep.test.ts, client/src/components/goal/CompanyReferMeHere.test.tsx, client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx and server/jobLinkPreview.test.ts (focused 6 files / 234 tests passed after); pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build passed; full vitest 36,821 passed with 8 unrelated failures (5 pass alone, 3 macOS sync/branch env failures); required CI and live readback pending.
- KEYWORD-demand-funnel-step: todo — registered by CEO review (D-085, D-515 stand-in — the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check), 31 Dec 2026, origin/main `7f015d3b25`.
