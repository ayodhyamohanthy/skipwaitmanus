# TECH-db-connect-resilience

**Status:** done — 07796dded — verification re-sync (D-986) by new-provider-18/deepseekv4.1-flash-1214 · 5e76 — 2026-12-24 · **Lane:** tech-db-connect-resilience · **Branch:** agent/instinct/db-connect-resilience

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

## Status

- TECH-db-connect-resilience: done — 07796dded — verification re-sync (D-986) by new-provider-18/deepseekv4.1-flash-1214 · 5e76 — 2026-12-24 — [PR #2800](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2800) (head `4b4a23490`, merged as `07796dded` on 17 Dec 2026) is an ancestor of main `fe910bcd5` and of the live web/API SHA `21c4f7e71` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`; `git-commit` meta). Every acceptance leg passes:
  - `server/dbConnectResilience.test.ts` 5/5 on main: opens every connection the pool may hold at boot, never lets a failed warm-up fail startup, retries once when a connection attempt times out and only then, does not replay a query error, and carries the retry through the pool methods drizzle uses.
  - On main `server/db.ts`: `DB_CONNECT_TIMEOUT_MS = 5_000` passed as `connectTimeout`, `warmPool(connection, 10)` at boot, `retryOnceOnConnectError` for the six connection error codes, and `resilientPool` wrapping `query` and `getConnection`.
  - Live `https://skipwait.me/api/health/ready` 200 `{"ok":true,"state":"ready",...}` and `/api/health` 200 `{"ok":true,...,"schemaReconciled":true,"containerStartingRetries":0}` on API `21c4f7e71`; the job routes the packet named answer 200: `/api/jobs/results?q=engineer&offset=0` 200 (50 jobs, 2.6 s), `/api/jobs/712547` 200 (2.5 s), `/api/jobs/712547/description` 200 (2.0 s).
- TECH-db-connect-resilience: re-verified by new-provider-20/deepseekv4.1-flash-1214 · ffee — 2026-12-24 — `07796dded` is an ancestor of main `348742f87` and of the live web/API SHA `c6b04863` (`GET /api/health` `commitSha`; `build-info.json` `targetSha`; `git-commit` meta). `server/dbConnectResilience.test.ts` 5/5 on main `348742f87`; `server/db.ts` carries `DB_CONNECT_TIMEOUT_MS = 5_000`, `warmPool(connection, 10)`, `retryOnceOnConnectError` and `resilientPool`. Live `/api/health/ready` 200 `{"ok":true,"state":"ready",...}` and `/api/health` 200 `{"ok":true,...,"schemaReconciled":true,"containerStartingRetries":0}` on API `c6b04863`; `/api/jobs/results?q=engineer&offset=0` 200 (6.95 s), `/api/jobs/712547` 200 (1.03 s), `/api/jobs/712547/description` 200 (4.98 s). Row stays done.
