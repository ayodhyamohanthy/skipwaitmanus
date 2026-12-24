# FIX-stepup-confirm-flake: myCompanyInbox.stepUp cannot find Confirm under full-suite load

| Field | Value |
|---|---|
| Task / tier | `FIX-stepup-confirm-flake` / Tier 2 |
| Lane / branch | `fix-stepup-confirm-flake` / `agent/queue/fix-stepup-confirm-flake` |
| Packet | `docs/plans/FIX-stepup-confirm-flake.md` |
| Depends on | none |
| Checked | main `828fa1c50`, D-1216 |

## Why

Main CI run 51577166117 on `4e1738dc1` (#5342, an e2e output-folder guard) failed in `unit tests (shard 1/1)` and `unit + component + route tests` (issue #5355):

```
FAIL client/src/pages/myCompanyInbox.stepUp.test.tsx > /queue in a personal-login session > opens the same queue after the code is confirmed
TestingLibraryElementError: Unable to find an accessible element with the role "button" and name "Confirm"
```

#5342 changes nothing this page renders. The same test passed in the full suite on the parent `e6cfb920f` (run 51577157180). On current main it passes 12 of 12 in isolation (`pnpm vitest run client/src/pages/myCompanyInbox.stepUp.test.tsx`). So it fails only under full-suite load.

Where it races: `client/src/pages/myCompanyInbox.stepUp.test.tsx:73-74` waits for the Code field with `findByLabelText("Code")`, then reads the button synchronously:

```ts
fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
```

`client/src/components/goal/GoalWorkEmailStepUp.tsx:142-146` renders the Code field and the Confirm button together. When the button is not there, the step-up was re-rendered between the two reads. The DOM dump in the failure shows the shell with no step-up form: the access re-check, the second `accessReplies` entry, can replace the panel before the click.

## What to build (`owns`)

- **`client/src/pages/myCompanyInbox.stepUp.test.tsx`**: make the test wait for the state it asserts (`await screen.findByRole("button", { name: "Confirm" })`, or one `waitFor` covering both the field and the button), keeping the test's intent.
- **`client/src/components/goal/GoalWorkEmailStepUp.tsx`** (and its caller if needed): check whether the component can really drop the form mid-entry when the access re-check answers; if a slow access re-check can replace a half-typed code, fix that product bug and cover it with a red-first test.
- **`docs/plans/FIX-stepup-confirm-flake.md`**: Status entry with the proof.

## Never

- Do not weaken or skip the test, or only widen a timeout without naming the race (D-1169).
- No copy, price, money, login method, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Acceptance

- The race is named and the fix addresses it (test state wait, and the product bug if the component really drops the form); red-first test or reproduction fails before and passes after.
- The focused test passes repeatedly (for example 10 consecutive runs) and the full `client/src/pages` suite passes; `pnpm check` passes; required CI green on the exact head (D-082).
- No copy, price, money, login, identity, privacy, legal-text, schema, migration, switch, environment key or dependency change.

## Status

- FIX-stepup-confirm-flake: registered by CEO review (D-515 stand-in, uncovered bug issues focus; D-1216) on 24 Dec 2026 from issue #5355; `todo`.
