# QA-close-fixed-script-fixes: verify the merged picker-clock, base-36 decision-name and branch-cleanup fixes on main and close #7998, #7994 and #7996

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-z34zzyc9ux5bbp10eqdalzrdzzfawcywms3etngg2rvjljrj6xk9l9bifgxkrl9muo9u319pwbbavir1dc0o6meijnbfylc79l4o1gd9827dbq2ageebkd8zzfeo9bz2t6ar23g93no5rntyhel301nmeqxwgifjjq8ywxjwtx7wejmqjieqxazqs0hwo5wuxz.md) · row `docs/plans/rows/202701020231-QA-close-fixed-script-fixes.json` · branch `agent/queue/qa-close-fixed-script-fixes`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-script-fixes` / Tier 2 |
| Lane / branch | `qa-close-fixed-script-fixes` / `agent/queue/qa-close-fixed-script-fixes` |
| Depends on | none (`dependsOn: []`; #7994's check needs a base-36 decision to be on main at the time of the build) |
| Tracked issues | #7998, #7994, #7996 (all open, `bug`, `automated`; none carries a `live-qa-key`) |
| Out of scope | incident #8031 (row `DEPLOY-incident-8031`), #7986 (open PR #8019), #7876 (open PR #7911), #7875 (open PR #7910), #7847 (open PR #7895), #5774, #2935/#2914 (row 1113, owner), #8029 and #8037–#8042 (`live-qa-key`, D-409 auto-close), hand-picked decision ids below the register max (issue #7994's own note), any code change |
| Checked | origin/main `a322201971c2e51e066fe4762ecc88fe3b6aa6f3` (1 Jan 2027 20:19:53Z); D-409, D-437, D-153, D-434, D-202 |

## Why

Three open `bug`-labelled issues are fixed on main yet nothing will close them: none carries a `live-qa-key` marker, so `scripts/qa-file-bugs.mjs` (D-409) never auto-closes it; no row, packet, decision or open pull request names the verification or the closure of any of them. The picker's live bug pool already treats their fix work as landed and awaits QA; without a named carrier no one runs that QA.

| Issue | Open issue | Fix on main |
|---|---|---|
| #7998 | P0: picker claim crashes in stand-in rotation because its clock is a number — `TypeError: now.getTime is not a function` at `scripts/nextTaskStandIn.mjs:30` (`bug`, `automated`, opened 17:24:57Z) | Merged PR #8004 (`Refs #7998`) `a1a1f103aaf0b08911efe46e02c677ff00e10fb6` (19:02:35Z) is an ancestor of main: `scripts/nextTaskStandIn.mjs:27-37` reads the clock through `epochMs(now)` (Date → `getTime()`, finite number → itself, else `Date.now()`); `scripts/nextTaskNeverIdle.test.ts:110-127` pins the numeric CLI clock for `none` and held wait with same-hour equality and next-hour rotation. |
| #7994 | P0: decision ids reached the 255-byte file name limit — the next assigned id after `D-999…999` cannot be written (`ENAMETOOLONG` at land) (`bug`, `automated`, opened 16:58:12Z) | Merged PR #7995 (`Refs #7994`) `822a3f0a5660e6dede4a8cb0194d0ac25ee8e8ab` (17:36:19Z) and PR #8024 `28f3d7430f3f2079be262693e5e9c6e0d315ac5b` (20:12:29Z) are ancestors of main: `scripts/nextTaskCore.mjs:1035-1066` spells ids past 255 bytes in base 36 as `D-z<base36>.md`; the index pin test reads both spellings. At the 20:20 UTC review no base-36 decision file was on main yet; by the merge of this registration (main `f6b1080348`, ~21:20 UTC) main carries four base-36 decision files, including one decoding to the 253-digit first id past the 250-nine limit (`D-1000…0`) and this registration's own decision as the register's highest id. The issue's 17:38:33Z comment says it "stays open until the first decision past the limit lands with a base-36 name and the picker lists it as newest". |
| #7996 | Release light 3 stays red after cloud landings: no run deletes done-task heartbeat markers (`branch-cleanup.mjs` never runs) (`bug`, `automated`, opened 17:09:52Z) | Merged PR #8012 `f3f285bc1c3b5f216ebb7f3e5a5ea24679661c64` (19:25:35Z, hourly branch-cleanup schedule) and PR #8026 (`Refs #7996`) `a322201971c2e51e066fe4762ecc88fe3b6aa6f3` (20:19:54Z, `scripts/branch-cleanup.mjs` retries a transient GitHub read; its first live run 53187924408 failed on the transient read). The issue stays open until a live scheduled run proves light 3 green (`.github/workflows/branch-cleanup.yml:11-12`, cron `27 * * * *`). |

