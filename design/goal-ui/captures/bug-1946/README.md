# BUG-1946: notification badge and accessible name

Refs #1946. Session: Codex GPT-6 · c96c. Local synthetic proof, December 3, 2026.

## User moment and acceptance

A signed-in seeker or referrer uses the bell to find private updates. Voice control must recognize the visible badge, and a screen reader must retain the exact unread count. The icon, count cap, target geometry, navigation and request behavior stay intact. Zero, one, nine and capped counts must work on desktop and phone; keyboard activation must open Notifications. The existing English wording is retained. Loading and failed reads continue to use the existing zero-count presentation. This scoped proof does not establish every language, offline journey or live account acceptance.

## Reproduction and root cause

The inspected canonical Live QA artifact from run `46889453820` records the serious desktop `label-content-name-mismatch` on `/requests`, with API `7dda4172cb507a0a88f2511e06c8fadad22c9b77` and web `a6e060f44d1855bc7dd01c1c231d0675d403727b`. Its phone request-page scan passes. Those private account screenshots were reviewed locally and are not republished here.

Before the source edit, the actual `NotificationBell` rendered a visible `9+` badge with `aria-label="Notifications, 19 unread"`. The component fixture independently reproduced axe's serious mismatch twice at each of 1280×800 and 390×664; see [before-results.json](before-results.json). Four focused unit regressions failed on the original source. The root cause is the capped visible text missing from the accessible name.

The repaired label is `Notifications, 9+ (19 unread)`. Counts below ten keep their existing wording. The badge and its exact-count data attribute are unchanged.

## Executable proof

From the repository root:

```bash
pnpm vitest run client/src/components/shellParts.goal.test.tsx client/src/components/accountMenu.stepUp.test.tsx client/src/components/accountMenu.language.test.tsx client/src/test/goalPagesBoundary.test.ts --maxWorkers=1
node scripts/qa/bug-1946-notification-name.mjs /private/tmp/bug-1946-after
```

The component check starts its own loopback Vite fixture, mounts the real production component and styles, mocks auth and the notification read, and uses the existing Playwright/axe dependencies. No real credentials, notifications or server writes are used. On the original source, append `--expect-failure` to reproduce the baseline twice per viewport.

Observed results: 113 tests pass in four files. The [12 repaired scans](after-results.json) cover 0, 1, 9, 10, 19 and 99 unread at both widths, with no `label-content-name-mismatch` or `target-size` violation and no page error. Each repaired case also reaches the button by Tab and opens `/notifications` with Enter. The production build, token audit, migration lint and deployment-trigger check pass. Typecheck and full-suite/required-CI outcomes are recorded separately in the PR when complete.

Inspected synthetic captures: [before desktop](before-1280.png), [before phone](before-390.png), [after desktop](after-1280.png), [after phone](after-390.png). The unchanged pixels are expected for an accessible-name repair.

The issue remains open until a later matching canonical signed-in QA run proves the merged fix. Local component proof is not live-release acceptance.
