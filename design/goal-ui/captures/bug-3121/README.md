# BUG-3121 — signed-in `/developer-console` account menu

Dec 18 2026, `ZCode · 7a9f`, branch `agent/bug/3121-live-qa-seeker-developer-console-account-menu-button-account-menu-is-not-visible`.

## Root cause

`GoalDeveloperConsole` renders its own header outside `GoalShell`/`GoalAppShell` and showed only an email link on the right; it never mounted `AccountMenu`, so `button Account menu` was absent at 1280 and 390.

## Fix

`client/src/pages/goal/developers/GoalDeveloperConsole.tsx` now imports and mounts the shared `AccountMenu` in the signed-in header beside the existing email settings link (the email link stays visible on desktop and is hidden on phones so the header fits 390). The header uses a `min-w-0` group; the account menu's check, notifications and Sign out are the same shared menu every other goal surface uses.

## Reproduction (before, twice) and after (twice)

Local real server (`scripts/e2e-server.mjs`, Node 22, local MySQL, seeded demo seeker session) at `http://localhost:3105/developer-console`:

- Before (`66d439ce3`, original header): run 1 and run 2, 1280 and 390 — `accountMenuButtonCount: 0`, `accountMenuVisible: false`, overflow 0, no page errors. See `before-1280.png`, `before-390.png`.
- After: run 1 and run 2, 1280 and 390 — `accountMenuVisible: true`, `signOutVisible: true` after clicking the button, overflow 0, no page errors. At 1280 the email settings link is visible; at 390 it is hidden and the account menu shows the identity, Settings and Sign out. See `after-1280.png`, `after-390.png`, `account-menu-open-1280.png`, `account-menu-open-390.png`.

## Regression

`client/src/pages/goal/developers/developersGoal.test.tsx`: signed-out console has no Account menu button; signed-in console exposes the Account menu button and retains the email settings link. 21/21 tests pass; related goal-boundary, coverage, page identity, live-QA contract and account-menu suites (159 tests) pass; `pnpm check` and `node scripts/design-token-audit.mjs` pass.

Issue #3121 stays open until a later live QA run proves the merged fix (no closing keyword in the PR).
