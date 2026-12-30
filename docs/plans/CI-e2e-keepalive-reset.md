# CI-e2e-keepalive-reset: e2e cleanup POST fails with ECONNRESET on a keep-alive socket reaped at the server's 5 s default (#5391)

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-110001.md) · `agent/queue/ci-e2e-keepalive-reset` · no dependencies. Implementation needs a separate assignment.

**Human:** A pull request's e2e journey passes, then its clean-up request fails with `read ECONNRESET` because the e2e server closed an idle pooled socket at Node's default 5 s keep-alive timeout just as Playwright reused it — turning a green run red in the `finally` block and holding the landing.

## Evidence (30 Dec 2026, origin/main `7c295a9ead`; open issues read; code read)

- **The failure (#5391, open, created 24 Dec 2026).** Main CI run `51597429680` on `6ee062e9d`, job `e2e journeys (shard 3/4)` `159477538112`: `e2e/mobile-app-shell-release.e2e.ts:376` failed with `Error: apiRequestContext.post: read ECONNRESET` at `e2e/mobile-app-shell-release.e2e.ts:448`, the `finally` clean-up `referrerPage.request.post(\`/api/company-referrals/${requestId}/step-back\`)`. The journey itself passed (8.8 s); the other 270 tests in the shard passed, so the server stayed up.
- **The code path.** `server/_core/index.ts:234` creates the HTTP server with `createServer(app)` and `:841` calls `server.listen(...)`; neither `keepAliveTimeout` nor `headersTimeout` is set anywhere in `server/_core/index.ts` or `scripts/e2e-server.mjs`. Node's HTTP server defaults `keepAliveTimeout` to 5000 ms, so the e2e server answers `connection: keep-alive` and `keep-alive: timeout=5`. `scripts/e2e-server.mjs:296` sets `NODE_ENV: "test"` for the spawned `dist/index.js` (`:353`), and the other e2e specs spawn their server with `NODE_ENV: "test"` too (`e2e/open-referrals-release.e2e.ts:50`, `e2e/agent-ask-draft.e2e.ts:51`, `e2e/referrer-search-release.e2e.ts:51`, `e2e/impact-card.e2e.ts:81`).
- **Why a cleanup request hits it.** Playwright's `APIRequestContext` pools connections. After the journey's page steps and screenshots leave the context idle for several seconds, a cleanup POST can reuse a socket at the same moment the server's 5 s idle timer closes it, returning `ECONNRESET`. The issue labels this "likely cause (not proven)", so the builder proves it red first.
- **Not covered** (30 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open PR names #5391 or an e2e server keep-alive timeout; `PICKER-network-retry` (row 0361) is GitHub read retries only. The open bug/incident audit found no other uncovered labelled issue (#6790/#6791 fixed by merged #6872/#6868 and awaiting D-409 auto-close; #5774 carried by `QA-verify-open-bug-issues` and the deploy rows; #2935/#2914 owner-held `QA-verify-fixed-bug-issues`).

## What to build (`owns`)

`server/_core/httpServerTimeouts.ts`, `server/_core/httpServerTimeouts.test.ts`, `server/_core/index.ts`, this packet and its row file.

- **New `server/_core/httpServerTimeouts.ts`** — export `applyE2eServerTimeouts<T extends { keepAliveTimeout: number; headersTimeout: number }>(server: T, env: NodeJS.ProcessEnv = process.env): T`. When `env.NODE_ENV === "test"`, set `server.keepAliveTimeout = 65_000` and `server.headersTimeout = 66_000` (headers above keep-alive; both above any idle a test can leave between requests); for every other environment leave both values untouched and return the server.
- **`server/_core/index.ts`** — call `applyE2eServerTimeouts(server)` immediately after `const server = createServer(app);` (`:234`). No other line changes; production (`NODE_ENV` not `test`) keeps Node's defaults.
- **Red-first pins in `server/_core/httpServerTimeouts.test.ts`**:
  - under `NODE_ENV=test`, a `createServer` with Node's defaults gets `keepAliveTimeout` 65 000 and `headersTimeout` 66 000, with `headersTimeout > keepAliveTimeout`; fails before the change because the helper does not exist and the defaults stay 5 000 / 60 000;
  - under `production`, `development` and an unset `NODE_ENV`, the server's timeouts stay at Node's defaults;
  - a raw HTTP socket check with short test values (for example `keepAliveTimeoutMs: 120`, `headersTimeoutMs: 130`) proves a pooled keep-alive connection idle past the keep-alive boundary still completes a second request rather than resetting, and that the helper returns the server.
- **Not in scope:** no change to production server timeouts, any route, response, header, client code, e2e journey assertion, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** test-harness change only; no user-facing sentence changes.
- **Any phone:** no layout, control or copy change.
- **Accessibility:** no change.
- **Empty, error, offline:** no new runtime state, fetch or error path; production timeouts unchanged.

## Acceptance

- Red-first pins in `server/_core/httpServerTimeouts.test.ts` fail on origin/main `7c295a9ead` and pass after; the focused server/http tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the new test file and `pnpm build` pass; required CI on the exact head is green (D-082). No deploy or live readback is owed for a test-only change.
- No change to any production response, timeout, route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Sources

- Issue #5391 (open, 24 Dec 2026): main CI run `51597429680`, `6ee062e9d`, job `e2e journeys (shard 3/4)` `159477538112`; `e2e/mobile-app-shell-release.e2e.ts:376,448`.
- Code on origin/main `7c295a9ead`: `server/_core/index.ts:234,841`; `scripts/e2e-server.mjs:296,353`; `e2e/open-referrals-release.e2e.ts:50`; `e2e/agent-ask-draft.e2e.ts:51`; `e2e/referrer-search-release.e2e.ts:51`; `e2e/impact-card.e2e.ts:81`.
- D-212, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- CI-e2e-keepalive-reset: done — Kimi k3.1 pro · 6381 — 2026-12-30 — branch agent/queue/ci-e2e-keepalive-reset. Evidence — red-first: `server/_core/httpServerTimeouts.test.ts` failed before the helper existed and passes 3/3 after; `applyE2eServerTimeouts` sets `keepAliveTimeout` 65 000 and `headersTimeout` 66 000 only when `NODE_ENV=test`, leaves production, development and unset environments untouched, and proves a pooled keep-alive socket keeps answering across an idle under short configured values; `server/_core/index.ts` calls it immediately after `createServer(app)`. `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and `git diff --check` pass; the full local vitest could not complete in this clone after host disk ENOSPC (Vite /var/folders temp writes failed with 193 ENOSPC errors, unrelated to this change); exact-head CI is the gate. No production timeout, route, response, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.
