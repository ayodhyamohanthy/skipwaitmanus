# Packet PROCESS-scorecard-issue-matching — synthetic issue tasks in the weekly scorecard

Tier 3 · D-166 · lane `process-scorecard-issue-matching`

## Goal

Keep the weekly scorecard's product-merge routing count accurate. D-409 adds picker-issued synthetic work for eligible automated bug and UX issues; those `BUG-N` tasks are not static rows in `docs/plans/assignments.json`. The scorecard currently counts the valid BUG-1798 fix (#1805) as an unmatched product merge.

## Current evidence

On main `43e23099`, `node scripts/scorecard.mjs` reports one unmatched product merge, #1805. The merged PR branch is `agent/bug/1798-live-qa-employer-employer-account-menu-button-account-menu-is-not-visible`, its body uses the non-closing `Refs #1798` form, and the official claim and landed report are on the task/report refs. Post-fix signed-in Live QA run [46478522328](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46478522328) passed on web `00eb6acb`; the automation then closed issue #1798. D-409 describes this synthetic issue lifecycle and the later matching QA close.

## Decisions and constraints

- D-166: report product merges without a matching queued task; do not hide an unregistered merge.
- D-409: eligible open issues are synthetic picker work on stable `agent/bug/<number>-<slug>` branches; the PR uses non-closing `Refs #<number>`; a later matching Live QA pass closes the issue.
- D-200/D-370: current queue and required-CI rules remain unchanged. No review, CI, issue eligibility, or release gate is waived.
- No product/runtime, price, login, privacy, money, workflow, deployment, provider, migration, secret, or feature-flag change.

## Scope

Owned files:

- `scripts/scorecard.mjs`
- `scripts/scorecard.test.ts`
- `docs/plans/PICKER-scorecard-issue-matching.md`
- `docs/plans/PROCESS-gates.md`
- `docs/plans/README.md`

Do not change the picker, queue-gate policy, issue automation, required CI, or any product path.

## Required behavior

1. Preserve static assignment-row matching exactly.
2. Treat a `BUG-N` PR as queued work only when the task identity is evidenced by the official synthetic-issue lifecycle: the stable issue branch and exact non-closing `Refs #N` association agree, and the official task claim/report evidence identifies the same `BUG-N`. A branch name, issue reference, or matching title by itself never proves a claim.
3. A closed issue is not automatically invalid: under D-409, a matching post-fix Live QA pass closes the issue. Read the available durable picker/report evidence rather than requiring the issue to remain open after landing.
4. If required issue/task evidence is missing, mismatched, or unreadable, fail closed: keep the merge untracked or report it as unknown where the current scorecard contract requires. Never turn an unreadable source into a match.
5. Do not add unbounded GitHub reads. Reuse existing scorecard/queue evidence where possible and bound any issue read to candidate `agent/bug/` product PRs in the existing 100-PR sample.
6. Report the same aggregate format and keep personal data out of the output.

## Tests

Add deterministic classifier cases proving:

- a static assignment row remains matched;
- an official synthetic issue task with matching branch, `Refs #N`, claim and landed-report evidence is matched even when the issue is now closed after QA;
- branch-only, reference-only, mismatched issue/task IDs, absent claim/report, and unreadable evidence do not become matched;
- existing product, docs-only, Tier 1 and unknown-diff scorecard counts do not change.

No test should assert implementation source text or only echo a configured default. The tests must catch a plausible false-positive match and a false-unmatched dynamic task.

## Verification

Run the focused scorecard test file, `pnpm check`, and the existing D-166 decision/queue contract checks named by the changed tests. Confirm the real #1805/BUG-1798 fixture is classified as routed without weakening any negative case. No browser, production write, live QA, money action, or deployment is part of this packet.

## Acceptance

The scorecard counts a verified picker-claimed synthetic issue PR as queued work, leaves lookalike/unverifiable PRs unmatched or unknown, and preserves all existing metrics and required gates. The packet does not retroactively authorize a merge or close an issue.
