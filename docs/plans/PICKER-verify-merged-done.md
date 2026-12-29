# PICKER-verify-merged-done: a merged row shows `done` before D-986 can verify it

| Field | Value |
|---|---|
| Task / tier | `PICKER-verify-merged-done` / Tier 2 |
| Lane / branch | `picker-verify-merged-done` / `agent/queue/picker-verify-merged-done` |
| Depends on | none |
| Checked | main `10926aa89`, D-1348 |

## Why

On main `10926aa89`, `node scripts/next-task.mjs --status` prints **25 rows as `done · done` whose row file under
`docs/plans/rows/` still says `"status": "todo"`**, drops all 25 from the open priority counts, and prints **0 rows**
in D-986's `verify (merged PR)` state. Among them:

- **Recently merged own-branch pull requests.** `GUIDES-comparative-claim-guard` (row `1615`, PR #6023 merged
  13:45Z), `SEO-company-stuck-backoff` (#6036), `QA-device-accept-stability-ios` (#5967),
  `GROUP-notifications` (#5394), `EXPLORE-paged-location-copy` (#3619), `START-successfactors-catalog-preview`
  (#6044), `AGENT-ACT-company-response-time` (#6049), `DEPLOY-gate-poll-backoff` (#6048), `REFER-invite-share-stepup-dead-end`
  (#6051), `COMPANY-phenom-jobs-empty` (#5718), `PROCESS-decision-id-allocation` (#5657), `REFER-appshell-signin-nesting`
  (#5313), `DEPLOY-web-catch-up-no-retry` (#5385), `EXPLORE-real-device-paint` (#5846) and others.
- **A blocked report hidden as done.** `SUSPENDED-signin-ios-form`: row `1571` says `"status": "todo"`, its own
  branch PR #5869 merged at 13:46Z, its newest report is `blocked` (10:10Z), and the board still shows `done · done`
  with no report line.
- **Two P0 rows with no own-branch pull request.** `P0-container-capacity` (row `1480`) and
  `P0-api-slowdown-no-deploy` (row `1482`): status `todo`, no merged pull request from their branch
  (`gh pr list --head` empty), branch tips are ancestors of `origin/main` through the 23 Dec `batch: origin/agent/queue/…`
  merges, no report exists, and `P0-container-capacity`'s packet "Done when" still requires "the next live cutover at
  one request in flight records zero failed pages". The board shows both `done · done`.

The board's priority line on that run reads `P0 10 · P1 31 · P2 3 · P3 5 open` — every one of the 25 is missing
from it.

## Root cause

- **The loader skips the lookup D-986 added.** `scripts/next-task.mjs` `augmentTaskBranchPulls.ownPull`:
  `knownMerged` (git merged, tip in `mergedHeads`, or `mergedHeads.has(branch)`) sets `{skip: true}`, so
  `ownBranchPull` is never set for a branch already known merged. `mergedPrGap`
  (`mergedBranchPr && task.status !== "done" && !reportedLanded`) therefore stays null. `mergedHeads` is built from
  the newest 100 closed pull requests, where recent merges sit.
- **`done` wins the state race.** `scripts/nextTaskCore.mjs` `done: task.status === "done" || reportedLanded ||
  ((task.status === "todo" || packet) && landed)` makes `v.done` true for a todo row whose branch landed; `statusBoard`
  evaluates `if (v.done) state = … "done"` before `else if (v.mergedPrGap === "merged-pr-not-done") state = "verify
  (merged PR)"`; `level` is null when `state === "done" || v.done`; and `report` is hidden when `state === "done"`.
- **The unit test misses the loader fact.** `scripts/nextTask.test.ts` "keeps a merged PR whose live acceptance is
  still open as a verification re-sync…" calls `statusBoard` with `branches: new Map()` and no `mergedHeads`, so
  `landed` is false and `verify (merged PR)` appears; the real loader fills `mergedHeads` from merged PR heads.

No row or open pull request covers this (15 open PRs checked 27 Dec 2026; no row names the state or the loader skip).

## What to build

- **Set `ownBranchPull` for a known-merged branch.** In `augmentTaskBranchPulls`, when a `todo` row's branch is known
  merged, resolve its merged pull request (`closedFirst` by head ref, or the existing lookup) and set
  `prFacts.ownBranchPull = { state: "merged", number, mergeSha }` instead of skipping; a branch with no pull request at
  all (only batch-merged into main) is carried as a landed branch with no PR, not silently `done`.
- **Make the board state honest.** In `statusBoard`, evaluate `mergedPrGap === "merged-pr-not-done"` (and the
  batch-landed branch state) before `v.done`: those rows show `verify (merged PR)` / `verify (landed branch)` and keep
  their computed priority in the counts; a row whose row status is done, or whose latest report is landed, keeps
  today's state. A verify row shows its standing report (never hides a `blocked` report).
- **Keep the hand-off docs-only.** `mergedPrPending` rows stay the D-986 verification re-sync (set `status` done only
  when every remaining live acceptance leg is verified; otherwise record the remaining leg and move to a fresh
  carrier). Add the same docs-only verification hand-off for a batch-landed branch with no own-branch PR, pointing at
  the row's packet acceptance line; never rebuild landed code.
- **Red first:** with `mergedHeads` populated, `statusBoard` shows the verify state and priority for a todo row whose
  branch merged; the loader (or extracted helper) sets `ownBranchPull` for a known-merged branch; a batch-landed
  branch with no PR shows the verify state; a done row or a landed report keeps `done`; the existing D-986 pick tests
  stay green.
- **Acceptance:** against main with recent merged rows, `--status` shows no `done · done` row whose row status is
  `todo` and whose branch merged, the priority line counts them, the focused scripts tests and `pnpm check` pass, and
  required CI is green on the exact head.
- **Out of scope:** product source, schema, migration, switch, env key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change; branch protection, auto-land or landing policy; closing rows
  automatically.

## Recovery

No data or runtime state changes. If the new state misfires, revert the scripts change; the row files and the
reports are unchanged.

## Status

- PICKER-verify-merged-done: done — a434cb65c — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2c74 — 2026-12-27 — branch agent/queue/picker-verify-merged-done; a known-merged branch now resolves its merged PR (or is carried as landed-branch with no PR) in `augmentTaskBranchPulls`, `statusBoard` judges `mergedPrGap`/`landedBranchGap` before `v.done` keeping priority and standing report, and a batch-landed branch gets a docs-only verification re-sync hand-off; 6 new tests, 235 nextTask tests and 59 scripts/nextTask test files (1032 tests) pass, `pnpm check`, build and gates pass, live board shows 21 verify (merged PR), 2 verify (landed branch) and 0 done·done rows with a todo row file.
