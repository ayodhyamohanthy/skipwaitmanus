# TECH-db-connect-resilience

**Status:** todo · **Lane:** tech-db-connect-resilience · **Branch:** agent/instinct/db-connect-resilience

## Problem

Every route reaches MySQL through one pool (`getDb()` in `server/db.ts`): one pool per API container,
`connectionLimit: 10`, and one container instance serving all of `/api`. Three things about that path were
inherited rather than chosen:

- `connectTimeout` was never set, so mysql2's default of 10s applied. A connection attempt that stalls holds the
  request for ten seconds before failing.
- Boot warmed only 4 of the 10 connections, so a cold container opened the rest while the first visitors arrived.
- A connection attempt that failed was not retried, even when the failure was transient.

This is a reliability change, not a proven fix. The 503s on `/api/jobs/results`, `/api/jobs/:id` and
`/api/jobs/:id/description` at ~10.3s are consistent with a connection that never completed (their SQL measures
0.01-0.27s against production), but the container's own logged failure reason was not readable: the scoped
Cloudflare token cannot query Workers observability logs, and the Sentry app shell would not render in the
browser. **The specific 503's cause remains unconfirmed.**

## Fix

`server/db.ts`:

- `DB_CONNECT_TIMEOUT_MS = 5_000`, passed as `connectTimeout`, so the handshake budget is a number chosen here.
- `warmPool(connection, 10)` opens every connection the pool may hold at boot, best effort: a failed warm-up never
  fails startup.
- `retryOnceOnConnectError` retries once, and only for connection failures (`ETIMEDOUT`, `ECONNREFUSED`,
  `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN`). `resilientPool` carries that retry through the two
  methods drizzle uses, `query` and `getConnection`. A query error is never replayed.

Nothing else changes: no query shape, no caching, no 503 copy.

## Proof

`server/dbConnectResilience.test.ts` (5 tests): the pool warms to its configured limit, a failed warm-up does not
fail startup, a timed-out connection is retried exactly once, a non-connection error is not retried, and the retry
reaches `query` and `getConnection` through the pool wrapper.

Before the change the same file fails all five with `warmPool is not a function`; after it, all five pass.
