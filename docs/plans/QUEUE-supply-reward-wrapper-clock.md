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
