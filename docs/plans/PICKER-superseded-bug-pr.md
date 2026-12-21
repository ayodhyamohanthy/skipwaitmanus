# PICKER-superseded-bug-pr: a superseded duplicate bug PR never reopens or lands, and a post-fix QA failure uses a fresh round branch (CEO review, Dec 17 2026)

**Row:** ROADMAP · **Tier:** 2 · **Lane:** picker-superseded-bug-pr · **Synced to:** D-548

> Read `docs/BRIEF.md`, `docs/DECISIONS.md` (D-085, D-200, D-409, D-512) and `AGENTS.md` first. Any session may add or amend a row through a docs pull request that says why (D-200).

## 1. Finding (CEO review, Claude Code · ec9f, December 17 2026)

Read receipt: main `609b9fa27`; `docs/DECISIONS.md` through D-547, `scripts/autoLand.mjs`, `scripts/next-task.mjs`, `scripts/nextTaskCore.mjs`, `scripts/nextTaskReleaseRead.mjs`, `scripts/qa-file-bugs.mjs` and the GitHub API for issue #2661 and PRs #2877/#2887 read; `node scripts/scorecard.mjs` and `node scripts/next-task.mjs --claim "Claude Code · ec9f"` run.

The live board and the GitHub API disagree about a closed duplicate, and the picker armed auto-merge on it:

- Issue #2661 (open, `/explore` LCP over 4000 ms) was still failing on live web `c3254be37` with API `73162b3b`: the QA filer's "Still failing" comments at 14:12:49Z (run 50071954393, LCP 4360 ms) and 14:18:55Z (run 50073538696, LCP 4144 ms) both name web `c3254be3`.
- PR #2877 (`PERF-explore-lcp`, merged 13:49:51Z as `c3254be37`) had landed the same lazy `ExploreAskDrawer` first-paint fix.
- PR #2887 (`BUG-2661: load the ask drawer lazily off /explore first paint`, head `235c7723a`, base `609b9fa27`) was **closed as superseded at 14:33:47Z** with the comment at 14:33:45Z: "Superseded: PR #2877 ... landed the same ExploreAskDrawer lazy-load fix ... Closing this duplicate so only one carrier remains; issue #2661 stays open for the QA ...".
- It was **reopened at 15:46:48Z** and **auto-merge was enabled at 15:46:50Z** (merge method MERGE), after commits `2e340c387` (15:46:44Z, "BUG-2661: note main's landed lazy drawer fix and the merged branch") and `235c7723a` (15:57:10Z, "Re-run required CI on BUG-2661"); its merge state is BLOCKED but MERGEABLE (no conflict with main).
- The board row for BUG-2661 reads `in progress · pr-open · Claude Opus 5.5 · 6381 · PR #2887 · behind main 2 · report: green — ... · 2839: Superseded and closed PR #2887 ... no duplicate carrier left`: it repeats the session's "closed" note while PR #2887 is open and armed.
- `scripts/next-task.mjs:1676-1677` runs `autoLandFrom` on every `--claim` (D-371), and `scripts/autoLand.mjs:51-64,111-128` selects a row by `pr-green` + green health + green CI on the task branch and enables auto-merge (`enableAutoMerge` is the only code that does). It never reads the PR's closed/reopened state, a superseded marker in the body or report, nor whether a merged PR already landed the same fix.

Two things follow. Closing a superseded duplicate removed the merged-PR evidence the picker uses for a bug issue (it knows a bug fix only by a merged PR on `agent/bug/<n>-…`), so BUG-2661 became pickable again on its old branch; a session pushed to the branch, the old PR came back open, and the next `--claim` armed auto-merge. If its CI turns green, a duplicate carrier lands over main: another deploy, another superseded release verify (open "Release not verified" incidents already hold every runtime landing, D-212), and a second fix for an issue whose fix PR #2877 is already in main.

The registered `PICKER-bug-post-fix-failure` (todo, P2; D-512) already says a post-fix QA failure on a release containing the landed fix is re-offered on a **fresh round branch** `agent/bug/<n>-r<k>-<slug>`, never the old branch; it does not cover a reopened superseded PR or the auto-merge arming.

## 2. What to change

Scripts and docs only; no product, money, identity, privacy, sign-in, provider, migration, dependency or switch change.

- `@scripts/autoLand.mjs`: never arm auto-merge on a pull request that was closed and reopened, or whose body/report records `Superseded` (for example a non-closing `Superseded by #<merged PR>` line). `autoLandCandidates` takes the PR facts (open, closed/reopened events or a superseded fact per PR) and skips it; `runAutoLand` reports `skipped` with the reason and never enables auto-merge on it.
- `@scripts/next-task.mjs`: when a bug issue is picked again, read its own branch's PR state: a PR closed as superseded by another merged PR is never reopened or pushed to; a post-fix QA failure on a release descending from that merged fix is handed out only on the fresh round branch `agent/bug/<n>-r<k>-<slug>` (D-512), and the old branch/PR stays closed. The board prints the PR's real state (`open`/`closed/reopened`), never the session's report text.
- `@scripts/nextTaskCore.mjs`: bug-issue landed evidence for a row counts a merged PR from another branch only when the PR names the issue or the row's own superseded note names it; an open superseded PR is never shown as the row's carrier.
- Tests, red first: `@scripts/autoLand.test.ts` (a reopened or superseded PR is not a candidate and never gets auto-merge; a normal green PR still does), `@scripts/nextTaskBugIssues.test.ts` (a closed superseded PR is not reopened; a post-fix failure hands `-r1-…`; a report saying "closed" over an open PR prints the open state) and `@scripts/nextTask.test.ts` (the board line uses the PR's real state).
- `@docs/plans/QA-automated-testers.md`: the PICKER-bug-issues section names the rule: a superseded PR is closed for good; a post-fix failure gets a fresh round branch.

## 3. Acceptance

- The new tests are red before the change and green after; `scripts/autoLand.test.ts`, `scripts/nextTaskBugIssues.test.ts`, `scripts/nextTask.test.ts`, `scripts/nextTaskRelease.test.ts` and `node scripts/queueJsonCanonical.mjs --check` pass; `pnpm check` and required CI are green.
- On the live board after landing, PR #2887 is closed (not reopened) and has no auto-merge; BUG-2661 reads as awaiting QA or re-offerable on `agent/bug/2661-r1-…` only when the QA filer's newest comment names a release descending from `c3254be37`.
- No direct GitHub write by the review: closing PR #2887 is the row's own action.

## 4. Rating

8/10. Strongest counterargument: PR #2887's branch may carry a different split of `ExploreAskDrawer` (its own commits change `Explore.tsx`), and PR #2877's merge still showed LCP 4144 ms on `c3254be3`, so a second attempt may be needed. Even then the rule requires a fresh round branch and fresh review of that different fix (D-512), never a reopened superseded PR armed with auto-merge by the picker.

## Status

- Dec 17 2026: registered by CEO review, Claude Code · ec9f (D-548). Docs only.
- PICKER-superseded-bug-pr: in progress — ZCode deepseek-v4.1-flash · dff7 — 2026-12-17 — branch agent/queue/picker-superseded-bug-pr
