# AUTH-session-read-transient-503: a transient account/session read failure is shown as "signed out"

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-900000000000000000000000000000000000000000000000.md) · row `docs/plans/rows/900000000000000000000000000000000000000000000000-AUTH-session-read-transient-503.json` · branch `agent/queue/auth-session-read-transient-503` · no dependencies.

**Human:** a signed-in person is on skipwait.me while the API container converges after a deploy (or during a cold start). One account read fails. `sdk.verifySession` catches the error and returns `null`, the tRPC context turns that into `user = null`, `auth.me` answers `null`, and the browser flips from signed-in to the sign-in prompt: the account menu is gone, the next protected action answers 401, and the person is asked to sign in again. Issue #7693 observed this in live QA runs 53006420918 and 53008423621 during the Deploy API rollout on 31 Dec 2026: sign-in returned 200 and was verified, 1280 passed, then the next pages in the same browser context got the sign-in prompt; a clean rerun 53012344717 on a stable `8d3245d6` passed.

## Evidence (1 Jan 2027; origin/main `ae4b2cb58c`; code, issue #7693 and open pull requests read)

- **`verifySession` swallows every read failure into `null`.** `server/_core/sdk.ts:37-40` `readAccount` turns any `db.getUserByOpenId` error into `throw new Error("SESSION_ACCOUNT_UNAVAILABLE")`; `:114-124` `verifySession` wraps the account read and `isSessionChainRevoked` in one `try { ... } catch { return null; }` (`:124`) — the same answer as an absent, expired, tampered or revoked token (`readSignedSession` `:54-72`) and a suspended account (`:117-120`).
- **The cookie resolver maps it to signed-out.** `server/_core/devAuth.ts:78-106` `resolveDevIdentity` calls `sdk.verifySession` (`:81`), returns `undefined` for a null session (`:82`) and catches any thrown error into `undefined` (`:104-106`); it also reads the account again at `:83`. `server/_core/workosAuth.ts:258-290` resolves the browser cookie through that resolver.
- **The tRPC context and the surfaces.** `server/_core/context.ts:15-31` sets `user = null` on an absent identity and on any thrown error (`:28-30`); `auth.me` (`server/routers.ts:32`) answers `null` when `ctx.user` is null; `client/src/_core/auth.tsx:71` is that query; `requireUser` (`server/_core/trpc.ts:61-66`) throws `UNAUTHORIZED` for every protected procedure.
- **Issue #7693's merged fix covers only the Live QA script.** PR #7694 (merged) changes `scripts/live-qa-signed-in.mjs` and `scripts/liveQaSignedIn.test.ts` (adds `SIGNED_IN_RUN_BUDGET_MS`), no server or client auth file; the picker board now shows `BUG-7693 · done`, while issue #7693 stays open and its product half — "separate 'session invalid' from 'account read failed' in `verifySession`, so a transient failure answers 503 instead of signed out" — has no row.
- **Not covered** (1 Jan 2027, origin/main `ae4b2cb58c`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files/titles read): no open row, packet or decision names `verifySession`'s catch-all or a transient account-read failure (`SESSION_ACCOUNT_UNAVAILABLE` appears in no row); no open PR touches `server/_core/sdk.ts`, `devAuth.ts`, `context.ts`, `workosAuth.ts` or `trpc.ts`; `QA-scheduled-capture-starvation` covers only the Live QA run budget.

## What to build (`owns`)

`server/_core/sdk.ts`, `server/_core/devAuth.ts`, `server/_core/context.ts`, `server/_core/trpc.ts`, `server/_core/sessionReadTransient.test.ts` (new), `client/src/_core/auth.tsx`, this packet and its row file.

