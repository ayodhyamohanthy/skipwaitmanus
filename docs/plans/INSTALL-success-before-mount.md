# INSTALL-success-before-mount: an early referral success still offers the install sheet

| Field | Value |
|---|---|
| Task / status location | `INSTALL-success-before-mount`; this packet |
| Risk / lane | Tier 2: client behaviour behind the released `MOBILE_INSTALL_PROMPT`; `install-success-before-mount` |
| Branch | `agent/queue/install-success-before-mount` |
| Dependencies | None |
| Authority | D-1179 (registration), D-1169 (race B named as a product cause), D-437, D-370 required CI |
| Issue | [#5167](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5167) |

## 1. The person and the moment

A referrer on a phone accepts a referral request, the first moment SkipWait has earned a place on their home screen. They want to get back to their referrals easily. They don't want to be nagged, and they expect an offer at most once.

Today, on a slow phone, the accept can land before the install code has loaded. When that happens the offer never comes, and nothing tells them it was skipped.

## 2. Cause (proven, #5167)

- `client/src/lib/appBadge.ts` `notifyInstallSuccess()` dispatches `skipwait:install-success` once and records nothing.
- `client/src/components/install/InstallPrompt.tsx` adds its listener in an effect.
- `client/src/main.tsx:179` `DeferredChrome` mounts `InstallPrompt` after `requestIdleCallback` (2.5 s timeout) and a lazy chunk.

So a success that fires before that point is lost. Callers:
- `MyCompanyInbox.tsx`;
- `threadApi.ts`;
- `GoalEmailReviewAction.tsx`;
- `useAskComposer.tsx`.

**Proof.** With only `/assets/InstallPrompt-*.js` delayed 8 s, the accept answered at 2780 ms, the chunk arrived at 8253 ms, and `mobile-install-release.e2e.ts:111` failed exactly as in CI. Unchanged, the same test passes.

## 3. The fix (owned files only)

1. `appBadge.ts` records the success in module state that the page keeps across route changes, and adds a reader, for example `installSucceededThisPage()`. `notifyInstallSuccess()` sets that state before it dispatches the event.
2. `InstallPrompt.tsx` starts with `succeeded` taken from that reader. Once its listeners are attached, it calls `offer()` a single time. Every existing guard stays as it is:
   - once per device (`INSTALL_OFFERED_KEY`);
   - phone width only;
   - online only;
   - no other dialog open (the MutationObserver retries);
   - an installed app is never offered;
   - a bar closed in the last 30 days still keeps the sheet away (D-488).
3. `DeferredChrome` is unchanged: the install code stays off the first paint.
4. Unit tests in `appBadge.test.ts` and `installPrompt.test.tsx` cover:
   - a success before mount still offers the sheet once;
   - no success means no sheet;
   - a success with the offer already remembered means no sheet;
   - the existing after-mount event path still works.

   Each new case is red before the fix.

Do not change any e2e test to wait for the chunk, add retries, or lengthen a timeout.

## 4. Acceptance

- The new unit cases are red on main and green with the fix, and `pnpm check` passes.
- `e2e/mobile-install-release.e2e.ts` `-g "referrer: accepting"` passes unchanged with `InstallPrompt-*.js` delayed 8 s. Today it fails there.
- Required CI is green on the exact pull request head.
- After landing, 10 main CI runs pass with no failure on `mobile-install-release.e2e.ts:208`. Record the run IDs here. #5167 closes with that evidence; reference it with "Refs #5167", never "fixes".

## Status

- INSTALL-success-before-mount: built — Claude Code · db76 — 2026-12-24 — branch agent/queue/install-success-before-mount
- INSTALL-success-before-mount: landed, watching main — Claude Code · db76 — 2026-12-24 — [#5178](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5178) merged as `02acc1888`. Red first: 2 unit cases failed before the `InstallPrompt` change; after it, 49/49 install tests pass, the unchanged e2e passes 9/9 with the `InstallPrompt-*.js` chunk delayed 8 s, and the install file passes 10/10. The row stays open on the resync lock `agent/architect/install-success-before-mount` until 10 main CI runs, every e2e shard executed, show no failure on `mobile-install-release.e2e.ts:208`.

  Main CI runs since `02acc1888` (10 needed):
  1. [51492224515](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51492224515) `02acc1888`: success.
  2. [51492812160](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51492812160) `69275bc2b`: success.
  3. [51494793311](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51494793311) `96a9dfd8c`: success.
  4. [51494975902](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51494975902) `c02db1a81`: success.
  5. [51495112914](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51495112914) `bf37aaa99`: success.
  6. [51495829454](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51495829454) `0aaf60b55`: success.
  7. [51497192502](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51497192502) `0126ada44`: e2e 4/4 green; unit shard red on the `ciMarkerSkip` shape test (fixed by #5195).
  8. [51497800655](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51497800655) `4724b3754`: same.
  9. [51498801562](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51498801562) `afdbe253c`: same.
  10. [51499431324](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51499431324) `0a9940f9d`: same, plus one e2e failure on race C (`mobile-app-shell-release.e2e.ts:224`, #5169); `:208` passed.

  Not counted: [51497015792](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51497015792) `3ba98a6c7` (cancelled). Later runs 51500924880, 51502056504, 51502063579, 51502069353 and [51503099309](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51503099309) `95dd930aa` (green) also show no failure on `:208`.
- INSTALL-success-before-mount: done — `02acc1888` — Claude Code · db76 — 2026-12-24 — race B's test `mobile-install-release.e2e.ts:208` failed in none of the 10 main runs above with every e2e shard executed; #5167 closes with this evidence. The live web also serves `02acc1888`.
- INSTALL-success-before-mount: reopened — Claude Code · db76 — 2026-12-24 — race B came back after the ten clean runs. Main CI [51506563427](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51506563427) on `c2dfc19a6` failed `mobile-install-release.e2e.ts:208` at 360x780: the referrer reached `/conversation/<id>?from=inbox` with the request Accepted and no install dialog within 15 s, after `offerBrowserInstall` returned true. The 320 and 390 cases passed in the same shard. #5178 closed the before-mount path only. Ruled out from the code: the prompt mounts once at the root (`client/src/main.tsx` DeferredChrome), so navigation does not remount it, and each test opens a fresh context (`e2e/fixtures.ts` referrerPage), so the once-only offer memory does not leak between cases. Still open: `offer()` returns early when any `[role="dialog"]` is present or the deferred prompt is not yet in its ref, and it relies on a later DOM mutation or a `deferred` change to try again. #5167 is reopened with the failure context. Next work goes on the fresh carrier branch `agent/queue/install-success-before-mount-2` (D-373 (6)): reproduce first (red), then fix, then ten main runs.
- INSTALL-success-before-mount: landed, watching main — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — [PR #5240](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5240) merged as `095c52cf1`. Red first: the two new `installPrompt.test.tsx` cases failed before the fix; after it, 51 install tests pass, the unchanged e2e passes 3/3 with the `InstallPrompt-*.js` chunk delayed 8 s, and `pnpm check`, token audit, migration lint, deploy triggers and build pass. Main CI runs since `095c52cf1` (10 needed):
  1. [51528577247](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51528577247) `095c52cf1`: success.
  2. [51529428503](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51529428503) `e49fb8450`: success.
  3. [51529236347](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51529236347) `58b5cce7c`: success.
  4. [51529157124](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51529157124) `fefaa0579`: success.
  5. [51529026514](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51529026514) `8466d3b12`: success.
  6. [51530866922](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51530866922) `3c53fa6e6`: success.
  7. [51530259165](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51530259165) `19ba2c023`: success.
  8. [51531575125](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51531575125) `232b810f9`: success.
  9. [51531967721](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51531967721) `83ca7efad`: success.
  10. [51532651761](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51532651761) `bb4e74f01`: success.
- INSTALL-success-before-mount: done — `095c52cf1` — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — race B's test `mobile-install-release.e2e.ts:208` failed in none of the 10 main runs above with every e2e shard executed; #5167 closes with this evidence.
- INSTALL-success-before-mount: race B recurred, third path found — Claude Code · db76 — 2026-12-25 — `mobile-install-release.e2e.ts:208` (360x780, referrer) failed again on main after `481b228ec`: runs [51696093940](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51696093940) (`d507d0ca4`), [51742414305](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51742414305) (`437ce4eb8`) and [51756979844](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51756979844) (`54c38a855`). Each failing run spent 18.6-19.5 s (the 15 s sheet timeout plus about 3.6 s of journey); a passing run takes 5.2 s. The failure screenshot shows the accepted conversation with no dialog open, so neither blocker the second fix retries on was present. The cause: `installCapture.ts` closed the capture and set the held event to `null` whenever its last subscriber left, and the boot capture in `main.tsx` has no subscriber of its own. `/queue` and `/conversation/:id` each render their own `GoalAppShell`, so accepting remounts the phone More menu's install item (`useInstallMenuItem`). When that happens before `DeferredChrome` has mounted the lazy install UI (idle callback with a 2.5 s timeout, then a chunk), the count goes 1 -> 0 -> 1 and the browser's one `beforeinstallprompt` is thrown away; the offer then waits for an Android prompt that never comes. Real phones lose the sheet, the bar and the menu item the same way after an early navigation. Fix (Refs #5167): the boot capture is held for the page's life; only a capture the subscribers opened closes with them. Red first: `installCapture.test.ts` 2 failed -> 4 passed; the route-change case in `installPrompt.test.tsx` failed on the old code ("Unable to find ... Keep SkipWait one tap away") and passes now; install suites 56/56, neighbouring suites 105/105, `tsc` clean. Unverified until it holds on main: this mechanism matches the symptom and timing but was not reproduced inside the e2e harness itself; the proof is :208 staying green across the next main runs.
