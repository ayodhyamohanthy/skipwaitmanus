# FIX-unit-focusscope-teardown-timer: a Radix FocusScope unmount timer can fire after jsdom teardown

| Field | Value |
|---|---|
| Task / tier | `FIX-unit-focusscope-teardown-timer` / Tier 2 |
| Lane / branch | `fix-unit-focusscope-teardown-timer` / `agent/queue/fix-unit-focusscope-teardown-timer` |
| Packet | `docs/plans/FIX-unit-focusscope-teardown-timer.md` |
| Depends on | none |
| Tracked issue | #5615 |
| Checked | main `8486be200`, D-1275 |

## Why

Main CI run `51755905356` on `1e8581c9f` (job `159999485448`, 25 Dec 08:51 UTC) failed the unit job with every test passing, on one unhandled error (issue #5615):

```
TypeError: Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.
 ❯ HTMLDivElement.dispatchEvent  jsdom/lib/generated/idl/EventTarget.js:236
 ❯ Timeout._onTimeout  @radix-ui/react-focus-scope@1.1.7/.../index.mjs
This error originated in "client/src/pages/explore/jobAsk.test.tsx"
```

`@radix-ui/react-focus-scope@1.1.7` (`dist/index.mjs:89-99`, resolved through `@radix-ui/react-dialog@1.1.15`) schedules a zero-delay unmount step: `setTimeout(() => { const unmountEvent = new CustomEvent(AUTOFOCUS_ON_UNMOUNT, ...); ... container.dispatchEvent(unmountEvent); ... }, 0)`. It reads `CustomEvent` from the global scope when the timer fires. If Vitest has already torn down the file's jsdom environment by then, the constructor is Node's `CustomEvent` and jsdom's `dispatchEvent` rejects it.

`client/src/pages/explore/jobAsk.test.tsx:1` runs in jsdom (`// @vitest-environment jsdom`) and unmounts in `afterEach` (`:150`, `cleanup()`). Of the client test files, 520 declare the jsdom environment. `vitest.setup.ts:42-48` already has the DOM-only `typeof window !== "undefined"` block that configures `@testing-library/react`; a candidate drain lives there.

The issue records the mechanism as likely, not reproduced (0 of 9 attempts), seen once in roughly 100 main runs since 24 Dec 06:16; the candidate fix was not applied because the cause was not shown.

## What to build (`owns`)

- **Reproduce first.** Show the ordering deterministically — a test or probe that proves a FocusScope unmount timer can reach `dispatchEvent` after the jsdom `CustomEvent` is gone — before changing any behaviour. If the ordering cannot be reproduced, close the row with that evidence and make no change (D-1169).
- **`vitest.setup.ts`**: apply the smallest bounded fix that lets pending zero-delay unmount timers run while the file's jsdom is still alive. Candidate: an awaited `afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))` inside the existing `typeof window !== "undefined"` block (`:42`), so server tests do not pay it. Any equivalent drain must stay DOM-only.
- **`client/src/test/focusScopeTeardown.test.tsx`** (new): pin the fix with a red-first test that fails without the drain and passes with it, and keep the failure mode documented.
- **`docs/plans/FIX-unit-focusscope-teardown-timer.md`**: Status entry with the reproduction and proof.

## Never

- Do not weaken, skip or delete a test, or only widen a timeout without naming the race (D-1169).
- No product code, copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Acceptance

- The ordering is reproduced deterministically or the row closes with no change and that evidence.
- With the fix, the focused test fails before the change and passes after; the changed test file and `client/src/pages/explore/jobAsk.test.tsx` pass repeatedly under the full suite (`pnpm vitest run` or the unit shards as available); `pnpm check` passes; required CI green on the exact head (D-082).
- No assertion, timeout weakening, skip or test removal; no product code, copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Re-sync (D-1289, 26 Dec 2026)

Read D-1276 through D-1289 against this packet (stamp D-1275):

- **D-1287** registers this row and matches the packet (issue #5615, the Radix FocusScope zero-delay unmount timer after jsdom teardown, the DOM-only `vitest.setup.ts` drain candidate, reproduce-first or close with no change per D-1169). No change to scope, owns or acceptance.
- **D-1276** (MOBILE-tab-bar-cls), **D-1277** (OFFER-claim-button-shell unblock), **D-1278** (CI-journeys-server-gate), **D-1279** (COMPANY-phenom-jobs-empty), **D-1280** (EXPLORE-snapshot-copy), **D-1281** (REFER-request-verify-return), **D-1282** (REFER-claimed-review-zero-files), **D-1283** (JOBS-workday-count-unobservable), **D-1284** (AGENT-ACT-referral-share-card), **D-1285** (GROWTH-perf-budget unblock), **D-1286** (REFER-otp-landing-repeat unblock) and **D-1288** (EDGE-app-shell-status) are unrelated rows/rulings; none changes this packet's scope, owns, acceptance or test hook.
- **D-1289** (PROCESS-decision-id-assign-at-land) is a process rule for `D-PENDING` decision files at land time; this row adds no decision file, so the rule is unaffected.

`syncedTo` advances to D-1289; no code, scope, owns or acceptance change.

## Status

- FIX-unit-focusscope-teardown-timer: registered by CEO review (D-515 stand-in, uncovered bug issues focus) on 25 Dec 2026 from issue #5615; `todo`.
- FIX-unit-focusscope-teardown-timer: re-sync to D-1289 (D-202) — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-26 — docs only: D-1276–D-1289 read; D-1287 is the registration decision and matches the packet, the rest are unrelated rows/rulings or the D-1289 decision-id process rule; `syncedTo` advances to D-1289; no code, scope, owns or acceptance change.
- FIX-unit-focusscope-teardown-timer: in progress — DeepSeek V4.1 Flash · 1e95 — 2026-12-26 — branch agent/queue/fix-unit-focusscope-teardown-timer.
- FIX-unit-focusscope-teardown-timer: evidence (DeepSeek V4.1 Flash · 1e95, 2026-12-26): **ordering reproduced deterministically.** `client/src/test/focusScopeTeardown.test.tsx` mounts the real `@radix-ui/react-dialog` (FocusScope 1.1.7), unmounts it so its zero-delay unmount timer is still pending, swaps the global `CustomEvent` to a non-jsdom class (what Vitest leaves after jsdom teardown) and `vi.runAllTimers()` throws the exact #5615 `TypeError: Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.` from `@radix-ui/react-focus-scope/dist/index.mjs:92`. **Red-first pin:** the file's `afterEach` cleanup unmounts the dialog and arms the same zero-delay slot; its `aroundAll` hook asserts after every `afterAll` hook (the setup drain is last) and before Vitest tears the jsdom environment down that the timer fired. Without the drain it failed deterministically (`AssertionError: expected false to be true`, Failed Suites 1, 2 tests passed); with the drain it is 2/2 green. **Fix:** `vitest.setup.ts` adds a DOM-only `afterAll` inside the existing `typeof window !== "undefined"` block that awaits one real timer tick (timer captured at setup load so a test cannot fake or stub it), so pending zero-delay unmount timers run while jsdom is still alive; server tests do not pay it. No assertion, timeout, skip or test was weakened or removed; no product code, copy, price, money, login, identity, privacy, legal text, schema, migration, switch, environment key or dependency change. UNVERIFIED locally: repeated full-suite runs and `client/src/pages/explore/jobAsk.test.tsx` (locally timing out under load average ~150 on the same clean main checkout); required exact-head CI is the proof.
- FIX-unit-focusscope-teardown-timer: focused proof (DeepSeek V4.1 Flash · 1e95, 2026-12-26): `vitest run client/src/test/focusScopeTeardown.test.tsx client/src/pages/explore/jobAsk.test.tsx --maxWorkers=1` → 2 files passed, 13/13 tests (`jobAsk.test.tsx` 11/11, new file 2/2), 37.0s, exit 0; the same test file without the setup drain failed deterministically (Failed Suites 1, 2 tests passed, `AssertionError: expected false to be true`). Required exact-head CI is the landing proof; no assertion, timeout, skip or test was weakened.
