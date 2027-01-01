# DEPLOY-gate-limit-status: the release gate's spent-limit refusal loses its HTTP status and fails the deploy before the reset (D-5200)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-5200.md) · branch `agent/queue/deploy-gate-limit-status` · no dependencies. Implementation needs a separate assignment.

**Human:** A deploy is refused and the live release light 4 goes red (holding every landing except docs and fixes, D-520 (5)) because the release gate met a spent GitHub installation limit and did not stop. Its own message says "the limit is exhausted, it resets at 2026-12-28T13:38:06.000Z" — then the gate waits at 2-minute intervals five times, evaluates the whole gate five times, and refuses at 13:29:34Z, 8m32s before the reset it just named. The rule written that day to refuse a spent limit immediately never runs because the HTTP status is thrown away.

## Evidence (28 Dec 2026, origin/main `a827da534`; Deploy API run log, code and tests read)

- **The red run.** Deploy API run 52303013085 (`workflow_dispatch` on `f4d7ada74`, 13:17Z) failed in `migrate-db` at "Re-check green CI before migrating", which runs `node scripts/require-green-release.mjs --target api --once` (`.github/workflows/deploy-api.yml:330-337`). Log 13:21:33-13:29:34Z: `waiting: GitHub API error: HTTP 403 for /compare/3ddeebc28b200cb01ed883da8eec65ec3bc42677...main as the Actions installation token: the limit is exhausted, it resets at 2026-12-28T13:38:06.000Z (x-ratelimit-remaining 0) (gave up after 3 attempts reading /compare/3ddeebc28b200cb01ed883da8eec65ec3bc42677...main)` five times, then `##[error]RELEASE GATE REFUSED (api): 3ddeebc28b200cb01ed883da8eec65ec3bc42677 — GitHub API error: HTTP 403 ... (gave up after 3 attempts reading /compare/...) (5 attempts in a row)`.
- **What it did to the board.** The red `migrate-db` makes the Deploy API run red, so the live release light 4 reads red (`Deploy API: red`) and `scripts/next-task.mjs --status` prints "Confirmed red: landings only are held except registered incident/release fixes and documentation-only pull requests (D-520 (5))".
- **The rule that should have stopped it.** `scripts/require-green-release.mjs:1180-1184` (`RELEASE-gate-api-budget`): `const status = error?.status; if (status === 403 || status === 429) return { ok: false, reason: `${verdict.reason} (rate limited: not retried)` }`. `gitHubClient.once` throws `Object.assign(new Error(described), { status: res.status })` (`:1268`), but `get()` rethrows `new Error(`${why} (gave up after ${READ_ATTEMPTS} attempts ...)`)` (`:1288`) without `status`. `retryable` (`:1226`) already refuses to resend a 403, so `get` reaches `:1288` on the first read; `error?.status` at `:1183` is always `undefined` and `runGate` falls through to `errors >= MAX_API_ERRORS` (`:105` `5`).
- **The reset time is named, never used to wait.** `describeGitHubFailure` (`:1229-1249`, `RELEASE-403-two-things`) puts the reset in the message; nothing reads it to sleep until the reset or to decide whether it fits `timeoutMs` (`:1426`, default 15 minutes; `intervalMs` `:1428`, 120 s).
- **No test covers the path.** `scripts/requireGreenRelease.test.ts` has `describeGitHubFailure` cases at `:1761-1795` but no test that a 403/429 from the client stops `runGate` in one evaluation, and no test that `get` preserves `status`.
- **Not covered elsewhere.** `docs/plans/rows/`, `docs/plans/` and `docs/decisions/` on `a827da534` mention `MAX_API_ERRORS`, `gave up after` or `rate limited: not retried` only in the code comments from `732ae7df2` (PR #6463) and `ddcb6b556` (PR #6507); no open pull request touches `scripts/require-green-release.mjs`.

## What to build (`owns`)

`scripts/require-green-release.mjs`, `scripts/requireGreenRelease.test.ts`, this packet and `docs/plans/rows/5200-DEPLOY-gate-limit-status.json`.

- **Carry the status out of `gitHubClient.get`.** Keep `retryable` unchanged (a 403 is not resent); attach the HTTP status (and the parsed reset time when the response headers or body name it) to the error `get` rethrows after its bounded attempts, so `runGate`'s existing 403/429 branch sees it.
- **Stop in one evaluation on a spent limit.** With `status` visible, `runGate` returns the `(rate limited: not retried)` refusal naming the reset time instead of running `MAX_API_ERRORS` evaluations.
- **Use the reset time when it is close.** When the refusal names a reset and that reset is inside the gate's remaining wait budget (`timeoutMs`), `sleep` until it (bounded, through the injected `now()`/`sleep`) and evaluate once more; when the reset is beyond the budget, refuse loudly with the reset time and never loop. `--once` keeps its strict re-check behaviour (it never waits for CI).
- **Red-first tests in `scripts/requireGreenRelease.test.ts`.** (1) a 403 limit-exhausted response from a fake fetch makes one read and the thrown error keeps `status: 403`; (2) `runGate` returns in one evaluation with `(rate limited: not retried)` (no second evaluation); (3) a reset inside the budget sleeps to it and passes on the next evaluation; (4) a reset beyond the budget refuses with the reset time named; (5) existing gate tests stay green.
- **Not in scope.** No change to the deploy workflows, target resolvers, release gates, catch-up scripts, the successful path, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## Acceptance

- Red-first tests above fail before and pass after; existing `scripts/requireGreenRelease.test.ts` stays green; `pnpm check` (or the scoped tsc), focused vitest, `pnpm build` and required CI on the exact head pass (D-082).
- The gate's refusal line for a spent limit names the reset time and the gate performs one HTTP read and one evaluation; a reset inside the budget waits for it and passes; a reset beyond refuses without looping.
- No workflow, resolver, schema, migration, switch, environment key, dependency, money, prices, login, identity, privacy or legal-text change.

## Sources

- Code on `a827da534`: `scripts/require-green-release.mjs:105,1180-1184,1222-1226,1229-1249,1268,1288,1426-1428`; `scripts/requireGreenRelease.test.ts:1761-1795`; `.github/workflows/deploy-api.yml:330-337`.
- Deploy API run 52303013085 (`migrate-db` log, 28 Dec 2026 13:21:33-13:29:34Z).
- Decisions: D-5200, D-212, D-520 (5), D-541, D-388, D-370, D-371, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- DEPLOY-gate-limit-status: registered — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 99c0 — 2026-12-28 — CEO review (board's red, blocked and re-sync rows), D-5200; branch `agent/queue/deploy-gate-limit-status`
- DEPLOY-gate-limit-status: in progress — ZCode DeepSeek · ac1b — 2026-12-28 — branch agent/queue/deploy-gate-limit-status
- DEPLOY-gate-limit-status: done — d843b0212 — ZCode DeepSeek · ac1b — 2026-12-28 — branch agent/queue/deploy-gate-limit-status; `gitHubClient.get` rethrows with `status` (and `resetAt` epoch ms when `x-ratelimit-reset` or the body names it; `limitResetTime` ignores a permission 403); `runGate` returns `(rate limited: not retried)` in one evaluation, sleeps once to a reset inside the remaining `timeoutMs` budget through the injected `now()`/`sleep` and evaluates again, refuses naming the reset beyond the budget or after a second spent limit, and `--once` still never waits for CI; `retryable` unchanged (403 not resent). Red-first tests in `scripts/requireGreenRelease.test.ts` (status+reset kept, body-named reset, one-evaluation stop, reset-inside-budget pass, beyond-budget refusal, no second wait, `--once` pending refusal): 170/170 in the file, 353/353 across the 8 release-gate test files; `pnpm check`, `pnpm build`, design-token audit, migration lint and deploy-trigger check pass (Node 22.21.1); exact-head CI and landing pending.
