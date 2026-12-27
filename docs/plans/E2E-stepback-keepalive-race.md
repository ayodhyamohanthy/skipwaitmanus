# E2E-stepback-keepalive-race

**e2e: the referrer accept journey's step-back clean-up POST fails with ECONNRESET on main CI (likely keep-alive reuse race at the server's 5 s timeout, #5391).**

## What was seen

Main CI run 51597429680 (`6ee062e9d`), job "e2e journeys (shard 3/4)": `e2e/mobile-app-shell-release.e2e.ts:376 › phone 320x568 › referrer: home, Queue by tab, accept to the conversation, back` failed in its `finally` clean-up (`:448`):

```
Error: apiRequestContext.post: read ECONNRESET
  - → POST http://127.0.0.1:3100/api/company-referrals/50/step-back
```

The journey itself passed; the other 270 tests in the shard passed, so the server stayed up.

## Likely cause (unproven)

The e2e server answers `connection: keep-alive` and `keep-alive: timeout=5` (Node's default `server.keepAliveTimeout`). Nothing in `server/` or `scripts/e2e-server.mjs` sets `keepAliveTimeout` or `headersTimeout`. The referrer's request context had been idle for several seconds before this POST, so a reused pooled socket met the server's idle close (keep-alive reuse race).

## What settles it

1. Reproduce by making a request with a Playwright `APIRequestContext`, idling it about 5 s, then making another request in a loop.
2. Then choose one fix:
   - a server `keepAliveTimeout` longer than any client idle period, with `headersTimeout` above it — after checking what that means behind Cloudflare in production (the same server code runs there); or
   - a fresh connection for the e2e clean-up requests.
   A retry around the clean-up call is not a fix.

## Owned files

`e2e/mobile-app-shell-release.e2e.ts`, `scripts/e2e-server.mjs`, `server/_core/index.ts`, this packet, `docs/plans/tasks/1488-E2E-stepback-keepalive-race.json`, `docs/plans/assignments.json`.

## Status

- E2E-stepback-keepalive-race: registered 27 Dec 2026 by CEO review (D-515 stand-in, referrer journey focus), main `0e70786c5`; issue #5391 open and unlabelled; no code change yet.
