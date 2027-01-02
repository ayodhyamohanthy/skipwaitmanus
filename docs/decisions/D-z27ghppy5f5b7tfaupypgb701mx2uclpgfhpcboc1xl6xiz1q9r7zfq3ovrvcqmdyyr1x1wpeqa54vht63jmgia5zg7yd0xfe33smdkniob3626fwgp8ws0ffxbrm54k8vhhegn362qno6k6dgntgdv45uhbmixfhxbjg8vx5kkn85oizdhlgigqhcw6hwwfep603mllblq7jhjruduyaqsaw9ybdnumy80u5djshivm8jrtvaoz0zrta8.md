---
id: D-202701021200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-02
status: active
affects: PICKER-register-read-retry
---
**CEO review (D-085, D-515 stand-in — the picker claim path, found during the agent-readiness review): a single transient `git show` failure for a listed decision file aborts every claim as a false "decision file is missing" — on 2 Jan 2027 two consecutive `--claim` runs on the `zd0101` clone under load stopped on `docs/decisions/D-1510.md` (main `9b6772e018`) and `docs/decisions/D-1252.md` (main `96c8ea56c0`), each file listed by the same commit's `git ls-tree` and printed by the same `git show` immediately afterwards, because `readDecisionRegister` treats any `null` from `nullableBoundedGitReader` as absence and `state()` exits 1 with "fix the register before any work is picked"; retry the read and report a read failure truthfully (changeable; rated 8/10).**

