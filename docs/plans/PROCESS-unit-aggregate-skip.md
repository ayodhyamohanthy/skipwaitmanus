# PROCESS-unit-aggregate-skip

## State and scope boundary

Tier 1, lane `unit-aggregate-skip`, branch `agent/queue/unit-aggregate-skip`. One condition in `.github/workflows/ci.yml` (the aggregate `test:` job) and one test file. No product code, no deploy, no database, no copy. This is the third variant of one hole found on 25 Dec 2026: a required check that looks green while gating nothing.

## The defect

`unit + component + route tests` is a required check on main (ruleset 25433342, restored the same day by D-1265). Its gate was:

```yaml
if: ${{ always() && needs.test-shard.outputs.suite_ran == 'true' }}
```

`suite_ran` is false whenever the classifier lightens the commit, so on a docs-only pull request the job never starts. GitHub counts a skipped required check as **passed**. A docs-only pull request whose shard ran and failed therefore merged with the gate reading green.

That is not hypothetical: #5613 merged at 12:02:07Z as `113ac28fc` with `unit tests (shard 1/3)` = failure and the aggregate = skipped, because two rows it added shared a branch and `validateAssignments` refuses that.

## Why it went unnoticed

A skipped check renders green in the pull request's check list. Every lane read "unit tests skipped" as "nothing to test", not as "this gate is open". The same shape was found twice more in the same hour: a required CodeQL analysis that a merge-group entry never started, and a ruleset named "main: green CI only" that required no checks at all. **The next aggregate anyone adds will have this shape unless it says out loud which payloads make it skip.**

## The change

```yaml
if: ${{ always() && (needs.test-shard.result != 'success' || needs.test-shard.outputs.suite_ran == 'true') }}
```

The job starts whenever a shard failed, and skips only when no shard failed and the suite was lightened. `scripts/unitAggregateGate.test.ts` reads the condition out of the workflow, evaluates it against five payloads, and runs the job's own shell step with the shard result the condition admitted - it does not assert the yaml. Against the old condition, 2 of its 5 tests fail; against the new one, all 5 pass.

## Acceptance

- `scripts/unitAggregateGate.test.ts` fails on the previous condition and passes on this one, proven by running it both ways (`vitest run scripts/unitAggregateGate.test.ts`).
- The five payloads: docs-only with a failed shard (runs, fails), docs-only all green (skips), full suite green (runs, passes), full suite failed (runs, fails), lightened with a cancelled shard (runs, fails).
- `unit + component + route tests` still reports skipped for a docs-only change where every shard passed, so `scripts/require-green-release.mjs` still refuses to call such a commit tested.

## Status

- PROCESS-unit-aggregate-skip: done — 6d0d477bb — verified 2026-12-26 (verification re-sync, D-986) by new-provider-18/deepseekv4.1-flash-1214 · cc01 — [PR #5620](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5620) (head `agent/queue/unit-aggregate-skip`, merged 2026-12-25T13:04:24Z) merged as `6d0d477bb`, an ancestor of `origin/main`; it changed `.github/workflows/ci.yml` (aggregate `if:` at `:424`), `scripts/unitAggregateGate.test.ts`, this packet, the task row and `docs/plans/assignments.json`. Acceptance verified on merged main `04f837daf`: (1) `vitest run scripts/unitAggregateGate.test.ts` 5/5 pass; with the previous condition `always() && needs.test-shard.outputs.suite_ran == 'true'` temporarily restored in the worktree (uncommitted, then reverted) 2 of 5 fail (`fails on a docs-only change whose shard ran and failed`, `fails a cancelled shard on a lightened change rather than skipping over it`) and 3 pass, matching the packet. (2) The five payloads are covered by the five tests: docs-only failed shard (runs, fails), docs-only all green (skips), full suite green (runs, passes), full suite failed (runs, fails), lightened cancelled shard (runs, fails). (3) Live CI after the merge: docs-only PR #5742 (run 51920645285, head `99748da51`) had all three shards success and `unit + component + route tests` = skipped; full-suite PRs with failed shards (run 51915756168 head `b21d4893e`, run 51914812311 head `988a9d8f9`) and main pushes with failed shards (runs 51916140010 `9f1fb36f9`, 51914842498 `6b76d94ad`, 51913076079 `d19ceb043`) all show the aggregate = failure, not skipped. `scripts/require-green-release.mjs` still refuses a skipped aggregate as unmeasured (`scripts/requireGreenRelease.test.ts` "reports unmeasured when the required aggregate itself was skipped" passes); focused run `scripts/unitAggregateGate.test.ts scripts/requireGreenRelease.test.ts scripts/ciMarkerSkip.test.ts` = 191/191 pass. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
