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

- INSTALL-success-before-mount: in progress — Claude Code · db76 — 2026-12-24 — branch agent/queue/install-success-before-mount
- INSTALL-success-before-mount: landed, watching main — Claude Code · db76 — 2026-12-24 — [#5178](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5178) merged as `02acc1888`. Red first: 2 unit cases failed before the `InstallPrompt` change; after it, 49/49 install tests pass, the unchanged e2e passes 9/9 with the `InstallPrompt-*.js` chunk delayed 8 s, and the install file passes 10/10. The row stays open on the resync lock `agent/architect/install-success-before-mount` until 10 main CI runs, every e2e shard executed, show no failure on `mobile-install-release.e2e.ts:208`.

  Main CI runs since `02acc1888` (10 needed):
  1. [51492224515](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51492224515) `02acc1888`: success.
