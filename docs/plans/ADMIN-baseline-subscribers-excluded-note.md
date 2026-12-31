# ADMIN-baseline-subscribers-excluded-note: say on the D-018 "Paying subscribers" panel that sandbox, operator, admin and suspended wallets are excluded

**Registration · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-11000000000000000000.md) · `agent/queue/admin-baseline-subscribers-excluded-note` · no dependencies.

**Human:** an admin on `/admin/flow-health` reads the D-018 baseline's "Paying subscribers" block ("Paid plans", the plan mix, "In reverse trial"). Since D-1300000000 the figures count only market wallets — admin-role, suspended, operator-domain and fixed-sandbox wallets are dropped by `isMarketSubscriberWallet` — but the panel itself still says only "Wallets on a paid plan." and "A paid plan in force now…". Nothing on the block tells the admin that non-market wallets are excluded, while the "Signup attribution" panel on the same page says `Sandbox, operator, admin and suspended accounts are excluded.` (`GoalSignupAttributionPanel.tsx:77`). The admin is left to read the market number as all wallets.

## Evidence (31 Dec 2026; origin/main `e21370c0dd`; code, tests, rows and open pull requests read)

- **The block's copy.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:85-95`: OpsPanel title "Paying subscribers", subtitle `Wallets on a paid plan.` (or `Wallets on a paid plan, and Free wallets inside the one-time reverse trial.`), OpsMetric "Paid plans" detail `A paid plan in force now: an active plan or a cancelled one still inside its paid term.` (`:87`), the "In reverse trial" metric (`:88`), the plan-mix chips (`:89-93`) and `No paid plan is active yet.` (`:94`). No sentence names an excluded account kind.
- **The filter is live.** `server/flowBaselineSource.ts` `isMarketSubscriberWallet` / `loadSubscriberWallets` (merged PR #7432 `982fd78e5`; live readback 31 Dec; row `ADMIN-baseline-subscriber-scope` done) keeps only market wallets (`outcomeOperatorDomains`, the shared `isOutcomeCountsExcludedAccount` predicate and a suspended canonical person; a null-email wallet stays counted). The packet's "Not in scope" left panel copy and its tests out.
- **The sibling panel states the same rule.** `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx:77` renders `Sandbox, operator, admin and suspended accounts are excluded.` (D-400000000, merged `a7197d352b`). `GoalFlowBaselinePanel.tsx:64` likewise says `Operator domains excluded.` beside the external-referrer metric and `:96-98` explains the external-referrer rule.
- **Rows checked:** `ADMIN-revenue-banded` (1095), `ADMIN-baseline-subscriber-scope` (1300000000), `ADMIN-baseline-paid-subscribers` (1604), `ADMIN-baseline-paid-plans-copy` (1621) and `ADMIN-baseline-plan-mix-labels` (2800) all done; none names an exclusion note on this panel. No open pull request touches `GoalFlowBaselinePanel.tsx`.
- **Tests today.** `flowHealth.goal.test.tsx:522` pins the plan-mix labels; `client/src/pages/adminFlowHealth.test.tsx:113-131` pins the D-1315 "Paid plans" detail; nothing pins an exclusion note on the Paying subscribers panel.

## What to do (`owns`)

`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

1. **Add the note.** Inside the "Paying subscribers" OpsPanel content (`GoalFlowBaselinePanel.tsx:85-95`), under the metrics/plan mix and also shown over the empty `No paid plan is active yet.` state, render one plain-word sentence: `Sandbox, operator, admin and suspended accounts are excluded.` Use the panel's existing meta text style (`text-g-meta text-g-ink-2`) and goal tokens. Keep the title, subtitle, metrics, plan mix, empty copy, layout, accessible names, loading, error and offline states unchanged.
2. **Red-first test.** In `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, with the baseline fixture the Paying subscribers panel renders `Sandbox, operator, admin and suspended accounts are excluded.` (fails before the change, passes after); keep the plan-mix label case (`:522`) and every existing flow-health case green.
3. **Validate.** `pnpm check`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `client/src/pages/adminFlowHealth.test.tsx` and the admin-ops suites green on the branch merged with `origin/main`; `pnpm build`; exact-head required CI green (D-082).

## Acceptance

- Red-first pin fails before and passes after; the focused flow-health suites stay green; `pnpm check` and required CI on the exact head pass (D-082).
- `/admin/flow-health` Paying subscribers panel shows `Sandbox, operator, admin and suspended accounts are excluded.` with the baseline rendered, in the non-trial and trial subtitles, and over the empty plan-mix line; numbers, plan mix, trial rule and every other panel are unchanged.
- No change to `server/flowBaselineSource.ts`, `server/flowBaseline.ts`, `shared/flowBaseline.ts`, the filters or numbers, other panels, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `e21370c0dd`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:64,85-98`; `client/src/pages/goal/admin-ops/GoalSignupAttributionPanel.tsx:77`; `server/flowBaselineSource.ts` (`isMarketSubscriberWallet`, `loadSubscriberWallets`).
- Tests: `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:522`; `client/src/pages/adminFlowHealth.test.tsx:113-131`.
- Decisions: D-11000000000000000000, D-1300000000, D-400000000, D-153, D-437, D-434, D-200, D-019(e).

## Status

- ADMIN-baseline-subscribers-excluded-note: registered by CEO review (D-085, D-515 stand-in, the board's red, blocked and re-sync rows focus) on `docs/ceo-review-baseline-subscribers-note-20261231`. `todo`, no claim or build yet.
- ADMIN-baseline-subscribers-excluded-note: in progress — DeepSeek · 33f9 — 2026-12-31 — branch agent/queue/admin-baseline-subscribers-excluded-note
- ADMIN-baseline-subscribers-excluded-note: verify — DeepSeek · 238a — 2026-12-31 — re-sync (D-986) of merged PR #7624 (`4b597b8d1e`, head `2428648231`): the merged tree adds the note `Sandbox, operator, admin and suspended accounts are excluded.` inside the Paying subscribers panel (`GoalFlowBaselinePanel.tsx:95`, rendered unconditionally so the non-trial and trial subtitles and the empty plan-mix line all show it) with two pins in `flowHealth.goal.test.tsx`; only `owns` files changed (panel, test, packet). PR head checks all pass (typecheck, unit + component + route tests, e2e, production build, CodeQL); focused `flowHealth.goal.test.tsx` + `adminFlowHealth.test.tsx` 81/81 pass on origin/main `1ac898e7a`. **Not yet verified (live leg):** live web and API serve `8d3245d6`, which does not contain `4b597b8d1e`; main CI on `1ac898e7a` is in progress and deploy waits on green main. Next: once live web serves a descendant of `4b597b8d1e`, dispatch Live QA `admin-flow-health` (D-542) and confirm the baseline snapshot carries the note. Row carrier moved to `agent/queue/admin-baseline-subscribers-excluded-note-20261231` (D-1209); status stays `todo`.
- ADMIN-baseline-subscribers-excluded-note: done — 4b597b8d1e — DeepSeek · 238a — 2026-12-31 — live leg verified on production (row marked done in PR #7707 via the landed report): live API `a730ba9788` and web `5bc91b1c5a` both descend from `4b597b8d1e` (`git merge-base --is-ancestor`); Live QA `admin-flow-health` run [53023206941](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53023206941) signed in as the QA admin demo and verified the baseline section shown at 1280/390/320 (stableRelease true, no problems, no page errors, artifact `live-qa-admin-flow-health-5bc91b1c5a`); the served `GoalAdminFlowHealth-g4UwLQvx.js` carries `Sandbox, operator, admin and suspended accounts are excluded.` beside `Paying subscribers` and `Wallets on a paid plan`; merged tree and focused suites 81/81 pass (PR #7624).
