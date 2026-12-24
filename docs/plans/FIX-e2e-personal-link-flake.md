# FIX-e2e-personal-link-flake: the personal-link e2e sometimes starts no sign-in within 15 s

| Field | Value |
|---|---|
| Task / tier | `FIX-e2e-personal-link-flake` / Tier 2 |
| Lane / branch | `fix-e2e-personal-link-flake` / `agent/queue/fix-e2e-personal-link-flake` |
| Packet | `docs/plans/FIX-e2e-personal-link-flake.md` |
| Depends on | none |
| Checked | main `828fa1c50`, D-1215 |

## Why

Main CI run 51581655020 on `8f57a40b4` (#5353, docs-only) failed in e2e shard 4/4 (issue #5358):

```
✘ e2e/personal-link.e2e.ts:7:1 › a personal link survives sign-in (17.1s)
Expected: "/ask?fast=bb8b5ed8f09f46c7b06e07ddc239bb31"
Received: null
Timeout 15000ms exceeded while waiting on the predicate
> 30 |   await expect.poll(() => signIn.returnTo()).toBe(composer);
```

The next main run, 51582055500 on `5b8095b50`, passed the same test in 2.4 s. After `Sign in and send` is clicked on the signed-out composer (`e2e/personal-link.e2e.ts:27`), the dev-plane sign-in route (`routeSignInThroughDevPlane`, `e2e/fixtures.ts:93-102`) never saw a sign-in request for 15 s: the click either did not reach the button or did not start sign-in. If the composer sometimes swallows the first click on "Sign in and send", a real signed-out seeker arriving on a referrer's personal link loses their first press — the core path for a personal link.

The signed-out send path is `client/src/pages/explore/useAskComposer.tsx:877-904` (`send()`: `if (!isSignedIn) { saveAskPrefill(...); goToSeekerSignIn(...) }`), the button is rendered in `client/src/pages/Ask.tsx:223` (`GoalButton ... onClick={() => { hapticTick(); composer.send(); }}`), and `goToSeekerSignIn` (`client/src/pages/explore/signInHandoff.ts:10-12`) calls `window.location.assign(seekerSignInUrl(returnTo))`. `blocked` (`useAskComposer.tsx:758`) can disable the button when the job link is blocked.

## What to build (`owns`)

- **First, read the failure screenshots** from run 51581655020 (`test-failed-1.png`, `test-failed-2.png` in its artifacts) to see what the page showed at the click, and reproduce the failure (a stress run of the test or a delayed-read scenario) before changing anything.
- **Then fix the cause**: if the button was not ready or was covered (for example a late read or overlay), fix the composer so the first press on "Sign in and send" starts sign-in; if the test clicked before the state it needs, make the test wait for that state. Do not lengthen the 15 s wait alone (D-1169).
- **`e2e/personal-link.e2e.ts`** (and `e2e/fixtures.ts` if the helper needs it): the regression test or the state wait.
- **`docs/plans/FIX-e2e-personal-link-flake.md`**: Status entry with the proof.

## Never

- Do not widen the 15 s wait alone, skip or retry the test to hide the race, or change the personal-link round trip's behaviour.
- No copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Acceptance

- The cause is named from the run's screenshots and a reproduction; the fix addresses it (product or test state wait, per the evidence).
- Red-first test or reproduction fails before the change and passes after; the focused e2e test passes repeatedly (for example 10 consecutive runs) and `pnpm check` passes; required CI green on the exact head (D-082).
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Status

- FIX-e2e-personal-link-flake: registered by CEO review (D-515 stand-in, uncovered bug issues focus; D-1215) on 24 Dec 2026 from issue #5358; `todo`.
- FIX-e2e-personal-link-flake: done — 97bf2ea58 — Claude Code · db76, 24 Dec 2026. Took over from deepseek-v4.1-flash · 1fa9, which had been quiet since 17:23 UTC and pushed no code.
  - **Cause, from run 51581655020's artifacts.** The click reached the button, but the job link was gone.
    - `error-context.md` shows "Sign in and send" `[active]` and the alert "Add the official job link first.". The Job link box is empty while all three reasons hold their text.
    - The trace shows the link's one-shot `fill` took 360 ms (109994 → 110357 ms) on the frame the form first painted. The reasons filled in 13 ms each, then the click came at 110413.
    - So `send()` refused for the missing link, sign-in never started, and the poll waited 15 s on a `returnTo` that could not come.
    - This is the #5168 / D-1230 link loss (row ASK-link-typed-words, which owns the product fix), not a swallowed click.
  - **Reproduction.** A temporary probe ran the same journey and emptied the field before Send: the same alert, `returnTo=null` after 3 s, no navigation.
  - **Fix (test state wait).**
    - Since #5456 (40ff95213), `writeAsk` types the link key by key and checks it took.
    - This change adds the state Send needs right before the click: the typed link still in the field. A later loss now fails in about 2 s, naming the link (#5168, D-1230), instead of as a 15 s sign-in timeout.
    - No wait was lengthened; the round trip and its assertions are unchanged.
  - **Proof.**
    - `e2e/personal-link.e2e.ts` passed 10 of 10 consecutive runs with CI's `workers: 1`, 3.1–5.0 s each.
    - Under an artificial 4-worker stress on one referrer's link (120 copies), 4 failed differently: the post-sign-in send answered 400 with the generic driver-error text. Filed as #5463. CI runs one copy at a time.
