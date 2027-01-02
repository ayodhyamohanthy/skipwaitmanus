# Fixed script fixes verification: #7998, #7994 and #7996

Verification record for row `QA-close-fixed-script-fixes` (Tier 2 · ROADMAP · decision `D-202701029000…731559` · 2 Jan 2027), following [the packet](../plans/QA-close-fixed-script-fixes.md). Verified by session `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 8679` on branch `agent/queue/qa-close-fixed-script-fixes`.

Main under test: `8322eed6645219d0fcc2ee77b1805c5e60d9a3b1` (1 Jan 2027 22:02Z, the branch's merge `fe05230ac8` contains it); the branch was re-synced with main before the final test run (final main SHA and counts below). Commands run from this branch's worktree with Node v22.21.1 (the clone's `~/.local/bin-gitfix/node`).

## #7998 — picker stand-in numeric clock (PR #8004)

- **Fix on main.** `git merge-base --is-ancestor a1a1f103aa origin/main` → exit 0: PR #8004 (`Refs #7998`) merged as `a1a1f103aaf0b08911efe46e02c677ff00e10fb6` (19:02:35Z) is an ancestor of main `8322eed664`. `scripts/nextTaskStandIn.mjs:27-37` reads the clock through `epochMs(now)` (Date → `getTime()`, finite number → itself, else `Date.now()`).
- **The issue's own repro on main (22:04Z).** Command:
  `node -e 'import("./scripts/nextTaskStandIn.mjs").then(({neverIdle,standInFocus})=>{const now=Date.parse("2027-01-01T17:00:00Z");const p=neverIdle({kind:"none"},{claimant:"repro",now});if(!p||p.kind!=="ceo")throw new Error("no CEO review pick");const same=standInFocus("repro",now)===standInFocus("repro",new Date(now));console.log("pick.kind="+p.kind);console.log("standIn="+JSON.stringify(p.standIn));console.log("focus.numericEqualsDate="+same);})'`
  Output: `pick.kind=ceo`, `standIn={"from":"none","held":"every open task is done, claimed, waiting on another task, or waiting for another session or the owner","focus":"the referrer journey (sign-in, review, accept) on desktop and phone: what a referrer hits that we have not fixed"}`, `focus.numericEqualsDate=true` — no `TypeError: now.getTime is not a function`, and the numeric CLI clock agrees with the `Date` clock.
- **Tests on main (22:04Z).** `./node_modules/.bin/vitest run scripts/nextTaskNeverIdle.test.ts --maxWorkers=1` → 1 file passed, **15 tests passed**.
- **Outcome:** the merged fix is verified on main; #7998 closed with an evidence comment.

## #7994 — base-36 decision file names past the 255-byte limit (PR #7995, PR #8024)

- **Fixes on main.** `git merge-base --is-ancestor 822a3f0a56 origin/main` → exit 0 (PR #7995 `822a3f0a5660e6dede4a8cb0194d0ac25ee8e8ab`, 17:36:19Z) and `git merge-base --is-ancestor 28f3d7430f origin/main` → exit 0 (PR #8024 `28f3d7430f3f2079be262693e5e9c6e0d315ac5b`, 20:12:29Z). `scripts/nextTaskCore.mjs:1035-1066` (`decisionFileName`, `decisionIdFromFileName`) spell ids in base 36 as `D-z<base36>.md` past 255 bytes.
- **Register and picker listing on main (22:05Z, main `8322eed664`).** A script over `git ls-tree origin/main docs/decisions` using `decisionIdFromFileName`/`compareDecisionIds` reports **883 decisions, 7 base-36 files**; the register's highest id is `D-999…20270102` (carried by the base-36 file `docs/decisions/D-z1tu94ntkw1jv380q1tsu7sd2ga09fxmul2bx3yes93iymit9kbb7xl9x43ebihxzj5pxhjupyaw0dkdbb76o713hitvvo4gp6x5npkpmewzejk5rzw3l3i4tuiji2doqbdwguyf4urby5ak4torfdmilw7o02e9llpg4i1i1ctsmkz2ncxbjez4jlph17tw2gzpwu9xve4vsq5t8w4o7l8o5so8t1gtstmb4tbsl4xl1xaxn9lpuf.md`, 251 bytes, `highest.isBase36=true`, base36 count 7) and the picker lists that decision first in its newest-decisions block (`node scripts/next-task.mjs --claim …` at 22:00Z opened with `- D-999…20270102 · 2027-01-02 · CEO review (D-085, D-515 stand-in — …`). The keep-open condition in the issue's 17:38:33Z comment ("until the first decision past the limit lands with a base-36 name and the picker lists it as newest") is met.
- **Tests on main (22:50Z, after re-syncing with `c2d24c6347`).** `./node_modules/.bin/vitest run scripts/decisionFileName.test.ts scripts/decisionIdAssign.test.ts scripts/decisionFileShape.test.ts scripts/nextTaskDecisionFiles.test.ts --maxWorkers=1` → 4 files: 3 passed (908 tests) and `scripts/decisionIdAssign.test.ts` 12 of 13; **920 tests passed, 1 failed**. The one failure is `decisionIdAssign.test.ts › origin/main carries no pending decision file`, because this clone's `origin/main` carries the unrelated placeholder `docs/decisions/D-PENDING-ceo-review-recount-557-20270102.md` (raised separately by open PR #8090) — no #7994 base-36 naming assertion failed. `scripts/decisionFileShape.test.ts` (894 tests), `scripts/nextTaskDecisionFiles.test.ts` (6) and `scripts/decisionFileName.test.ts` (8) all pass.
- **Outcome:** the merged fix and the base-36 naming rule are verified on main; #7994 closed with an evidence comment. Hand-picked ids below the register max remain out of scope, as the issue's own comment states.

## #7996 — branch-cleanup deletes done-task heartbeat markers (PR #8012, PR #8026)

- **Fixes on main.** `git merge-base --is-ancestor f3f285bc1c origin/main` → exit 0 (PR #8012 `f3f285bc1c3b5f216ebb7f3e5a5ea24679661c64`, 19:25:35Z, hourly branch-cleanup schedule) and `git merge-base --is-ancestor a322201971 origin/main` → exit 0 (PR #8026 `a322201971c2e51e066fe4762ecc88fe3b6aa6f3`, 20:19:54Z, `scripts/branch-cleanup.mjs` retries a transient GitHub read).
- **Live branch-cleanup run (workflow_dispatch, head containing both).** `gh run view 53194843847`: event `workflow_dispatch`, created 2027-01-01T20:25:50Z, head `a322201971`, conclusion **success**; log at 21:05:22Z: `deleted 525 of 525 (checked on origin)`.
- **Release light 3 at 22:07Z.** `node scripts/next-task.mjs --status` → `3. Landed cleanly: green — merged PR into main, merge commit and retired branch/markers` (live Web/API `1df2aea7d1acdf72b3d984fb48c4a7af0f314b37`).
- **Scheduled run not yet observed.** `gh run list --workflow branch-cleanup.yml --limit 50` shows only `workflow_dispatch` runs; no `schedule` run (cron `27 * * * *`) has fired for the workflow since it merged (19:25Z). #7996's declared keep-open condition is a live scheduled run proving light 3 green, so **#7996 is left open** naming this gap: the dispatch run 53194843847 on `a322201971` succeeded and light 3 is green, and the next scheduled run on a head containing `a322201971` is what closes it.

## Out of scope (not touched)

Incident #8031 (row `DEPLOY-incident-8031`), #7986 (open PR #8019), #7876 (open PR #7911), #7875 (open PR #7910), #7847 (open PR #7895), #5774, #2935/#2914 (row 1113, owner), #8029 and #8037–#8042 (`live-qa-key`, D-409 auto-close), hand-picked decision ids below the register max (issue #7994's own note), every code file and test of the fixes themselves. No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change; docs-only.

## Final re-sync

- Re-synced with main `c2d24c63476f415241621cd2f2699ea3f6e3faa9` (1 Jan 2027 22:48:18Z, merge of PR #8097) at 22:50Z; branch merge commit `0fca152350`.
- `./node_modules/.bin/vitest run server/configContract.test.ts --maxWorkers=1` → 1 file, 57 tests passed (the unrelated config-contract failure from main's earlier commit is fixed by PR #8097).
- Decision tests as recorded under #7994: 920 passed, 1 failed on the unrelated `D-PENDING-ceo-review-recount-557-20270102.md` placeholder that open PR #8090 assigns.
- Branch-cleanup scheduled run: still none at 22:52Z; #7996 remains open awaiting the first scheduled run.
