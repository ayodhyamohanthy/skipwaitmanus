# FLAGS-stale-d037-comments: five code and test comments still call the supply count the D-037 bar after the panel copy was fixed

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-900000000000000000000000000000000000000000.md) · `agent/queue/flags-stale-d037-comments` · no dependencies. Implementation needs a separate assignment.

**Human:** a reader or agent who greps `D-037` for the supply bar meets five code/test comments that still call the count "the D-037 supply bar" — the superseded pass gate — while the `/admin/flow-health` panel they point at now states the D-064 3×3 sprint target (PR #7629, `ADMIN-supply-bar-copy`). The change rewords those five comment/test-name sites to the current rule, comment-only.

## Evidence (1 Jan 2027; origin/main `a730ba9788`; code, tests and docs read)

- **The panel copy is fixed; the code comments still name the superseded bar.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:75` now renders "Companies at or above 3 available referrers: {N}. … The 3×3 bar is the D-064 supply sprint target: three outside companies with at least three available verified referrers each. It does not gate checkout; what is on sale is decided in the pricing path." (PR #7629, merge `68e260018c`), pinned by `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:260-266`. Five sites in four other files still call the same count the D-037 supply bar:
  - `server/flowBaseline.ts:228` — `// D-729: the D-037 supply-bar count covers every verified company, not only the top-12 rows the table shows.`
  - `server/flowBaseline.test.ts:273` — test title `counts every verified company and the D-037 three-available bar across the full list before the top-12 slice (D-729)`.
  - `server/flowBaseline.test.ts:287` — `// so counting only those rows reads 0 while the D-037 supply bar is met by 3 companies.`
  - `client/src/pages/adminFlowHealth.test.tsx:87` — `// Coverage, including the paused-or-full column and the D-037 supply caption.`
  - `server/privateReferralRoutes.ts:2621` — `// measurement D-018 asks for (D-034/D-037 need it), and null when unwired so the`.
- **Why those names are stale.** `docs/decisions/D-037.md:4` `status: superseded` (its rule: passes and Keep warm turn on once at least 3 outside companies each have at least 3 available verified referrers); `docs/decisions/D-046.md:4` `status: superseded` ("All payment options go live now … with no supply gate"); `docs/SUPPLY_SPRINT.md:14,16` — "Day 60, Fri Dec 18: target 3 outside companies with at least 3 available verified referrers each (the 3×3 bar, D-064)"; "The 3×3 bar no longer gates pass sales (D-046). It is this sprint's day-60 target."; `shared/planCatalog.ts:99` `CREDIT_PACKS_ON_SALE = false`, `:121` `PASS_SALES_ENABLED: boolean = false`, `wrangler.jsonc:119` `BANDED_SALES_ENABLED: "true"` — there is no pass to turn on at the bar.
- **No test assertion depends on the D-037 wording.** `server/flowBaseline.test.ts:273-289` asserts the count and the top-12 slice (`coverageSummary.atOrAboveThreeAvailable`), not its title or comment; `client/src/pages/adminFlowHealth.test.tsx:87` only names the pill in a comment and asserts the count line at `:92`; `server/privateReferralRoutes.ts:2621` is a comment beside `/api/admin/flow-health` and its `baseline` block. The `D-729` decision id stays named; only the superseded "D-037 supply bar" wording changes.
- **Not covered** (1 Jan 2027, origin/main `a730ba9788`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): `ADMIN-supply-bar-copy` (row 50000000000000000000, D-50000000000000000000) owns the panel copy and its pins only; `ADMIN-supply-bar-count` (row 1147, D-729) and `ADMIN-supply-counts` (D-805) are done history packets; the historical packets (`docs/plans/ADMIN-supply-bar-count.md`, `ADMIN-supply-counts.md`) and `docs/plans/DECISION-REVIEW.md:72` ("D-037, historical") are records and stay as they are; no row, packet, decision or open pull request names these five comment or test-name sites.

## What to build (`owns`)

`server/flowBaseline.ts`, `server/flowBaseline.test.ts`, `client/src/pages/adminFlowHealth.test.tsx`, `server/privateReferralRoutes.ts`, this packet and its row file.

- **`server/flowBaseline.ts:228`** — reword the comment to the D-064 rule, keeping the D-729 fact: for example `// D-729: the D-064 3×3 supply count (three outside companies with at least three available referrers each; D-037 superseded, D-046) covers every verified company, not only the top-12 rows the table shows.` No code, key or number changes.
- **`server/flowBaseline.test.ts:273,287`** — rename the test to drop the D-037 name (for example `counts every verified company and the D-064 3×3 supply count across the full list before the top-12 slice (D-729)`) and reword the comment at `:287` the same way; assertions stay unchanged.
- **`client/src/pages/adminFlowHealth.test.tsx:87`** — reword the comment to the D-064 3×3 supply caption; no assertion changes.
- **`server/privateReferralRoutes.ts:2621`** — reword the comment so it no longer cites D-037 as a current need (for example `// measurement D-018 asks for (D-064 counts need it), and null when unwired so the`); no code changes.
- **This packet** and its row file.

**Not in scope:** the panel copy or its pins (`GoalFlowBaselinePanel.tsx`, `flowHealth.goal.test.tsx`), any `D-729`/`D-805`/`D-1335` decision id, the historical packets, `docs/SUPPLY_SPRINT.md`, any computation, API shape, panel copy, schema, migration, switch, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

A grep over the `owns` files for `D-037` (excluding the historical packets) finds five hits before the change and zero after; the focused suites (`server/flowBaseline.test.ts`, `client/src/pages/adminFlowHealth.test.tsx`, `server/flowHealth.test.ts`) stay green, and `server/flowBaseline.test.ts`'s test count and assertion results are unchanged.

## 10/10 precheck (D-437)

- **Any admin or reader:** the `/admin/flow-health` panel and its numbers are unchanged; the code and tests a reader lands on name the current D-064 3×3 sprint target, not a superseded pass gate.
- **Truth (D-153):** no stale statement remains in code or tests about the supply bar; D-037 stays named as superseded where the history is kept.
- **Privacy:** comments and one test title only; no data, payload or API change.
- **No new cost or risk:** five text edits in four files; no schema, migration, switch, dependency or capture change.

## Acceptance

- The five sites read the D-064 3×3 sprint-target rule and no longer call the count the D-037 supply bar; `grep -n "D-037"` over the `owns` files is empty.
- `server/flowBaseline.test.ts`, `client/src/pages/adminFlowHealth.test.tsx` and `server/flowHealth.test.ts` are green with unchanged assertions; `pnpm check` and required CI on the exact head pass (D-082).
- No change to the panel copy or pins, any computation, API shape, historical packet, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `a730ba9788`: `server/flowBaseline.ts:228`; `server/flowBaseline.test.ts:273,287`; `client/src/pages/adminFlowHealth.test.tsx:87,92`; `server/privateReferralRoutes.ts:2621`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:75`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:260-266`; `shared/planCatalog.ts:99,121`; `wrangler.jsonc:119`; `docs/SUPPLY_SPRINT.md:14,16`; `docs/decisions/D-037.md:4`; `docs/decisions/D-046.md:4`.
- Decisions: D-900000000000000000000000000000000000000000, D-50000000000000000000, D-037, D-046, D-064, D-219, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- FLAGS-stale-d037-comments: todo — registered 1 Jan 2027 by CEO review D-900000000000000000000000000000000000000000 (D-085, D-515 stand-in). No build yet.
