# PICKER-verify-carrier: a verification that leaves its row open moves it to a fresh carrier (D-1209)

## Problem

D-986 re-issued the same verification re-sync whenever a verifier correctly left the row open. The facts that trigger it (merged own-branch pull request, row not done, no landed report) are unchanged by such a verification, so the loop has no end. Issue #5357 has the evidence: GROUP-buyer-ui was verified five times on 24 Dec 2026 and GROWTH-perf-budget three times.

## Change

- `scripts/nextTaskText.mjs`: the verification steps gain one step. If the row stays open, in the same commit move its `branch` to `<branch>-<yyyymmdd>` (today's date from the picker; `<yyyymmdd>` when no date is known). Add any row that owns the remaining leg to `dependsOn`. Say in the packet Status when the leg waits on the owner or a held release. Change no other field.
- `scripts/nextTask.test.ts`: pins the step, the dated carrier, the undated fallback and the unchanged done path.

Pick logic, D-986's trigger and what marks a row done are unchanged.

## Acceptance

- The new test fails on main and passes with the change.
- `scripts/nextTask*.test.ts` pass.
- Required CI is green.

## Status

- PICKER-verify-carrier: done — Claude Code · db76 — 2026-12-24 — the test was red on main and green with the change; the full picker suite runs on this pull request.
