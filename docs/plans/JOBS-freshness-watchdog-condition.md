# JOBS-freshness-watchdog-condition: the jobs-freshness watchdog email names which condition fired (D-784)

| Field | Value |
|---|---|
| Task / tier | `JOBS-freshness-watchdog-condition` / Tier 3 |
| Lane / branch | `watchdog-say-which-condition` / `agent/owner/watchdog-say-which-condition` (the merged PR #3660 branch was `watchdog-say-which-condition`) |
| Status | done — merged as dd9d40ad5 (PR #3660, 19 Dec 2026 16:00 UTC) |
| Checked | main `a74ec94f7`, D-784 |

## Why

The admin jobs-freshness watchdog email read the same whether postings had simply aged out or
the fetch pipeline had stopped. On 19 Dec the 20:33 alert was a posting-age alert while every
source had synced minutes earlier, so the alert alone pointed at the wrong thing.

PR #3660 (`watchdog-say-which-condition`, merge `dd9d40ad5`) changes the email in
`server/jobFreshnessWatchdog.ts` to add a `Condition that fired:` line naming the condition
(posting age or ingestion stopped) and when ingestion last succeeded, with its test in
`server/jobFreshnessWatchdog.test.ts`. The branch matched no queue row on main or at its merge
base (scorecard 20 Dec 2026: "Product-code merges with no queue row: 1 (#3660)"); the done row
`JOBS-freshness-watchdog` (D-611) owns the two files but its branch is
`agent/queue/jobs-freshness-watchdog`.

## What (owns)

Already merged — no new build; this row is the audit trail for the merged change. Owns:
`server/jobFreshnessWatchdog.ts`, `server/jobFreshnessWatchdog.test.ts`,
`docs/plans/JOBS-freshness-watchdog-condition.md`, `docs/plans/assignments.json`.

## Acceptance

- `server/jobFreshnessWatchdog.test.ts` covers both conditions and the ingestion time.
- The next real watchdog alert names the condition that fired and when ingestion last
  succeeded.
- No schema, switch, dependency, price, money, login, identity, privacy or legal-text change.

## Status

- 20 Dec 2026: registered by CEO review D-784 (Claude Code · 8972) under D-166/D-199/D-200;
  the change already merged as PR #3660 (dd9d40ad5); docs-only carrier.
