# Lanes: who wrote this commit, and what was actually staged

Two failures on 26 Dec 2026, twenty minutes apart. Both are about a commit that cannot answer a question about
itself.

1. **Attribution.** Every lane commits as `Instinct Build Lane <instinct@skipwait.me>`, so `git log` cannot say
   which lane wrote a hunk. Provenance had to be read off the branch name, and a branch name is a second signal at
   best.
2. **The stale index.** #5772 carried four branches' work in one commit, and one hunk would have silently reverted
   `c94c91214` and deleted the assertions protecting it. A trailer would have documented the wrong commit
   accurately and changed nothing. This is the near-miss, and it is the one that matters.

## What a lane does now

Commit through the helper, naming every path you mean to commit:

```
node scripts/laneCommit.mjs --lane <agent-id> --message-file /tmp/message.md -- src/a.ts src/b.ts
```

- It puts `Lane: <agent-id>` in the message, so `git log -1 --format='%(trailers:key=Lane,valueonly)'` answers who
  wrote it, and `git log --format='%H %s %(trailers:key=Lane,valueonly)'` answers it for a range.
- It commits with **explicit paths**, so the index is never the source of what goes in.
- It refuses when the index carries a path the lane did not name, and the message names that path.

The lane id can come from `LANE_ID` or `INSTINCT_AGENT_ID` instead of `--lane`.

## The hook, and why it never blocks an ordinary commit

`.githooks/pre-commit` refuses a commit whose staged set contains a path that `LANE_PATHS` does not name.
`.githooks/commit-msg` appends the trailer when `LANE_ID` is known.

A clone that has been synced by `node scripts/sync-clone.mjs --install-hook` already has them: that installer now
writes `pre-commit` and `commit-msg` next to the post-commit hook it already owned, and records the lane id as
`lane.id` in the clone's own config, so a plain `git commit -m` carries the trailer with no helper and no
environment at commit time. A lane that knows its id at install time passes it once: `LANE_ID=<agent-id> node
scripts/sync-clone.mjs --install-hook`.

Without the installer, point a clone at the tracked hooks:

```
git config core.hooksPath .githooks
```

With no `LANE_PATHS` set there is nothing declared to compare against, so an ordinary commit passes untouched and
the hook says nothing. A gate that fires on the wrong thing is worse than no gate, and this repository has already
had one of those this week.

Both halves are tested against real git repositories in `scripts/laneCommit.test.ts`: an ordinary single-file
commit passes, a deliberately mixed index is refused with the unnamed path in the message, and a helper commit
carries the trailer and exactly the named paths.

## Before you push

Run the tests for the files you touched:

```
npx vitest run <the files you touched>
```

That is the command CI's shard runs for a changed file (`pnpm vitest run --changed="$BASE_SHA"`), and once the dependencies are installed it takes seconds: 3.2 s for a three-case component file, measured on 29 Dec. Three of that day's four lane reds were the harness rather than the change - a component test with no `// @vitest-environment jsdom`, a mock that no longer matched, a file that resolved in the editor and not in the runner - and every one of them would have failed here first.

**Work in `/tmp`, not in `/workspace`, and the install stops being slow.** `/workspace` is an S3-backed volume with a 1 GB policy quota; `/tmp` is on the node's own disk with 493 GB free. On 29 Dec one lane spent more than 25 minutes on `pnpm install --frozen-lockfile` in `/workspace` (96 of roughly 1,500 packages in the first eight), which made the gate worse than the red it was meant to prevent. The same install in `/tmp`, against a store the earlier run had filled, finished in 11.4 seconds. The install was never the cost; the volume was. Archive the checkout into `/tmp` and run the install, the shard and any build there. "Start the install early" is advice about the symptom, not the rule. If a full install still does not finish, say which command you ran and what it returned and push anyway: a named missing local run is a fact the next reader can use, and a missed window is not.

### A red that comes from the base is not the change's red

Before sending a red back to a lane, check whether the failing test exists on the branch's base and whether main has
changed the behaviour since. A branch cut two days ago can fail a test main has already rewritten, and the lane spends
a round learning nothing. Two reads answer it: `git diff --stat <base> origin/main -- <the test> <the component it
exercises>` - empty on both means the pair is identical, so the failure belongs to the change - and `git log --oneline
<base>..origin/main -- <the file>`, which says what main changed and whether it is the behaviour the test asserts.

### A syntax error is cheaper to catch than to gate

The whole tree does not fit in a small sandbox: `tsc --noEmit` dies at the default heap and is killed even at 6GB.
Scope it instead. A tsconfig that extends the project's, sets `"include": []` and lists only the files you touched
typechecks in about 20 seconds, and catches the mechanical break - a dropped brace from a conflict resolution, a
`matchAll` the target forbids - before CI spends a round on it. Measured 29 Dec: a deliberate stray brace came back as
`error TS1128: Declaration or statement expected` in 4.5 seconds, the same error class that reached CI that afternoon.
The app tsconfig includes only `client/src`, `shared` and `server`, so this says nothing about `e2e/` files; for those
the gate is the check.

The build is not a local gate, and do not claim one you did not run: `pnpm build` and `tsc --noEmit` need more memory than a small sandbox has, so the production build stays CI's job. If a lane reports an environment limitation, it names the command it ran and what came back - "no @testing-library" is a different fact from "I did not run `pnpm install`".

Two numbers that are not the same number, because a lane has called both a green shard: 293 tests across 15 files is a selection, not the suite, so report the files and tests it ran and never "the shard is green". And a `tsc` name-resolution check proves that names resolve and the syntax parses - no types, no behaviour - so say "name resolution" when that is what ran, not "typecheck".

## What this does not do

It does not change how a pull request is merged, and it does not touch main. A lane still pushes its own branch and
the queue still lands it. This is only about what a commit says about itself.

The installer never writes over another tool's hook, and it refuses to install into a hooks folder another tool owns
(`core.hooksPath` set). When no lane id is known at install time the hooks are still installed and every commit is
made without a trailer, which is the honest outcome rather than a wrong name.
