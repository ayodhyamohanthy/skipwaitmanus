# ADMIN-funnel-drafted-share-copy: the funnel footnote says percentages start at “Seen” while “Drafted a request” shows one

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1423.md) · `agent/queue/admin-funnel-drafted-share-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** The founder reads the activation funnel and sees "Drafted a request — 4 — 80%" above "Seen by a verified referrer", with a footnote that says percentages only start at "Seen" and are a share of the previous request step. The drafted percentage is actually drafted accounts over the Signed in count, and nothing on the panel says so.

## Evidence (28 Dec 2026; main `17c2c4650`)

- **Builder.** `shared/activationFunnel.ts:353-362` computes `conversionPct` for every measured step except `sign_in` and `request_sent` from `previous`, then sets `previous = count`; after `sign_in` (`people.size`, `:345`) the `ask_drafted` step (`drafters.size`, `:346`, measured since D-1325) gets `Math.round(100 * drafters / people)`. `people` is distinct seeker-plane people from auth events including email/masked/anonymous keys (`:248-270`); `drafters` is distinct signed-in accounts from `ask_draft.saved` rows (`:328-341`). Step order `:36-44`: visit, sign_in, ask_drafted, request_sent, seen_by_referrer, accepted, referred.
- **Probe** (28 Dec 2026, main `17c2c4650`, 5 seeker `auth.password_sign_in` events for accounts 1-5 and 4 `ask_draft.saved` rows for accounts 1-4, empty `visitCounts`): `[["visit",true,0,null],["sign_in",true,5,null],["ask_drafted",true,4,80],["request_sent",true,0,null],["seen_by_referrer",true,0,null],["accepted",true,0,null],["referred",true,0,null]]`.
- **Panel.** `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:50-54` `stepRate` renders `${conversionPct}%` for any measured step other than `sign_in`/`request_sent` with a non-null percentage; `:865-877` in `flowHealth.goal.test.tsx` pins the rendered "Drafted a request" row with `count: 4, conversionPct: 80` and the cell "80%". `:138` still says `From “Seen” onward, each percentage is a share of the previous request step.`
- **Prior context.** `docs/plans/ADMIN-funnel-ask-drafted.md:36` kept the footnote "as written" when the drafted step was not yet rendered; no row, packet or open PR (checked 28 Dec 2026) names the footnote or the drafted percentage since. `ADMIN-funnel-drawer-counters` (D-1365, PR #6161) adds counter counts below the table and leaves the footnote; `ADMIN-funnel-seen-referrer` (row 1650) is the Seen step's count.

## What to build (`owns`)

- **`client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx`** — replace the footnote at `:138` with a sentence that says truthfully that the "Drafted a request" percentage is a share of the "Signed in" count and that from "Seen" onward each percentage is a share of the previous request step. Keep the panel subtitle's drafted-source sentence, the step table, `stepRate`, counts and percentages unchanged.
- **`client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`** (red first) — pin the new footnote text on the rendered panel; keep the measured-drafted (80%) and not-measured cases green.
- **`docs/plans/ADMIN-funnel-drafted-share-copy.md`** and **`docs/plans/rows/1663-ADMIN-funnel-drafted-share-copy.json`** — row state only.

**Not in scope:** no change to `shared/activationFunnel.ts`, the builder, `stepRate`, the counts, the percentages, the API shape, the panel subtitle, or any server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** the footnote describes the percentage the reader sees, including its denominator; no number changes.
- **Any admin reader, desktop and phone:** the sentence sits under the same table at every width; no layout or overflow change.
- **Empty, error, offline:** the panel's existing loading, error, empty and not-measured states are unchanged.
- **Privacy:** no data change.

## Acceptance

- Red-first `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx` fails before the change (the new footnote text is absent) and passes after; existing `flowHealth.goal.test.tsx` cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `pnpm vitest run client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback of the panel after deploy, or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `17c2c4650`: `shared/activationFunnel.ts:36-44,248-270,328-362`; `client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx:50-54,120,132-138`; `client/src/pages/goal/admin-ops/flowHealth.goal.test.tsx:865-877`; `docs/plans/ADMIN-funnel-ask-drafted.md:36`.
- Packets and decisions: D-054, D-937, D-1325, D-1365, D-1423, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ADMIN-funnel-drafted-share-copy: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — branch agent/queue/admin-funnel-drafted-share-copy
- ADMIN-funnel-drafted-share-copy: done — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 7c3d — 2026-12-28 — PR #6257; the funnel footnote now reads "The “Drafted a request” percentage is a share of the “Signed in” count. From “Seen” onward, each percentage is a share of the previous request step."; red-first test f8497259c failed (footnote absent), fix 7af12ae4f; focused flowHealth 55/55, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; live readback pending release.
