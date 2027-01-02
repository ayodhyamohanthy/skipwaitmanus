# PICKER-register-read-retry: a transient decision-file read failure stops every claim as a false "decision file is missing"

**Registration only · 2 Jan 2027 · P0 · Tier 2 · PICKER (epic D-212).** [Decision](../decisions/D-D-202701021200000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.md) · `agent/queue/picker-register-read-retry` · no dependencies. Implementation needs a separate assignment.

**Human:** an agent runs `build`, and the picker reads the decision register before it can hand out any task. When one `git show` for a decision file fails transiently — a spawn error, non-zero exit or the 120 s timeout under a saturated host — the picker reports that file as *missing* and aborts with "fix the register before any work is picked", although the file exists and the very same `git show` reads it immediately afterwards. The agent gets nothing and is told the register is broken. The fix retries the read and tells the truth.

## Evidence (2 Jan 2027; origin/main `1be44d66d8`; picker runs on the `zd0101` clone, Node v22.21.1; code read)

- **The two aborts.** On the clone `/Users/ayodhya/Documents/GitHub/skipwaitmanus-zd0101`, `node scripts/next-task.mjs --claim "DeepSeek V4.1 Flash 1214"` stopped twice in a row at ~08:45-08:55 IST while the Mac's load average was ~34 (1,334 processes):

  ```
  next-task: docs/decisions/D-1510.md is missing on 9b6772e01876c95b4d0956d4451a5ba2d9d56756; the picker cannot tell which decision is newest; fix the register before any work is picked
  ```

  and, after the picker fetched main to `96c8ea56c07b66a27cf7c99e7eac63a51c54f104`:

  ```
  next-task: docs/decisions/D-1252.md is missing on 96c8ea56c07b66a27cf7c99e7eac63a51c54f104; the picker cannot tell which decision is newest; fix the register before any work is picked
  ```

  Both runs exited 1 and printed no assignment.
