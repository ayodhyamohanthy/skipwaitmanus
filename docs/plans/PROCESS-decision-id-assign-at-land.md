# PROCESS-decision-id-assign-at-land: the assign-at-merge step is manual, so a merged D-PENDING file turns main red

CEO review (D-085; D-515 stand-in, uncovered bug issues focus; D-1275, D-1037, D-324, D-153, D-434, D-200) on the
board's open work, 26 Dec 2026. The picker handed this session the CEO review because the landing slot was held.

## Measured, 26 Dec 2026

D-1275 (25 Dec) made a decision file assign-at-merge: a branch opens `docs/decisions/D-PENDING-<slug>.md` with
`id: D-PENDING`, `scripts/decision-id-assign.mjs` gives it the next free id at merge time, and
`scripts/decision-id-check.mjs` refuses a placeholder on `origin/main`. A pull request may carry a placeholder and
stay green (D-1037 (3)). The step that runs the assigner is manual, and nothing in the land path runs it:

- **PR #5699** merged at 06:25:33Z (manual merge, auto-merge off) carrying
  `docs/decisions/D-PENDING-refer-otp-landing-repeat.md`.
- **Main CI run 51909937720** on `2a5388bdd` failed the unit job (shard 1/1) at
  `scripts/decisionIdAssign.test.ts:115` ("origin/main carries no pending decision file"): expected `[]`, received
  `["docs/decisions/D-PENDING-refer-otp-landing-repeat.md"]`. Every other test passed (33,161 passed, 1 failed).
- **PR #5719** merged at 07:04:41Z (auto-merge) carrying
  `docs/decisions/D-PENDING-growth-perf-budget-enforce.md`.
- **Fix-main PR #5724** (lock `agent/queue/fix-main-2a5388bd`) assigns D-1285 and D-1286 to the two pending files.
- `scripts/autoLand.mjs` and the land steps in `scripts/nextTaskText.mjs` never mention `decision-id-assign` or
  `D-PENDING` (grep, 26 Dec 2026); `docs/decisions/README.md` rule 2 says "At merge time run
  `node scripts/decision-id-assign.mjs`" with no owner in the land path.

So the placeholder rule is enforced only after the merge, as a red main: every landing is held (D-324) until a
fix-main lands the ids. Two merges in one hour did exactly that.

## The change

Run the assigner in the land path before the merge, so the id is assigned where the pull request lands (D-1275's
own rule):

- **`scripts/autoLand.mjs`**: when a landing candidate adds a `docs/decisions/D-PENDING-*.md` file, run
  `node scripts/decision-id-assign.mjs` on the branch (against `origin/main`'s register), commit the rename and
  `id:` rewrite, push, and only then turn auto-merge on. A candidate with no pending file is untouched.
- **`scripts/nextTaskText.mjs`** (`landSteps` and `packetLandSteps`): tell the lander to run the same command on the
  branch and push before merging when the pull request adds a pending decision file.
- **Red-first tests** in `scripts/autoLand.test.ts` and `scripts/decisionIdAssign.test.ts`: a candidate adding a
  pending file gets the next free id above main's register before merge; a candidate with no pending file is
  untouched; a pending file whose slug collides with an id assigned on main takes the next free id.
- Keep D-1037 (3): a pull request may still carry a placeholder and stay green. No change to the placeholder rule,
  the register's file-per-decision shape, or any landed decision's id.

## Never

- No product code, copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch,
  environment key or dependency change.
- No renumbering of a landed decision, no weakening of `decision-id-check`, and no direct push to `main`.

## Acceptance

- Red-first tests fail before the change and pass after: the land path assigns the id before merge, and a
  candidate with no pending file is untouched.
- `pnpm check`, the focused `scripts/` suites and required CI pass on the exact head.
- A pull request that adds a `D-PENDING` file lands with `D-<id>.md` in the merge commit, and main's
  `scripts/decisionIdAssign.test.ts` stays green.

## Status

- PROCESS-decision-id-assign-at-land: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 15bb — 2026-12-26 — branch agent/queue/process-decision-id-assign-at-land
- PROCESS-decision-id-assign-at-land: registered by CEO review (D-515 stand-in) on 26 Dec 2026 from the two
  pending-file merges that turned main red; `todo`.
- PROCESS-decision-id-assign-at-land: re-synced to D-1290 (D-202) — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 8d89 — 2026-12-26 — read D-1284–D-1290 in full: D-1289 is this row's own registration and matches the packet; D-1284 (`AGENT-ACT-referral-share-card`), D-1287 (`FIX-unit-focusscope-teardown-timer`) and D-1288 (`EDGE-app-shell-status`) register other rows, and D-1285 (`GROWTH-perf-budget`), D-1286 (`REFER-otp-landing-repeat`) and D-1290 (`EXPLORE-real-device-paint`) rule on other rows; none changes this packet's rule, scope, owns or acceptance; no code change. `syncedTo: D-1290`.
- Evidence — PROCESS-decision-id-assign-at-land — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 15bb — 2026-12-26: branch `agent/queue/process-decision-id-assign-at-land` merged with `origin/main` `c45dcb5712`; red first 11 failing before the fix in `scripts/autoLand.test.ts` + `scripts/decisionIdAssign.test.ts`; focused 5 files / 289 passed / 1 skipped, autoLand+decisionIdAssign 52/52; `pnpm check` 0 · token audit OK · migration lint OK · deploy triggers OK · build 0; full local vitest 1781 files / 33253 tests passed under host Node 20.11, failed files re-run solo under Node 22 pass except 3 host-only process tests (missing git hooks templates; /var vs /private/var); required CI on Node 22 follows; no runtime, schema, migration, switch, env, dependency, price, money, login, identity, privacy, legal or ranking-order change.
