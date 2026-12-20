# PICKER-bug-fix-lookup: bug post-fix round lookup reads only the first 100 closed PRs and can take an unrelated mentioning PR as the fix

| Field | Value |
|---|---|
| Task / tier | `PICKER-bug-fix-lookup` / Tier 2 |
| Lane / branch | `picker-bug-fix-lookup` / `agent/queue/picker-bug-fix-lookup` |
| Depends on | none |
| Tracked issue | #2665 (open, `bug` + `automated`) |
| Checked | main `b386e0ab1`, D-926 |

## Why

D-548 (`PICKER-bug-post-fix-failure`, merged `d77141327`) re-offers an open bug issue whose merged fix still
fails matching live QA on a release that descends from the fix: the picker hands the issue out again on a
fresh round branch `agent/bug/<n>-r<k>-<slug>`.

Open bug issue **#2665** (`Live QA: network-seeker /requests — LCP 4096 ms exceeds 4000 ms`) is in exactly
that state, yet the board prints `BUG-2665 … done` and no round branch is offered. (Open PR #4075, 20 Dec 2026,
re-carriers `PERF-requests-usable` to `agent/queue/perf-requests-usable-live` for the live `/requests` steps and
covers that perf gap; the picker lookup defect below is not covered by any row or PR.)

- `scripts/next-task.mjs:1506` loads only one closed-PR page:
  `/pulls?state=closed&sort=updated&direction=desc&per_page=100`.
- `scripts/next-task.mjs:1046` builds `mergedPulls` from that page alone, and
  `scripts/next-task.mjs:1091` (`closedPull`) looks up the task's own branch in the same page.
- On 20 Dec 2026 ~16:50 UTC that page held 100 PRs updated from `2026-12-20T16:47:00Z` down to
  `2026-12-20T08:43:51Z`. It does **not** contain the fixes for #2665 (PR #3271 merged 18 Dec 13:32Z,
  PR #2891 merged 17 Dec 13:45Z) but **does** contain PR #3987
  (`QA-scheduled-capture-starvation`, merged 20 Dec 11:06Z, `c62622195`), whose body mentions `#2665`.
- `scripts/next-task.mjs:1093` calls `bugIssueFixEvidence` (`scripts/nextTaskCore.mjs:296-305`). Its
  exact-branch match misses because #3271 is not on the page; the body-mention fallback
  (`headRef !== branch && issueMentionedIn(body, issueNumber)`) takes #3987.
- `augmentBugIssueTasks` then reads #3987's changed paths (`scripts/live-qa-signed-in.mjs`,
  `scripts/liveQaSignedIn.test.ts`, `scripts/liveQaWaitForDeploys.mjs`,
  `scripts/liveQaWaitForDeploys.test.ts`, `docs/plans/QA-scheduled-capture-starvation.md`): none start with
  `client/`, `shared/`, `server/` or `functions/`, so `postFixFailureProven`
  (`scripts/nextTaskCore.mjs:328-337`) is false and no round is computed.
- With no round, the task stays on the base branch `agent/bug/2665-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`
  whose PR #3271 merged; the board therefore prints `BUG-2665 … done` while the issue stays open and failing.

### Evidence (20 Dec 2026, main `b386e0ab1`)

- `gh issue view 2665`: state OPEN, labels `bug,automated`, created `2026-12-16T08:41:53Z`, 13 comments.
- Newest QA filer comment (`2026-12-20T12:33Z`, run
  `https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50625460050`):

  ```
  Still failing in https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50625460050

  Signed-in live QA as the demo network-seeker found problems on `/requests`.

  - **390px** (document 200):
    - LCP 7748 ms exceeds 4000 ms
    - Commit usable 6960 ms exceeds 5000 ms

  Release: API `47fb0d20` · web `cb156940`
  ```

- Run 50625460050: workflow `Live QA (signed in)`, event `schedule`, head `90126bb31`, created
  `2026-12-20T12:31:17Z`, conclusion `failure`.
- Fixes, both merged before that release and confirmed ancestors of both release SHAs
  (`git merge-base --is-ancestor`):
  - `PERF-requests-usable` PR #2891, merge `6906d161551cf93ade302dff84fb5b20913c1c5e`
    (17 Dec 13:45:03Z);
  - `BUG-2665` PR #3271, merge `346dd70560d9cec86c1f5fc6a0fb6accfbf4dfe2`
    (18 Dec 13:32:22Z; changed `client/index.html`, `client/src/...`, `scripts/routePreload.ts`, docs).
- Releases: API `47fb0d2009d57b06c929d75656ef3399380457b7`, web
  `cb156940c7b8b99cb02c63b44bb9074c69a4988f`.
- With #3271 as the fix, `changedPaths` include `client/` so `web=true`, and `cb156940` descends from
  `346dd7056`; `postFixFailureProven` would be true and D-548 would hand out
  `agent/bug/2665-r1-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`.
