# AUTH-session-transient-503: answer 503 when the session store read fails instead of showing a signed-in person as signed out

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2027010102001700000000000000000000000000000000000000000000000000000000000000.md) · row `docs/plans/rows/2027010102001700000000000000000000000000000000000000000000000000000000000000-AUTH-session-transient-503.json` · branch `agent/queue/auth-session-transient-503`.

| Field | Value |
|---|---|
| Task / tier | `AUTH-session-transient-503` / Tier 2 |
| Lane / branch | `auth-session-transient-503` / `agent/queue/auth-session-transient-503` |
| Depends on | none |
| Tracked issue | #7693 (second half; first half fixed by PR #7694) |
| Out of scope | the re-confirm/login rule, session TTL, revocation writes, any schema, migration, switch, secret, dependency, price, money, privacy or legal text; other routes' existing `.catch(() => undefined)` 401 handling |
| Checked | main `abf412bcf44df0b44c8927e03a4bf2cdd286ede6`, live API/web `9683ebdb8a2249b41038e9b2af068dfae974668c`, D-2027010102001700000000000000000000000000000000000000000000000000000000000000 |

## Why

Issue #7693's second half is open with no row or PR covering it: admin-flow-health shows `signed_out` at 390 and 320 during a container rollout. Runs 53006420918 (17:20-17:25 UTC, overlapping Deploy API 53005280383) and 53008423621 (17:43-17:44 UTC, API converging on `8d3245d6`) signed in (200, verified) at 1280 and then got the sign-in prompt on the next pages; that prompt renders when `auth.me` returns null. Clean rerun 53012344717 on stable `8d3245d6` passed at 1280, 390 and 320. PR #7694 (merge `c64daa1d76`) fixed the run-budget half of #7693 and its body says the issue's second half "is a hypothesis about `verifySession` and stays open".

The code path is deterministic on main:

- `server/_core/sdk.ts:114-125` `verifySession` wraps `readAccount` (`:37-40`, throws `SESSION_ACCOUNT_UNAVAILABLE`) and `isSessionChainRevoked` (`server/_core/sessionRevocations.ts:14-32`, throws `SESSION_REVOCATION_UNAVAILABLE` / `SESSION_REVOCATION_READ_FAILED`) in `catch { return null; }`, so a failed durable read is indistinguishable from an invalid, expired, suspended or revoked session.
- `server/_core/devAuth.ts:79-106` `resolveDevIdentity` catches everything to `undefined` (its own `db.getUserByOpenId` at `:83` can fail too); the cookie plane reaches it through `server/_core/workosAuth.ts:268-287`; `server/_core/context.ts:12-31` `createContext` catches everything to `user: null`.
- `server/routers.ts:32` `auth.me` answers null when `ctx.user` is null; `client/src/_core/auth.tsx:71-76` marks the session loaded and signed out as soon as `meQuery` finishes, including on error.
- Two existing tests pin the null today: `server/_core/sdk.security.test.ts:117-128` ("does not swallow an account read failure as completed logout or expose provider details"; "fails verification and renewal closed during a durable read failure").

## What to build (`owns`)

`server/_core/sdk.ts`, `server/_core/sdk.security.test.ts`, `server/_core/devAuth.ts`, `server/_core/devAuth.session.test.ts`, `server/_core/context.ts`, `server/routers.ts`, `server/_core/trpc.ts`, `server/trpcErrorBoundary.test.ts`, `client/src/_core/auth.tsx`, `client/src/_core/authCompat.test.ts`, this packet and its row file.

- **Classify a failed store read separately from an invalid session** in `sdk.verifySession`: keep returning `null` for malformed/expired/wrong issuer, audience or app token, missing or suspended account, `sessionsValidAfter` cutoff, revoked chain and missing cookie; when `readAccount` or `isSessionChainRevoked` fails, throw a distinguishable unavailable classification (for example a typed error carrying those existing store error codes) so the request still fails closed but is not reported as signed out. `renewSessionIfDue` and other callers must keep their existing behaviour for valid and invalid sessions; never authorize on the failure path.
- **Carry the classification to the request context** instead of swallowing it: `resolveDevIdentity` and `createContext` must not turn that unavailable case into `undefined` / `user: null` (a context flag such as `authUnavailable` is enough; a typed error that the context catches and marks is fine). Keep `user: null` for every no-cookie, malformed, expired, suspended or revoked request.
- **`auth.me` answers 503** (not `null`) when the request presented a session cookie whose account or revocation read failed, with a retryable neutral message; map the code in `server/_core/trpc.ts` to a safe message (no internal detail, matching the P1-client-error-boundary rule). A request with no cookie or an invalid session still answers `null`. Do not change any private route's existing 401 handling in this row.
- **Client does not flash the signed-out UI on 503**: in `client/src/_core/auth.tsx`, an `auth.me` error while a session cookie may exist must render a retryable session-check state (or retry the read) instead of `isLoaded: true, isSignedIn: false`; once a later read succeeds the signed-in view returns. A genuine null answer keeps today's signed-out UI unchanged.
- **Red-first tests:** `sdk.security.test.ts` (account read failure and revocation read failure produce the unavailable classification instead of `null`; malformed/expired/suspended/revoked still `null`); `devAuth.session.test.ts` (`resolveDevIdentity` propagates the unavailable classification, not `undefined`); a context/`auth.me` test (valid cookie + failing store → HTTP 503, no cookie → `null`, invalid session → `null`); `authCompat.test.ts` (`auth.me` 503 does not show signed out and recovers on a later success). Update the two existing fail-closed pins only to the new unavailable classification; keep every other existing pin green.
- **Acceptance:** red-first tests fail on origin/main `abf412bcf4` and pass after; focused suites, `pnpm check` and `pnpm build` pass on the branch merged with current `origin/main`; required CI green on the exact head (D-082). No schema, migration, switch, environment key, dependency, price, money, privacy, legal text or login-rule change.
- **Never:** authorize a failed store read, change session TTL or revocation semantics, reveal internal error details in the 503 message, or change the sign-in flow.

