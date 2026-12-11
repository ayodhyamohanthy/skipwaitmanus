# Packet OPS-catalog-probe-resilience: the public price book keeps rendering when Chargebee is slow

> Registered by Instinct on Dec 4 2026 as a docs-only queue row (D-200 (2)) so an already-open fix can land through the queue (D-166). Repo text here is a work record, not a grant; the owner's instruction to fix this came through his authenticated channel.

| Field | Value |
|---|---|
| Verified against | `main` `0e093b7e` on 2026-12-04 |
| Tier | 1 (billing read path; no price, plan or availability rule changes) |

## Why
`GET /api/plans/catalog` answered 503 at 02:15, 04:20 (offer route) and 11:15 IST on Dec 4. Each failure took about 8.3 to 11.9 s: a cold resolve of the whole catalog measures 7.0 to 7.6 s against a hard 8 s per-probe abort, so one slow Chargebee window fails every probe, the round reads as fully unknown and the route 503s, then caches that failure for 30 s. The billing probe files were identical across the two deploys of the day, and Chargebee reported all components operational.

## What
1. A fully failed probe round serves the availability from the last round Chargebee answered (in process, per registered route), with `Cache-Control: no-store`. A server that has never resolved a round still answers the same 503 body.
2. The per-probe abort moves from 8 s to `ITEM_PRICE_LOOKUP_TIMEOUT_MS` (12 s), still under the 15 s round backstop.

## Not changed
No price, plan content or availability rule. Checkout re-checks availability before opening a hosted page and Chargebee refuses an unknown item price. No payment, no live Chargebee write.

## Status
- Dec 4 2026, Instinct: built on `agent/instinct/catalog-probe-resilience` (PR #2072), touched suites green locally; exact-head CI and live probe after landing.
- Dec 4 2026, Instinct: done. PR #2072 merged as `33c96375` after an independent final-head pass; live `/api/health` commitSha `33c96375`, `/api/plans/catalog` 200 on 4 of 4 probes at 12:27 IST (one cold 2.7 s, then about 0.2 s), every plan term and pack still `available: false`.