- Open PR #4075 (20 Dec 2026, auto-merge on) re-carriers `PERF-requests-usable` to
  `agent/queue/perf-requests-usable-live` for the remaining live `/requests` steps, and re-carriers `PERF-jobs-lcp`
  and registers `PERF-explore-company-lcp`; it covers the perf continuation, not the picker lookup defect.
  `PERF-requests-usable` is `done`, `QA-scheduled-capture-starvation` (D-848) is a different root cause
  (scheduled capture starvation, merged as PR #3987), and no open row or PR names the picker lookup defect.
- `closedPull` (`scripts/next-task.mjs:1091`) has the same first-page limit: a closed/reopened/superseded
  PR older than the page is invisible too.

## What to build (`owns`)

- **`scripts/next-task.mjs`**: in `augmentBugIssueTasks`, when the issue's own branch PR (base branch
  `agent/bug/<n>-<slug>` and any round branch) is not in the loaded closed-PR page, look it up directly by
  head (`GET /repos/{owner}/{repo}/pulls?state=closed&head={owner}:{branch}&per_page=100`, cached per
  branch, bounded by the number of open bug issues). Use the direct result for:
  - the merged fix evidence (`fix`) before any body-mention fallback from the page (an exact branch match
    always wins over a mention-only PR; a higher round branch wins over the base branch);
  - the closed/reopened/superseded PR state (`closedPull`) for that branch.
  Keep the read fail-closed: an unreadable or empty head lookup leaves today's state (no invented round).
- **`scripts/nextTaskCore.mjs`** (only if a pure helper is needed): keep `bugIssueFixEvidence` preferring
  exact-branch matches over body-mention matches and make the preference testable.
- **Red-first tests** in `scripts/nextTaskBugPostFix.test.ts` and/or `scripts/nextTaskBugIssues.test.ts`
  (the mock-GitHub CLI fixture at `nextTaskBugIssues.test.ts:226+`):
  - the #2665 scenario: `/pulls?state=closed` page 1 contains only an unrelated PR mentioning `#2665`
    (scripts/docs paths); the head lookup for `agent/bug/7-...` returns the merged fix PR touching
    `client/...`; the board/CLI hands out `BUG-7` on `agent/bug/7-r1-...` instead of `done`;
  - an older merged fix PR outside page 1 is still found;
  - an unrelated mention-only PR no longer counts as fix evidence when the branch PR exists;
  - a missing or unreadable head lookup keeps today's `done` state;
  - existing bug-issue tests and the ordinary picker flow stay unchanged.
- **`docs/plans/PICKER-bug-fix-lookup.md`**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Shares `scripts/next-task.mjs` and `scripts/nextTaskCore.mjs` with every picker row; whoever lands second
merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Truth:** the board and the picker never print a still-failing open bug issue as done once its own
  merged fix is on GitHub; the fix evidence is the issue's real branch PR, not an unrelated PR that merely
  mentions the number.
- **No false re-offer:** a pre-fix, unreadable, pending or ambiguous comment still keeps today's state; an
  unreadable head lookup fails closed.
- **No duplicate carrier:** the fresh round branch remains the single carrier for the post-fix failure
  (D-548); the old branch and its merged PR are not reopened or pushed to.
- **Any reader:** the board line explains the round branch; `--status` and `--claim` stay within the read
  allowance (one cached read per open bug issue branch, only when the page missed it).
- **Reversible / no cost:** picker-only change; no runtime, API, schema, migration, switch, environment
  key, dependency, price, money, login, identity, privacy or legal change.

## Acceptance

- Red-first tests fail before the change and pass after; on current main + the change
  `node scripts/next-task.mjs --status` shows open bug issue #2665 re-offered on
  `agent/bug/2665-r1-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms`, not `done`; #3632/#3633,
  #3396 and #2239 keep their current coverage; `pnpm check` and the picker test files pass.

## Sources

- Issue #2665 (`gh issue view 2665`, 20 Dec 2026) and its newest QA filer comment (run 50625460050).
- PRs #2891 (`6906d1615`), #3271 (`346dd7056`), #3987 (`c62622195`); `gh pr list --state open` and
  `/pulls?state=closed&sort=updated&direction=desc&per_page=100` read 20 Dec 2026 ~16:50 UTC (100 items,
  updated 2026-12-20T16:47:00Z to 2026-12-20T08:43:51Z; #3271 and #2891 absent, #3987 present).
- Code on main `b386e0ab1`: `scripts/next-task.mjs:1046,1091,1093,1506`;
  `scripts/nextTaskCore.mjs:296-305,328-337`; `scripts/nextTaskBugIssues.test.ts:226+`.
- Decisions: D-548, D-512, D-409, D-373 (6), D-437, D-434, D-200, D-085.

## Status

- PICKER-bug-fix-lookup: todo — registered by D-926 CEO review (2026-12-20).
