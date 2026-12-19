# PICKER-bug-issue-claim-reread: a bug issue closed during a picker run is re-read before claiming

Read `docs/BRIEF.md`, `AGENTS.md` and current decisions first.

## Why

D-324 (zero dead ends) and the PICKER-bug-issues rule in `docs/plans/QA-automated-testers.md`
("Closed issue | No dispatch") require that a closed issue is never handed out. On 18 Dec 2026
(UTC) a claim was written for an issue that had closed during the run:

- Live QA run [50168613750](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50168613750)
  passed at 22:07:13Z and its bug filer closed issue #3070 at 22:07:05Z, together with the rest
  of the 21:53Z batch (#3069–#3084).
- A picker run that had read `/issues?state=open` earlier in its scan (it waited behind pid 33665
  since 22:02:33Z) wrote the claim commit `44d0f0c8f` on
  `agent/bug/3070-live-qa-seeker-billing-account-menu-button-account-menu-is-not-visible` at
  22:07:54Z — 49 seconds after the close.
- That claim cannot be worked or reported: the issue is closed (no dispatch), the queue gate
  refuses an issue pull request for a closed issue, and `--report --task BUG-3070` answers
  "no task BUG-3070" because the task exists only while the issue is open.
- The 21:53Z QA batch itself was a transient: the QA run started mid-deploy (rapid main merges at
  21:50–21:54Z replaced the hashed web assets under the running SPA; 404 chunk and CSS loads broke
  `/billing` and hid the account menu), and the next passing QA run closed all of it. No
  `/billing` code defect remains.

## Root cause

`state()` reads the open-issue pool once per picker attempt (`loadBugIssueTasks`), but the claim
marker is written later in the same run, after the open-PR, CI, board and auto-land reads. The QA
bug filer closes issues automatically at the end of every passing Live QA run (every 6 hours and
after every deploy), so an issue can close between that read and the claim write. The claim loop
only re-picks on a lost push race (`PICKER-claim-race-reread`), never on a changed issue state.

## Change (`scripts/next-task.mjs` only)

Before `claim()` for a claimable pick whose task is a live bug issue (`task.bugIssue === true`),
re-read `GET /repos/<repo>/issues/<n>` and require `eligibleBugIssue(live)` (state `open`, and
still `bug` plus `automated`/`ai-tester` or `ux-gap`). If the live issue is no longer eligible,
print one line and `continue` the existing bounded six-claim loop so the run picks the next
eligible task; nothing is pushed for the closed issue. An unreadable re-read fails closed: no
claim marker is written and a STOP line asks for a rerun when GitHub answers (the existing
`GithubRateLimitError` STOP is unchanged). Static task claims and every other rule (branch names,
claim marker, queue gate, priority, FIFO, holds) are unchanged.

## Tests (`scripts/nextTaskBugIssues.test.ts`)

Red first, against the real CLI (`scripts/next-task.mjs --claim`) with a mocked GitHub fetch in a
throwaway Git fixture:

1. The open-issue page names #N, but its single-issue read says `state: "closed"`: unchanged
   source writes the claim on `agent/bug/N-…` (test fails); with the change no claim is written
   for #N and the run picks the next eligible task.
2. The issue stays open but loses its eligible labels mid-run: re-picked, not claimed.
3. Unreadable single-issue read: no claim written, exit with a STOP line naming the issue.
4. Open eligible issue: claims exactly as today (no regression); a static task makes no extra
   issue read.

## Status

- done — 964a0d156 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · cef1 — 2026-12-18 — branch
  agent/queue/picker-bug-issue-claim-reread, merged with origin/main fd262b9e0; synced to D-568 (D-569
  read, unaffected). Red first: 3 failing before the fix in scripts/nextTaskBugIssues.test.ts (closed
  issue claimed, relabelled issue claimed, unreadable re-read claimed); focused file 19 pass;
  neighbour picker suites 250 pass. Gate: check 0 · token audit OK · migration lint OK · deploy
  triggers OK · vitest 22710 passed / 59 skipped / 5 failed (3 macOS script-harness failures
  reproduce on clean main; passwordReset + uploadRoutes pass in isolation) · build 0. Live: none
  (picker script only, no deployed surface). Left out / follow-ups: none. Registered under
  D-200/D-324 after the #3070 closed-claim race. No runtime, product, money, login, legal, schema or
  env change; reverting the change is the rollback.
