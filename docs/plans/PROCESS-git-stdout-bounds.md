# Packet PROCESS-git-stdout-bounds: bounded 64 MiB Git stdout reader for queue, scope, branch-cleanup and CI scripts (#2240)

> Read `docs/BRIEF.md` and `docs/DECISIONS.md` (`D-480`) first. Fixes GitHub issue [#2240](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2240).

## 1. Why (`#2240`)

`docs/plans/assignments.json` is over `1,031,000` UTF-8 bytes and crosses Node's default `1,048,576`-byte (`1 MiB`) `execFileSync` `maxBuffer`. `scripts/next-task.mjs`, `scripts/review-gate.mjs` and `scripts/decision-id-check.mjs` already read Git output through `scripts/provenanceGitOutput.mjs` (`GIT_OUTPUT_LIMIT_BYTES = 64 * 1024 * 1024`, `readGitOutput`, `boundedGitReader`, `nullableBoundedGitReader`), while `scripts/scope-check.mjs`, `scripts/queue-gate.mjs`, `scripts/branch-cleanup.mjs`, `scripts/release-captures.mjs`, `scripts/classifyCiChange.mjs` and `scripts/deployWebCatchUp.mjs` still call bare `execFileSync("git", ...)` without `maxBuffer`. Once `assignments.json` exceeds `1 MiB`, `node scripts/scope-check.mjs <task-id>` and `node scripts/queue-gate.mjs` throw `spawnSync git ENOBUFS` and hit their fail-open tool-error catch, depriving agent sessions of deterministic local scope/queue verification.

## 2. Exact repair (`PROCESS-git-stdout-bounds`, Tier 2)

1. Reuse `readGitOutput` / `boundedGitReader` / `nullableBoundedGitReader` from `scripts/provenanceGitOutput.mjs` (`64 MiB` cap, `stdio: ["ignore", "pipe", "pipe"]`, exact non-zero exit & spawn error semantics) as the single Git stdout reader in:
   - `scripts/scope-check.mjs`
   - `scripts/queue-gate.mjs`
   - `scripts/branch-cleanup.mjs`
   - `scripts/release-captures.mjs` (passing `{ cwd: root, trim: false }` where raw output is expected)
   - `scripts/classifyCiChange.mjs`
   - `scripts/deployWebCatchUp.mjs`
2. Do not suppress `ENOBUFS` above `64 MiB`, weaken `scopeViolations` or `queueGateViolation`, or special-case any task. Preserve each script's existing unknown/fail-open vs definite-violation exit codes.
3. Add red-first large-registry (`> 1.2 MiB` `docs/plans/assignments.json`) regressions in `scripts/scopeCheck.test.ts` and `scripts/queueGate.test.ts` proving:
   - a clean branch inside `owns` passes without `could not run (spawnSync git ENOBUFS)`;
   - a branch with a real out-of-scope file or unqueued branch name still fails (`exit 1`) with the exact violation message when `assignments.json` exceeds `1 MiB`.

## 3. Owned files

- `scripts/scope-check.mjs`
- `scripts/scopeCheck.test.ts`
- `scripts/queue-gate.mjs`
- `scripts/queueGate.test.ts`
- `scripts/branch-cleanup.mjs`
- `scripts/release-captures.mjs`
- `scripts/classifyCiChange.mjs`
- `scripts/deployWebCatchUp.mjs`
- `docs/plans/PROCESS-git-stdout-bounds.md`
- `docs/plans/assignments.json`

## Status

- `PROCESS-git-stdout-bounds`: done — Claude Code · d480 — 2026-12-07 — `scope-check.mjs`, `queue-gate.mjs`, `branch-cleanup.mjs`, `release-captures.mjs` and `deployWebCatchUp.mjs` now use `provenanceGitOutput.mjs` (`64 MiB` cap) and `classifyCiChange.mjs` binds `maxBuffer: 64 * 1024 * 1024`; red-first `>1.2 MiB` large-registry violation regressions added in `scopeCheck.test.ts` and `queueGate.test.ts` (`Refs #2240`).
