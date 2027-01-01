# ADMIN-supply-bar-copy: the baseline panel still says the 3×3 count is "the D-037 supply bar for turning passes on"

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50000000000000000000.md) · `agent/queue/admin-supply-bar-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** the founder reads `/admin/flow-health` every Monday for the D-064 supply reading. Under "Verified coverage by company" the panel prints "Companies at or above 3 available referrers: N." and then "The D-037 supply bar for turning passes on is 3 such companies. This panel measures it; whether checkout is open is decided in the pricing path." D-037 is superseded (D-046 removed the supply gate; D-219 sells banded plans and leaves legacy passes off), and the D-064 supply kit itself says "The 3×3 bar no longer gates pass sales (D-046). It is this sprint's day-60 target." The panel must say the current rule: the 3×3 bar is the D-064 sprint target, not a pass gate.

## Evidence (31 Dec 2026; origin/main `3ad5757e87`; code, tests and docs read)

- **The live sentence.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:75` renders after the count: "Companies at or above 3 available referrers: {N}.{pipelineCounts} The D-037 supply bar for turning passes on is 3 such companies. This panel measures it; whether checkout is open is decided in the pricing path." `corridorReady` is `coverageSummary?.atOrAboveThreeAvailable ?? baseline.coverage.filter(row => row.availableReferrers >= 3).length` (`:30`); `pipelineCounts` (`:34-36`) adds the D-064 1+ / 2+ counts when the API carries them.
- **D-037 is superseded.** `docs/decisions/D-037.md:4` `status: superseded`; its rule ("until at least 3 outside companies each have at least 3 available verified referrers. Then the 30/90-day passes and Keep warm switch on") was superseded by D-046 (`docs/decisions/D-046.md:4` `status: superseded`; "All payment options go live now … with no supply gate"). Later pricing decisions moved further from any pass gate: D-219 froze banded pricing and paused old pack sales.
- **What is actually on sale.** `shared/planCatalog.ts:99` `CREDIT_PACKS_ON_SALE = false`; `:121` `PASS_SALES_ENABLED: boolean = false`; `wrangler.jsonc:119` `BANDED_SALES_ENABLED: "true"`. There is no pass to "turn on" at the bar.
- **The D-064 supply kit states the opposite of the panel sentence.** `docs/SUPPLY_SPRINT.md:14` "Day 60, Fri Dec 18: target 3 outside companies with at least 3 available verified referrers each (the 3×3 bar, D-064)"; `:16` "The 3×3 bar no longer gates pass sales (D-046). It is this sprint's day-60 target."; `:261` defines the 3×3 bar and names "Companies at or above 3 available referrers" as the panel line that prints it.
- **Tests today.** `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:240` names the test "counts the D-037 supply bar across all verified companies and discloses the top-12 slice (D-729)" and asserts only the count line ("Companies at or above 3 available referrers: 3.", `:253`); `:257` names the D-805 test "beside the 3+ supply bar"; no test asserts the D-037 sentence or its replacement. `server/flowBaseline.ts:228` also calls the count the "D-037 supply-bar count" in a code comment (comment only, out of scope).
- **Not covered** (31 Dec 2026, origin/main `3ad5757e87`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles checked): row `1147-ADMIN-supply-bar-count` (D-729) fixed the count reading across all verified companies; `ADMIN-supply-counts` (D-805) and `ADMIN-supply-reading-totals` (D-1335) added the 1+/2+ pipeline and referrer totals; `ADMIN-supply-domain-family` (D-828) grouped domains; none touches the "D-037 supply bar for turning passes on" sentence; no open pull request touches `GoalFlowBaselinePanel.tsx` or names this copy.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — replace the stale sentence at `:75` with the D-064 sprint-target wording: "The 3×3 bar is the D-064 supply sprint target: three outside companies with at least three available verified referrers each. It does not gate checkout; what is on sale is decided in the pricing path." Keep the count (`corridorReady`), `pipelineCounts`, the referrer totals, the coverage table, the demand table, every other panel, the API and the supply kit unchanged.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — red-first pins: the panel renders the new 3×3 / D-064 / D-046 sentence and no text matching "D-037 supply bar" or "turning passes on"; the existing count-line assertion stays green; rename the D-729 test title to drop the D-037 name (no assertion change there).

