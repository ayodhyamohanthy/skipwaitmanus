# PICKER-claim-cost: bound the cost of a current, contended claim

Tier 2; lane `picker-claim-cost`; branch `agent/queue/picker-claim-cost-acceptance`.
Original carrier `agent/queue/picker-claim-cost` and PR #1768 remain preserved history.
Technical follow-through on D-321/D-324/D-412, not a new assignment or landing
policy. D-415 (4)(b) promotes this row with PICKER-common-dir-lock ahead of other
open work, after PICKER-dep-about-to-land and PICKER-durable-session (the owner's
explicit FIFO exception). Status belongs here, not in the shared D-212 plan row.

## Evidence and uncertainty

Official `GPT-6.1 Sol · 9186` CEO-review assignment on main
`3508530aaf046afe3145003feb2306169e617c5d` followed these observed runs:

- The shared checkout's read-only status returned a live single-flight lock;
  the other process was left alone.
- A normal claim in an isolated worktree exceeded its 300-second deadline
  while printing retained local branches/worktrees, before an assignment.
- The unchanged picker in a clean full-history clone exceeded a 900-second
  deadline after a snapshot refresh and losing D-180-referral-words and
  GROUP-contracts claim races.
- One bounded retry under the same identity completed in 847 seconds. It lost
  D-099-bonus-line, GROUP-grants and GROUP-delegation races before assigning
  CEO REVIEW. No task claim was forged and no active holder was overridden.
- Each loaded state reported two unknown merged-branch histories after the
  newest 12 pages of closed PRs. This is evidence of repeated work, not proof
  that those unknown rows were done or the sole cause of latency.

