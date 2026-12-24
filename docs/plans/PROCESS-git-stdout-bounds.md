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
- `scripts/classifyCiChange.test.ts`
- `scripts/provenanceGitOutput.mjs`
- `scripts/provenanceGitOutput.test.ts`
- `scripts/deployWebCatchUp.mjs`
- `docs/plans/PROCESS-git-stdout-bounds.md`
- `docs/plans/assignments.json`

## 4. Continuation precheck (December 8, 2026)

Current main `b34b0e8062cc5516a6c12784ca04b37095a8b634`; read `instructions.md`
from the starting checkout, current `AGENTS.md`, `COLLABORATION.md`,
`docs/BRIEF.md`, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`,
`docs/KIT_V4_BUILD_PLAN.md` §§3–6 and `docs/BUGFREE_GATE.md`. The latest register
entry is D-480; D-370, D-470 and D-480 preserve required CI and existing queue
semantics. PR #2365 carries implementation `143188ce9`; picker session
`Codex GPT-6 · ca7a` continues its existing worktree after integrating main.

The user moment is an agent verifying a referral feature before it reaches
seekers or referrers. A 10/10 result reads the full registry within the named
64 MiB bound, rejects genuine violations, preserves raw and trimmed output,
and retains non-zero exit status and spawn errors. In particular, the CI
classifier must still reject an event claiming an empty diff when Git proves
one file changed. No product UI, sign-in, payment, migration or deployment
contract changes; no dependency installation.

Continuation targets add `scripts/provenanceGitOutput.mjs` and its existing
suite, plus `scripts/classifyCiChange.test.ts`, because sharing the reader
requires preserving `git diff --quiet` status `1`. `readGitOutput(args, options)`
and all exported signatures remain unchanged; non-zero errors retain `status`.
The classifier delegates to that reader with `trim: false`. Focused real-Git
regressions, affected tooling suites, typecheck and the existing protected CI
verify the result. Full local test commands use installed packages only; the
shared node_modules symlink remains in place.

## 5. Verification (December 8, 2026)

- Minimal real-Git reproduction with the old shared reader: a changed tree plus
  `EVENT_CLAIMED_EMPTY=true` returned `contradiction=false`,
  `changed_files=unknown`, exit `0`. With the repair, the same case returns
  `contradiction=true`, `changed_files=1`, exit `1`; an honest substantive event
  remains exit `0`. Missing refs preserve exit `128`.
- Seven affected suites pass, 186 tests total: `scopeCheck` (15), `queueGate`
  (16), `provenanceGitOutput` (16), `classifyCiChange` (55), `releaseCaptures`
  (26), `deployWebCatchUp` (21), `branchHygiene` (37). Installed Vitest 4.1.12
  ran through a temporary config mapping broken package links to their existing
  `.pnpm` copies, preserving setup and policy. The initial combined run had one
  existing 400-commit fixture timeout at 20 s; the classifier rerun passed all
  55 tests with a command-only 120 s timeout, without changing test assertions
  or the repository's timeout configuration.
- The real current-main registry reads 1,096,362 bytes and parses 781 tasks;
  all six target scripts import the shared reader. Queue/scope CLI, JavaScript
  syntax, `git diff --check`, design-token audit, migration lint and deployment
  path-filter checks pass.
- `pnpm check` and `pnpm build` cannot start: the shared `typescript` and `vite`
  links point into a removed `/private/tmp` worktree. Shared dependencies and
  package/lock files remain unchanged; no install was run.
- Earlier PR-head CI passed typecheck, unit shards and build. Its e2e journeys
  and release captures failed before tests at `0137_board_discovery.sql:313`,
  MySQL error `3141` from `json_extract` ([run 47960042655](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47960042655)).
  This is retained evidence, not a passing check on the continuation head.

- Continuation `7d95682d25f6bdc303cd078e4fdd9e7988228f6f` passed exact-head
  typecheck, all three unit shards, their aggregate required check, and production
  build in [CI run 47974157820](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47974157820).
  E2e journeys and all four capture jobs failed before tests at the same unchanged
  migration `0137_board_discovery.sql:313` (`json_extract`, MySQL `3141`);
  [e2e job 147167312139](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47974157820/job/147167312139)
  contains the reproduced error. No migration is edited by this tooling row.
  PR auto-merge remains enabled and required checks prevent landing.

## Status

- `PROCESS-git-stdout-bounds`: done — b9a58c939 — verified 2026-12-24 (D-986 verification re-sync) — [PR #2365](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2365) (head `804d82b9a`) merged as `b9a58c939`, an ancestor of origin/main `c29b56766`. On current main the six scripts use the bounded reader from `scripts/provenanceGitOutput.mjs` (scope-check, queue-gate, branch-cleanup, release-captures, classifyCiChange, deployWebCatchUp); focused `scripts/scopeCheck.test.ts`, `scripts/queueGate.test.ts`, `scripts/provenanceGitOutput.test.ts` and `scripts/classifyCiChange.test.ts` pass 113 passed / 10 skipped; with the 2,964,349-byte `docs/plans/assignments.json` (>1 MiB), `node scripts/scope-check.mjs PROCESS-git-stdout-bounds` and `node scripts/queue-gate.mjs` both exit 0 with no ENOBUFS. No live-site leg applies to this local script repair.
- `PROCESS-git-stdout-bounds`: blocked at landing — Codex GPT-6 · ca7a — 2026-12-08 — [PR #2365](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2365), `7d95682d2`: 186 focused tests and exact-head typecheck/unit/build pass; unchanged migration 0137 fails the required e2e/capture gates in [CI 47974157820](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47974157820); landing remains unverified.
