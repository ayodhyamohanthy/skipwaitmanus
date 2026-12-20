# JOBS-index-deadlock-retry-backoff: admission deadlock retry must ride out 3-way admission races

- **Row:** `JOBS-index-deadlock-retry-backoff` · Tier 2 · lane `jobs-index-deadlock-retry-backoff` · branch `agent/queue/jobs-index-deadlock-retry-backoff`
- **Registered by:** D-636 CEO review (Dec 19 2026), D-547, D-520, D-309, D-434, D-085
- **Owns:** `server/jobsIndex.ts`, `server/jobsIndex.test.ts`, `e2e/jobs-index.e2e.ts`, `docs/plans/JOBS-index-deadlock-retry-backoff.md`, `docs/plans/assignments.json`

## Goal contribution

A green required check must mean deterministic behaviour: the jobs-index sweep admits proven boards reliably and P0/P1 release rows stop going red on an intermittent admission race (D-547, D-437).

## Evidence (19 Dec 2026)

- PR #3433 (`FIRSTVISIT-email-steps-release`, head `a5927de15`) `e2e journeys` attempt 1 failed in `e2e/jobs-index.e2e.ts:328` after **19.1s**:
  `expect(await sweep(context)).toEqual({ processed: 5, added: 3, failed: 0 })` received
  `{ processed: 5, added: 2, failed: 1, firstError: [Error: Failed query: select count(*) from operationalActivityLogs FORCE INDEX (operational_activity_action_idx) where (action = ? and outcome = ? and createdAt >= ? and createdAt < ?) for update; params: jobs_index.source_added, success, 2031-03-01 00:00:00.000, 2031-03-02 00:00:00.000] }`.
  Job log: `50413747140/job/155546397244`.
- The same code passed full `e2e journeys` on main CI runs `50418913164` (00:35–00:50Z) and `50420521200` (00:47–01:02Z), and passed on rerun attempt 2 of the same PR head (`a5927de15`, 01:15–01:32Z, conclusion success). So the failure is intermittent, not a deterministic code regression.
- Code path: `server/jobsIndex.ts:269-281` `createDrizzleJobsIndexStore.registerSource` retries `isDuplicateKeyError(error) || isRolledBackLockError(error)` for `attempt >= 2` (three total attempts) with **no delay/backoff/jitter**; its comment says a deadlock or lock timeout on the cap's locking read rolls back whole and is retried. `countIndexAdditions` (`:226-234`) with `lock: true` runs the locking `SELECT count(*) … FORCE INDEX (operational_activity_action_idx) … FOR UPDATE`; `createJobsIndexSweep` (`server/jobsIndexSweep.ts:351,498`) runs `JOBS_INDEX_CONCURRENCY = 3` (`shared/jobsIndex.ts:23`) admissions concurrently, and each admission's quota read locks the same action gap before its audit insert. Under a 3-way collision, three immediate retries can be exhausted by the victim repeating.
- Existing coverage: `server/jobsIndex.test.ts:405-430` fakes a single deadlock victim then success, and `:426` checks errno 1205/1213 retry counts; `e2e/jobs-index.e2e.ts:115` races three admissions with one place (cap 1), where losers are refused; the switched-on test `:328` expects three distinct admissions with room to all succeed and is the one that flaked.

## Required change

In `server/jobsIndex.ts`, make the admission lock retry ride out repeated concurrent collisions:

- Add a bounded, jittered backoff between retries for the rolled-back lock errors (1213 deadlock, 1205 lock wait timeout, as `isRolledBackLockError` already detects, including nested causes) and keep duplicate-key retry bounded; for example 4–5 total attempts with 10–80 ms jittered delay, or an equally bounded deterministic serialization of the locking count. Keep the function synchronous-order semantics, the daily cap, the atomic transaction and the returned outcomes unchanged.
- Do not change `JOBS_INDEX_CONCURRENCY`, `JOBS_INDEX_DAILY_ADDITION_LIMIT`, the seed, the sweep predicates or the schema.
- Red-first `server/jobsIndex.test.ts` cases: three consecutive deadlock errors then success adds once and reports `"added"` (delay stubbed/zero so the test stays fast); exhaustion after the final attempt rethrows; duplicate-key single retry and the existing cases stay green.
- `e2e/jobs-index.e2e.ts:328` stays strict (`{ processed: 5, added: 3, failed: 0 }`); prove it repeatedly (at least 3 consecutive runs) in the PR, alongside `pnpm check` and focused suites.

## Out of scope / unchanged

No schema, migration, route, API shape, cap, seed, provider, ranking, switch, environment key, dependency, price, money, login, identity, privacy or legal change; never weaken an existing test expectation.

## Acceptance and proof

Focused Vitest suites green, `pnpm check` clean, required CI green, normal protected landing; the PR records the new head and the repeated `e2e/jobs-index.e2e.ts:328` runs. Runtime behaviour is unchanged except retry resilience.

## Status

- JOBS-index-deadlock-retry-backoff: in progress — DeepSeek V4.1 Flash 1214 · f4ed — 2026-12-19 — branch agent/queue/jobs-index-deadlock-retry-backoff — red-first tests written (3 failed before the backoff), bounded jittered lock retry (5 attempts, 10–80 ms) added; repeated e2e runs and full gate pending.
