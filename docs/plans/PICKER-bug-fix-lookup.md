# PICKER-bug-fix-lookup: the picker's post-fix round lookup hides failing issue #2665

| Field | Value |
|---|---|
| Task / tier | `PICKER-bug-fix-lookup` / Tier 2 |
| Lane / branch | `picker-bug-fix-lookup` / `agent/queue/picker-bug-fix-lookup` |
| Packet | `docs/plans/PICKER-bug-fix-lookup.md` |
| Checked | main `b386e0ab1`, D-926 |
| Depends on | none |

## Why

`gh issue view 2665`: OPEN, labels `bug,automated`, created 2026-12-16T08:41:53Z, 13 comments.
Newest QA filer comment (2026-12-20T12:33Z, run 50625460050, workflow `Live QA (signed in)`,
event `schedule`, head `90126bb31`, conclusion `failure`): `/requests` at 390 LCP 7748 ms >
4000 ms, commit usable 6960 ms > 5000 ms, release API `47fb0d20` · web `cb156940`.

Both fixes are ancestors of both release SHAs (`git merge-base --is-ancestor`):
`PERF-requests-usable` PR #2891 `6906d161551cf93ade302dff84fb5b20913c1c5e` (17 Dec) and
`BUG-2665` PR #3271 `346dd70560d9cec86c1f5fc6a0fb6accfbf4dfe2` (18 Dec; changed `client/index.html`,
`client/src/...`, `scripts/routePreload.ts`).

The board prints `BUG-2665 … done` and no round branch is offered. Open PR #4075 (20 Dec,
auto-merge on) re-carriers `PERF-requests-usable` to `agent/queue/perf-requests-usable-live` (and
re-carriers `PERF-jobs-lcp`, registers `PERF-explore-company-lcp`), covering the live perf gap; no
row or PR covers the picker defect below.

Cause on main `b386e0ab1`:

- `scripts/next-task.mjs:1506` reads one closed-PR page:
  `/pulls?state=closed&sort=updated&direction=desc&per_page=100`. Read 20 Dec ~16:50Z, its 100
  entries ran `2026-12-20T16:47:00Z` to `2026-12-20T08:43:51Z`; #3271 and #2891 are absent, while
  #3987 (`QA-scheduled-capture-starvation`, merged 20 Dec 11:06Z, `c62622195`) is present.
- `scripts/next-task.mjs:1046` builds `mergedPulls` from that page alone; `:1093` calls
  `bugIssueFixEvidence` (`scripts/nextTaskCore.mjs:296-305`): the exact-branch match misses #3271,
  so the body-mention fallback takes #3987 because its body names #2665.
- `augmentBugIssueTasks` reads #3987's changed paths (only `scripts/...` and `docs/...`, no
  `client/`, `shared/`, `server/` or `functions/`), so `postFixFailureProven`
  (`scripts/nextTaskCore.mjs:328-337`) is false and no round is computed; the base-branch PR #3271
  merged, so `BUG-2665` prints done.
- With #3271 as the fix, `changedPaths` include `client/`, so `web=true`, and `cb156940` descends
  from `346dd7056`; D-548 would hand out
  `agent/bug/2665-r1-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`. `closedPull`
  (`scripts/next-task.mjs:1091`) has the same page limit.

## What to build (`owns`)

- **`scripts/next-task.mjs`** and **`scripts/nextTaskCore.mjs`**: look up the issue's own branch PR
  directly by head when it is not in the loaded closed page (base and round branches;
  `GET /pulls?state=closed&head={owner}:{branch}`, cached), use it for fix evidence and
  closed/reopened/superseded state (`closedPull`) before any body-mention fallback, prefer the
  exact branch over mention-only PRs, and fail closed on unreadable lookups.
- **`scripts/nextTaskBugPostFix.test.ts`** and **`scripts/nextTaskBugIssues.test.ts`** (red first):
  the mock-GitHub CLI fixture reproduces #2665's scenario and asserts `BUG-2665` is re-offered on
  `agent/bug/2665-r1-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`, while an
  unreadable lookup keeps today's done state.

## Other open bug issues verified covered (audit, 20 Dec 2026)

- #3633: open PR #3644 (`BUG-3633`), and open PR #4075 re-carriers `PERF-jobs-lcp`.
- #3632: fix #3643 merged, waits for a matching live QA pass; its 20 Dec commit-usable failure on
  `/explore/wipro` is covered by open PR #4075 (`PERF-explore-company-lcp`) and `PERF-explore-lcp`
  (todo).
- #3396: `SEARCH-api-paging` (todo).
- #2239: `GROWTH-perf-budget` (todo).
- #2935, #2914, #2890, #2850: covered by D-921 (landed PR #4044) — `QA-verify-fixed-bug-issues` is
  `owner` with the remaining condition that the owner confirms them with the Google account picker
  on Android.
- 0 open `incident` issues.

Refs #2665 (never a closing keyword; only the QA filer closes it on a matching live pass, D-409).

## Acceptance

- The #2665 scenario is re-offered on the round branch; an unreadable lookup keeps today's done
  state; focused tests pass; no runtime, API, schema, migration, switch, environment key,
  dependency, price, money, login, identity, privacy or legal change.

## Status

- PICKER-bug-fix-lookup: todo — registered by CEO review (D-926), 2026-12-20.
- PICKER-bug-fix-lookup: in progress — Claude Code · 8972 — 2026-12-21 — branch agent/queue/picker-bug-fix-lookup — the picker now looks the issue's own branch pull request up by head (cached) when the one loaded closed page misses it, and prefers that exact branch over any body-mention PR (got: bugIssueBranchHeadQuery and bugIssueOwnBranchPull in nextTaskCore.mjs, used by augmentBugIssueTasks and landedRounds in next-task.mjs). Red-first: the new core cases failed before, then 39 focused tests (nextTaskBugPostFix + nextTaskBugIssues) pass; pnpm check clean; no round is invented on an unreadable lookup (today's done state stands).
- PICKER-bug-fix-lookup: done — `842ba5b52` — GPT-6.3 Astra · 9238 — 2026-12-23 — [#4154](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4154) led to the real BUG-2665 r1 claim [`a05c359ee`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/a05c359ee) and [#4204](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4204). Focused regressions confirm the picker prefers exact-branch #3271 over mention-only #3987 and opens no new round when the lookup is unreadable.