- **Both files exist and read back.** Immediately after each abort, in the same clone: `git ls-tree -r --name-only 9b6772e018 docs/decisions` listed `docs/decisions/D-1510.md`, `git show 9b6772e01876c95b4d0956d4451a5ba2d9d56756:docs/decisions/D-1510.md` printed 10,651 bytes, and `git cat-file -e` succeeded; `git ls-tree -r --name-only 96c8ea56c0 docs/decisions` listed `docs/decisions/D-1252.md`, and `git show 96c8ea56c07b66a27cf7c99e7eac63a51c54f104:docs/decisions/D-1252.md` printed 6,538 bytes.
- **The same reader then succeeds over every file.** A sequential loop spawning the exact `git show <commit>:<name>` read for all 890 `docs/decisions/*.md` files on origin/main `0577fc5d9e2b02c02fe5f14338bda93f918934dd` returned 890 ok, 0 failures; the third and fourth picker runs on the same clone completed and printed `NEXT: CEO REVIEW (D-085)`. So the abort is a transient read failure, not an absent register entry.
- **The code path.** `readDecisionRegister` (`scripts/next-task.mjs:641-656`) lists the names with `tryGit("ls-tree", "-r", "--name-only", commit, "docs/decisions")`, then for every decision file calls `tryGit("show", `${commit}:${name}`)` and at `:651` throws `${name} is missing on ${commit}; the picker cannot tell which decision is newest` when it gets `null`. `tryGit` is `nullableBoundedGitReader` (`scripts/provenanceGitOutput.mjs:91-100`): it catches every `spawnSync` error, a non-zero exit and the 120 s timeout (`GIT_TIMEOUT_MS`, `:49,70-72`) and returns `null`. `state()` catches the throw at `scripts/next-task.mjs:1837` and prints the "...; fix the register before any work is picked" line. Because the name came from the same commit's `ls-tree`, a `null` there is a failed read and never absence.
- **Why it matters.** The aborted session cannot claim any task, and the message tells agents and coordinators the register is broken. Under host saturation one failed git spawn aborts the whole scan of ~890 spawns.
- **Related but different.** Open issues #2355 (picker claims time out during severe shared-host saturation), #2320 (claim blocked by ENOSPC) and #2317 (disk exhaustion) report saturation and disk exhaustion, not this misclassified decision-file read. `PICKER-decisions-files-register` (done) introduced the table-plus-files register read.
- **Not covered** (2 Jan 2027, origin/main `1be44d66d8`; rows, decisions, open issues and every open pull request's files checked): no row, packet, decision, issue or open pull request names a retry for a transient decision-file read or the "missing on <commit>" misreport; the reader's own tests do not cover a `null` from `tryGit` for a listed file.

## What to build (`owns`)

`scripts/next-task.mjs`, `scripts/nextTaskDecisionReadRetry.test.ts` (new), this packet and its row file `docs/plans/rows/202701021200-PICKER-register-read-retry.json`.

1. **Retry a failed decision-file read before giving up.** In `readDecisionRegister`, a `git show` returning `null` for a name that came from the same commit's `ls-tree` is retried a small bounded number of times (for example 3 attempts with a short wait); only a persistent failure stops the picker. A real missing file (name not in `ls-tree`, or `git cat-file -e` proving absence) still stops the picker unchanged. Keep `mainInputsUnchanged`'s defensive catch (`:664`) and every existing caller unchanged.
2. **Truthful wording.** A persistent read failure names a read failure ("could not be read"), never "is missing ... fix the register"; the picker still exits non-zero and picks nothing, so no guess is made at which decision is newest.
3. **Batch is allowed.** Reading the `docs/decisions/` files with one `git cat-file --batch` process (or a similar single-spawn read) instead of ~890 `git show` spawns is acceptable if it keeps the same parse and error rules; a transient failure is still retried.
4. **Red-first tests** in `scripts/nextTaskDecisionReadRetry.test.ts`, using the picker's existing fixture pattern (a temp git repo plus a `git` shim on PATH, or an `--import` mock like `scripts/nextTask.test.ts`): one listed decision file whose `git show` exits non-zero once and succeeds on retry completes the run and prints its assignment (fails on current main with the "is missing on" exit 1); a persistent failure exits non-zero with the truthful "could not be read" wording and not "fix the register"; a genuinely missing or malformed register still stops.
5. **Validate.** `pnpm check`, the new test and the picker suites (`scripts/nextTask*.test.ts`, `scripts/provenanceGitOutput.test.ts`), `pnpm build`, and required CI on the exact head.

**Not in scope:** any change to which decision is newest, the register format, the decision-id rules, task order/priority, claims, markers, GitHub reads, the landing path, schema, migrations, switches, env keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any agent, any host load:** a transient `git` read failure does not stop a claim; the claim completes as if the read had not failed.
- **Truth:** a persistent read failure is reported as a read failure, never as a missing register entry, and stops the picker without guessing.
- **No behavior change on a healthy host:** the same register, the same decisions, the same picks, the same exit codes for a real missing or malformed register.
- **Exact-head proof:** red-first tests fail before and pass after; focused suites pass; required CI on the exact head (D-082).

## Acceptance

- Red-first pins fail on `origin/main` and pass after; the new suite and the picker suites pass; `pnpm check` and required CI on the exact head pass (D-082).
- A `git show` that fails once transiently for a listed decision file no longer aborts the claim; a persistent read failure exits non-zero with wording that says the file could not be read (not "is missing" / "fix the register"); a genuinely missing or malformed register still stops the picker.
- No change to the register format, decision ids, priority, task order, claims, landing path, or any runtime product behavior.

## Sources

- Code on origin/main `1be44d66d8`: `scripts/next-task.mjs:641-656` (`readDecisionRegister`), `:651` (the "is missing on" throw), `:1837-1838` (`state()` catch and `fail`); `scripts/provenanceGitOutput.mjs:49,70-72,91-100` (`GIT_TIMEOUT_MS`, timeout throw, `nullableBoundedGitReader`).
- Observed runs, 2 Jan 2027, clone `/Users/ayodhya/Documents/GitHub/skipwaitmanus-zd0101`, Node v22.21.1: the two claim outputs above; `git ls-tree`/`git show` readbacks for `D-1510.md` (10,651 bytes) and `D-1252.md` (6,538 bytes); the 890-file sequential read loop (890 ok, 0 failures) on origin/main `0577fc5d9e2b02c02fe5f14338bda93f918934dd`.
- Related: D-470, D-324, D-202, D-443, D-085, D-515; issues #2355, #2320, #2317.

## Status

- PICKER-register-read-retry: done — 5b37ed5236 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 2ac0 — 2027-01-02 — branch agent/queue/picker-register-read-retry: readDecisionRegister now retries a failed `git show` for a listed decision file up to 3 attempts (250 ms/500 ms waits), reports a persistent failure as "could not be read" (never "is missing" / "fix the register"), and leaves a genuinely missing or malformed register stopping unchanged; red-first `scripts/nextTaskDecisionReadRetry.test.ts` 4/4 (failed on main with the exact `is missing on <commit>` abort), 62 picker/register test files 1086 passed / 1 skipped, `pnpm check` and `pnpm build` green, token audit / migration lint / deploy-trigger check OK; required CI pending.
