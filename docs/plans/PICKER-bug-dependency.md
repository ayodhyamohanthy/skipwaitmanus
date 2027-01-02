# PICKER-bug-dependency: a row may depend on a bug-issue row

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · PICKER-priority.** Decision: `docs/decisions/` entry for this row (CEO review, D-085, D-515 stand-in).

**Who it serves:** every session the picker hands work to, and through them every seeker and referrer waiting on a fix. When a queued row can only finish after a bug fix lands, the queue today cannot say so. The fix sits at P2 behind every P1 row and is never handed out, while the row that needs it is handed out again and again, re-checked and reported blocked.

## Evidence (2 Jan 2027; origin/main `c729da08ff`)

- **The edge cannot be written.** `validateAssignments` (`scripts/nextTaskCore.mjs:1253-1255`) refuses any `dependsOn` id that is not a row file (`task X: depends on unknown task Y`). Bug-issue rows (`BUG-<issue number>`, built from open issues by `bugIssueTasks`, `scripts/nextTaskCore.mjs:287`) are never row files.
- **So the D-509 dependency rule never reaches a bug fix.** `computePriorities` (`scripts/nextTaskPriority.mjs`) raises "a dependency of a P0 row" to P0 and "a dependency of a P1 row" to P1 through every open link. `docs/plans/PICKER-priority.md:55` records the consequence: bug-issue rows "are P2 unless their title starts with 'P0'".
- **The case that cost the queue on 1-2 Jan 2027.** `QA-live-chat-money-guard` (P1) has a live leg that can only pass after bug PR #7910 is live. #7910 is the demo seeker's card-lock fix; its head `b6e8a8867f` had every required check green, it was clean, and its claim was free from 2027-01-01T10:17Z until it merged at 2027-01-02T05:20Z, about 19 hours. `BUG-7875` ranked P2 while the queue held P0 11 · P1 42–43 · P2 7–8 · P3 5. A `--task BUG-7875` preview answered `NOT ELIGIBLE — BUG-7875 (P2)`.
- **What that did.** The waiting P1 row was reported blocked at 2027-01-01T23:53Z and 2027-01-02T03:38Z, ruled on at 03:54Z (PR #8131), and handed out as an unblock again at 04:57Z. It also held `AUDIT-chat-money-guard` (P1, in progress, PR #8129), which depends on it.
- **The only lever was per case.** A second unblock ruling (PR #8173) tried to name `BUG-7875` in a decision's `affects:` for a 14-day P1 through `recentlyNamed`, which also meant widening `scripts/decisionFileShape.test.ts` to admit `BUG-<issue>` tokens. It lost two decision-id races, and #7910 merged before it could land, so it was closed unmerged. The next row that waits on a bug pull request meets the same gap.

## What to build

1. **Validator.** `validateAssignments` accepts a `dependsOn` entry matching `^BUG-[1-9][0-9]*$` without a row file. Every other unknown id is still refused, and self-dependency and cycle checks still apply.
2. **Done when the issue is gone or fixed.** A `BUG-<n>` dependency counts as met when the bug row is done by the picker's existing evidence (`bugIssueFixEvidence`, D-548, D-993). It also counts as met when no bug row with that id is in the merged task list, because the issue is closed and `bugIssueTasks` no longer builds it. Apply this everywhere a dependency's doneness is read:
   - `unmetOf` (`scripts/nextTaskCore.mjs:1738`), where a missing row is unmet today;
   - the `doneIds` checks at `:2281`, `:2524`, `:2527` and `:2790`;
   - `computePriorities`' `done` set.
3. **Priority follows by itself.** Once the edge exists, `computePriorities` already raises the bug row to the dependent's level (`needed by P1 <row>`), because bug rows are in the task list it ranks. Add no new rule.
4. **Use it where it applies.** If at build time an open row waits on a bug row that is not yet done, give that row the `BUG-<issue>` edge in the same pull request, with `syncedTo` moved to the newest decision in the same commit. `QA-live-chat-money-guard` no longer needs one: `BUG-7875` reads done by #7910's fix evidence.
5. **Docs.** Replace `docs/plans/PICKER-priority.md:55` with the new rule. Add one line to `docs/plans/rows/_meta.json` `rules` only if that text describes `dependsOn`.

## Acceptance (red first, each in `scripts/nextTask.test.ts` or `scripts/nextTaskPriority.test.ts`)

- A row with `dependsOn: ["BUG-7875"]` validates. A row with `dependsOn: ["NOT-A-ROW"]` still fails with `depends on unknown task`.
- With a P1 row depending on an open bug row, `computePriorities` ranks the bug row P1 with the rule `needed by P1 <row>`, and an unrelated bug row stays P2.
- While the bug row is open and unfixed, the dependent row is `waiting` on the board and is never handed out as a build, unblock or landing (D-134). Once the bug row counts done by fix evidence, or has left the task list because its issue closed, the dependent row is handed out.
- An absent bug row never counts as unmet, so a closed issue never strands its dependents.
- The full `scripts/` suite, `pnpm check` and the queue checks stay green.

## Not in scope

- Any change to how bug rows are built, claimed, fixed or closed.
- Any change to D-509's levels or to `priority`/`priorityBy` overrides.
- Any runtime, product, price, money, login, identity, privacy or legal change.

## Rollback

Revert the pull request. Rows that name a `BUG-<n>` dependency then fail validation, so remove those edges in the same revert.

## Status

- PICKER-bug-dependency: registered — Claude Code · db76 — 2 Jan 2027 — CEO review (D-085, D-515 stand-in); row `todo`, no build yet.
