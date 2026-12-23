# PICKER-bug-post-fix-evidence: bug-issue fix evidence is read only from the newest 100 closed PRs

| Field | Value |
|---|---|
| Task / tier | `PICKER-bug-post-fix-evidence` / Tier 2 |
| Lane / branch | `picker-bug-post-fix-evidence` / `agent/queue/picker-bug-post-fix-evidence` |
| Depends on | none |
| Tracked issues | #2665, #3632, #3633 (all open, `bug`, `automated`) |
| Checked | main `eac9ceaab`, D-993 |

## Why

The 6-hourly signed-in Live QA `network` job is the only place three core pages are measured at 390px on
slow 4G. On 2026-12-20T12:31:17Z, the first scheduled run after D-848's deploy-settle fix (run
[50625460050](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50625460050), head
`90126bb31`) ran that job on release API `47fb0d2009d57b06c929d75656ef3399380457b7` · web
`cb156940c7b8b99cb02c63b44bb9074c69a4988f` and failed:

| Route (390px) | Measured | Budget | Issue |
|---|---|---|---|
| `/jobs` | LCP 7564 ms, commit usable 7561 ms | 4000 / 5000 ms | #3633 (open) |
| `/explore/wipro` | commit usable 5613 ms (LCP 2752 ms) | 5000 ms | #3632 (open) |
| `/requests` | LCP 7748 ms, commit usable 6960 ms | 4000 / 5000 ms | #2665 (open) |

`/`, `/explore`, `/sign-in` and `/offline` passed in the same run (`summary.json` artifact
`live-qa-network-cb156940c7b8b99cb02c63b44bb9074c69a4988f`). The QA filer posted its `Still failing`
comment with `Release: API \`47fb0d20\` · web \`cb156940\`` on each of the three issues at 12:33:44–45Z;
they stay open until a later matching pass closes them (D-409).

Every merged fix for those routes is an ancestor of both release SHAs:

- `#3618` (PERF-jobs-lcp streaming, `c3da55d03`), `#3620`/`#3625`/`#3659`/`#3668` (PERF-jobs-cold) — `/jobs`;
- `#2877` (PERF-explore-lcp, `c3254be37`) — `/explore`;
- `#2891` (PERF-requests-usable, `6906d1615`) and `#3271` (BUG-2665 data reads, `346dd7056`) — `/requests`.

The picker still lists all three as done. `node scripts/next-task.mjs --status` and the claim output on
main `eac9ceaab` show `BUG-2665 … done · done`, `BUG-3632 … done · done`, `BUG-3633 … done · done`;
origin has no `agent/bug/2665-r1-*` or `agent/bug/3632-r1-*` round branch (`git ls-remote origin
'refs/heads/agent/bug/2665*'` returns only heartbeat branches, and `agent/bug/3633-…` is the open
docs-only PR #3644). The `--claim` on main `eac9ceaab` was handed the CEO review because
"no packet, review, landing or build" was left — nobody is handed these three live failures.

### Root cause

1. **The fix lookup sees only the newest 100 closed PRs.** `scripts/next-task.mjs:1506` reads
   `/pulls?state=closed&sort=updated&direction=desc&per_page=100` (one page) and
   `augmentBugIssueTasks` (`:1046`) builds `mergedPulls` only from that page. On 20 Dec that page held
   PRs #3909–#4063 (oldest `updated_at` 2026-12-20T08:43:51Z); #2665's own fix PR #3271 (merged
   2026-12-18T13:32:22Z) is not in it. `bugIssueFixEvidence` (`scripts/nextTaskCore.mjs:296-303`) then
   falls back to any merged PR whose body mentions `#2665`. The only such PR in the page is #3987
   (QA-scheduled-capture-starvation, merged 2026-12-20T11:06:29Z; files
   `docs/plans/QA-scheduled-capture-starvation.md`, `scripts/live-qa-signed-in.mjs`,
   `scripts/liveQaSignedIn.test.ts`, `scripts/liveQaWaitForDeploys.mjs`,
   `scripts/liveQaWaitForDeploys.test.ts`). It changed no `client/`, `shared/`, `server/` or
   `functions/` path, so `postFixFailureProven` (`scripts/nextTaskCore.mjs:328-339`) returns false and
   `augmentBugIssueTasks` (`scripts/next-task.mjs:1107-1118`) computes no round; BUG-2665 stays done.
2. **A non-deployed PR from the issue's branch is treated as its fix.** #3632's own-branch PR #3643 changed only docs and QA scripts
   (`docs/plans/QA-automated-testers.md`, `scripts/live-qa-network.mjs`, `scripts/liveQaNetwork.test.ts`;
   merged, outside the newest-100 page) and #3633's open PR #3644 says
   `Superseded: PR #3641 (BUG-3629) …`; `supersededByOf` yields #3641 (scripts/workflow files only).
   Either way a merged PR that changed no deployed path counts as the issue's fix (`bugIssueFixEvidence`
   at `scripts/nextTaskCore.mjs:301-303`, `bugFixLanded` at `scripts/nextTaskCore.mjs:1234-1235`), so
   both issues read done and are never re-offered even though their branches fixed nothing on the route.

