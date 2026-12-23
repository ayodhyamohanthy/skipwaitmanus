# P0-device-no-show-state: verify the no-show rule at Send and Accept

**Registration only · 23 Dec 2026 · `todo` · Tier 2 · L4.** [D-1165](../decisions/D-1165.md) · [D-1141](../decisions/D-1141.md) · `agent/queue/p0-device-no-show-state` · no dependencies. Implementation needs a separate assignment.

**Human:** Before committing, a seeker and a referrer each need to know which consequences apply. [Reducing uncertainty (Hirsh, Mar & Peterson, 2012)](../PSYCHOLOGY.md) means checking the actual warning each person sees, including its absence when the rule is off.

## Confirmed blocker

[Actions 51365692959, job 158697188703](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51365692959/job/158697188703), 23 Dec 2026, BrowserStack `skipwait-devices-51365692959`: runner SHA `c81901947`, served web `21e3717c3` on both reads. `.github/workflows/live-qa-devices-live.yml:118–148` expected `off`, confirmed `/api/no-show/state` returned `{"enabled":false}` and `/api/referrals/1/calls` returned 404. `client/src/components/trust/NoShowConsequence.tsx:15` intentionally returns `null` when off.

- iPhone 16 Pro Max: `runAskAndAccept` in `e2e/devices/journeys.ts:344` waited 45,000 ms for `no-show-consequence-seeker` before Send. Line 411 also requires `no-show-consequence-referrer` before Accept; that step was never reached.
- Galaxy S23 Ultra, session `1ffaa2c4027e180dda655369607748a76975dde9`: independent 30,000 ms click timeout on **Sign in to review**. Diagnosis remains separate. **0/2 reached Send; no device pass.**

## Future acceptance

1. **Red first:** in `scripts/deviceNoShowExpectation.test.ts` parse the workflow YAML and check actual step order, conditions, environment bindings and both runner commands. Exercise the behavior with controlled responses, signed-in state, ready forms and device allocation counters. Prove both rows below and every rejection before changing the runners. Share logic in `e2e/devices/noShowExpectation.ts` if useful.
2. Declare one explicit `NO_SHOW_EXPECTED` for the preflight and both runners. Preserve the current `off` selection. Require a successful state read with strict JSON and the matching unauthenticated calls status. Missing or invalid expectation, unavailable or malformed state, and either mismatch must fail with **zero device allocations**. Gate Android's `always()` on successful preflight as well as its config so an iOS test failure alone still permits Android. Declare any newly exposed test setting in `.env.example`.

| Expected | State and calls | Both real decision points | Suspended-account journey |
| --- | --- | --- | --- |
| `off` | `{"enabled":false}`, 404 | Both role warnings absent | Explicitly skip only this test before opening an extra device or requesting an SDK page |
| `on` | `{"enabled":true}`, 401 | Both role warnings visible | Required in both runners, with the existing protected `REVIEWER_SUSPENDED_PASSWORD` binding; missing binding fails |

3. In both `production-journeys.devices.ts` and `production-journeys.sdk.devices.ts`, keep real seeker and referrer sign-in mandatory. Require the authenticated `auth.me` readback for each role and matching `noShowBan` before checking its ready form. Missing identity or conflicting state fails. Check the seeker after the form and cost load, before Send; check the referrer inside the ready acceptance step, before Accept. A loading, offline, empty or failed screen cannot prove absence. Retain send response, request, acceptance and cleanup checks.
4. When on, keep `runSuspendedSignIn` strict: refusal, rule, call time, appeal date and link, no session. The Explore `AskDrawer.tsx` currently lacks the warning mount. Adding it is a separate enabled-release prerequisite. A missing warning must fail; do not switch to another screen or simulate a pass.

**Proof and rollback:** Run the focused suite, typecheck and exact-head CI. Target both runners passing both state contracts in fixtures and 2/2 real quick journeys reaching Send and Accept on the verified release. Record actual build, device session IDs, skips, failures and remaining gaps separately. Enabled-device proof remains open until an authorized enabled environment exists. Keep the existing free-only limits, serial execution, protected evidence and alerts. No new spend, secrets, provisioning, payment, flag flip, product, login or policy change. Roll back the test and workflow changes together; retain failures as unverified coverage.

## Status

- P0-device-no-show-state: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — branch agent/queue/p0-device-no-show-state
