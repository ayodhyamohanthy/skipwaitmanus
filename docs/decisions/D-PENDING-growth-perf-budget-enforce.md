---
id: D-PENDING
date: 2026-12-26
status: active
affects: GROWTH-perf-budget
---
**GROWTH-perf-budget unblock: the block is valid — the prepared `PERF_BUDGET_MODE = "enforce"` change (`8f30faf54`) cannot land while every valid main CI sample still shows six overruns (newest green main `b31b8b212`: 2939.5–4118.9 ms against 2500 ms); the dependency `PERF-phone-budget-2500-next` moves to the fresh carrier `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226` because its PR #5653 merged (`307ef53e8`) with issue #2239 and all six overruns still open, and `GROWTH-perf-budget` stays `todo` on its branch behind it. (Unblock under D-200/D-378; changeable; rated 8/10.)**

## (1) The block

`new-provider-20/deepseekv4.1-flash-1214 · 91a7` reported `GROWTH-perf-budget` blocked on 25 Dec 2026 (23:36 IST, report `72e264206`): the row waits on `PERF-phone-budget-2500-next` for a zero-overrun CI baseline. The block evidence names work `agent/queue/growth-perf-budget-enforce-20261224` at `8f30faf54`, decision D-451, and `doneDependencies: ["PERF-phone-budget-2500-next"]`.

## (2) Evidence checked, 26 Dec 2026 (main `ecce688e3`, lock `agent/architect/growth-perf-budget-enforce-20261224`)

**The enforce change is prepared and must not land yet.** `4f3cf1e0b` flips `PERF_BUDGET_MODE` to `"enforce"` in `scripts/perf-budget.mjs` and updates `scripts/perfBudget.test.ts`; it is on `agent/queue/growth-perf-budget-enforce-20261224` (last report `543acd4a4`: focused `scripts/perfBudget.test.ts` + `scripts/perfBudgetReady.test.ts` 96/96 on Node 22). D-451 requires actual CI evidence that all six valid routes meet 2500 ms before an explicit source-constant change to `'enforce'`; in enforce mode every overrun fails `e2e/perfBudget.e2e.ts`, so landing it now would red every CI run. Main keeps `PERF_BUDGET_MODE = "report"`.

**Every valid main CI sample still has six overruns.** Newest green main sample: run 51894806321 (source `b31b8b212`, artifact `perf-budget-51894806321-1-shard1`): `PASS | report | 6/6 valid routes | 0 integrity failures | 6 overruns` — home 4118.9, explore 3321.6, requests 2939.5, referrer-home 3615, queue 3533.8, inbox 3963 ms against 2500 ms. The preceding completed main runs agree: 51839737481 (`18b6eeb1c`) 3883.4/3238.2/4417.1/3480/3523/3905.4; 51838214362 (`9927338c3`) 3844.8/3211.7/2921.3/3466.2/3430.1/3843.8; 51837715511 (`303fd65af`) 3858.5/3192.9/2895.3/3482.9/3416.3/3935.8; 51837545208 (`337090d77`) 3894.5/3284.9/2960.2/3519.4/3462/3969.1. All are 6/6 valid routes, 0 integrity failures, 6 overruns.

**PR #5653 merged from the dependency's carrier but its acceptance is unmet.** PR #5653 (`PERF-phone-budget-2500-next`, head `4d15f3cab`, merged 2026-12-25T16:18:54Z as merge `307ef53e8`) cut the landing fonts, page-title helpers, referrer REST helpers, cookie copy and `/explore`'s search result graph. The route readings before it (`7a505217b`) were 3978.6/3291.9/2916.1/3584/3519.7/3945.3 ms; after it they are still 2939.5–4118.9 ms on the newest sample, and issue #2239 remains OPEN. The row `PERF-phone-budget-2500-next` is `todo` (syncedTo D-1247, branch `agent/queue/perf-phone-budget-2500-next-20261224-20261225`, dependsOn []).

**The merged branch hides the remaining leg.** Because the row's own branch PR merged, the board reads it as landed (the block evidence's `doneDependencies` already lists it) and would hand a D-986 verification re-sync instead of the remaining build. D-1209's carrier move is what turns the next pick back into a build; no newer report for the row exists after `d96292030` (25 Dec 16:14Z).

## (3) Ruling

**(a) The block is valid; the enforce flip waits.** `GROWTH-perf-budget` stays `todo` on `agent/queue/growth-perf-budget-enforce-20261224` with `dependsOn: ["PERF-phone-budget-2500-next"]` unchanged, and the prepared enforce change at `8f30faf54` stays on the branch. `PERF_BUDGET_MODE` remains `"report"` on main. No `'enforce'` pull request until a matching valid CI sample shows all six routes at or under 2500 ms; the next session on this row then merges current main into the branch and opens the protected pull request.

**(b) Move the dependency to a fresh carrier (D-373 (6), D-1209).** In `docs/plans/assignments.json`, `PERF-phone-budget-2500-next` moves its `branch` to `agent/queue/perf-phone-budget-2500-next-20261224-20261225-20261226` and its note records the newest sample and the remaining cuts; `status` stays `todo`, `dependsOn` stays `[]`, `owns` is unchanged. The next pick builds the remaining critical path, worst route first: the entry bundle (react-dom, the tRPC/react-query stack, tailwind-merge), the CSS and the Instrument Sans weights; issue #2239 closes only when a matching valid CI sample meets 2500 ms on all six routes.

**(c) The block is cleared** by this ruling's `review` report from the unblock lock `agent/architect/growth-perf-budget-enforce-20261224` (D-200, D-378). No report is rewritten. No owner question: this is a queue-routing change within D-451/D-373/D-1209, not a price, plan, legal, money, login or fairness call.

**(d) No runtime change.** No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change; `scripts/perf-budget.mjs` stays `"report"` on main.

## (4) Why 8/10, and the case against

The block is a real wait: the enforce change is ready and correct, but landing it would red every CI run, and no route has met the 2500 ms budget yet. The move the block needs is on the dependency: PR #5653 merged while issue #2239 and all six overruns stayed open, so the row's remaining work sits behind a merged branch. A fresh carrier keeps that leg visible and pickable, and the waiting row's dependency stays honest.

**Strongest counterargument:** PR #5653 already moved the numbers (home 3978.6 → 4118.9 and explore 3291.9 → 3321.6 on the newest sample are within the run-to-run noise), so a fresh carrier may be handed out for work that repeats the prior cuts. Answer: the packet's "Remaining gap" names the entry bundle, CSS and fonts as the next real cuts, no other row owns them, and D-1209 already requires the carrier move for a merged-branch row whose acceptance is not met. Not 10 because the routes are still roughly 0.4–1.6 s over the budget and this ruling does not cut any of that latency.

Affects tasks: GROWTH-perf-budget