The failure is silent and repeats for every automated bug issue once more than 100 pull requests merge
after its fix (the repo closed 100 PRs between 18 and 20 Dec). D-512 / `PICKER-bug-post-fix-failure`
promises a fresh round branch `agent/bug/<n>-r<k>-<slug>` when matching post-fix QA fails; none is
created for any of the three.

## What to build (`owns`)

- **`scripts/next-task.mjs`** (`augmentBugIssueTasks` and its helpers):
  - find each open bug issue's own merged branch PR(s) directly instead of only from the newest-100
    closed page — read the closed PRs for the task's own branch (and its landed `-r<k>` round branches)
    by head, e.g. `GET /pulls?state=closed&head=<owner>:<branch>&per_page=100`, or reuse a complete
    closed-PR scan; fail closed on an unreadable answer (an unreadable read is never "no fix" and never
    opens a duplicate round);
  - prefer the issue's own-branch merged PR over a PR that merely mentions the issue; a merged PR from
    another branch (naming the issue or named by a `Superseded:` note) counts as fix evidence only when
    it changed at least one deployed path (`client/` or `shared/` for web; `server/`, `functions/` or
    `shared/` for API) — a docs, scripts or workflow-only PR never marks an open bug issue landed;
  - a merged PR from the issue's own branch that changed no deployed path is not a fix: when the newest
    QA-filer comment still reports `Still failing`, hand the issue out on the next fresh round branch
    `agent/bug/<n>-r<k>-<slug>` (round = 1 + landed rounds), never as `done`; pending, pre-fix,
    unreadable or ambiguous QA comments keep today's state;
  - keep the bounded read cost: a branch lookup only for open bug issue tasks whose fix is not already
    visible on the first page, using the existing cached GitHub GET path.
- **`scripts/nextTaskCore.mjs`**: export whatever helper the round decision needs so the CLI and tests
  share one rule; keep `bugIssueFixEvidence`, `postFixFailureProven`, `qaStillFailingRelease` and
  `collectLandedEvidence` contracts backward compatible for their existing callers.
- **`scripts/nextTaskBugPostFix.test.ts`** and **`scripts/nextTaskBugIssues.test.ts`** (red first):
  - an own-branch merged fix outside the newest-100 closed page is found, and a post-fix QA failure on
    a release descending from it re-offers `agent/bug/<n>-r1-<slug>`;
  - a merged PR that only mentions the issue (docs/scripts/workflows) is never preferred over the
    own-branch fix and never counts as fix evidence;
  - a merged own-branch PR that changed only docs/scripts with a still-failing newest QA comment
    re-offers the fresh round branch instead of reading done;
  - a `Superseded: PR #N` note naming a merged non-deployed PR is not fix evidence; a superseded note
    naming a deployed fix still counts;
  - unreadable branch/closed-PR reads, pre-fix failures, unreadable or ambiguous QA comments and passing
    newest comments keep today's state; a closed issue is never dispatched;
  - keep every existing test in both files unchanged and green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1290-PICKER-bug-post-fix-evidence.json`** and **`docs/plans/assignments.json`**:
  the row (`node scripts/taskRows.mjs --write` canonical form).

Shares `scripts/next-task.mjs` with the open `PICKER-concurrent-work` PR (head `agent/queue/picker-concurrent-work`,
touches `AGENTS.md`, `scripts/next-task.mjs`, `scripts/nextTaskConcurrentWork.test.ts`,
`scripts/nextTaskStandIn.mjs`) and `scripts/nextTaskCore.mjs` with any open picker row; whoever lands
second merges current main and keeps both changes.

## 10/10 precheck (D-437)

- **Any agent or person:** an open automated bug issue whose fix landed and whose live QA still fails is
  handed to a fixer again, on the next fresh round branch, instead of sitting `done` forever.
- **Truth:** only a merged PR that changed a deployed path is fix evidence; a docs/scripts/workflow PR
  or a PR that merely mentions the issue never counts; unreadable data fails closed, never guesses.
- **No duplicate work:** a fix already merged from another branch that names the issue (for example a
  `PERF-*` row with `Refs #<n>`) still counts when it changed a deployed path, so the re-offer only
  happens when the post-fix failure is proven on a release descending from that merge.
- **Bounded cost:** at most one cached GET per open bug-issue branch without a visible fix, never an
  unbounded page walk; the picker's existing read cache and rate-limit fallback apply unchanged.
- **No new cost or risk:** no schema, migration, route, switch, environment key, dependency, provider
  call, price, money, login, identity, privacy, legal or UX change; picker scripts and tests only.

## Acceptance