## Sources

- Issue: #7693 (OPEN, labels `bug`, `automated`; second half uncovered; PR #7694 body "Refs #7693. The issue's second half ... stays open.").
- Fix PR for the first half: PR #7694, merge `c64daa1d76`, merged 31 Dec 2026 19:31:56Z.
- Code: `server/_core/sdk.ts:37-40,114-125`; `server/_core/sessionRevocations.ts:14-32`; `server/_core/devAuth.ts:79-106`; `server/_core/workosAuth.ts:268-287`; `server/_core/context.ts:12-31`; `server/routers.ts:32`; `server/_core/trpc.ts:12-51`; `client/src/_core/auth.tsx:71-76`; tests `server/_core/sdk.security.test.ts:117-128`, `server/_core/devAuth.session.test.ts`, `client/src/_core/authCompat.test.ts`.
- Decisions: D-2027010102001700000000000000000000000000000000000000000000000000000000000000, D-494, D-030, D-019(e), D-153, D-437, D-434, D-200, D-085, D-515, D-409.
- Live at registration: `GET https://skipwait.me/api/health/ready` → `{"ok":true,"state":"ready","service":"skipwait-api","commitSha":"9683ebdb8a2249b41038e9b2af068dfae974668c"}`; home `<meta name="git-commit" content="9683ebdb8a2249b41038e9b2af068dfae974668c">`. Origin/main `abf412bcf44df0b44c8927e03a4bf2cdd286ede6`.

## Status

- AUTH-session-transient-503: in progress — DeepSeek V4.1 Flash · 8712 — 2027-01-01 — branch agent/queue/auth-session-transient-503
- AUTH-session-transient-503: takeover — DeepSeek · d399 — 2027-01-01 — continuing the quiet branch and its salvaged uncommitted work (agent/salvage/auth-session-transient-503-20270101042016). Red-first tests fail before the fix (7 failures in sdk.security.test.ts, devAuth.session.test.ts, trpcErrorBoundary.test.ts, authCompat.test.ts) and pass after (4 files / 72 tests); related auth/sdk/gate suites 25 files / 650 tests pass; `pnpm check` exits 0. Follow-up noted, out of this row's owns: route handlers that call `resolveIdentity` without a try/catch (e.g. `server/flagsRoute.ts`, `server/adminSmokeFixture.ts`) see the new unavailable error as a rejection on a failed store read; hardening those routes is separate. Full gate, PR and live check pending.
- AUTH-session-transient-503: closed as duplicate — DeepSeek · d399 — 2027-01-01 — sibling row `AUTH-session-read-transient-503` landed the same #7693 second-half fix on main as PR #7831 (merge `f3b7114cd5`, 04:54Z) before this branch's PR #7837 merged: `verifySessionStrict` separates an invalid session (still `null`) from a failed account/revocation read (`SessionReadUnavailableError`), keeps `verifySession`'s `null` contract for its 14 other callers, marks the request `authUnavailable` (WeakSet), answers 503 on `auth.me`, protected and admin procedures, and the client shows a retry notice instead of signed out. This branch's duplicate code (which made `verifySession` throw for every caller) was reverted in `135611cfd9`; no code from this branch is on main. Row set `done`.
- AUTH-session-transient-503: takeover confirmed duplicate — DeepSeek V4.1 Flash 1214 · 6033 — 2027-01-01 — merged current `origin/main` `0065ad127c`; verified on main that sibling PR #7831 (merge `f3b7114cd5`) carries `server/_core/sessionReadTransient.test.ts`, `verifySessionStrict`/`SessionReadUnavailableError`, `authUnavailable`, the 503 `auth.me` mapping and the client retry notice; no code to build on this branch. Landing the docs-only duplicate closure in PR #7837.
