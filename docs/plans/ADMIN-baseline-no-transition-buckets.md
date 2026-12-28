# ADMIN-baseline-no-transition-buckets: the no-transition row counts asks outside the weekly table's UTC-week buckets

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9000.md) · `agent/queue/admin-baseline-no-transition-buckets` · no dependencies. Implementation needs a separate assignment.

**Human:** The owner opens `/admin/flow-health` and reads the weekly baseline table, then the Data quality row "Asks with no state-machine record". The row's hint says it counts a request in this window, and D-1313 made it count the same real-ask cohort as the table — but the row's filter starts 28 rolling days before now while the table only counts whole UTC week buckets ending in the current week. On a Monday morning the row can add almost a week of older asks the table does not show; late on Sunday the gap is minutes.

## Evidence (27 Dec 2026, main `9cc4b20c2b31c8cd1707ee3f528d18d94e63ddbd`)

- **The weekly table is week-bucketed.** `baselineWeekStarts(nowMs, windowDays)` (`shared/flowBaseline.ts:117-123`) returns four UTC Mondays: the current week's Monday and the three before it. Requests count when `weekKeyFor(toMs(request.createdAt), weeks)` finds their bucket (`server/flowBaseline.ts:127`, `:182`), and the off-directory data-quality row uses the same test (`:255-258`).
- **The no-transition row starts from a rolling 28 days.** `windowStartMs = nowMs - (weeks.length * WEEK_MS)` (`server/flowBaseline.ts:62`), and `asksWithoutTransition` filters on `toMs(request.createdAt) >= windowStartMs` (`:266-269`). Its comment (`:262-264`) and D-1313 say "the same in-window real-ask cohort as the weekly table".
- **The gap.** Earliest bucket start = current UTC week's Monday − 21 days; `windowStartMs` = now − 28 days. The difference is 7 days − (time since the current week's Monday 00:00 UTC): on 27 Dec 2026 12:00 UTC (Sunday) the buckets are `2026-11-30`, `2026-12-07`, `2026-12-14`, `2026-12-21`, `windowStartMs` is `2026-11-29T12:00Z`, and the gap is 12 h; on Mon 28 Dec 00:30 UTC the buckets are `2026-12-07` … `2026-12-28`, `windowStartMs` is `2026-11-30T00:30Z`, and the gap is 6 d 23 h 30 min (1–6 Dec asks). Every bucket start is on or after `windowStartMs`, so `loadTransitionsSince(windowStartMs)` already covers every in-bucket transition.
- **Reproduction on the real drizzle path.** With the `server/flowBaselineNoTransition.test.ts` fixture (users 1 real and 2, jobs 10 at `acme.com`, `operatorDomains: ["skipwait.me"]`), `nowMs = 2026-12-27T12:00Z`, no transitions, asks #101 at `2026-12-25T12:00Z` and #102 at `2026-11-29T15:00Z`: `buildFlowBaseline` returned `weeks[].asks` total **1** and `asks_without_transition` count **2**. Ask #102's `weekKeyFor` is `2026-11-23`, not a bucket, but it passes `createdAt >= windowStartMs`.
- **Not covered.** D-1313 (PR #5937) owns the real-ask scope only; its tests use asks at `NOW - 2 d`, `NOW - 1 d` and `NOW - 60 d`, never in the gap. No row in `docs/plans/rows/` and no open pull request names the bucket boundary or `weekKeyFor` in this row (checked 27 Dec 2026).

## What to build (`owns`)

- **`server/flowBaseline.ts`** — in `asksWithoutTransition` (`:266-269`), replace `toMs(request.createdAt) >= windowStartMs` with `weekKeyFor(toMs(request.createdAt), weeks) !== null`, keeping `isRealAsk(request, domain)` and `!transitionedIds.has(request.id)` unchanged. Leave `loadTransitionsSince(windowStartMs)` unchanged (earliest bucket start ≥ `windowStartMs`), and leave the row's label, hint and count definition unchanged; update the comment to name the bucket rule.
- **`server/flowBaselineNoTransition.test.ts`** — red-first tests: with `nowMs = 2026-12-27T12:00Z`, a real ask at `2026-11-29T15:00Z` adds 0 to `asks_without_transition` while an in-bucket real ask at `2026-12-25T12:00Z` counts 1 (before the change the pair counts 2); with `nowMs = 2026-12-28T00:30Z`, asks dated 1–6 Dec are excluded while an ask at `2026-12-07T00:00Z` counts; an earliest-bucket ask with a transition is still excluded; the seven-ask fixture stays 1.
- **`docs/plans/ADMIN-baseline-no-transition-buckets.md`** and **`docs/plans/rows/9000-ADMIN-baseline-no-transition-buckets.json`** — row state only.

**Not in scope:** no panel copy, API contract, schema, migration, switch, environment key, dependency, price, money-movement, login, identity, privacy, legal-text or ranking-order change. No shared file with another open lane.

## 10/10 precheck (D-437)

- **One window rule:** the no-transition row and the off-directory row now use the same `weekKeyFor` cohort as the weekly table on every day of the week, including a Monday head.
- **Truthful counts:** the row's count can be reconciled against the weekly table shown beside it; no ask outside the buckets is reported as in this window.
- **No UI change:** the row's label, hint and the panel's copy stay as they are.

## Acceptance

- Red-first tests in `server/flowBaselineNoTransition.test.ts` fail before the change (a gap ask counts) and pass after; existing `flowBaseline.test.ts`, `flowBaselineNoTransition.test.ts`, `flowBaselineEmail.test.ts` and `flowBaselineSource.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused Vitest files and `pnpm build` pass on the branch merged with current main; exact-head CI green.
- No panel copy, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `9cc4b20c2`: `shared/flowBaseline.ts:117-123`; `server/flowBaseline.ts:60-65, 127, 182, 255-258, 262-269, 273`; `server/flowBaselineNoTransition.test.ts`.
- History: D-1313 (ADMIN-baseline-no-transition-scope, PR #5937, commit `ddbfa45f5`); D-018; D-153.
- Checks: `docs/plans/rows/` and open pull requests, 27 Dec 2026; a vitest probe over the in-memory drizzle fixture returned weekly asks 1 and `asks_without_transition` 2.

## Status

- ADMIN-baseline-no-transition-buckets: done — 7148fb9f4 — DeepSeek · 3da6 — 2026-12-29 — branch agent/queue/admin-baseline-no-transition-buckets; `asksWithoutTransition` in `server/flowBaseline.ts` now filters on the weekly table's `weekKeyFor(toMs(request.createdAt), weeks) !== null` instead of `toMs(request.createdAt) >= windowStartMs`, keeping `isRealAsk`, `!transitionedIds.has(request.id)`, `loadTransitionsSince(windowStartMs)` and the row's label, hint and count definition unchanged; red-first tests in `server/flowBaselineNoTransition.test.ts` failed before the fix (Sunday gap pair counted 2, Monday-head 1-6 Dec asks counted 3) and pass after (8/8; focused 4 files 71/71); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `e87d23250`; unverified: live panel readback (landing held while live release lights 4, 5, 7 are red).
- ADMIN-baseline-no-transition-buckets: registered by CEO review (D-085, D-515 stand-in, money and funnel numbers focus) on `docs/ceo-review-baseline-no-transition-buckets-20261227`; renumbered to D-9000 / row 9000 on 28 Dec 2026 after main took D-1346 and D-6300 (ZCode · 1740); `todo`, no implementation yet.
