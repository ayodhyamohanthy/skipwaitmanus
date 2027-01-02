---
id: D-3305000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002
date: 2027-01-02
status: active
affects: PICKER-bug-dependency
---
**CEO review (D-085, D-515 stand-in): register PICKER-bug-dependency. A row may depend on a bug-issue row (`BUG-<issue>`), so D-509's "a dependency of a P1 row is P1" reaches the bug fix a P1 row waits on, and the waiting row is not handed out until that fix is done or its issue closes.**

CEO review under D-085 and D-515 (the picker's stand-in when nothing else was eligible), with D-509, D-134, D-200, D-548 and D-993. Registration only: one Tier 2 picker row and its packet; no code, runtime, price, money, login, identity, privacy or legal change.

## What was checked

- **Money and funnel (the review's starting focus).** The D-018 panel, the D-054 analytics and the D-065 money-check findings are admin reads, and this session has no admin sign-in. The newest read-only `db-read.yml` run (53114817851, 2027-01-01T08:44Z) was a jobs-facet query-plan read, not funnel counts. So this review measured no money or funnel number and claims none. The last recorded money-check and funnel rows are `MONEY-check-*` (done) and `FUNNEL-ref-scope` (registered 2 Jan, open), and no new evidence beyond them was found.
- **The board at 05:05Z (origin/main `c729da08ff`).** Every priority was green or waiting. The one pattern with hard evidence of cost was the one registered here.

## The gap

`validateAssignments` (`scripts/nextTaskCore.mjs:1253-1255`) refuses a `dependsOn` id that is not a row file, and bug-issue rows never are. So a row cannot say "I need this bug fix". The rule that raises a P1 row's dependency to P1 never reaches the fix, and the fix ranks P2 (`docs/plans/PICKER-priority.md:55`).

On 2 Jan 2027 this held `QA-live-chat-money-guard` (P1), and through it `AUDIT-chat-money-guard` (P1, PR #8129). The live leg waited on bug PR #7910: head `b6e8a8867f`, every required check green, clean, claim free from 2027-01-01T10:17Z until it merged at 2027-01-02T05:20Z, about 19 hours. A `--task BUG-7875` preview answered `NOT ELIGIBLE — BUG-7875 (P2)` against P0 11 · P1 42 · P2 8 · P3 5. The waiting row was reported blocked twice and ruled on once (PR #8131); a second ruling (PR #8173) tried naming the bug row in a decision's `affects:` for a 14-day P1, lost two decision-id races and was closed unmerged once #7910 had merged.

## Ruling

Register `PICKER-bug-dependency` (packet `docs/plans/PICKER-bug-dependency.md`):

- `dependsOn` accepts `BUG-<issue>`.
- Such a dependency is met when the bug row is done by existing fix evidence, or has left the task list because its issue closed.
- Priority inheritance then follows with no new rule.
- The same pull request gives the edge to any open row that is still waiting on a bug row that is not done; `QA-live-chat-money-guard` no longer is.

## Rating and counterargument (D-023)

7/10. It removes a whole class of queue stalls with a small, testable picker change, and turns two per-case rulings into one rule. It is not higher because the observed cost so far is one chain of two P1 rows. The rest of the case is the pattern, not yet a count.

**Strongest counterargument:** a bug issue can close without a fix (a duplicate, or "not reproducible"), and counting an absent bug row as met would then release the dependent row early. It still lands: the dependent row's own acceptance is what proves the outcome. A released row that fails its live leg goes back to the board with evidence, which costs one check. Today's behaviour, a dependent that can never be released, costs every session that is handed it.

**What would change the rating:** a count of other open rows waiting on bug pull requests (higher), or a cheaper existing mechanism that already expresses the edge (lower; none was found in `scripts/nextTaskCore.mjs`, `scripts/nextTaskPriority.mjs` or the row schema's `TASK_KEYS`).

Affects tasks: PICKER-bug-dependency
