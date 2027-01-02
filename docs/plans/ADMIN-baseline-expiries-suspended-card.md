# ADMIN-baseline-expiries-suspended-card: the D-018 "Expiries, last 7 days" card reads 0 by construction while expiry is suspended

**Done · 1 Jan 2027 · `done` · Tier 2 · ROADMAP.** Landed by PR #7927 (merge `e7b05504f4`). [Decision](../decisions/D-1000000000007.md) · `agent/queue/admin-baseline-expiries-suspended-card` · no dependencies. Implementation needs a separate assignment.

**Human:** on `/admin/flow-health` the D-018 Baseline panel opens its five-card row with **Expiries, last 7 days** and the detail "N unclaimed asks expired in the window". Since `ASK_NO_EXPIRY_ENABLED` is a constant `true` (`shared/askNoExpiry.ts:15`, on since 2026-11-27 at `06d91deedc`, D-174), nothing can expire: the sweep and both expiry paths return before writing an `expire` transition. The 28-day window has held no such event since 25 Dec 2026, so the card reads 0 on every load and will keep reading 0 while the switch stays on, looking like a healthy market rather than a suspended clock.

## Evidence (31 Dec 2026; origin/main `3573c1ec4bb012c3eed99e5171b5639bbc8b4bb5`; code read)

