# PICKER-resync-lease: keep one verifier on a fresh re-sync lock

Tier 2 · ROADMAP · [D-1155](../decisions/D-1155.md) · 2026-12-23 (carries over the registration drafted in PR #4904 as D-1143, whose number main has since given to another decision)

Lane `picker-resync-lease` · branch `agent/queue/picker-resync-lease` · no dependencies

## Goal and diagnosis

A verifier can resume without losing the evidence, and a second session gets useful work instead of repeating the verification. Apply [D-085 §4](../decisions/D-085.md): “Nobody is on it” means no commit or heartbeat for two hours. Do not change which rows need re-sync.

Line numbers re-read on main `86b8e112f` and unchanged from `a9517efb6`: `scripts/nextTaskCore.mjs` checks the architect lock’s writer and age in `aheadPick` (1796–1800), but `actionFor` returns a re-sync without that check (1646–1648, 1661, 1711). The CLI’s `claim` in `scripts/next-task.mjs:1855–1860` turns an existing lock into a `Takeover`; only a continuation renews it. `ownStage` (1970–2008) misses a `todo` row’s re-sync, so `heldAllBy` (2068–2076) misses the heartbeat and `statusBoard` (2199–2201, 2239–2254) can show no holder or age.

## Reproduce first

Use a fixed clock, green main, two eligible `todo` rows A then B, no dependencies, and an unmerged `agent/architect/a` with `Claim A` by synthetic holder `alpha`. Give A **one** reason at a time:

| Reason | Evidence to retain on resume and takeover |
|---|---|
| D-986: own branch PR merged; no landed report | `mergedBranchPr` number and merge SHA; verify remaining acceptance |
| D-942/D-972: latest report is `landed`, assignment still open | `landedReport: true` and the report/row reconciliation steps |
| D-202: a newer decision names A | `decisions` and the packet and `syncedTo` update steps |

Run each case as `alpha` and `beta` at lock ages `112000`, `116000`, `IDLE_MS` and `IDLE_MS + 1` milliseconds. On `1101e7f27` (same picker code as `a9517efb6`), all 24 picks returned `resync A`; `heldAllBy` was empty for both and board `holder` and `quietHours` were null. Only the nine fresh non-holder selections wrongly assign A. Preserve the holder’s ability to work and the expired-lock takeover.

## Red-first acceptance

1. Add the matrix in `scripts/nextTaskResyncLease.test.ts`. Show failures before the fix. Through **and including** `IDLE_MS`, `beta` skips A and gets B. Restricted `--task A` refuses as ineligible, with no marker or substitute claim. Check both normal selection and the D-202 path where `beta` owns the underlying build.
2. `alpha` gets `continue` of `resync` on the same lock with the original evidence and instructions, not a takeover or build. `heldBy` and `heldAllBy` identify the holder, not the stranger. `leaseFor` targets that lock; a holder heartbeat renews it. Show the holder and elapsed whole `quietHours` alongside the existing board state, not `free` at equality. Pass the loaded register through the ownership and heartbeat paths for D-202.
3. Only when age **exceeds** `IDLE_MS` is the held lock free for `beta` to take over. Race a renewal against takeover on the observed lock tip in a local fixture: first push wins, the loser cannot overwrite it. Verify a fresh `Takeover` protects its new holder. No polling or additional GitHub reads.
4. Cover absent, unclaimed, merged and finished locks. Ignore unrelated markers and do not treat `Unblock` or a heartbeat alone as a re-sync claim. Preserve ordinary packet and unblock work, build-ahead, dependencies, `--avoid`, priority/FIFO, CI holds and bug-issue exceptions. Reuse the existing evidence rules; never auto-complete a row or revive a finished re-sync.

## Scope, proof and rollout

Limit the repair to `scripts/nextTaskCore.mjs`, `scripts/next-task.mjs`, `scripts/nextTaskText.mjs`, the new test above and `scripts/nextTask.test.ts`, plus this packet, `docs/plans/tasks/1414-PICKER-resync-lease.json` and `docs/plans/assignments.json`. Derive ownership once from the current task, stage and unmerged lock; use it consistently for selection, continuation, heartbeat and display. No product, dependency, schema, configuration or policy change.

Run `pnpm exec vitest run scripts/nextTaskResyncLease.test.ts scripts/nextTask.test.ts scripts/nextTaskClaimTask.test.ts scripts/nextTaskPriority.test.ts --maxWorkers=1`, `pnpm check` and both queue generators with `--check`. Record red → green evidence: **9/9 → 0/9** fresh non-holder picks of A, with all three expired takeovers and all twelve holder continuations correct. Land through required CI; recheck the same fixtures on the merged picker. Roll back by reverting the repair, never by deleting locks or editing other rows.

## Status

`PICKER-resync-lease`: done — 31d4d7fd8 — Claude Code · db76 — 2026-12-23 — PR #5045 merged (required CI green on 801b7cf1f); repair: `pickNextTask` skips a merged-PR, landed-report or D-202 re-sync whose architect lock has another holder who pushed or heartbeat within `IDLE_MS` (`leasedResync`), including the build holder's D-202 conversion; `ownStage` hands the lock's holder `continue` of `resync` with the original evidence (register passed through `ownWorkList`, `heldBy`, `heldAllBy`, the `--heartbeat` path and the session chooser); `statusBoard` shows that holder and `quietHours`, `free` only past `IDLE_MS`. Red → green: `scripts/nextTaskResyncLease.test.ts` 30/36 fail on main (9/9 fresh non-holder picks answered `resync A`) → 36/36; the CLI lost-race fixture in `scripts/nextTaskAuthoritativeRefs.test.ts` now keeps the rival's fresh `Claim` and hands the next row instead of pushing `Takeover` on top (red on main, green here).
