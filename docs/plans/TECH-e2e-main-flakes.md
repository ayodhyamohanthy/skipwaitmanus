# TECH-e2e-main-flakes: stop four browser journeys turning main CI red

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · P0 (blocker on everyone).** [D-1169](../decisions/D-1169.md) · `agent/queue/tech-e2e-main-flakes` · no dependencies. Implementation needs a separate assignment.

**Who it hurts:** every session. A red main CI holds every landing until the next green run (D-082, D-324), so each flake costs every queued pull request one CI cycle and keeps fixes and deploys waiting. On 23 Dec 2026 this happened at least 13 times.

## Reproduce the finding

Main CI on 23 Dec 2026, first failing e2e test per failed run (`gh api repos/ayodhyamohanthy/skipwaitmanus/actions/workflows/ci.yml/runs?branch=main&status=failure`, then each run's failed `e2e journeys (shard n/4)` job log):

| Race | Test | Failing line | Red runs (UTC, commit) |
|---|---|---|---|
| A | phone referrer journeys that send a request | `e2e/fixtures.ts:142` `sendAsk`: `page.waitForRequest(isAskPost)` times out after the tap on "Send referral request" | 17:59 `aa98d6741`, 20:26 `348d27cab` (`mobile-app-shell-release.e2e.ts:347` via `:209`); 21:54 `6e51ddc46` (`mobile-install-release.e2e.ts:208` via `:151`) |
| B | `mobile-install-release.e2e.ts:208` referrer accept offers the install once | `:111` `expect(getByRole('dialog', { name: 'Keep SkipWait one tap away' })).toBeVisible()`: element not found in 15 s | 09:34 `6adbc16d2`, 17:36 `a80e39412`, 17:58 `13be3cdbf`, 20:15 `f2f236867` |
| C | `mobile-app-shell-release.e2e.ts:217` signed out: company, then `/jobs` and back | `:224` / `:231` `expect(page).toHaveURL(/\/explore/)` | 11:03 `a7e2ae0a4`, 11:26 `d75023ba4`, 12:08 `206bfb18f`, 14:46 `f0f974662` |
| D | `mobile-v2-release.e2e.ts:355` desktop keeps the incumbent landing and sign-in | guard at `:108–112` throws `Unexpected provider mutation: /api/auth/passkey/referrer/login/options` | 14:46 `f0f974662`, 22:22 `c29b56766` |

Proven flakes: `f2f236867`, `348d27cab` and `5dc9ab076` have no non-docs change from green `f7a964452`, and `c29b56766` has none from green `d5bc4e5d0`. The other runs above failed on the same lines.

## Contract for the assigned build

1. **Name each cause first.** For A, B and C, download the failed job's Playwright artifacts (screenshot, trace) from the runs above and state what the page showed when the wait gave up. Write one line per race in the Status section below.
2. **A product cause stops that race.** If the page itself lost the tap (A), never opened the sheet (B) or never navigated back (C), do not change the test to wait it out. File a bug issue with the screenshot, the run and the line, report `blocked` for that race through the picker, and continue with the others.
3. **A test-timing cause is fixed in the owned e2e files only.** Wait for the condition the user would wait for (the button enabled and the drawer settled, the acceptance response received, the history entry committed). Never lengthen a timeout alone, add `retries`, skip, `fixme` or quarantine a test, or loosen an assertion's meaning.
4. **D is known.** In `isolate()` in `mobile-v2-release.e2e.ts`, let the exact `POST /api/auth/passkey/referrer/login/options` continue, as it already does for `POST /api/auth/passkey/login/options`. Give the same reason: it only generates and stores a local WebAuthn challenge (`server/_core/passkeyReferrer.ts:250`). Every other non-GET `/api/auth/`, `/api/chargebee/` and `/api/payments/` request still throws.

## Acceptance

- Each fixed race passes 20 consecutive local runs of its test (`pnpm e2e <file> --repeat-each 20` against `node scripts/e2e-server.mjs prepare`), and the same run before the fix shows the failure, or the Status line says why it could not be reproduced locally.
- Exact-head CI green on the pull request, and then on the next 10 main CI runs, none fails on these four tests. Record the run IDs.
- `retries: 0`, the shard plan and CI configuration stay unchanged.

No product, UI, server, schema, CI-configuration or dependency change in this row. Rollback: revert the pull request.

## Status

**TECH-e2e-main-flakes: done — `1f148ac16` — Claude Code · db76 — 2026-12-24.** Registered by Claude Code · db76 on 2026-12-23. Race D fixed and clear across 10 main runs (below); A, B and C continue on #5168, #5167 (INSTALL-success-before-mount) and #5169.

- **D — test timing, fixed.** The arrival prompt (`DeviceAutoPrompt`, D-510) takes one attempt per browser visit. On a fast runner the landing or `/sign-in` page takes it first, so `/sign-in?intent=referrer` stays quiet. On a slow runner the earlier pages leave first, the referrer page takes the attempt, and once its availability answer comes after the "Company email" field has rendered, it asks for the referrer passkey challenge, which the guard refused. `isolate()` now lets both local passkey challenges through (`LOCAL_PASSKEY_CHALLENGES`); the receipt lists both. Before the fix, with the visit unclaimed and that answer delayed 1.5 s in a scratch copy: 5 of 5 failed on `Unexpected provider mutation: /api/auth/passkey/referrer/login/options`; the same copy after the fix 5 of 5 passed. The real test after the fix: 20 of 20 passed (`--repeat-each 20`, local MySQL harness).
- **A — product cause, blocked on [#5168](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5168).** CI screenshot and snapshot (run 51430513053, shard 3) show:
  - the drawer open with the Job link empty;
  - the three reasons filled with the test's own text;
  - the résumé attached;
  - the alert "Add the official job link first".

  So the page dropped the link after it was typed, and Send rightly did not post. Not reproduced locally: the same `<input>` node held its value through every step. Delaying the four drawer-open reads (`/api/ask-drafts`, `/api/profile/setup`, `/api/seeker/verified-employers`, `/api/work-items`) by 1.5 s did not clear it either. The test is left as it is (contract 2).
- **B — product cause, proven, blocked on [#5167](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5167).** `notifyInstallSuccess()` fires one window event and keeps no record of it. `InstallPrompt` listens only once `DeferredChrome` has mounted it (idle, up to 2.5 s, then a lazy chunk; PERF-phone-budget-2500-next, `e122b0c2d`). Locally the test passes unchanged. With only `InstallPrompt-*.js` delayed 8 s, the accept answered at 2.8 s and the chunk arrived at 8.3 s, and the sheet never opened: the same failure as CI. The test is left as it is.
- **C — product cause, blocked on [#5169](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5169).** CI snapshot (run 51316296641): the URL stayed `/`, and React's search box was empty and marked invalid ("Enter a job title or paste a job link."). The typed words never reached React's state. Not reproduced locally: 10 of 10 passed at 6x CPU throttling, with React mounted before the fill each time. No main run has failed on it since 14:46 on 23 Dec (94 green, 13 red since, none on this line). The test is left as it is.

This row lands race D's fix and the three named product causes. The 10-main-run acceptance for A, B and C moves to their bugs (#5168, #5167, #5169): each closes only when its fix lands and those runs stay clear of its test. D's 10 runs are recorded here after landing.

**Landed:** [#5165](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5165) merged as `1f148ac16` at 01:01 UTC on 24 Dec. All four e2e shards were green on its exact head `2c1a39c60`.

Main CI runs since then, every e2e shard included (10 needed):
1. [51478508947](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51478508947) `1f148ac16`: success.
2. [51478754136](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51478754136) `e6011a5c1`: success.
3. [51481188531](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51481188531) `0dc081ebf`: success.
4. [51482622811](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51482622811) `ec068da84`: success.
5. [51486689882](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51486689882) `674f02597`: failure on race B only (`mobile-install-release.e2e.ts:208`, 360x780; 270 passed), owned by #5167 and fixed by INSTALL-success-before-mount (#5178).
6. [51487055075](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51487055075) `0fcc077eb`: success.
7. [51488884777](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51488884777) `5a4302d73`: success.
8. [51488893058](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51488893058) `0c94302a2`: all four e2e shards green; unit tests failed on the duplicate `D-1150` register row (fixed by #5175).
9. [51489088548](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51489088548) `1e83d9e0c`: all four e2e shards green; same register failure.
10. [51490662853](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51490662853) `6d79cfe71`: success.

Not counted: [51485508951](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51485508951) `e9b0405d0`, where Docker Hub refused the `mysql:8.0` pull, so e2e shard 1 never ran.

**Result:** race D's test (`mobile-v2-release.e2e.ts`, desktop 1280x800 referrer) failed in none of the 10 runs with every e2e shard executed. The row is done (`1f148ac16`). A, B and C stay with their bugs.
