# Sign-in background passkey capability failure — Refs #1931

## User moment and acceptance

A signed-out seeker opens Sign in expecting a usable form. A browser that can
advertise conditional WebAuthn but has no discoverable-credential provider must
not announce that the visitor failed to sign in. Background capability failures
stay quiet; an explicit passkey action still gives an accessible, retryable error.
Email, password, social sign-in, work-email-only referrer sign-in, availability
checks and server verification keep their existing contracts.

The 10/10 precheck for this repair is: a clean first screen at desktop and phone
sizes, keyboard-accessible alternatives, no unsolicited screen-reader alert,
no verification after a rejected browser request, and an honest recoverable
message after an explicit action. Offline/network and verification failures
retain their existing error paths. No new copy, locale, authentication method,
server behavior, analytics, dependency, migration or switch is introduced.

## Read receipt and previous outcome

Session `Cline GPT-6 · 2e41` claimed `BUG-1931` at `ff9dbdcc9` after the initial
lock refusal and six retries separated by at least 25 seconds. The sixth retry
entered the picker and returned the assignment. Baseline main was
`0410338f233b6e1aa215d9370bc3a66b7bff0e94`; main `f344dd239` was then integrated.
Read `instructions.md`, `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`,
`docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, `docs/BUGFREE_GATE.md`,
`docs/KIT_V4_BUILD_PLAN.md` and `docs/plans/QA-automated-testers.md`.
D-433–D-438 were checked; D-153/D-406/D-408/D-437 govern the affected surface.
D-438 confirms the existing bug assignment, adding no change to its scope.
The prior artifact was issue #1931 with three observed loads, no screenshots
and no implementation/PR. No completed work was restarted.

## Reproduction before the source fix

Two fresh signed-out Chromium contexts reproduced the unsolicited alert on
canonical `/sign-in`, at 1280×800 and 390×664. No sign-in or email was submitted.
Both served web `8d2bd3bc49d6f4f9985146b43b04460a251eb54b` and had no page errors.
See `before-results.json`, `before-1280.png` and `before-390.png`.

The added unit regressions ran before the source change: 2 failed / 15 passed.
Only background `NotSupportedError` and `SecurityError` failed, with the exact
unsolicited alert. Explicit-action errors, cancellation and network errors passed.
The repair is confined to the autofill catch, including a DOMException wrapped
in the installed SimpleWebAuthn error's `cause`. After the fix, five focused
sign-in/login-rule suites passed all 90 tests, including 18 passkey-state tests.
The design-token audit, migration lint and deployment-filter audit also pass.
The final browser check passed at both widths, and the desktop/mobile initial
and explicit-error captures were inspected.

## Repeatable local browser check

Start the existing Vite app on a loopback port, then run:

```sh
node scripts/qa/bug-1931-passkey-autofill.mjs http://127.0.0.1:3194 design/goal-ui/captures/bug-1931
```

The script uses local mocked HTTP responses and the real mounted sign-in page.
It forces the browser credential call to reject with `NotSupportedError`, checks
that background autofill starts without an alert, fills a fictional email without
submitting, activates the saved-passkey button with Enter, and verifies a visible
retryable error without sending an assertion for verification. It also checks
horizontal overflow and uncaught page errors at both widths. See `results.json`,
`after-1280.png`, `after-390.png` and both `explicit-error-*.png` captures.

The frozen install was attempted, then this session stopped its stalled install
and linked existing installed dependencies after byte-checking package.json and
pnpm-lock.yaml against the existing workspace. No package version changed.

## Remaining release evidence

Local captures and mocked-browser checks do not establish a physical-device
passkey ceremony or production acceptance. Required CI, protected merge,
canonical exact web release and later matching live QA must pass before #1931
closes. The issue remains open. Full-suite and typecheck results are recorded
in the PR as observed; a running command is not a passing result.
