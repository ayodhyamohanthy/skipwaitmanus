# QUEUE-supply-reward-wrapper-clock: the supply-reward wrapper test reads the same store at the same clock

`server/supplyReward.test.ts` pins `NOW` to `2026-12-15T12:00Z` and gives two grants an expiry of `NOW + 5 days`,
which is `2026-12-20T12:00Z`. The "serves the same summary through the database wrapper" test read the real clock
while comparing against a fixed `activeRewardRequestsRemaining: 5`, so it passed all morning and started failing
the minute that expiry passed, at 17:30 IST on 20 Dec 2026. It failed at every commit sampled, including one from
09:00 that morning, so it is nobody's change: main was red and every pull request's unit shard failed with it.

## Change

The test reads the same store at the same clock through `readSupplyRewardSummaryTx` and compares, which is what
"serves the same summary through the database wrapper" means. No product code changes; the fixture is untouched.

## Tests

`npx vitest run server/supplyReward.test.ts` - 22 passed.

## Status

- QUEUE-supply-reward-wrapper-clock: done — 3826323b6 — verified 2026-12-24 by Claude Code · db76 (verification re-sync, D-986). PR #4014 merged on 20 Dec as `3826323b6`. On main today, "serves the same summary through the database wrapper" pins the system clock to the fixture's `NOW` (fake timers) and reads the same store at that clock, so the expiry at 2026-12-20T12:00Z no longer reaches it. `server/supplyReward.test.ts` passes 26 of 26 locally on 24 Dec, four days past that expiry. Main CI run [51577157180](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51577157180) (`e6cfb920f`) passed `unit tests (shard 1/1)` and `unit + component + route tests`. No live leg: the change is test-only.

