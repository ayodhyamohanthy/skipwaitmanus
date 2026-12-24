# Board discovery runtime: initial policy checkpoint

December 12, 2026. Task `SEARCH-board-discovery-runtime`; primary
`GPT-6.1 Sol · 613e`, branch `agent/queue/search-board-discovery-runtime`.
Preflight main: `f8d59f260`. This receipt covers initial pure request transitions.

Read receipt: `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `COLLABORATION.md`,
`docs/BUILD_CONTINUITY.md`, `docs/plans/SEARCH-board-discovery.md` §§1/5/6/8,
and `docs/DECISIONS.md` D-504–D-513. D-514 was also read from newly fetched
`origin/main` (`cdb128a7c`); its affected tasks are `MOBILE-near-me` and
`MOBILE-near-me-release`, so it does not change this policy scope.

The scoped code paths are `server/boardDiscoveryRequestsPolicy.ts` and
`server/boardDiscoveryRequestsPolicy.test.ts`; this receipt is the explicitly
authorized documentation expansion. The packet remains owned by another worker.

Packet §1's person and 10/10 acceptance bar applies: seekers need real jobs and
safe employer identity; bounded budgets and retries must never invent completeness
or turn unavailable data into an empty result. This checkpoint proves no audience
journey, visual acceptance, or 10/10 score.

Observed policy verification:

- `pnpm vitest run server/boardDiscoveryRequestsPolicy.test.ts server/boardDiscoveryRows.test.ts server/boardDiscoveryStoreContracts.test.ts --maxWorkers=1`:
  **47/47 passed**, including 25 policy tests. A wrong-step/expired-lease ordering
  regression was reproduced red before repair.
- `pnpm check`: passed with no TypeScript diagnostics.
- The primary reports the original contract baseline **209/209 passed**;
  that is separate from the policy worker's 47-test run.

The helpers validate locked state, fresh-clock authority, consumed request/page
budgets, step attempts, source leases/fences, UTC rollover and durable cooldowns.
Metadata/count replay requires the exact committed position; failure replay also
requires its code and reconstructible cooldown. Page replay returns `stale`
because current-state tables cannot prove the original batch or enqueue counts.
Live page counts must come from enqueueing in the same transaction.

SQL persistence, factory/transport composition, real-MySQL concurrency, combined
required CI, canonical journeys and release remain unverified by this checkpoint.
`BOARD_DISCOVERY_ENABLED` remains `false`; no source request, migration, admission,
spending or activation is performed by these pure helpers.
