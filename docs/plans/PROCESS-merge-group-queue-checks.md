# PROCESS-merge-group-queue-checks

## State and scope boundary

Tier 1, lane `process-merge-group-queue-checks`, branch `agent/queue/process-merge-group-queue-checks`. Registration only: this row does not change `ci.yml` or either script. It records why the four `queue checks (...)` jobs cannot be required on main today, what has to be true before they can be, and what covers the same ground in the meantime.

## The defect

`.github/workflows/ci.yml` defines four queue-check jobs, each gated on the pull-request event:

| job | line | condition |
| --- | --- | --- |
| `queue checks (branch naming retired 20 Dec 2026)` | 87 | `if: ${{ github.event_name == 'pull_request' }}` |
| `queue checks (shared files keep main's lines, D-868)` | 106 | same |
| `queue checks (no two pull requests claim the same decision id)` | 124 | same |
| `queue checks (deploy migrations keep the guarded form)` | 150 | same |

A merge-queue entry is validated on a `gh-readonly-queue/main/...` ref with `event_name == 'merge_group'`. On that ref none of the four jobs starts, so none of the four statuses is reported. A required check whose status is never reported does not fail - it waits, and the queue entry waits with it. Adding any of them to a ruleset's required set today would stop every merge on the repository with no error to read.

## Why it is not a one-line condition

The duplicate-id check reads `github.event.pull_request.number` (`ci.yml:131`) and hands it to `scripts/decisionIdCollision.mjs`, which compares the ids *this* pull request adds against every other open pull request's. A `merge_group` payload carries no pull request number: it carries `merge_group.head_sha`, `merge_group.base_sha` and the group's ref. The script needs a merge-group path that identifies the entries in the group, and a test for it, before the condition is widened.

The drift check (`scripts/sharedFileDrift.mjs`, D-868) compares the branch against main. On a group ref the branch is already main plus the entries, so the comparison has to be redefined rather than merely allowed to run.

## What covers the ground meanwhile

Inside the merge queue, two entries that both add `docs/decisions/D-1265.md`, or an entry whose copy of `docs/plans/assignments.json` drops lines main carries, produce a real conflict when the group ref is built, and the entry is ejected. That is the same outcome as the check failing, by a different mechanism, and it is not the same evidence: an ejection names a conflict, not the rule that was broken. This row exists so that difference is not quietly treated as covered.

## Acceptance

- A `merge_group` run of `CI` shows both checks reporting a conclusion (success or failure) rather than being absent, proven by reading the run's job list for a queued entry.
- `decisionIdCollision.mjs` has a merge-group test that fails when two entries in the same group claim one id.
- Only then are the two contexts added to ruleset 25433342's required set, in a change that quotes the merge-group run that proved them.
