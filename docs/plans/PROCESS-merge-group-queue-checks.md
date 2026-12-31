# PROCESS-merge-group-queue-checks

## State and scope boundary

Tier 1, lane `process-merge-group-queue-checks`, branch `agent/queue/process-merge-group-queue-checks`. D-1266 registered this row (registration changed no `ci.yml` or script) to record why the two queue checks cannot be required on `main` while they run only on `pull_request`, what has to be true before they can be, and what covers the same ground in the meantime. The build adds the merge_group path to both checks and their tests; the live merge-group proof still cannot run on this user-owned repository.

## The defect

`.github/workflows/ci.yml` defines four queue-check jobs, each gated on the pull-request event at D-1266 registration:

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

## What was built (26 Dec 2026)

- `.github/workflows/ci.yml`: `queue-shared-file-drift` and `queue-decision-ids` now run on `merge_group` as well as `pull_request`; the duplicate-id job checks out full history (`fetch-depth: 0`) so it can resolve the group's entries from `merge_group.base_sha..head_sha`. The other two queue jobs stay `pull_request` only.
- `scripts/sharedFileDrift.mjs`: on a `merge_group` event it reads `merge_group.base_sha` and `head_sha` from `GITHUB_EVENT_PATH`, recovers the entry heads from the merge commits on the group's first-parent chain (`mergeGroupEntryHeads`, with a single-entry head fallback), and applies the existing branch rule to each entry against `base_sha`. An unreadable payload or group history fails closed. The pull-request and local paths are unchanged.
- `scripts/decisionIdCollision.mjs`: on a `merge_group` event it lists open pull requests, takes the entries whose head commits are reachable from `head_sha` and not from `base_sha` (`entriesInGroup`), and fails when two entries in the group claim one id (`mergeGroupCollisions`; later opener renumbers, a tie fails both) or an entry claims an id an earlier open pull request outside the group already claims. List endpoints paginate. The pull-request path keeps its rule.
- Tests: `scripts/sharedFileDrift.test.ts` adds `mergeGroupOf`, `mergeGroupEntryHeads`, a two-entry append group that passes, a group whose entry drops a line main added after its fork that fails naming the entry, an unreadable payload that fails closed, and a workflow-condition pin. `scripts/decisionIdCollision.test.ts` adds `entriesInGroup`, `mergeGroupCollisions` including two entries claiming one id, a real group commit range driven through `checkMergeGroup` with the GitHub API stubbed (two entries claiming one id fails naming the later one, a clean single entry passes, an earlier outside claimant fails the entry), and a workflow-condition pin.
- Evidence, 26 Dec 2026: `./node_modules/.bin/vitest run scripts/sharedFileDrift.test.ts scripts/decisionIdCollision.test.ts scripts/ciMarkerSkip.test.ts scripts/reviewGate.test.ts --maxWorkers=1` → 4 files, 144 tests passed.

## Remaining acceptance (owner)

- **No live `merge_group` run can exist on this repository today.** It is owned by a user account (`ayodhyamohanthy`, GraphQL `owner.__typename: User`); GitHub's `repository.mergeQueue(branch: "main")` answered `null` on 26 Dec 2026 and ruleset 25433342 carries no `merge_queue` rule. D-1267 records that the merge queue is unavailable on a user-owned repository.
- Therefore acceptance item 1 (a `merge_group` run showing both checks with a conclusion) and item 3 (adding the two contexts to ruleset 25433342's required set, which is the owner's per D-200 (6)) are unverified and unapplied. Release condition: the owner makes a merge queue available (organization-owned repository/plan), a `merge_group` run shows both checks reporting a conclusion, and the owner adds the two contexts to ruleset 25433342 quoting that run. Until then the two checks stay advisory on `pull_request`.

## Status

- PROCESS-merge-group-queue-checks: in progress — DeepSeek V4.1 Flash 1214 · 177a (takeover from ZCode DeepSeek · 1136, D-520 (3)) — 2026-12-26 — branch `agent/queue/process-merge-group-queue-checks` — built the merge_group paths in `.github/workflows/ci.yml`, `scripts/sharedFileDrift.mjs`, `scripts/decisionIdCollision.mjs` and their tests; merged `origin/main` `02a23fe0c` (includes the `lastFullReadAt` journey fix `c01b03832`) to clear the red e2e shards; focused suites 144/144; live merge_group run and ruleset addition remain owner-blocked (`mergeQueue` null on the user-owned repo) — row parked at `owner`.