**Not in scope:** `server/flowBaseline.ts` comments, `server/flowBaselineEmail.ts`, `docs/SUPPLY_SPRINT.md`, the panel's count computation, any other panel copy, pricing, checkout, D-219 prices, switches, API shape, schema, migration, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new pin fails before the change: the panel still renders "The D-037 supply bar for turning passes on is 3 such companies." and has no "3×3" / "supply sprint target" sentence; it passes after the copy change. The existing count-line, D-805 pipeline-count, D-1335 referrer-total and D-729 truncation tests stay green.

## 10/10 precheck (D-437)

- **Any admin, desk and phone:** the baseline panel's supply line states the current rule (D-064 sprint target; checkout decided in pricing) and matches the supply kit; the numbers and layout are unchanged.
- **Truth (D-153):** the panel no longer names a superseded decision as a live gate nor contradicts the supply kit's D-046 line.
- **Privacy:** copy only; no data or payload change.
- **No new cost or risk:** one sentence replaced and one pin added; no schema, migration, switch, dependency or capture change.

## Acceptance

- Red-first pin fails before and passes after in `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`; focused suite green; `pnpm check` and required CI on the exact head pass (D-082).
- The panel renders the D-064 3×3 target sentence and no "D-037 supply bar" / "turning passes on" text; the count, pipeline counts, referrer totals, tables and every other panel are unchanged.
- No change to any count computation, API payload, supply kit, pricing, checkout, money rule, schema, migration, switch, environment key, dependency, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `3ad5757e87`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:30,34-36,75`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:240-255,257`; `shared/planCatalog.ts:99,121`; `wrangler.jsonc:119`; `server/flowBaseline.ts:228`; `docs/SUPPLY_SPRINT.md:14,16,261`; `docs/decisions/D-037.md:4`; `docs/decisions/D-046.md:4`.
- Decisions: D-50000000000000000000, D-064, D-037, D-046, D-219, D-814, D-729, D-805, D-1335, D-828, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-supply-bar-copy: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 588a — 2026-12-31 — branch agent/queue/admin-supply-bar-copy
- ADMIN-supply-bar-copy: verification re-sync — DeepSeek · 5324 — 2026-12-31 — branch agent/architect/admin-supply-bar-copy — PR #7629 (merge `68e260018c5cb4d530c35c9b9a98391ead9530ac`, 15:50:28Z) verified on main `51399222a3`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:75` now reads "Companies at or above 3 available referrers: N. … The 3×3 bar is the D-064 supply sprint target: three outside companies with at least three available verified referrers each. It does not gate checkout; what is on sale is decided in the pricing path." with no "D-037 supply bar" / "turning passes on" text; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:240` title no longer names D-037 and `:260-266` carries the new pins (D-064 3×3 sentence present, D-037 and "turning passes on" absent); focused suite on main: `flowHealth.goal.test.tsx` 73/73 pass; PR #7629 all checks green (typecheck, unit 3/3, production build, e2e 4/4, CodeQL, queue checks). Remaining live leg: the live API `/api/health/ready` commitSha and live web `git-commit` meta both serve `e21370c0dd09ed7430c226d80454187b59b8769e` (13:33 UTC), which predates the merge, so the new sentence is not served live yet and the signed-in `/admin/flow-health` readback was not run (no admin session); main CI for the merge is still queued. The row stays `todo` on the fresh carrier `agent/queue/admin-supply-bar-copy-20261231` (D-1209) until a deploy carries the merge and the live readback is done. No code or runtime change.
- ADMIN-supply-bar-copy: done — 68e260018c — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 588a — 2026-12-31 — takeover verification re-sync (previous claim DeepSeek · e0e3 quiet; branch carried no code change before this line). The live leg is now met: API `/api/health/ready` commitSha and live web `git-commit` meta both serve `8d3245d67bacd316975835fb249033353f897357`, which contains merge `68e260018c5cb4d530c35c9b9a98391ead9530ac` (PR #7629), so the new D-064 3×3 sentence is deployed; main `GoalFlowBaselinePanel.tsx:75` carries it with no D-037/turning-passes-on text and `flowHealth.goal.test.tsx` pins it (73/73 on main). Row marked done; no code or runtime change.
