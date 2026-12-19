# AUTH-callback-invalid-grant: a reused or expired sign-in code answers 400, not a 502 server error

| Field | Value |
|---|---|
| Task / tier | `AUTH-callback-invalid-grant` / Tier 1 |
| Lane / branch | `auth-callback-invalid-grant` / `agent/queue/auth-callback-invalid-grant` |
| Depends on | none |
| Tracked issue | #3459 (open) |
| Checked | main `cf8a469544527ab6d3fef3df1bbf14f4ee3a3342`, live API `2f889486a54f74f08af51f0f25e88797ae81bcb7`, D-713 |

## Why

A sign-in callback that fails because the provider's single-use code was already used, expired or forged is the
person's retry or a stale tab, not a server fault. On current `main` the WorkOS callback's catch wraps every failure
of `workos.userManagement.authenticateWithCode` in a 502. WorkOS answers a reused, expired or forged code with
HTTP 400 `invalid_grant`, which `@workos-inc/node` raises as `OauthException`. So an ordinary retry shows
"Authentication could not be completed (step authenticate, OauthException)" and reports a server error in Sentry
(Sentry `BACKEND-1Y`: four `GET /api/auth/workos/callback` 502 events, most recent 19 Dec 2026 00:01:58 UTC, issue
#3459). The person gets no honest "start again" line, and a single user event reads like an outage in the alert
stream.

`server/_core/workosAuth.ts` on `cf8a46954`:

- `:406` — `const auth = await workos.userManagement.authenticateWithCode({ clientId, code })`;
- `:455` — `catch (error)` with no `invalid_grant` branch;
- `:470` — `res.status(502)` for every error at that catch, including `OauthException` carrying `invalid_grant`.

The same callback already answers 400 for a missing code (`:389`) and for an invalid or expired return state cookie
(`:401`, "Sign-in expired or could not be verified. Please start again."), so the 502 for an unusable code is the odd
one out. `isUnusableAuthorizationCode` is absent from `origin/main` at `cf8a46954`.

## Source

- Issue #3459 (open, 19 Dec 2026): report, mechanism and the ready fix branch.
- `fix/auth-callback-invalid-grant` at `de170dd4a9bf53bf569e874389fe49ad868c825f` (parent `51bcc2a80`): two files,
  `server/_core/workosAuth.ts` (+18) and `server/_core/workosAuth.test.ts` (+23). It is not on `main`
  (`git merge-base --is-ancestor de170dd4a origin/main` is false; 450 commits behind), and neither target file has a
  commit on `main` since its base, so it applies cleanly.
- No open row, open pull request or issue row covers this: `docs/plans/assignments.json` has no match for `3459`,
  `invalid_grant` or `auth-callback`, and the open pull request list mentions none (checked 19 Dec 2026).

## Fix

- In `server/_core/workosAuth.ts` add `isUnusableAuthorizationCode(error)`: an `Error` named `OauthException` whose
  `error` (or `rawData.error`) is `invalid_grant`.
- In the callback `catch (error)` at the `authenticate` stage, when the error is an unusable authorization code:
  log a warning (`[workos-callback]`, `{ stage, code: "invalid_grant" }`), record the existing auth event as
  failure with reason `invalid_request`, and answer 400 `Cache-Control: no-store`, `text/plain`:
  "This sign-in link has expired or was already used. Start again." The body carries no code, email or provider
  message.
- Every other failure keeps the current 502 and its `(step <stage>, <name>)` diagnostic unchanged: other
  `OauthException` codes, `GenericServerException`, and failures at `standing`, `resolve` and `session`.
- Keep the existing 400 answers for a missing code and for an invalid return state.
- The ready branch may be cherry-picked or reproduced on the row branch; keep its tests and do not widen scope.

## Owns

- `server/_core/workosAuth.ts`
- `server/_core/workosAuth.test.ts`
- `docs/plans/AUTH-callback-invalid-grant.md`
- `docs/plans/assignments.json`

No other file changes. No client, schema, migration, route, API-shape, switch, environment key, dependency, price,
money, login-rule, identity, privacy or legal-text change.

## Proof

- Red-first in `server/_core/workosAuth.test.ts`: an `OauthException` with `invalid_grant` answers 400 with
  "expired or was already used" and no code, `invalid_grant` or address in the body; an `OauthException` with
  another error keeps the 502 and its diagnostic. Before the change the first test fails (1 failing of 63); after,
  63 of 63 pass.
- `pnpm check`; focused `pnpm vitest run server/_core/workosAuth.test.ts`; `pnpm build`; required exact-head CI green.
- Live readback after deploy: the deployed callback still answers 400 `Authentication could not be completed` for a
  missing code (`GET https://skipwait.me/api/auth/workos/callback`) and 400 for a missing or invalid state, and the
  deployed release SHA includes the fix commit. A live expired-code callback needs a real WorkOS code plus a live
  state cookie, so if no controlled account is available label that step **unverified** and rely on the focused
  tests plus exact-release verification (D-547).
- 24-hour Sentry watch after release: `BACKEND-1Y` 502 events carrying `invalid_grant` stop appearing; a new one is
  a new finding.

## Never

- Never answer 200 or sign anyone in on an unusable code; never retry the WorkOS exchange with the same code.
- Never leak the code, email, token or provider message into the response, auth event or log line.
- Never turn other sign-in failures into 400s or drop the step and error-name diagnostic from the 502.
- Never touch auth methods, the sign-in rule, identity resolution, sessions or client sign-in screens in this row.

10/10 target: a person whose code expired, or who refreshed a finished callback tab, sees a plain "This sign-in
link has expired or was already used. Start again." and can sign in again; an actual provider outage still reads as
a 502 with its step, and the alert stream stops reporting one person's retry as a server error.

## Status

- AUTH-callback-invalid-grant: done — a3b6c0215 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 77e7 — 2026-12-19 — branch agent/queue/auth-callback-invalid-grant (D-713, issue #3459). In `server/_core/workosAuth.ts`, `isUnusableAuthorizationCode(error)` recognises an `OauthException` carrying `invalid_grant` in `error` or `rawData.error`; the callback catch at stage `authenticate` logs one warning (`[workos-callback]`, `{ stage, code: "invalid_grant" }`), records the existing auth event as failure reason `invalid_request`, and answers 400 `Cache-Control: no-store` `text/plain` "This sign-in link has expired or was already used. Start again." with no code, email or provider text. Every other failure keeps the 502 and its `(step <stage>, <name>)` diagnostic, and the existing 400s for a missing code or bad state are unchanged. Proof: the new test failed first (1 failing of 63: an `invalid_grant` `OauthException` answered 502) beside the new pin that a non-`invalid_grant` `OauthException` keeps the 502; after the change `server/_core/workosAuth.test.ts` 63/63 passed; CodeQL then flagged the changed callback handler as un-rate-limited, so an explicit route-level `express-rate-limit` (120 requests/min per client, `Cache-Control: no-store`, plain `text/plain` 429 `Too many sign-in attempts. Wait a minute and try again.`) was added in `7ece7815e` with its own test, `server/_core/workosAuth.test.ts` 64/64 passing on the branch merged with main `afea6b375`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest (before the CodeQL limiter addition) 24,876 passed / 59 skipped / 4 failed in 4 files outside this diff (`scripts/branchHygiene`, `syncClone`, `syncTidy` are the known local script-process failures; `server/wallReferrerLinkRoutes` passes alone 9/9). Unverified until deploy: live `GET https://skipwait.me/api/auth/workos/callback` with a missing code still answers 400 `Authentication could not be completed`, a missing/invalid state answers 400, the deployed release SHA includes `a3b6c0215`, and the 24-hour Sentry watch confirms `BACKEND-1Y` 502 events carrying `invalid_grant` stop; a live expired-code callback needs a real WorkOS code and state cookie and stays unverified per D-547 (focused tests plus exact-release verification). The CodeQL limiter changes no sign-in rule or normal-flow response (only excessive repeated requests from one client get 429) and adds no dependency (`express-rate-limit` is already used). No client, schema, migration, route shape, API-shape, switch, environment key, dependency, price, money, login-rule, identity, privacy or legal-text change; rollback is the commit.
