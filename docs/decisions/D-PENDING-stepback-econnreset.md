---
id: D-PENDING
date: 2026-12-27
status: active
affects: E2E-stepback-keepalive-race
---
**Register `E2E-stepback-keepalive-race`: the referrer accept e2e journey's step-back clean-up POST can fail with `read ECONNRESET` on main CI (run 51597429680, `e2e/mobile-app-shell-release.e2e.ts:448`) because the e2e server's default 5 s keep-alive closes an idle socket the Playwright request context reuses — issue #5391 is open, unlabelled, and has no row or open pull request (changeable; rated 6/10).**

CEO review under D-515 (stand-in, referrer journey focus, DeepSeek V4.1 Flash 1214 · 5691), D-085, D-200, D-324, D-434 and D-153. Registers [E2E-stepback-keepalive-race](../plans/E2E-stepback-keepalive-race.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 27 Dec 2026 (main `0e70786c5`)

- Issue [#5391](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5391) (24 Dec 2026, open, no labels): main CI run 51597429680 (`6ee062e9d`), job "e2e journeys (shard 3/4)" failed `e2e/mobile-app-shell-release.e2e.ts:376 › phone 320x568 › referrer: home, Queue by tab, accept to the conversation, back` in the `finally` clean-up at line 448: `apiRequestContext.post: read ECONNRESET` for `POST http://127.0.0.1:3100/api/company-referrals/50/step-back`. The journey itself passed; 270 other tests in the shard passed, so the server stayed up.
- The issue's likely cause (unproven): the e2e server answers `connection: keep-alive` and `keep-alive: timeout=5` (Node's default `server.keepAliveTimeout`); nothing in `server/` or `scripts/e2e-server.mjs` sets `keepAliveTimeout` or `headersTimeout` (grep over both on main: no match), and the referrer's request context had been idle for several seconds before this POST, so a reused pooled socket met the server's idle close (keep-alive reuse race).
- The e2e server is `server/_core/index.ts` (`server.listen` at :211 and :814) launched by `scripts/e2e-server.mjs`; the failing clean-up is `e2e/mobile-app-shell-release.e2e.ts:448`.
- **Not covered.** No row names it (`docs/plans/assignments.json`, 1,589 rows checked 27 Dec 2026), no open pull request names #5391 or the keep-alive race (checked 27 Dec 2026), and no decision file mentions it. Issue #5391 carries no label, which is why the picker's labelled bug-issue path never queued it.
- Nearby referrer issues are already covered or fixed: #5167 by done `INSTALL-success-before-mount`; #5814 by open pull request #5849; #5290 fixed by `8af193533` (PR #5302); #5265's diagnostics landed; #5484 fixed by done `QA-device-cloud`.

## (2) Ruling

Register Tier 2 row `E2E-stepback-keepalive-race` (lane `e2e-stepback-keepalive-race`, branch `agent/queue/e2e-stepback-keepalive-race`, packet `docs/plans/E2E-stepback-keepalive-race.md`, `syncedTo: D-1295`, dependsOn none, owns `e2e/mobile-app-shell-release.e2e.ts`, `scripts/e2e-server.mjs`, `server/_core/index.ts`, the packet, its task row `docs/plans/tasks/1488-E2E-stepback-keepalive-race.json` and `docs/plans/assignments.json`):

- Reproduce the race deterministically first, per the issue: a Playwright `APIRequestContext` that makes a request, idles about 5 s and sends another in a loop against the e2e server, showing the ECONNRESET (or record the bounded attempt and keep only the code change if the reproduction cannot be forced).
- Then apply one fix, not a retry around the clean-up: either a server `keepAliveTimeout` longer than any client idle period with `headersTimeout` above it, after checking its Cloudflare production semantics (the same server code runs behind Cloudflare in production), or a fresh connection for the e2e clean-up requests. A retry around the clean-up call is not a fix.
- Red-first test where the harness allows: the keep-alive decision is pinned; focused e2e journey and server config tests pass.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## (3) Why 6/10, and the case against

The failure is in test clean-up, not in what a referrer sees, so it is not higher; but a flake in the required e2e job turns main red, and a red main holds every landing until its fix (D-324), and the issue is open, unlabelled and uncovered. **Strongest counterargument:** it was seen once and the keep-alive cause is inferred, so rewriting server timeouts for an unproven test race could change production behaviour. Answer: the row requires reproducing it first and allows the bounded test-side fresh-connection fix, and a production timeout change needs the Cloudflare check the row names.

## Status

- Registered 27 Dec 2026 by CEO review (D-515 stand-in, referrer journey focus), main `0e70786c5`. No code change yet.
