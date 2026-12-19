# First-visit preference routing QA record (FIRSTVISIT-preference-routing-release, D-619/D-481/D-220)

Status: released — `DeepSeek V4.1 Flash 1214 · 16d4` — 2026-12-19 — branch
`agent/queue/firstvisit-preference-routing-release`; `REFERRER_PREFERENCE_ROUTING_ENABLED: "true"` in
`wrangler.jsonc` vars only (`.env.example` stays `false`; the key is forwarded through
`src/worker.ts`). Setting it back to `false` is the one-line rollback: creation notifies everyone
as before and waiting-ask hand-off returns to most-remaining-capacity order. Packet:
[FINAL-dark-releases](../plans/FINAL-dark-releases.md) §2; build: `FIRSTVISIT-preference-routing`
(`ac04edd1a`, packet [FIRSTVISIT-fixes](../plans/FIRSTVISIT-fixes.md) §2.5).

## What the switch does

- **Creation notifications:** when any verified employee at the company has saved
  `preferAreas`/`preferLevels` matching the request's `jobFunction` and level band, only those
  matching employees are notified; when none match, everyone is notified as before, so no request
  becomes undeliverable.
- **Waiting-request hand-off:** `tryDeliverWaitingAsk` sorts matching referrer candidates before
  remaining capacity, and falls back to the most-remaining-capacity order when none match.
- **Blocked pairs:** a blocked matching referrer is never notified and a reachable colleague
  receives the request.
- **Poster's 24 h first look (D-220):** unchanged; the poster keeps the first look even when a
  colleague matches and the poster does not.
- **No paid priority:** D-196/D-219 (7) stays unimplemented and unsold; no price, plan or money
  rule changes.

## Proof (flag on)

- `server/db.preferenceRouting.test.ts` — 12 tests over the real `server/db.ts` calls with the
  in-memory drizzle client and synthetic identifiers: preference matching helper (level bands,
  every saved axis, empty/corrupt preferences), switch-off everyone notification, switch-on match
  order (only the matching referrer is notified, review email link and delivery row included),
  no-match everyone fallback, blocked matching referrer skipped with the reachable colleague
  notified, poster's first look unchanged, waiting hand-off matching before higher capacity,
  switch-off capacity order, no-match capacity fallback, blocked matching referrer skipped, and the
  config contract (`.env.example` false, `wrangler.jsonc` true, `src/worker.ts` forwards the key).
- `server/configContract.test.ts` — release pin: `.env.example` stays false, `wrangler.jsonc`
  carries `"REFERRER_PREFERENCE_ROUTING_ENABLED": "true"`, and the Worker forwards the key to the
  container.
- Focused suites pass with the flag on; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass on the branch merged with current `main`; required CI
  on the exact head.
- **Live verification (after deploy):** `GET https://skipwait.me/api/health/ready` and
  `GET https://skipwait.me/api/health` at 2026-12-19 00:10 UTC answer `state: "ready"`,
  `schemaReconciled: true` and `commitSha: "218edd25056b8c06f146290db60d24753b4cbafa"` (the merge
  commit carrying the `wrangler.jsonc` switch flip); the web deploy is unchanged (server-side
  switch only). The 24-hour Sentry watch follows as monitoring (D-497, no date gate); Sentry is
  not readable from this session. **Time to first claim before/after:** the admin flow-health
  baseline's median time to first decision is the readback; no admin credentials in this session,
  so the before/after numbers remain unverified here and the 14-day review is monitoring only.

## Rollback

Set `REFERRER_PREFERENCE_ROUTING_ENABLED` back to `"false"` in `wrangler.jsonc` vars (or remove
it): creation notifies everyone and waiting hand-off uses capacity order; no data write exists to
undo. No money, price, legal, login, identity or dependency change.
