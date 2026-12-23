# QA-verify-fixed-ai-tester-bugs: verify and close the open bug/ai-tester issues already fixed in code

| Field | Value |
|---|---|
| Task / tier | `QA-verify-fixed-ai-tester-bugs` / Tier 2 |
| Lane / branch | `qa-verify-fixed-ai-tester-bugs` / `agent/queue/qa-verify-fixed-ai-tester-bugs` |
| Depends on | none |
| Tracked issues | #3148, #3150, #3152, #3164 |
| Checked | main `ad00f0649`, D-953 |

## Why

The D-633 CEO review verified the open `bug`/`automated` issues already fixed in code, but four open `bug`/`ai-tester` issues are also already fixed in code and tests, have no comments and no queue row, and were left out of that row. They make the open bug list unable to distinguish a fixed-but-unclosed issue from a live regression.

Evidence inspected on main `ad00f0649`, 19 Dec 2026:

- **#3148** (device-auto-prompt races One Tap against the cookie notice and passkey setup): fixed in `client/src/components/auth/DeviceAutoPrompt.tsx` (#3148 comments at lines 177, 193, 346: waits for a sign-in email field that renders just after the prompt starts, leaves a sign-in form that runs its own passkey autofill alone, never starts Google); tests in `client/src/components/auth/deviceAutoPrompt.test.tsx:196,210`.
- **#3150** (auto-land never merges a green PR whose first mergeability read is `unknown`): fixed in `scripts/autoLand.mjs:173` (`BUG-3150`: re-reads mergeability after the first `unknown` and only treats a current clean, non-draft PR as mergeable); tests in `scripts/autoLand.test.ts:182-184` (`mergeability re-read (BUG-3150)`).
- **#3152** (flaky unit test on main: push quiet-hours fields overwrite an early edit): fixed in `client/src/components/push/WebPushControls.tsx:108-119` (saved quiet hours reach the fields in the same render that shows the enabled controls; the passive overwriting effect is gone); regression test `client/src/components/push/webPushControls.test.tsx:202` ("shows the device's saved quiet hours in the same render that shows its controls, so an early edit is never overwritten").
- **#3164** (picker hands out LAND/auto-land on an open PR that changes no files): fixed in `scripts/nextTaskCore.mjs:1239,1465,1628,1764,2005,2029` (`PICKER-empty-landing`, issue #3164: an empty PR is never landed, made green or auto-landed; its holder keeps building/hands off); tests in `scripts/nextTaskEmptyPull.test.ts:49`.

All four issues are OPEN with labels `bug,ai-tester`, zero comments, and no open PR or assignment row mentions them. The D-633 row `QA-verify-fixed-bug-issues` names its 14 tracked issues and does not include these four.

## What to do (`owns`)

- **`docs/qa/fixed-ai-tester-bugs-verification.md`** (new): for each of the four issues record the exact check (command/test and live URL/behavior where applicable, response or measurement, current main commit, live release SHA, date), the fixing code/test path/commit, and the outcome: verified fixed → close the issue with an evidence comment; still reproduces → leave it open and report the exact failing check so a fix row can be registered (do not close an issue that still fails).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No code, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. No issue is closed on code reading alone.

## Acceptance

- Every one of the four issues has a current-main and live check recorded in `docs/qa/fixed-ai-tester-bugs-verification.md` with its release SHA and date; each verified-fixed issue is closed with a comment linking the evidence; any issue that still reproduces stays open with the exact failing check and a reported block so a fix row can be registered.
- No test, code or config file changes; docs-only, focused script tests and required CI green on the exact head.

## Sources

Issues #3148, #3150, #3152, #3164 (open, labels `bug,ai-tester`, 19 Dec 2026); `client/src/components/auth/DeviceAutoPrompt.tsx`; `scripts/autoLand.mjs`; `client/src/components/push/WebPushControls.tsx`; `scripts/nextTaskCore.mjs`; `docs/DECISIONS.md` D-409, D-591, D-633, D-953.

## Status

- QA-verify-fixed-ai-tester-bugs: done — bec7442d9 — new-provider-19/deepseekv4.1-flash-1214 · 2d69 — 2026-12-21 — branch agent/queue/qa-verify-fixed-ai-tester-bugs. Verified all four issues on current main `6387222b9` and live release `528555206` (API and web), recorded every check in `docs/qa/fixed-ai-tester-bugs-verification.md`, and added a current-release re-verification comment to each issue; all four were already closed on 2026-12-19 by the D-703 verification, none still reproduces, docs-only.
