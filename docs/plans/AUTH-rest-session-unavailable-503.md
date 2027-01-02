# AUTH-rest-session-unavailable-503: REST answers 503 when the session read could not be checked, never a signed-out 401

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-20270101191500.md) · row `docs/plans/rows/50000004-AUTH-rest-session-unavailable-503.json` · branch `agent/queue/auth-rest-session-unavailable-503`.

## Why

Issue #7986 shows a signed-in seeker on `/agents` being told they are signed out (401) on `GET /api/seeker/agents/:id/payment-grant`, `/api/credits/summary` and `/api/notifications` when the request pool refuses a session read under a burst (#7897, `REQUEST_POOL_QUEUE_LIMIT = 20`). The session layer already distinguishes "could not check" from "signed out": `sdk.verifySessionStrict` throws `SessionReadUnavailableError` (`server/_core/sdk.ts:38,127-130`), `resolveDevIdentity` marks the request with `sessionReadUnavailable` and returns undefined (`server/_core/devAuth.ts:82-83,111`), and tRPC's context turns that flag into a 503 (`server/_core/context.ts:40`). REST routes still receive undefined from `resolveIdentity` (`server/_core/index.ts:290-299`) and every route's `if (!identity) return res.status(401)` says "signed out". The truthfulness rule (D-019, D-153) and the diagnosis on #7986 require a retryable 503 for that case, while a genuinely absent, expired, suspended or revoked session stays 401.

## Evidence (1 Jan 2027; origin/main `d1ae9c4a58`; issue #7986 and its diagnosis comment read)

- `server/_core/sdk.ts:38-40,122-131`: `SessionReadUnavailableError` and `verifySessionStrict` keep an unreadable account/revocation read apart from a null session.
- `server/_core/devAuth.ts:82-83,111`: marks the request in a `WeakSet` and returns undefined; `server/_core/context.ts:40` maps it to `authUnavailable` for tRPC's 503.
- `server/_core/index.ts:290-299`: REST `resolveIdentity` returns undefined, so route handlers answer 401.
- Issue #7986 diagnosis: "On REST, answer a session read that could not be checked with a 503 and the existing 'could not check your sign-in' message, not a 401. The client's pool-busy retry (`apiFetch.ts`) would then cover it too."
- Not covered (rows, decisions, open PRs checked): `AUTH-session-read-transient-503` (done, PR #7837) fixed tRPC only; `AUTH-session-transient-503` (done) is the auth UI notice; no row covers REST 503 on an unavailable session read.

## What to build (`owns`)

`server/_core/devAuth.ts`, `server/_core/index.ts`, `server/_core/sessionReadTransient.test.ts`, a new middleware/helper test if needed, this packet and its row file.

- Add one REST-level answer for a request whose session read failed: when `sessionReadWasUnavailable(req)` is true, any route that would answer 401 must answer 503 with the existing "could not check your sign-in" retryable message (and `Retry-After`/retryable code consistent with the existing tRPC 503 body). Do not duplicate the session read on every request and do not authorize the request.
- Keep every genuinely absent, expired, suspended, reset or revoked session at 401; keep tRPC's existing 503 unchanged; never leak cookie, openId, email or provider detail.
- Red-first pins: an unavailable session read on a REST route answers 503 not 401 (including a representative route such as `GET /api/notifications` or `GET /api/credits/summary`), an absent/expired/suspended/revoked session still answers 401, tRPC still 503, and the existing `sessionReadTransient.test.ts` cases stay green.
- No change to the login rule, identity, privacy, money, schema, migration, switch, env key, dependency, prices or ranking order.

## 10/10 precheck (D-437)

- **Truth:** a signed-in person whose session cannot be checked is told to retry, not told they are signed out.
- **Privacy and consent:** unchanged; nothing is authorized on the failure path and no session detail leaks.
- **No surprise:** genuine signed-out, expired, suspended and revoked sessions still get the existing 401.
- **No new cost or risk:** one REST response mapping over the existing request flag; no extra session read.

## Acceptance

- Red-first pins fail before and pass after; `server/_core/sessionReadTransient.test.ts` and focused REST route tests green; `pnpm check` and required CI on the exact head pass (D-082); live behavior: a bursty signed-in page that hits a pool-refused session read shows the retryable notice instead of a 401.

## Sources

- Code: `server/_core/devAuth.ts:82-83,111`; `server/_core/sdk.ts:38-40,122-131`; `server/_core/context.ts:40`; `server/_core/index.ts:290-299`; `server/_core/sessionReadTransient.test.ts`.
- Issue: #7986 (open, 1 Jan 2027) and its diagnosis comment.
- Decisions: D-20270101191500, D-019, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AUTH-rest-session-unavailable-503: in progress — DeepSeek V4.1 Flash · fb5c — 2027-01-02 — branch agent/queue/auth-rest-session-unavailable-503
- AUTH-rest-session-unavailable-503: done — 8d296bdca4 — DeepSeek V4.1 Flash · fb5c — 2027-01-02 — branch agent/queue/auth-rest-session-unavailable-503 — the REST 503 middleware landed concurrently as BUG-7986 (#8019, `server/_core/restSessionUnavailable.ts`); this branch completes the packet on top of main: the rewritten 401 now carries the existing tRPC line with `code: "SERVICE_UNAVAILABLE"`, `retryable: true`, `Retry-After: 1` and `Cache-Control: no-store`; pins in `server/_core/sessionReadTransient.test.ts` cover the real `GET /api/notifications` route through `resolveDevIdentity`, a `.send` 401 route, absent/expired/suspended/reset/missing/revoked sessions staying at the route's own 401, a readable session at 200 and tRPC's own `statusCode`/`end` path untouched; `server/_core/restSessionUnavailable.test.ts`'s mark-only case uses a non-queue read failure so BUG-8041's queue retry cannot recover it; focused tests 38/38, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live readback pending deploy (unverified).