- Red-first tests fail before the change (the newest-100 page misses #2665's fix; the non-deployed PR
  wins; no `-r1` branch is offered) and pass after; `scripts/nextTaskBugIssues.test.ts`,
  `scripts/nextTaskBugPostFix.test.ts` and the other `scripts/nextTask*.test.ts` suites stay green;
  `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI green on the exact head.
- After merge, on a fresh clone of main `node scripts/next-task.mjs --status` shows BUG-2665, BUG-3632
  and BUG-3633 re-offerable on `agent/bug/<n>-r1-…` (unless the QA filer has closed an issue by then),
  and a named `--claim` hands the fresh round branch, not the CEO review.
- The QA filer closes each issue only on a later matching live QA pass (D-409); this row proves the
  hand-out, not the page speed.

## Sources

- Live QA run 50625460050 (2026-12-20T12:31:17Z, head `90126bb31`): network job failure; artifact
  `summary.json` — release API `47fb0d2009d57b06c929d75656ef3399380457b7` · web
  `cb156940c7b8b99cb02c63b44bb9074c69a4988f`; `/jobs` 390 LCP 7564 ms, commit 7561 ms; `/explore/wipro`
  390 commit 5613 ms; `/requests` 390 LCP 7748 ms, commit 6960 ms; `/`, `/explore`, `/sign-in`,
  `/offline` pass.
- Issues #2665, #3632, #3633 (`gh issue view`: open, labels `bug,automated`; newest QA-filer comments
  2026-12-20T12:33:44–45Z, `Still failing in …/runs/50625460050`, `Release: API \`47fb0d20\` · web
  \`cb156940\``).
- Release ancestry (`git merge-base --is-ancestor`): #3618 `c3da55d03`, #3620 `2cdd8b182`, #3625
  `e6587d164`, #3659 `62cb2d068`, #3668 `b44544221`, #2877 `c3254be37`, #2891 `6906d1615`, #3271
  `346dd7056` are all ancestors of both release SHAs (and of the live API `e94810f76` and web
  `1210a3618` read on 2026-12-20).
- Main `eac9ceaab`: `scripts/next-task.mjs:1046,1093,1107-1118,1506`; `scripts/nextTaskCore.mjs:296-303,
  328-339,475-521,1234-1235`; `node scripts/next-task.mjs --status` and the `--claim` output list
  BUG-2665, BUG-3632 and BUG-3633 as done; `git ls-remote origin 'refs/heads/agent/bug/2665*'` etc.;
  closed-PR page `/pulls?state=closed&sort=updated&direction=desc&per_page=100` holds #3909–#4063 (3271
  absent, 3987 present and naming #2665); PR #3644 body `Superseded: PR #3641 (BUG-3629) …`.
- Decisions: D-512, D-548, D-409, D-324, D-373 (6), D-085, D-200, D-437, D-434.

## Status

- PICKER-bug-post-fix-evidence: done — a4f336647 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · 2c0c against main `42effa06e` — [PR #4289](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4289) (head `f825d347e`, merged 2026-12-21T18:22:46Z) is merged as `a4f336647`, an ancestor of main. `scripts/nextTaskBugIssues.test.ts` and `scripts/nextTaskBugPostFix.test.ts` pass 49/49 on the branch; `scripts/nextTask.test.ts` and `scripts/nextTaskNeedsAccess.test.ts` pass 215/215 (1 skipped). Live acceptance: the three tracked issues #2665, #3632 and #3633 are CLOSED (closed 2026-12-20T21:56:17Z, 2026-12-21T01:32:54Z and 2026-12-21T13:16:11Z by the QA filer), so the acceptance's 'unless the QA filer has closed an issue by then' clause applies; `node scripts/next-task.mjs --status` on main `42effa06e` lists no open BUG-2665/3632/3633 rows (closed issues are not bug-issue tasks) and the row reads done. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- PICKER-bug-post-fix-evidence: in progress — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · cd1b (taking over from DeepSeek V4.1 Flash · c5f8) — 2026-12-21 — branch agent/queue/picker-bug-post-fix-evidence; deployed-path fix evidence and fresh-round tests pass (47/47), pnpm check green; full gate running.
- PICKER-bug-post-fix-evidence: done — a4f336647 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `42effa06e` — [PR #4289](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4289) (head `f825d347e`, merged 2026-12-21T18:22:47Z) is merged as `a4f336647`, an ancestor of main. On main `scripts/nextTaskBugPostFix.test.ts` and `scripts/nextTaskBugIssues.test.ts` pass 49/49 (own-branch fix lookup outside the newest-100 page, deployed-path-only fix evidence, fresh `-r1` round branch, unreadable/pre-fix/ambiguous fail-closed cases). The three tracked issues #2665, #3632 and #3633 are now CLOSED by the QA filer on later matching live passes (the acceptance's "unless the QA filer has closed an issue by then" clause), and `node scripts/next-task.mjs --status` on main does not re-offer them; closed issues are never dispatched. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