- **Expiry is off in code.** `shared/askNoExpiry.ts:15` `export const ASK_NO_EXPIRY_ENABLED = true;` — a compile-time constant, not a runtime flag — turned on with `ASK_RECONFIRM_ENABLED` on 2026-11-27 at `06d91deedc` (`D-174-no-expiry-release`, D-174, D-193 (5), D-411).
- **No expire transition can be written while it is true.** `server/askExpirySweep.ts:88` returns `{ processed: 0, failed: 0, skipped: "ask expiry suspended (D-174)" }`; `server/db.ts:4382` (`expireStalePendingReferralRequest`) returns before the shelf-life check; `server/db.ts:4491` (`reconcileExpiredPendingReferrals`) returns `{ expiredRequestIds: [] }`. The `action: "expire"` writes at `server/db.ts:4400`, `:4410`, `:4421`, `:4436` all sit behind those returns.
- **The baseline still counts them.** `server/flowBaseline.ts:146-157` counts every `action === "expire"` transition for a real ask into `expiries.total` and `expiries.last7Days`; `:303` returns `expiries: { total, last7Days }` in the payload; `server/flowBaseline.test.ts:172` pins the card as "the sweep's own expire event".
- **The panel still headlines it.** `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:61` renders `<OpsMetric label="Expiries, last 7 days" value={number(baseline.expiries.last7Days)} detail={`${number(baseline.expiries.total)} unclaimed asks expired in the window.`} />` as the first of five cards in the `gdesk:grid-cols-5` row (`:60`), and nothing in the panel says expiry is suspended.
- **Why it is zero now, and stays zero.** The window is four UTC weeks; the switch went on 2026-11-27, 28 days before 25 Dec 2026. From that date both numbers in the window are 0 by construction for as long as the switch is on. `ADMIN-baseline-expiries-scope` (D-907, done) fixed which expire events count, not that none can occur.
- **The panel can read the switch.** The same file already imports shared constants to decide what to render (`REVERSE_TRIAL`, `REVERSE_TRIAL_ON_OFFER` from `@shared/planCatalog`, `:10-11`).
- **Not covered** (31 Dec 2026; `docs/plans/rows/` — every `ADMIN-baseline-*` row — `docs/decisions/` and every open pull request's changed files checked): `ADMIN-baseline-expiries-scope` (D-907) and `ADMIN-baseline-hired-outcome` (D-736) own the counting and the weekly outcome classification, `ADMIN-baseline-subscriber-scope` and `ADMIN-baseline-operator-subdomain-scope` own other D-018 cards, `ADMIN-coverage-gaps-zero-column` (D-11000000000) is done; no row, packet or open pull request names the Expiries card under no-expiry.

## What to build (`owns`)

`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, this packet and its row file.

- **`client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx`** — import `ASK_NO_EXPIRY_ENABLED` from `@shared/askNoExpiry` and render the "Expiries, last 7 days" `OpsMetric` (`:61`) only when `!ASK_NO_EXPIRY_ENABLED`. Keep the other four cards, the grid, the weekly table (its "Expired" column is an outcome classification, not a transition count), the API payload's `expiries` block and every other panel unchanged. When expiry is turned back on, the card returns by itself.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** — red-first pin that the Baseline panel renders no "Expiries, last 7 days" card while the shipped constant is true and still renders the other four cards, plus a case with the switch false (a mocked `@shared/askNoExpiry`, or an optional prop defaulting to the constant) showing the card returns with the same label and detail.
- **This packet** and its row file.

**Not in scope:** the server (`server/flowBaseline.ts`, `server/flowBaselineSource.ts`, `server/flowBaseline.test.ts`), the `expiries` payload field, `shared/askNoExpiry.ts` or `ASK_RECONFIRM_ENABLED`, the weekly table's "Expired" column, other baseline cards and panels, schema, migration, switch flip, environment key, dependency, price, money rule, login, identity, privacy, legal text or ranking order.

## Red-first check (fails before the change)

The new "no Expiries card while suspended" pin fails on main (the card renders) and passes after the gate; the other-four-cards pin and the flag-false case keep the rest of the panel honest. Existing `flowHealth.goal.test.tsx` cases stay green.

## 10/10 precheck (D-437)

- **The founder on desk and phone:** the five-card row shows four numbers that can move; the layout keeps its grid and wraps the same way at 390.
- **Truth (D-153):** no card states a count the code can no longer produce; the weekly table keeps its historical outcome column.
- **Privacy:** display-only; the same aggregate payload is read, no person, email or request text appears.
- **No new cost or risk:** one conditional around one card; no query, schema, switch, dependency or capture change.

## Acceptance

- With the shipped constant true, the Baseline panel renders the other four cards and no "Expiries, last 7 days" card; with the switch false the card renders unchanged.
- `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` and the admin-ops suites are green; `pnpm check` and required CI on the exact head pass (D-082).
- No change to `server/flowBaseline.ts`, the `expiries` payload, the weekly table, other cards and panels, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `3573c1ec4bb012c3eed99e5171b5639bbc8b4bb5`: `shared/askNoExpiry.ts:15`; `server/askExpirySweep.ts:88`; `server/db.ts:4382`, `:4491`, `:4400-4436`; `server/flowBaseline.ts:146-157`, `:303`; `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:10-11`, `:60-61`.
- Tests: `server/flowBaseline.test.ts:172`, `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`.
- Decisions: D-1000000000007, D-018, D-174, D-193, D-411, D-907, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-baseline-expiries-suspended-card: todo — registered by CEO review (D-085, D-515 stand-in — the money and funnel numbers: D-018 panel, D-054 analytics, D-065 money check), 31 Dec 2026, origin/main `3573c1ec4bb012c3eed99e5171b5639bbc8b4bb5`.
- ADMIN-baseline-expiries-suspended-card: verification re-sync — GPT-6 Astra · 43cb — 2027-01-01 — merged PR #7590 (merge `1009e77669`, 18 required checks green) is the CEO-review registration only: its three files are `docs/decisions/D-1000000000007.md`, this packet and its row, no code or test file. The build leg is still open on main `7dc427d0e2`: `client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx:61` still renders the "Expiries, last 7 days" card unconditionally, the file has no `ASK_NO_EXPIRY_ENABLED` import (0 matches) and `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` carries no suspended-card pin; live API commit `4391d026b1`, `/admin/flow-health` answers 200 as a client-rendered admin-gated shell so no authenticated live panel readback was made. Row kept `todo`; its branch moved to the fresh carrier `agent/queue/admin-baseline-expiries-suspended-card-20270101` so the merged registration PR does not hand this same verification out again; the build acceptance in this packet is the remaining leg.
- ADMIN-baseline-expiries-suspended-card: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 4a86 — 2027-01-01 — branch agent/queue/admin-baseline-expiries-suspended-card-20270101
- ADMIN-baseline-expiries-suspended-card: landing — Claude Code · db76 — 2027-01-01 — took over the quiet landing of PR #7927, merged current main, and made the desktop Baseline grid follow the card count (four columns while expiry is suspended, five once it returns) so hiding the card leaves no empty column; admin-ops suites 13 files / 245 tests, `tsc --noEmit` and the design-token audit green.
- ADMIN-baseline-expiries-suspended-card: done — Claude Code · db76 — 2027-01-01 — PR #7927 merged as `e7b05504f4` (main CI 53156475263 green); API and web live on `e7b05504f4` (web run 53162301375, built 16:00 UTC). The live chunk `GoalAdminFlowHealth-CgSkS-EP.js` renders `baseline-cards` as `grid gap-4 gdesk:grid-cols-4` with the Expiries card compiled to `null`; a signed-in admin screenshot needs an admin session.