CEO review under D-085 and D-515 (stand-in — agent readiness focus: a person's action with no agent path, D-443; the review found no new agent-readiness gap on `1be44d66d8` and registers the picker defect met while running its claims), with D-470, D-324, D-202, D-443, D-153, D-437, D-434 and D-200. Registers [PICKER-register-read-retry](../plans/PICKER-register-read-retry.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 2 Jan 2027 (origin/main `1be44d66d8`; picker runs on the `zd0101` clone, Node v22.21.1; code read)

- **The two aborts.** On the clone `/Users/ayodhya/Documents/GitHub/skipwaitmanus-zd0101`, `node scripts/next-task.mjs --claim "DeepSeek V4.1 Flash 1214"` stopped twice in a row at ~08:45-08:55 IST while the Mac's load average was ~34 (1,334 processes):
  ```
  next-task: docs/decisions/D-1510.md is missing on 9b6772e01876c95b4d0956d4451a5ba2d9d56756; the picker cannot tell which decision is newest; fix the register before any work is picked
  ```
  and, after the picker fetched main to `96c8ea56c07b66a27cf7c99e7eac63a51c54f104`:
  ```
  next-task: docs/decisions/D-1252.md is missing on 96c8ea56c07b66a27cf7c99e7eac63a51c54f104; the picker cannot tell which decision is newest; fix the register before any work is picked
  ```
  Both runs exited 1 and printed no assignment.
- **Both files exist and read back.** Immediately after each abort, in the same clone: `git ls-tree -r --name-only 9b6772e018 docs/decisions` listed `docs/decisions/D-1510.md`, `git show 9b6772e01876c95b4d0956d4451a5ba2d9d56756:docs/decisions/D-1510.md` printed 10,651 bytes, and `git cat-file -e` succeeded; `git ls-tree -r --name-only 96c8ea56c0 docs/decisions` listed `docs/decisions/D-1252.md` and `git show 96c8ea56c07b66a27cf7c99e7eac63a51c54f104:docs/decisions/D-1252.md` printed 6,538 bytes.
- **The same read then succeeds over every file.** A loop spawning the exact `git show <commit>:<name>` read for all 890 `docs/decisions/*.md` files on origin/main `0577fc5d9e2b02c02fe5f14338bda93f918934dd` returned 890 ok, 0 failures; the third and fourth picker runs on the same clone completed and printed `NEXT: CEO REVIEW (D-085)`. So the abort is a transient read failure, not an absent register entry.
- **The code path.** `readDecisionRegister` (`scripts/next-task.mjs:641-656`) lists the names with `tryGit("ls-tree", "-r", "--name-only", commit, "docs/decisions")`, then for every decision file calls `tryGit("show", `${commit}:${name}`)` and at `:651` throws `${name} is missing on ${commit}; the picker cannot tell which decision is newest` when it gets `null`. `tryGit` is `nullableBoundedGitReader` (`scripts/provenanceGitOutput.mjs:91-100`): it catches every `spawnSync` error, non-zero exit and the 120 s timeout (`GIT_TIMEOUT_MS`, `:49,70-72`) and returns `null`. `state()` catches the throw at `scripts/next-task.mjs:1837` and prints the "...; fix the register before any work is picked" line. Because the name came from the same commit's `ls-tree`, a `null` there is a failed read and never absence.
- **The failure mode it produces.** The aborted session cannot claim any task, and the message tells agents and coordinators the register is broken. Under host saturation (load ~34 on this Mac on 2 Jan 2027) one failed `git` spawn aborts the whole scan of ~890 spawns.
- **Related but different.** Open issues #2355 (picker claims time out during severe shared-host saturation), #2320 (claim blocked by ENOSPC) and #2317 (disk exhaustion) report saturation and disk exhaustion, not this misclassified decision-file read. `PICKER-decisions-files-register` (done) introduced the table-plus-files register read.
- **Not covered** (2 Jan 2027, origin/main `1be44d66d8`; `docs/plans/rows/`, `docs/decisions/`, open issues and every open pull request's files checked): no row, packet, decision, issue or open pull request names a retry for a transient decision-file read or the "missing on <commit>" misreport; the reader's own tests do not cover a `null` from `tryGit` for a listed file.

## (2) Ruling

Register Tier 2 row `PICKER-register-read-retry` (lane `picker-register-read-retry`, branch `agent/queue/picker-register-read-retry`, packet `docs/plans/PICKER-register-read-retry.md`, row file `docs/plans/rows/202701021200-PICKER-register-read-retry.json`, `status: "todo"`, `syncedTo: "D-202701021200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000"`, `dependsOn: []`, tier 2, PICKER / epic D-212), owning `scripts/next-task.mjs`, a new focused test (for example `scripts/nextTaskDecisionReadRetry.test.ts`), the packet and its row file:

- **Retry a failed decision-file read before giving up.** In `readDecisionRegister`, a `git show` returning `null` for a name that came from the same commit's `ls-tree` is retried a small bounded number of times (for example 3 attempts with a short wait); only a persistent failure stops the picker. A real missing file (name not in `ls-tree`, or `git cat-file -e` proving absence) still stops the picker unchanged.
- **Truthful wording.** A persistent read failure names a read failure ("could not be read"), never "is missing ... fix the register"; the picker still exits non-zero and picks nothing, so no guess is made at which decision is newest.
- **Batch is allowed.** Reading the `docs/decisions/` files with one `git cat-file --batch` process (or a similar single-spawn read) instead of ~890 `git show` spawns is acceptable if it keeps the same parse and error rules; a transient failure is still retried.
- **Red-first tests** in the new test file, using the picker's existing fixture pattern (a temp git repo plus a `git` shim on PATH, or a `--import` mock): one listed decision file whose `git show` exits non-zero once and succeeds on retry completes the run and prints its assignment (fails on current main with the "is missing on" exit 1); a persistent failure exits non-zero with the truthful "could not be read" wording and not "fix the register"; a genuinely missing or malformed register still stops.
- **Validate.** `pnpm check`, the new test and the picker suites (`scripts/nextTask*.test.ts`, `scripts/provenanceGitOutput.test.ts`), `pnpm build`, and required CI on the exact head.

**Rated 8/10.** A blocker on every claim whenever one git read fails on a busy host: observed on 2 of 2 consecutive claims in this session, and the false message invites agents to edit a register that is not broken. The fix is small and contained in the picker's own reader. **Strongest counterargument:** the failures may come from host saturation (load ~34) rather than the picker, and a retry only papers over a saturated machine; but the picker cannot tell a failed spawn from an absent file and misreports it as a broken register, which is the defect regardless of what caused the read to fail, and a bounded retry is the standard idempotent read it already uses elsewhere.

**Not in scope:** any change to which decision is newest, the register format, the decision-id rules, task order/priority, claims, markers, GitHub reads, the landing path, schema, migrations, switches, env keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

Affects tasks: PICKER-register-read-retry

## Sources

- Code on origin/main `1be44d66d8`: `scripts/next-task.mjs:641-656` (`readDecisionRegister`), `:651` (the "is missing on" throw), `:1837-1838` (`state()` catch and `fail`); `scripts/provenanceGitOutput.mjs:49,70-72,91-100` (`GIT_TIMEOUT_MS`, timeout throw, `nullableBoundedGitReader`).
- Observed runs, 2 Jan 2027, clone `/Users/ayodhya/Documents/GitHub/skipwaitmanus-zd0101`, Node v22.21.1: the two claim outputs above; `git ls-tree`/`git show` readbacks for `D-1510.md` (10,651 bytes) and `D-1252.md` (6,538 bytes); the 890-file sequential read loop (890 ok, 0 failures) on origin/main `0577fc5d9e2b02c02fe5f14338bda93f918934dd`.
- Related: D-470, D-324, D-202, D-443, D-085, D-515; issues #2355, #2320, #2317.
