# CI-speed-dec17: stop wasted CI runs so green pull requests land sooner (D-542 (8))

## Why

Measured on Dec 17 2026, after the owner turned off "Require branches to be up to date before merging" (D-542 (1)):

- A main CI run takes about 15 minutes end to end, but its jobs work for about 8 (e2e journeys 8 min; unit shards 3-4 min each). The rest is queueing for a GitHub-hosted runner: jobs of run 50003200436 were created at 07:43:05 and started between 07:47:31 and 07:50:28.
- 125 workflow runs were in progress and 44 queued, over about 100 open pull requests.
- The repository's runner allowance is the bottleneck, so every run that does not need to happen delays every pull request that does.

## Rows

### PICKER-no-catchup-update (Tier 2)

`scripts/autoLand.mjs` updates every pull request whose `mergeable_state` is `behind` (`io.updateBranch`) on every `--claim` and `--auto-land`, from every session. With the up-to-date rule off, a behind pull request with green required checks merges as it is, so that update only restarts its CI.

- Change: never update a pull request merely because it is behind. Keep turning auto-merge on, keep the `dirty` (conflict) outcome that tells the holder to merge `main`, and keep every other qualification.
- Red-first test in `scripts/autoLand.test.ts`: a behind, green, in-sync pull request gets auto-merge and no `updateBranch` call; a dirty one is still reported as a conflict.
- Docs: update the D-371 sentence in `AGENTS.md` ("merges main into it when behind") in the same change.

### CI-docs-light (Tier 2)

Pull requests that change only documentation and the queue file (`docs/**`, `*.md`, `docs/plans/assignments.json`) run the full suite, including the 8-minute e2e journeys and the production build.

- Change: such a pull request runs typecheck and the script tests that read the decision register and the queue (`scripts/*.test.ts`), and reports the e2e, build and component shards as skipped, which GitHub counts as passed.
- The classification must keep every guarantee in `scripts/classifyCiChange.mjs` (pinned merge-base diff, two agreeing reads, default-branch base only; anything it cannot read runs the full suite) and add a second, independent path check: one file outside the docs list sends the pull request down the full path.
- Red-first tests in `scripts/classifyCiChange.test.ts`: docs-only goes light; docs plus one `client/`, `server/`, `shared/`, `scripts/`, `.github/` or config file goes full; an unreadable or contradictory diff goes full.
- Strongest counterargument: the classifier was hardened by the owner's source review (H1, L1, M1); a mistake here lands code with tests skipped. That is why the light path needs both the existing empty-diff guarantees and a fail-closed allow-list, never a deny-list.

## Status

- PICKER-no-catchup-update: todo — Claude Code (cloud session) — 2026-12-17 — registered by D-542 (8).
- CI-docs-light: todo — Claude Code (cloud session) — 2026-12-17 — registered by D-542 (8).
- PICKER-no-catchup-update: in review — Claude Code (cloud session) — 2026-12-17 — `UPDATE_BEHIND_BRANCHES = false` in `scripts/autoLand.mjs` (one line to restore); `runAutoLand` takes `{ updateBehind }`; new tests: a behind green pull request gets auto-merge with no update, a dirty one is still reported as a conflict; the three older update tests pass `{ updateBehind: true }`. The new default test fails on the old code; `scripts/autoLand.test.ts` 20/20, `tsc` 0; AGENTS.md D-371 sentence updated.
- CI-docs-light: in review — Claude Code (cloud session) — 2026-12-17 — `scripts/classifyCiChange.mjs` prints `docs_only=true` only for a non-empty, merge-base, default-branch pull request diff whose every path is on a fail-closed allow-list (`docs/` documentation types and the queue file; root, `design/` and `research/` Markdown); `ci.yml` then skips the build and the full shards, and shard 1 runs `scripts/` plus every test that reads a doc (`--docs-light-tests`); typecheck and the e2e job's own docs step are unchanged. Red-first tests DL1-DL9 and DT1-DT3 in `scripts/classifyCiChange.test.ts`, the docs-light workflow pins in `scripts/ciMarkerSkip.test.ts`; both files green (115 tests).
- PICKER-no-catchup-update: done — 3d68c94d2 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `52384b817` — [PR #2801](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2801) (head `9a8926f7f`, merged 2026-12-17T08:50:34Z) is merged as `3d68c94d2`, an ancestor of main. On main `scripts/autoLand.mjs` sets `UPDATE_BEHIND_BRANCHES = false` (line 34), `runAutoLand` takes `{ updateBehind = UPDATE_BEHIND_BRANCHES }` (line 149) and updates a branch only when `updateBehind && pr.mergeable_state === "behind"` (line 169); `AGENTS.md` D-371 now says it no longer merges main into a branch only because it is behind (line 287). Focused `scripts/autoLand.test.ts` passes 32/32 on main, including the behind green pull request getting auto-merge with no update, the dirty conflict report, and the `updateBehind: true` restore path. Live: picker-only, no runtime change; the picker on main has been landing pull requests without behind-update commits (recent merges #5041, #5037, #5039, #5040), matching D-542 (8). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.
- CI-docs-light: done — 83f107f8e — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `51a7c7cfa` — [PR #2802](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2802) (head `d2a4dac4b`, merged 2026-12-17T21:50:49Z) is merged as `83f107f8e`, an ancestor of main. On main `scripts/classifyCiChange.mjs` prints `docs_only=true` only for a non-empty, merge-base, default-branch diff whose every path is on the fail-closed allow-list (`docs/` documentation types and the queue file; root, `design/` and `research/` Markdown), and `.github/workflows/ci.yml` skips the build and the full shards while shard 1 runs `scripts/` plus every test that reads a doc (`--docs-light-tests`). Focused `scripts/classifyCiChange.test.ts` and `scripts/ciMarkerSkip.test.ts` pass 125/125 on main, covering docs-only goes light, docs plus any code/config/workflow/script file goes full, and unreadable or contradictory diffs go full. Live: docs-only PR #5043 (head `2805033e7`, 2 files) logged `classify-ci-change: docs-light - 2 file(s) changed, every one of them documentation on the allow-list`; production build skipped install/build, unit shard 1 ran the docs-light script tests and skipped Vitest, shards 2/3 and 3/3 skipped, and the e2e shards exited green without journeys; runtime PR #5008 (3 files) logged `classify-ci-change: substantive` and ran the full build, unit and e2e shards. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

### CI-main-tip-is-measured (25 Dec 2026, owner decision)

CI-docs-light is now a pull-request answer only. A push to main is still read from its own before/after pair, but it is never lightened, so a docs-only merge to main runs the full suite.

Why: the release gate ships a tip only when that tip's own CI ran the suites, or when the nearest ancestor that did has nothing but documentation since. A lightened tip therefore has no evidence of its own, and production stalls behind the next code merge - two catch-ups refused that way on 25 Dec 2026 (Deploy API runs 51811523655 at 16:03Z and 51814071299 at 16:24Z), leaving #5506's consent shell mount and #5652's jobs fix off production.

Cost, measured rather than estimated: the unit job is 4.1 min lightened and 16.9 min substantive (ci.yml runs 51798309123 and 51801484004), and the production build moves 1.6 to 1.8 min, so a docs-only merge to main now costs about 13 extra runner-minutes. Today had 25 docs-only pushes to main out of 772 main commits, which is roughly 325 runner-minutes a day, about a third of one runner at a busy hour. The trade is against the runner allowance named at the top of this file, and it is taken deliberately: a deploy that cannot move is more expensive than the suite that proves it.