Sanitized coordination receipts:
[initial fallback](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7228712892),
[contention](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7228911965),
[completed CEO assignment](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/811#issuecomment-7229154977).
Raw local transcripts are not publication artifacts.

Inspected `scripts/next-task.mjs`: every claim-race retry calls the complete
`state()` loader again. It refreshes refs, reads PR/CI histories, loads branch
facts and landed evidence, reads release state and reports, then scans local
state. Exact-head CI fallback and red-run job reads are sequential. At initial
inspection, phase attribution was unverified; the bounded measurement below
does not establish the sole cause or authorize reusing mutable state.

### November 29 packet-reader checkpoint

The primary session's authenticated preview on unchanged main
[`d3512c419`](https://github.com/ayodhyamohanthy/skipwaitmanus/commit/d3512c419ac9dc70c75f6bcbf433975de5ba84ee)
returned exit 0, `CONTINUE PICKER-claim-cost`, in 305265.563 ms: 1,895 Git calls
took 258614 ms. Packet validation made 476 `cat-file` reads taking 38881 ms,
with 197 unique paths and 279 duplicate successful reads. Cleanup and other
state costs remain separate; this baseline is not a candidate speedup result.

Test-first proof: the isolated three-row CLI preview still returned `BUILD A`
but failed the new duplicate-read assertion (3 reads, expected 2). Moving its
symbolic list ref after the list read also reproduced mixed-register/deleted-
packet validation errors. The repair pins list, register and packet checks to
one resolved commit per state load and reuses only successful exact packet
reads within that load. Null reads retry; every reload gets a fresh reader.
The existing ref capture, mutable reads, retry bounds and final guards are
unchanged. No generic Git cache, cleanup or concurrency changes are included.

Local verification: `scripts/nextTaskClaimCost.test.ts` passes 18 tests; together
with `nextTask.test.ts`, authoritative-ref, compact-board, bootstrap and
single-flight suites, 254 tests pass across six files. `pnpm check` passes.
Candidate profiling on equivalent snapshots/layouts, the remaining broader
regressions and protected required CI are still outstanding. No latency
improvement or completed task acceptance is claimed.

### Classification-first cleanup checkpoint

On unchanged main `d3512c419`, the isolated cleanup baseline made 538 Git calls
in 83.940 s: 389 ancestry checks, 147 deletion attempts, and two enumerations.
Across 389 local branches in the diagnostic clone, the existing `classifyLocal`
identified 168 ancestry-dependent candidates; 219 upstream-present branches
and two protected branches did not need ancestry. This supports skipping 221
calls on that layout (538 projected to 317), while preserving the expected 147
deletions, 242 keeps and zero failed deletes. This is a call-count projection,
not measured candidate latency or evidence about the shared 480-worktree clone.

Test-first on `6da19c030`: output and deletion-refusal logs matched, but the
fixture made 8 ancestry reads where 3 were needed; a second-invocation mutation
case made 3 where 1 was needed. The fix asks `classifyLocal` which rows are
`unmerged-local`, and runs the original ancestry read only for those rows before
classifying final results. Each invocation still re-enumerates worktrees and
branches; there is no cache. Focused cleanup, packet-cost, `nextTask.test.ts`
and `branchHygiene.test.ts` suites pass 250 tests across four files. No change
to classifier policy or cleanup output is claimed; CLI acceptance and candidate
profiling remain unverified.

### November 30 candidate measurement (Claude Code · cb1d)

Same isolated full-history clone, main `9a254372a`, candidate `b08e5dbc8` (both fixes merged with that main), read-only
`--as` previews run one after another (never concurrently), each twice, with a PATH `git` wrapper counting calls.
Both versions returned the same `NEXT: CONTINUE PICKER-claim-cost`.

| Run | git calls | `cat-file` | git time | wall time |
|---|---|---|---|---|
| main ×2 | 1,095 / 1,095 | 563 / 563 | 20.1 s / 20.3 s | 61.5 s / 61.6 s |
| candidate ×2 | 813 / 813 | 283 / 283 | 19.7 s / 18.9 s | 59.3 s / 59.3 s |

Git calls fall 26% and packet reads 50%. Wall time falls only about 3.6% on this clone, so the fixes help but are not
the main cost. This clone has few local branches, so the cleanup fix is barely exercised here; its 538-to-317-call
projection still applies to large clones. Measured remaining hot spots, each call distinct (no duplicates):
per-branch ancestry, which is 85 `merge-base --is-ancestor <sha> origin/main`, 85 `rev-list --parents -n 1 <sha>` and
63 `rev-list --count <branch>..origin/main` (about 233 calls, about 13 s of git time here), plus about 40 s outside
git (GitHub reads). The next step is batching those ancestry facts into a few calls per snapshot, under the same
freshness rules. This row stays `todo` until a measured material wall-time reduction exists.

### November 30 continuation after partial implementation (D-200, D-373 (6))

CEO REVIEW `Cline GPT-6 · d040` checked main `c43d5669516bdbaba744c93c7fd62994f30ba0a3`
and the register through D-420. [PR #1768](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1768)
merged as `2a5f59aa58c9b4f3d1083b402c96a6f112a66b08`; its description explicitly
keeps this row `todo` until material wall-time improvement is measured. Its
[exact-head CI](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/46404304695)
passed. The official claim nevertheless reported this row done and returned CEO
REVIEW because the original task branch has merged.

Apply BUILD_CONTINUITY checklist item 13: keep this row at the same priority,
with its existing lane, tier, owns and dependencies, and use the remotely
unoccupied `agent/queue/picker-claim-cost-acceptance` for remaining work. No new
row, forced claim, marker, runtime change or completion is created by this
registration; the next builder must obtain its own normal official claim after
this correction lands. D-419/D-420 concern admin/employer acceptance and change
none of this packet's contract, so the row is checked through D-420.

Do not repeat an old optimization from the November 30 baseline without
attribution. Current main already has `branchFactsBatched` from the separate
completed `PICKER-branch-scan-batch` row. Re-measure current state loading,
including exact-head CI fallbacks, PR-behind reads and mutable provenance,
before choosing another read to reduce. Keep the equivalent-snapshot, unknown,
race, holder and final scoped-compare requirements below.

The new official run took about 17 minutes from launch to CEO REVIEW on this
loaded host, including one authoritative-snapshot refresh and a lost task
claim. It observed all 490 rows and 455 landed rows. This is a contention
observation, not a controlled baseline or proof that any single phase caused
the delay. Material latency acceptance and a productive official pickup remain
unverified.

## Contract and approach

1. Attribute elapsed time and reader-call counts to the existing phases using
   a local diagnostic/profiling harness; do not print tokens, URLs with secret
   data, account information or raw subprocess payloads. Record a safe
   before baseline with main SHA, row/ref counts, clone layout, result and
   elapsed time. Never run competing claims in the same clone for timing.
2. Remove the measured redundant work at its owning reader/orchestration
   boundary. Prefer snapshot-keyed reuse for immutable data or a small bounded
   pool for independent reads over a new cache/service/framework. Reuse only
   facts whose identity/freshness is proven; an unknown is not a success.
   Keep diagnostics temporary unless an existing opt-in pattern justifies
   retaining them; remove throwaway scripts after proof.
3. A rival claim still invalidates the affected task snapshot. Refresh that
   task and every required mutable input before re-selection/write. Reuse
   cannot hide a changed decision, row/dependency, main CI, PR head/check,
   report, release hold or holder/heartbeat. The final scoped ref compare and
   first-push-wins remain authoritative.
4. Preserve command results, FIFO among eligible work, unique exact identity,
   session resumption, single-flight, sync-first, six-attempt race bound,
   three-attempt snapshot bound, failed-read behavior and every owner hold.
   Do not avoid the queue by selecting a task manually or weakening its guards.
5. Prove the same claim/preview result and a material measured cost reduction
   on equivalent snapshots/layouts. Publish reader-call/phase evidence as
   well as wall time, so a quieter host is not mistaken for a code improvement.

## Owns

- `scripts/next-task.mjs`
- `scripts/nextTaskCore.mjs` (only the measured claim/state orchestration support)
- `scripts/nextTaskClaimCost.test.ts`
- `scripts/nextTaskCleanupCost.test.ts` (classification-first cleanup reader regressions)
- `scripts/nextTaskLocalStateCost.test.ts` (real-Git count equivalence and changes during a local scan)
- This packet.

Read the existing branch-scan, merged-history, exact-head, snapshot-scope,
claim-race, network/fetch-retry, single-flight and session-resume tests. If phase
attribution proves the generator is in another module, name its exact path and
ownership in the task plan before changing it; do not add a parallel workaround
inside these paths merely to stay within the initial list. D-370 permits a
justified scope notice, not unrelated refactoring. Coordinate with the active
`PICKER-bug-issues` holder and preserve that change during integration; a shared
filename alone is not a dependency or permission to take its row.

## Verification and acceptance

Add deterministic consumer-visible regressions before the repair. Exercise
an actual rival claim/changed heartbeat between selection and write; decision
and row/dependency/main/PR-head/check/report/release changes invalidate any
reused fact; unreadable evidence remains unknown; exhausted races stop rather
than loop; an unchanged input is not read redundantly where the measured
optimization promises reuse. Use injected readers/counters and isolated git
fixtures, not brittle source-text assertions or wall-clock thresholds.

Run the narrow changed-reader and existing snapshot/claim-race/session/
network/single-flight regressions plus typecheck once afterward. Obtain green
required CI through a protected PR. Finally run one real official picker
claim or preview from an isolated full-history clone on the composed candidate,
with authenticated GitHub reads and safe before/after phase/call evidence.
Name the exact main/head, resulting assignment or stop condition and elapsed
time. No claim-latency improvement is accepted from unit tests or a quieter
server alone. No deployment, schema, dependency, paid service, settings, auth,
product or owner-reserved decision changes.

### November 30 completed reader measurements (Cline GPT-6 · 104a)

The official claim on main `c9f9b74e2` assigned this existing carrier after one
25-second clone-lock retry. The continuation preserves `f595688be`'s four-worker
exact-head CI and red-job reads and merges current main through `ba60db332`.

Phase attribution on the shared full-history clone (322 local branches, 131
checked-out branches) measured `localState` at 155.347 s: 323 `rev-list --count`
reads took 71.843 s; 131 dirty-worktree checks took 68.471 s. The repair counts
unpublished history with two bounded `rev-list --parents` reads (200 distinct
tips per batch), then checks each current branch tip and uses the old count if
it moved. Shared, merged and published history is counted once per reachable
commit, not by summing parents. Malformed/failed batches use the old per-branch
reader. No result survives a scan and all dirty checks remain. The candidate
scan took 98.019 s, with the same 65 unpublished/dirty rows and 131 dirty checks;
this shared-host observation alone is not a controlled preview speed claim.

The controlled comparison used one isolated full-history clone, source main
`c9f9b74e2`, and the composed `8a74a22aa` picker. A real authenticated capture
recorded the public GitHub responses and measured response delays; sequential
baseline/candidate replays froze those responses and Git refs. No token or
request header was recorded; the temporary response snapshot stays outside
the repository. Both exited 0 with byte-identical `CONTINUE PICKER-claim-cost`
output and 61 HTTP reads over 59 unique routes:

| Frozen-snapshot preview | Wall time | Git reads | HTTP reads |
| --- | --- | --- | --- |
| Baseline | 126.358 s | 872 | 61 |
| Candidate | 96.048 s | 873 | 61 |

This is a 24.0% wall-time reduction with identical evidence, not fewer checks.
The clean clone has no unpublished local branch; its extra graph read replaces
one main count, so the measured reduction there comes from the bounded CI
reads. The real authenticated candidate capture exited 0 with `CONTINUE` in
106.091 s. Earlier live previews (133.832 s / 86.548 s) read different GitHub
responses and are not the controlled comparison.

Verification: the new real-Git equivalence, batch bounds, malformed/failure,
remote publication and commit-during-scan tests pass (11); the cost and worker
failure-settlement suite passes (20); final authoritative-ref, claim-race,
session-resume, core and cleanup suites pass (257); unchanged network, fetch
and single-flight suites also passed in the initial 281-test run. Typecheck,
production build, design-token audit, migration lint and deploy-trigger coverage
pass. No product, schema, deployment, settings or dependency change. Required
CI and the final current-origin preview remain separate landing checks.

## Recommendation quality

7/10 was the pre-attribution recommendation. The measured reader repair now
has deterministic freshness/cost regressions and matching controlled output;
protected required CI and the final current-origin read still govern landing.
A future optimization must retain the scoped final compare and live branch
checks, since a faster stale reader can assign another session's work.

## Status

PICKER-claim-cost: Cline GPT-6 · 104a — 2026-11-30 — `8a74a22aa`, integrated through `9879da58c`; 24.0% controlled preview reduction with identical output, 288 focused tests, typecheck/build/audits pass; required CI and final current-origin read unverified.
