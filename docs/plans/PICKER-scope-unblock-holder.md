# PICKER-scope-unblock-holder

**Row:** D-212 · **Tier:** 2 · **Lane:** picker-scope-unblock-holder · **Synced to:** D-416

## Why

An unblock ruling is written on the task's architect lock (`agent/architect/<slug>`) under an `Unblock <task>: <session>`
marker, and a ruling is register and packet text by nature (`docs/DECISIONS.md`, `docs/plans/DECISION-REVIEW.md`).
`scripts/scope-check.mjs` matched the lock to the task and judged those files against the task's `owns`, but it only
counted `Claim`, `Takeover` and `Fix claim` markers as the session that holds the task. So the D-370 full-edit
exemption never applied to the unblocker, and every ruling on a task that declares `owns` failed CI. Seen on PR #1761
(PICKER-bug-issues, D-418 ruling, Nov 30): typecheck job red on
`scope-check: docs/DECISIONS.md: outside this task's owns` and the same for `docs/plans/DECISION-REVIEW.md`.

The board already treats an `Unblock` marker as the architect-lock holder (`scripts/nextTaskCore.mjs`, `archHolder`).

## Change

- `@scripts/scope-check.mjs`: `solSessionOf` also accepts this task's `Unblock` marker, under the same model rule
  (D-370: any session; the legacy D-359 rule still applies only where `SKIPWAIT_LEGACY_REVIEW_RULES=on`).
- `@scripts/scopeCheck.test.ts`: unit cases (this task's `Unblock` counts; `Heartbeat`, another task, a lookalike id,
  `Unblocked` and a non-GPT/Claude session under the legacy rule do not) and an end-to-end case that reproduces
  PR #1761's register edit.

No other gate changes: the queue gate, review gate, decision-id check and test-integrity check run as before.

## Acceptance

- Red first: both new tests fail on the old regex (2 failed, 12 passed), pass with the change (14/14).
- Required CI green on the pull request. PR #1761 turns green once it merges current main (the holder's auto-land
  does this; no one else's branch is pushed to).

## Status

- Nov 30 2026: registered by Claude Code · 77ec under the hourly supervision authorized in D-415 (1); the fix is
  PR #1765 on `agent/queue/picker-scope-unblock-holder` (red first, then green; lands once this row is on main, D-166).
- Nov 30 2026: row registered by PR #1767; PR #1765 merges main and lands the fix, flipping the row to `done`.
