# REFER-verify-429-wait-copy: the /verify code step replaces the server's 429 wait with a hardcoded 15-minute lockout

| Field | Value |
|---|---|
| Task / tier | `REFER-verify-429-wait-copy` / Tier 2 |
| Lane / branch | `refer-verify-429-wait-copy` / `agent/queue/refer-verify-429-wait-copy` |
| Packet | `docs/plans/REFER-verify-429-wait-copy.md` |
| Checked | main `8892c4d56`, D-1016 |
| Depends on | none |

## Why

`/verify` is the referrer's work-email verification screen (`GoalVerify.tsx`). Its code step
checks the six-digit code through `checkWorkEmailCode` (`POST /api/work-email/otp/verify`). The
server answers a rate-limited or locked code check through `answerCodeLimit`
(`server/_core/otpCheckAnswer.ts:9,30-38`):

- `rate_limited`: `429`, `Retry-After: N`, `{ error: "Too many tries. Wait N seconds, then enter
  the code again.", retryAfterSeconds: N }` (D-491 (3): the person is told how long to wait and
  nothing is counted as a failure).
- `locked`: `429`, `Retry-After: N`, `{ error: "Too many tries. Try again later.",
  retryAfterSeconds: N, lockedUntil }`.

The client throws both away (`client/src/pages/goal/verify/GoalVerify.tsx`):

```ts
const LOCKED_MESSAGE = "Too many tries. For your safety, wait 15 minutes, then send a new code."; // :33
...
if (reason instanceof VerifyRequestError && reason.status === 429) { setAttempts(MAX_ATTEMPTS); setCodeError(LOCKED_MESSAGE); return; } // :229
```

`MAX_ATTEMPTS` is 5, and `locked = attempts >= MAX_ATTEMPTS` disables all six code inputs
(`:380 disabled={locked || Boolean(receipt)}`) and the Verify button (`:396 disabledReason={...
locked ? LOCKED_MESSAGE ...}`). So a referrer who is rate-limited for `N` seconds (up to 600 s,
or a short remaining window) is told to wait 15 minutes and to send a new code — which the resend
cooldown or rate limit may refuse — instead of the server's "Wait N seconds, then enter the code
again". The code inputs and Verify button stay disabled after the server's wait ends; the only
ways out are a page reload or Change → Send code.

The resend path on the same screen already keeps the server's words with plain seconds
(`verifyGoal.test.tsx:282-301`, D-490 A3), and D-491 (3) requires the plain wait sentence. The
429 verify test (`verifyGoal.test.tsx:235-242`) only asserts the alert contains "Too many tries"
and Verify is disabled, so the hardcoded sentence and permanent lock are unpinned.

