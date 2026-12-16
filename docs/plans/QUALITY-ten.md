# QUALITY-ten: 10/10 for every change and the whole platform (D-528)

> **Owner, Dec 16 2026:** "10/10 only meets the global standard else we cant become #1 in job referral platform"; "10/10 is our goal for entire platform we should strive to make it 10/10".

## What 10/10 means

A change is 10/10 only when every item below holds and links to its evidence. A score without a link counts as 0.

1. The D-437 precheck is written in the packet before the build: any user, device, entry path, location and network, and the empty, error and offline states.
2. Signed-in journeys pass for each audience on desktop and phone, with 1280 and 390 captures (D-430).
3. `Gauge: … = 8/8` for a user surface ([`MAGIC_GAUGE.md`](../MAGIC_GAUGE.md)).
4. `Agent: … = 4/4` for a user surface or public endpoint ([`AGENT_READY.md`](../AGENT_READY.md)).
5. Every sentence is true today (D-153).
6. Required CI is green.

**Exception:** a P0 fix for live breakage or a money, privacy, safety or sign-in defect ships at once. Its row stays open until the surface is back at 10/10.

## Rows

### `PROCESS-ten-gate` (Tier 2, P1)
- The pull-request template asks for the 10/10 evidence (items 1-6).
- A CI check (`scripts/ten-gate.mjs`, with tests) refuses a pull request that changes `client/` or a public endpoint unless its body carries `Gauge: … = 8/8` and `Agent: … = 4/4` lines, each with at least one link, or a line `P0 exception: <row id>`.
- Acceptance: red-first tests for a missing line, a score below the bar, a line with no link and the P0 exception; the check runs in required CI.

### `QUALITY-platform-audit` (Tier 3, P1)
- Score every live surface and journey (seeker, referrer, employer, admin, agent) against items 2-5 with evidence, at 1280 and 390, using the signed-in Live QA runner (no passwords in sessions).
- Publish the table below, one row per surface, with each score and its evidence link.
- Register one queue row per gap, named for the surface and the failing check.
- Acceptance: every route in `docs/plans/GOAL_UI_COVERAGE.md` has a row; every score below the bar has a queued row.

## Platform scorecard

Not yet scored. `QUALITY-platform-audit` fills this table.

| Surface | Audience | Gauge /8 | Agent /4 | Journeys 1280/390 | True today | Gap row |
| --- | --- | --- | --- | --- | --- | --- |

## Status

- Registered — Claude Code (cloud session) — 2026-12-16 — D-528.
- PROCESS-ten-gate: done — 21791eed9 — deepseek-v4.1-flash · 3230 — 2026-12-17 — `scripts/ten-gate.mjs` with 18 tests (`scripts/tenGate.test.ts`), required-CI step in the typecheck job, PR template 10/10 section; focused 151 tests, `pnpm check`, `pnpm build`, token audit, migration lint, deploy triggers, canonical check pass; full vitest 20,671 pass with 3 macOS script-harness failures reproducing on main; exact-head required CI and merge pending.
