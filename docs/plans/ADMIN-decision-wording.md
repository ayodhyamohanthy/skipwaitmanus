# ADMIN-decision-wording: the D-018 and flow-health decision sentences name only some of the actions they count

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1409.md) · `agent/queue/admin-decision-wording` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads `/admin/flow-health` and the Monday supply reading to judge referral speed and quality. The median-decision sample says it counts "asks with an accept or pass" and the "Decisions recorded" card says "Approved or declined", while both counts include every referrer decision: approve, review, pass and decline. The sentence beside the number should say what the number measures.

## Evidence (28 Dec 2026; main `4785dde29`; code read; existing tests)

- **The counted set is four actions.** `REFERRAL_DECISION_ACTIONS = ["approve", "review", "pass", "decline"]` (`shared/referral.ts:29`); `server/flowBaseline.ts:27,149` filters the first-decision latency sample with it, so `decisionLatency.sampleSize` includes approve, review, pass and decline. `FLOW_HEALTH_DECISION_ACTIONS = ["approve", "review", "pass", "decline"]` (`server/flowHealthFunnel.ts:17`) drives `decisionsRecorded` (`:83-85`).
- **The D-018 sentence names two.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:59` renders "`<n> asks with an accept or pass.`" beside "Median time to first decision"; `server/flowBaselineEmail.ts:40` writes "`<n> ask(s) with an accept or pass`" in the Monday D-064 supply reading. A rules-post `decline` or an acceptance recorded through `review` is in the sample but not named.
- **The flow-health card names two others.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:107` renders "Approved or declined, factually recorded." beside "Decisions recorded"; `pass` and `review` are counted in `decisionsRecorded` but neither is "approved or declined".
- **Tests and a packet pin the stale wording.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:776` expects "18 asks with an accept or pass."; `server/flowBaselineEmail.test.ts:52` expects "1 ask with an accept or pass"; `docs/plans/ADMIN-supply-reading-email.md:24` quotes the same phrase.
- **How it drifted.** `D-757`/`D-859`, `COMPANY-response-review-action` and `COMPANY-response-decline-action` added `review` and `decline` to the decision sets and updated the counts; the wording stayed. D-153 requires the sentence beside a number to state what it actually measures.
- **Not covered.** Board rows (`docs/plans/rows/` on main `4785dde29`) and open pull requests checked 28 Dec 2026 name none of this wording; open PR #6091 (`ADMIN-baseline-paid-plans-copy`) fixes a different stale line in the same panel.

## What to build (`owns`)

- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — change the "Median time to first decision" detail (`:59`) to `${n} asks with an accept, pass or decline.` (approve and review are both an accept); keep the zero-sample sentence, the value and every other metric.
- **`server/flowBaselineEmail.ts`** — change the latency line (`:40`) to the same phrase: `${plural(latency.sampleSize, "ask", "asks")} with an accept, pass or decline)`; keep the zero-sample sentence and every other line.
- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — change the "Decisions recorded" detail (`:107`) to "Accepted, passed or declined, factually recorded."; keep the label, value and the other three cards.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** and **`server/flowBaselineEmail.test.ts`** — update the pinned strings at `:776` and `:52` and add a red-first assertion for the flow-health card detail; the existing fixtures and counts stay unchanged.
- **`client/src/pages/adminFlowHealth.test.tsx`** — added to `owns` during implementation: the legacy `/admin/flow-health` wrapper test also renders `GoalAdminFlowHealth` and pins the same baseline sentence (`:86`), so its copy of the pinned string moves with the phrase.
- **`docs/plans/ADMIN-decision-wording.md`** and its row file **`docs/plans/rows/1655-ADMIN-decision-wording.json`** — row state only.

Not in scope: any count, predicate, action set, schema, migration, route, API shape, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change; any change to `docs/plans/ADMIN-supply-reading-email.md` (the completed packet stays as historical record).

## 10/10 precheck (D-437)

- **Any admin, phone or desktop:** the same components and email with accurate sentences; no layout, loading or error change.
- **Empty and edge states:** the zero-sample sentences stay as they are; single-ask pluralisation unchanged.
- **Truth (D-153):** each sentence names every action the count includes; the numbers are unchanged.
- **Privacy:** copy only; no new data read or shown.

## Acceptance

- Red-first tests in `flowHealth.goal.test.tsx` and `flowBaselineEmail.test.ts` fail before the change and pass after; the other admin-ops and baseline-email suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build`, the focused `pnpm vitest run` set and required CI on the exact head pass (D-082).
- No count, set, schema, route, API, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `4785dde29`: `shared/referral.ts:29`; `server/flowBaseline.ts:27,149`; `server/flowHealthFunnel.ts:17,83-85`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:59`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:107`; `server/flowBaselineEmail.ts:40`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:776`; `server/flowBaselineEmail.test.ts:52`; `docs/plans/ADMIN-supply-reading-email.md:24`.
- D-1409, D-018, D-054, D-757, D-859, D-153, D-437, D-434, D-085, D-515, D-200.

## Status

- ADMIN-decision-wording: done — 3faefa78c — ZCode DeepSeek · adae — 2026-12-28 — branch agent/queue/admin-decision-wording: GoalFlowBaselinePanel "Median time to first decision" detail and server/flowBaselineEmail latency line now say "an accept, pass or decline", GoalAdminFlowHealth "Decisions recorded" detail now says "Accepted, passed or declined, factually recorded."; red-first flowHealth.goal.test.tsx (new card assertion + updated pin) and flowBaselineEmail.test.ts failed before the change (3 failed / 67 passed) and pass after — 75/75 with adminFlowHealth.test.tsx (its `:86` pin updated); admin-ops + flowBaseline + adminFlowHealth focused set 271/271; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full `vitest run` 34,418 passed / 11 failed unrelated (4 server route suites pass isolated; 7 script/process tests fail on git-fetch environment and origin/main's pending-decision state); live readback after release unverified.
- Registered 28 Dec 2026 by CEO review under D-085 and D-515 (money and funnel numbers): row `todo`, `syncedTo: D-1409`, no dependencies. No code change; packet is the build handoff.
