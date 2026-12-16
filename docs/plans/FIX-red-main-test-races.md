# FIX-red-main-test-races (red main 9c232cd7)

Queue registration for the picker's red-main lock branch `agent/queue/fix-main-9c232cd7` (PR #2612), following the `FIX-pull-refresh-unmount` precedent: the D-166 queue gate refuses a branch no row names, so this docs-only row exists so the fix can land.

## What failed

Two load-dependent unit-test races, both passing in isolation and on local repeat runs:

1. `client/src/pages/goal/sign-in/postSignInCompletion.test.tsx` (shard 1): the test's `PasskeyStep` mock renders `<h1>Save a passkey</h1>` first and calls `markSignInPromptShown` in a passive `useEffect`. The real `PasskeyStep` (`client/src/components/goal/PasskeyStep.tsx`) claims the visit's prompt slot synchronously before its heading can render. Under CI load, `findByRole` + click can run before the passive effect flushes, so `GoalPostSignInCompletion.finish()` sees no prompt for the visit and passes `passwordOfferAllowed: true` where the test expects `false`.
2. `client/src/pages/goal/messages/messagesSignInButton.test.tsx` (shard 2): the suite renders the real `AuthProvider` signed out and asserts zero fetches. D-510's `DeviceAutoPrompt` mounts inside `AuthProvider` and, 200 ms after a signed-out page load, asks the public `/api/auth/device-auto-prompt/availability` endpoint (the server owns the switch). Under CI load the test outlives the 200 ms timer and records that unrelated call in `calls`.

## Owning fix (PR #2612, test-only)

- `postSignInCompletion.test.tsx`: the `PasskeyStep` mock claims the prompt slot in a `useLayoutEffect` (flushed with the commit, before the heading is observable), matching the real component's ordering.
- `messagesSignInButton.test.tsx`: mock `DeviceAutoPrompt` to a null render so the global D-510 coordinator cannot race the DM no-fetch assertion; the coordinator keeps its own suites.

No product code changes. `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx` remain untouched and green.