Live evidence, 21 Dec 2026 (API `52177a7d5`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/verify` | `200` (the goal verification page is live) |
| `POST https://skipwait.me/api/work-email/otp/verify` signed-out | `401 {"error":"Sign in before verifying a work email"}` (route live) |

Code facts on main `8892c4d56`:

- `server/privateReferralRoutes.ts:923-947`: the verify route calls `answerCodeLimit(res, checked)`
  for `rate_limited` and `locked`.
- `server/_core/otpCheckAnswer.ts:9,30-38`: `tooManyTriesWait(seconds)` and the two 429 bodies.
- `client/src/pages/goal/verify/GoalVerify.tsx:33,229,380,396`: the hardcoded `LOCKED_MESSAGE`, the
  `attempts = MAX_ATTEMPTS` assignment on any 429, and the disabled inputs/button.
- `client/src/pages/verifyGoal.test.tsx:235-242`: the 429 test only checks "Too many tries" and
  the disabled Verify button.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-verify-company-default` (D-997) is the Wipro preselect; `REFER-coverage-invite-signed-in`
(D-1002) and `REFER-coverage-invite-domain-family` (D-956) are coverage invites;
`REFER-coverage-invite-goal-otp` (D-990) is the sign-in invite code; `AUDIT-referrer-code-help`
(D-490 A3) built the shared resend countdown and the server-words resend refusal.

## What to build (`owns`)

- **`client/src/pages/goal/verify/GoalVerify.tsx`**:
  - On a 429 from `checkWorkEmailCode`, show the server's own `reason.message` (or, when it is
    missing, the plain wait sentence built from `reason.retryAfterSeconds` in plain seconds)
    instead of the hardcoded 15-minute `LOCKED_MESSAGE`. Keep the server's `Retry-After` wait
    visible in plain seconds.
  - Do not set `attempts = MAX_ATTEMPTS` on a server 429: the server owns the limit. Keep the
    code inputs and Verify usable so the person can retry after the server's wait (or re-enable
    them when the wait ends), instead of a permanent local lock.
  - Keep the local five-wrong-attempt lock for wrong codes (`400`) as it is, the resend path, the
    receipt retry and every other error message unchanged.
- **`client/src/pages/verifyGoal.test.tsx`** (red first):
  - Update "locks the code step on the server's 429 wait" to assert the alert shows the server's
    own words (for example "Too many tries. Wait 600 seconds, then enter the code again.") and
    not the hardcoded "wait 15 minutes, then send a new code"; assert the code inputs and Verify
    are not permanently disabled by a server 429.
  - Keep the wrong-code five-attempt lock test green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1345-REFER-verify-429-wait-copy.json`** and
  **`docs/plans/assignments.json`**: the row (`node scripts/taskRows.mjs --write` canonical form).

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** a rate-limited code check says the server's own wait in
  plain seconds and lets the person retry when it ends, instead of a false 15-minute lockout and
  a dead-end disabled code row.
- **Truth:** the server's limits and messages stay the authority; the screen never invents a
  longer wait or tells the person to send a new code when the existing code still works.
- **Known copy unchanged:** the resend refusal, the wrong-code five-attempt lock, the receipt
  retry and every other error message stay as pinned.
- **Failure stays honest:** the alert is still a `role="alert"` beside the code row; the person
  can retry after the server's wait without reloading.
- **No new cost or risk:** one 429 branch and test assertions; no server or money change.

## Acceptance

- Red-first `client/src/pages/verifyGoal.test.tsx` fails on the old hardcoded sentence/permanent
  lock and passes after; the other verify tests stay green; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After deploy, a referrer on `/verify` whose code check answers 429 sees the server's wait words
  in plain seconds and can retry after that wait without reloading.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 21 Dec 2026 (API `52177a7d5`): `GET https://skipwait.me/verify` 200; `POST
  https://skipwait.me/api/work-email/otp/verify` signed-out 401 `Sign in before verifying a work
  email`.
- Code read 21 Dec 2026 (main `8892c4d56`): `server/privateReferralRoutes.ts:923-947`;
  `server/_core/otpCheckAnswer.ts:9,30-38`; `client/src/pages/goal/verify/GoalVerify.tsx:33,229,380,396`;
  `client/src/pages/verifyGoal.test.tsx:235-242,282-301`.
- D-491 (3), D-490 A3, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-verify-429-wait-copy: review — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · afe9 — 2026-12-22 — branch agent/queue/refer-verify-429-wait-copy — draft PR #4536 (D-399 hold stands; not landed): server 429 shows its own words with plain-seconds Retry-After and keeps the code step usable; red-first verifyGoal 35/35, GoalCodeHelp 8/8, verify + verifyReturn 24/24; check, token audit, migration lint, deploy triggers and build pass.
- Reopened 22 Dec 2026 (CEO review, D-1042): reconciliation PR #4364 (`3bb51e243`) marked the row `done` after its landed report named PR #4344 (`b69ed26f7`), the docs-only D-1016 registration PR; the fix is not on main (`client/src/pages/goal/verify/GoalVerify.tsx:34,253` still hardcodes the 15-minute `LOCKED_MESSAGE` on a 429), the task row JSON and this packet still say `todo`, and no build PR exists. The row is back to `todo` for the build.