- **`server/_core/sdk.ts` — separate invalid from unreadable in `verifySession`.** A token that fails parsing/signature/expiry, an absent or suspended account and a revoked chain keep returning `null`. A thrown account read (`readAccount`'s `SESSION_ACCOUNT_UNAVAILABLE`) and a thrown revocation read are rethrown as a typed transient error instead of returning `null`; the error and its log line carry no cookie, openId, email or personal data.
- **`server/_core/devAuth.ts`** — `resolveDevIdentity` propagates that typed error instead of returning `undefined`; a missing or suspended account still returns `undefined`.
- **`server/_core/context.ts` + `server/_core/trpc.ts`** — carry the transient error on the context instead of silently `user = null`: `auth.me` and `protectedProcedure` answer a retryable 503 with a closed code (for example `AUTH_TEMPORARILY_UNAVAILABLE`), while a genuinely invalid/absent session still answers `null`/401 exactly as today.
- **`client/src/_core/auth.tsx`** — on the typed error show a retryable error state and retry the `auth.me` read, not the sign-in prompt; an invalid session still shows signed out.
- **Red-first tests** in `server/_core/sessionReadTransient.test.ts`: (1) `readAccount` throws → `verifySession`/`resolveDevIdentity` does not answer `null`/`undefined`, the context marks the transient error and `auth.me` plus a protected route answer 503 with the closed code; (2) an expired or invalid cookie, a suspended account and a missing account still answer signed out/401; (3) the client auth hook renders a retryable error, not the sign-in prompt, on the typed error and still renders signed out on `null`; keep `server/_core/sdk.session.test.ts`, `sdk.perDevice.test.ts`, `sdk.security.test.ts`, `devAuth.session.test.ts`, `workosAuth.test.ts`, `sessionRevocations.test.ts` and `client/src/_core/authCompat.test.ts` green.
- **No change to** who can sign in, the login rule (D-030, D-049, D-057, D-406, D-408, D-494), session validity/TTL/renewal, token or cookie format, revocation semantics, the seeker/referrer auth planes, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

**Not in scope:** the Live QA runner (`scripts/live-qa-signed-in.mjs`, PR #7694), `server/_core/workosAuth.ts` hosted/WorkOS flows beyond using the resolver, `server/_core/otpLogin.ts`, `passkeyLogin.ts`, `referrerPassword.ts`, the login screens, auth copy/legal text.

## 10/10 precheck (D-437)

- **Any signed-in person on desk and phone during a deploy:** a transient account read failure shows a retryable error state and recovers on retry, instead of flipping to the sign-in prompt; a genuinely invalid or revoked session still shows signed out.
- **Truth (D-153):** the UI never claims "signed out" because a dependency read failed; the error says the session could not be checked and offers retry.
- **Security and privacy:** no cookie, token, openId, email or personal data in the error or logs; session validation for invalid tokens is unchanged; no new bypass is possible because a transient error only refuses with 503, never grants access.
- **No new cost or risk:** no new provider, dependency, schema, migration, switch or spend.

## Acceptance

- Red-first pins fail before the change and pass after; `server/_core/sdk.session.test.ts`, `sdk.perDevice.test.ts`, `sdk.security.test.ts`, `devAuth.session.test.ts`, `workosAuth.test.ts`, `sessionRevocations.test.ts`, `client/src/_core/authCompat.test.ts` stay green; `pnpm check` and required CI on the exact head pass (D-082).
- A thrown account read answers the typed retryable error on `auth.me` and protected routes (503) and the client shows a retryable error, while an expired/invalid/revoked cookie and a suspended or missing account still answer signed out / 401.
- No change to the login rule, session validity/TTL/renewal, token or cookie format, revocation semantics, auth planes, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `ae4b2cb58c`: `server/_core/sdk.ts:37-40,54-72,114-124,127-140`; `server/_core/devAuth.ts:78-106`; `server/_core/workosAuth.ts:258-290`; `server/_core/context.ts:15-31`; `server/_core/trpc.ts:61-76`; `server/routers.ts:32`; `client/src/_core/auth.tsx:71`; `scripts/live-qa-signed-in.mjs` (PR #7694).
- Issue #7693 (open, `bug`, `automated`), PR #7694 (merged).
- Decisions: D-900000000000000000000000000000000000000000000000, D-019, D-030, D-049, D-057, D-406, D-408, D-494, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- AUTH-session-read-transient-503: todo — registered by CEO review (D-085, D-515 stand-in — open bug issue no queue row covers) on origin/main `ae4b2cb58c`, 1 Jan 2027, session DeepSeek V4.1 Flash 1214 · 04ea.
- AUTH-session-read-transient-503: in progress — DeepSeek · 90df — 2027-01-01 — branch agent/queue/auth-session-read-transient-503
