---
id: D-PENDING
date: 2026-12-25
status: active
affects: FIX-unit-focusscope-teardown-timer
---
**Register `FIX-unit-focusscope-teardown-timer`: a Radix FocusScope unmount timer can fire after Vitest has torn down the file's jsdom environment and fail the whole unit job with an unhandled `CustomEvent` error — the one open bug issue with neither a fix on main nor a queue row (issue #5615; D-1169, D-153, D-434, D-200, D-085; changeable; rated 6/10).**

CEO review under D-085 and D-515 (stand-in, uncovered bug issues focus), D-1169, D-153, D-437, D-434 and D-200. Register [FIX-unit-focusscope-teardown-timer](../plans/FIX-unit-focusscope-teardown-timer.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 25 Dec 2026 (main `8486be200`)

The open bug issues were checked against the board (1,570 rows in `docs/plans/assignments.json`) and the open pull requests. Every open bug issue except #5615 has a merged fix on `origin/main`, an open queue row or an open pull request: #5628 is fixed by PR #5629 (merge `3544ab7dc`, commit `80b4a26ff`); #5667 has open PR #5668 (`agent/instinct/catalog-fixture-0191`) and the fix-main lane on `agent/queue/fix-main-10c57546`; #5478, #5476, #5415, #5368, #5358, #5357, #5355, #5290, #5265, #5249, #5226, #5219, #5214, #5212, #5169, #5167, #4974, #4968, #4939, #4818, #4737, #2935, #2914 and #2239 carry merged fixes or open rows. Issue #5615 has no fix commit on main, no row and no open pull request.

Issue #5615 records main CI run `51755905356` on `1e8581c9f` (job `159999485448`, 25 Dec 08:51 UTC): every test passed, and Vitest failed the run on one unhandled error:

```
TypeError: Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.
 ❯ HTMLDivElement.dispatchEvent  jsdom/lib/generated/idl/EventTarget.js:236
 ❯ Timeout._onTimeout  @radix-ui/react-focus-scope@1.1.7/.../index.mjs
This error originated in "client/src/pages/explore/jobAsk.test.tsx"
```

- `client/src/pages/explore/jobAsk.test.tsx:1` runs in jsdom (`// @vitest-environment jsdom`) and unmounts in `afterEach` (`:150`, `cleanup()`).
- `@radix-ui/react-focus-scope@1.1.7` (`dist/index.mjs:89-99`, resolved through `@radix-ui/react-dialog@1.1.15`) schedules `setTimeout(() => { const unmountEvent = new CustomEvent(AUTOFOCUS_ON_UNMOUNT, ...); ... container.dispatchEvent(unmountEvent); ... }, 0)` when its scope unmounts, reading `CustomEvent` from the global scope at firing time.
- If that zero-delay timer fires after Vitest has torn down the file's jsdom environment and restored Node's globals, `new CustomEvent(...)` is Node's class and jsdom's `dispatchEvent` rejects it with exactly that message.
- `vitest.setup.ts:42-48` already has the DOM-only `typeof window !== "undefined"` block that configures `@testing-library/react` for DOM tests; an awaited `afterAll` of one `setTimeout(0)` there is the candidate drain the issue names, so pending zero-delay unmount timers run while jsdom is still alive.
- The issue records the mechanism as likely, not reproduced (0 of 9 attempts), seen once in roughly 100 main runs since 24 Dec 06:16, and the candidate fix not applied because the cause was not shown.

## (2) Ruling

Register Tier 2 row `FIX-unit-focusscope-teardown-timer` (lane `fix-unit-focusscope-teardown-timer`, branch `agent/queue/fix-unit-focusscope-teardown-timer`, packet `docs/plans/FIX-unit-focusscope-teardown-timer.md`, `dependsOn` none) to reproduce the ordering deterministically and apply the smallest bounded fix that drains pending zero-delay unmount timers while the file's jsdom is still alive, without weakening or skipping any test. If a deterministic reproduction cannot be shown, the row closes with that evidence and makes no change rather than applying a guessed fix (D-1169).

## (3) Why 6/10, and the case against

An unhandled error fails the required unit check and, on a push to `main`, holds every landing until green (D-082, D-324). The row is a tiny, bounded change in a DOM-only test hook: one macrotask per jsdom test file, no assertion touched and no product code. **Strongest counterargument:** the failure was seen once and the mechanism is inferred rather than reproduced; a process-wide drain applied on a guess could hide a different late-timer defect or slow teardown across the 520 jsdom test files. That is why the row requires reproducing the ordering first and closing without a change if it cannot, and why this is 6 rather than higher — not lower because every red main costs every lane a landing cycle.

No code, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change is made by this decision.
