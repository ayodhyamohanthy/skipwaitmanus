---
id: D-PENDING
date: 2026-12-26
status: active
affects: PROCESS-decision-id-assign-at-land
---
**Register `PROCESS-decision-id-assign-at-land`: the D-1275 assign-at-merge step is manual, so a merged `D-PENDING` decision file turns main red until someone runs the assigner by hand — run `node scripts/decision-id-assign.mjs` in the land path (auto-land and the land steps) so the id is assigned where the pull request lands (changeable; rated 7/10).**

CEO review under D-085, D-515 (stand-in, uncovered bug issues focus), D-1275, D-1037, D-324, D-153, D-434 and D-200. Register [PROCESS-decision-id-assign-at-land](../plans/PROCESS-decision-id-assign-at-land.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 26 Dec 2026 (main `b0360b59e`)

**The rule.** D-1275 made a decision file assign-at-merge: a branch opens `docs/decisions/D-PENDING-<slug>.md` with `id: D-PENDING`, `scripts/decision-id-assign.mjs` gives it the next free id at merge time, `scripts/decision-id-check.mjs` refuses a placeholder on `origin/main`, and a pull request may carry a placeholder and stay green (D-1037 (3)).

**Two merges in one hour left placeholders on main.**

- PR #5699 merged at 06:25:33Z (manual merge, auto-merge off) carrying `docs/decisions/D-PENDING-refer-otp-landing-repeat.md`.
- Main CI run `51909937720` on `2a5388bdd` failed the unit job (shard 1/1) at `scripts/decisionIdAssign.test.ts:115` ("origin/main carries no pending decision file"): expected `[]`, received `["docs/decisions/D-PENDING-refer-otp-landing-repeat.md"]`. Every other test passed (33,161 passed, 1 failed).
- PR #5719 merged at 07:04:41Z (auto-merge) carrying `docs/decisions/D-PENDING-growth-perf-budget-enforce.md`.
- Fix-main PR #5724 (lock `agent/queue/fix-main-2a5388bd`) assigns D-1285 and D-1286 to the two pending files.

**Nothing in the land path runs the assigner.** `scripts/autoLand.mjs` and the land steps in `scripts/nextTaskText.mjs` never mention `decision-id-assign` or `D-PENDING` (grep, 26 Dec 2026); `docs/decisions/README.md` rule 2 says "At merge time run `node scripts/decision-id-assign.mjs`" with no owner in the land path. The placeholder rule is therefore enforced only after the merge, as a red main: every landing is held (D-324) until a fix-main lands the ids.

**No row or open PR covers it.** The board (1,580 rows) and open pull requests were checked 26 Dec 2026; `PROCESS-decision-id-allocation` built the assign-at-merge mechanism and `PROCESS-decision-ids-read-files` made the assigner read decision files, and neither wires the assigner into the land path.

## (2) Ruling

Register Tier 2 row `PROCESS-decision-id-assign-at-land` (lane `process-decision-id-assign-at-land`, branch `agent/queue/process-decision-id-assign-at-land`, packet `docs/plans/PROCESS-decision-id-assign-at-land.md`, task row `docs/plans/tasks/1480-PROCESS-decision-id-assign-at-land.json`, `syncedTo: D-1283`, `dependsOn: []`, owns `scripts/autoLand.mjs`, `scripts/nextTaskText.mjs`, `scripts/decision-id-assign.mjs`, `scripts/autoLand.test.ts`, `scripts/decisionIdAssign.test.ts`, the packet, its task row file and `docs/plans/assignments.json`):

- **Auto-land runs the assigner before merge.** When a landing candidate adds a `docs/decisions/D-PENDING-*.md` file, `scripts/autoLand.mjs` runs `node scripts/decision-id-assign.mjs` on the branch against `origin/main`'s register, commits the rename and `id:` rewrite, pushes, and only then turns auto-merge on. A candidate with no pending file is untouched.
- **The land steps say the same.** `landSteps` and `packetLandSteps` in `scripts/nextTaskText.mjs` tell the lander to run the assigner on the branch and push before merging when the pull request adds a pending decision file.
- **Red-first tests** in `scripts/autoLand.test.ts` and `scripts/decisionIdAssign.test.ts`: a candidate adding a pending file gets the next free id above main's register before merge; a candidate with no pending file is untouched; a pending file whose slug collides with an id assigned on main takes the next free id.
- Keep D-1037 (3): a pull request may still carry a placeholder and stay green. No change to the placeholder rule, the register's file-per-decision shape, or any landed decision's id.
- No product, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 7/10, and the case against

A merged `D-PENDING` file turns main red and holds every landing until a fix-main lands the ids; two merges in one hour did exactly that, and the fix is bounded to the land path that already knows the pull request's files. Rated 7 not 8 because the failure needs a merge that forgets the manual step, and the existing fix-main path recovers it.

**Strongest counterargument:** the assigner is one command and the lander can run it by hand, so wiring it into auto-land adds code to the picker for a step a careful lander already does. Answer: the step was forgotten twice in one hour by two different land paths (a manual merge and an auto-merge), and the cost is a red main that holds every landing; the land path is where D-1275 says the id is assigned.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration. No report is rewritten; no block is lifted.

Affects tasks: PROCESS-decision-id-assign-at-land