Board and open pull requests checked 1 Jan 2027 20:15–20:25 UTC on `a322201971`: no open row, packet, decision or open PR tracks these closures; #7998's only main mention is the fixer's log line in `docs/plans/QA-automated-testers.md:402`; #7994's on-main mentions are the rule text in `docs/decisions/README.md:37` and the BUG-7994 fix notes; #7996's fix PRs are merged; PR #8036 closes the duplicate row `PICKER-standin-focus-now` as already fixed by PR #8004.

State of the live release at registration: `GET https://skipwait.me/api/health/ready` answers `commitSha: d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`; Deploy API run 53192209234 (head `1df2aea7d1`) was in progress at 20:24:56Z. These are script/workflow fixes: the picker and branch-cleanup fixes act from main without an API deploy, and the base-36 rule is a script rule on main.

## What to do (`owns`)

`docs/qa/fixed-script-fixes-verification.md`, `docs/plans/QA-close-fixed-script-fixes.md` and `docs/plans/rows/202701020231-QA-close-fixed-script-fixes.json`.

1. **#7998 — verify the picker stand-in numeric clock on main.** Confirm `git merge-base --is-ancestor a1a1f103aa origin/main`; run the issue's own repro on main: `node -e 'import("./scripts/nextTaskStandIn.mjs").then(({neverIdle})=>{const p=neverIdle({kind:"none"},{claimant:"repro",now:Date.parse("2027-01-01T17:00:00Z")}); if(!p||p.kind!=="ceo") throw new Error("no CEO review pick"); console.log(JSON.stringify(p.standIn))})'` — it returns the CEO review pick with a focus and does not throw; confirm `standInFocus` is equal for the numeric clock and the equivalent `Date`; run `./node_modules/.bin/vitest run scripts/nextTaskNeverIdle.test.ts --maxWorkers=1` and record the test count. If it throws or returns the wrong pick, leave #7998 open naming the failing command. When it passes, close #7998 with one comment naming PR #8004 `a1a1f103aa`, the main sha tested, the command and the test count.
2. **#7994 — verify the first base-36 decision and its picker listing.** Confirm `git merge-base --is-ancestor 822a3f0a56 origin/main` and `git merge-base --is-ancestor 28f3d7430f origin/main`; confirm main carries at least one base-36 decision file `docs/decisions/D-z<base36>.md` and its decoded id is the register's highest (this registration's own decision is a base-36 file and the register's highest id once it lands; any base-36 file that is the register's highest is equally valid). Run `./node_modules/.bin/vitest run scripts/decisionFileName.test.ts scripts/decisionIdAssign.test.ts scripts/decisionFileShape.test.ts scripts/nextTaskDecisionFiles.test.ts --maxWorkers=1` and record the counts; show the picker lists the base-36 decision as the newest entry (for example `node scripts/next-task.mjs --status`'s register/newest-decisions output on a clone whose main contains it, or the newest-decisions block a pick prints). If no base-36 decision has landed or the picker does not list it as newest, leave #7994 open naming what is missing. When it passes, close #7994 with one comment naming PR #7995 `822a3f0a56`, PR #8024 `28f3d7430f`, the base-36 decision file and id, the test counts and the picker listing. Keep hand-picked ids below the max out of scope, as the issue's own note says.
3. **#7996 — verify the branch-cleanup fix on a live scheduled run.** Confirm `git merge-base --is-ancestor f3f285bc1c origin/main` and `git merge-base --is-ancestor a322201971 origin/main`; read the first scheduled `.github/workflows/branch-cleanup.yml` run (cron `27 * * * *`) on a head that contains `a322201971` (run `gh run list --workflow branch-cleanup.yml --limit 5 --json databaseId,headSha,status,conclusion,createdAt` and `gh run view <id>`), confirm the run succeeds on that head, and confirm the release light 3 read (`node scripts/next-task.mjs --status`'s seven lights, or the row's/issue's named read) is green with the done-task heartbeat markers removed. Record the run id, head sha, conclusion and the light's reading. If the run fails or the light stays red, leave #7996 open naming the run id, head and failing step. When it passes, close #7996 with one comment naming PR #8012 `f3f285bc1c`, PR #8026 `a322201971`, the run id, head sha and light-3 reading.
4. **Record and close.** Write `docs/qa/fixed-script-fixes-verification.md` with each issue, the exact command or URL, the measured result, the main sha, the fixing commits, dates and times. Close each issue only with one evidence comment as above; a failing or unverifiable check keeps that issue open with the failing command recorded.
5. **Do not touch** #8031, #7986, #7876, #7875, #7847, #5774, #2935/#2914, #8029, #8037–#8042, any code, or the fixes' own tests; name them as out of scope in the record.
6. **This packet and its row file** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Docs-only; required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the bug list can trust that #7998, #7994 and #7996 are either closed with measured evidence or open naming the failing check; no merged script fix sits behind an unowned issue.
- Truth (D-153): a fix is never called verified from code reading alone; each close carries the command/run, the measured result and the main or run sha it was proven on; a check that cannot run yet (no base-36 decision landed, no scheduled run yet) leaves its issue open with the gap named.
- Privacy: no personal data, account id, token or employer secret in the verification record or issue comments.
- Failure stays honest: an unverifiable or still-failing check keeps that issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-script-fixes-verification.md` records each issue, the main sha, the fixing merge commits, the exact commands/runs and the measured results; #7998, #7994 and #7996 are each closed with one evidence comment or left open with the failing check named.
- `required CI` green on the exact head; docs-only change (verification doc, packet Status, row), no code or runtime change.

## Sources

- Issues #7998, #7994, #7996 (open, `bug`, `automated`; opened 17:24:57Z, 16:58:12Z, 17:09:52Z); PRs #8004 (`a1a1f103aa`), #7995 (`822a3f0a56`), #8024 (`28f3d7430f`), #8012 (`f3f285bc1c`), #8026 (`a322201971`), #8036; run 53187924408.
- Code on origin/main `a322201971`: `scripts/nextTaskStandIn.mjs:27-37`; `scripts/nextTaskNeverIdle.test.ts:110-127`; `scripts/nextTaskCore.mjs:1035-1066`; `scripts/decisionFileName.test.ts`, `scripts/decisionIdAssign.test.ts`, `scripts/decisionFileShape.test.ts`, `scripts/nextTaskDecisionFiles.test.ts`; `scripts/branch-cleanup.mjs`; `.github/workflows/branch-cleanup.yml:11-12`.
- Decisions: D-409, D-437, D-153, D-434, D-202, D-200, D-085, D-515.

## Status

- QA-close-fixed-script-fixes: todo — registered by CEO review (D-085, D-515 stand-in — open GitHub issues labelled bug or incident that no queue row covers yet) on origin/main `a322201971`, 1 Jan 2027; packet and row only, no runtime change.
- QA-close-fixed-script-fixes: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8679 — 2027-01-02 — branch agent/queue/qa-close-fixed-script-fixes; verifying #7998, #7994 and #7996 on main.
- QA-close-fixed-script-fixes: verify — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8679 — 2027-01-02 — verified on main `c2d24c6347`: #7998 repro + `scripts/nextTaskNeverIdle.test.ts` 15 tests pass; #7994 base-36 highest id `D-999…20270102` (`D-z1tu94nt…md`) first in picker newest list and decision naming suites pass (920/921 tests; sole failure is the unrelated pending-file test); #7996 dispatch run 53194843847 on `a322201971` succeeded (deleted 525 of 525) and release light 3 is green, but no scheduled branch-cleanup run has fired, so #7996 stays open naming that gap. Evidence `docs/qa/fixed-script-fixes-verification.md`.
