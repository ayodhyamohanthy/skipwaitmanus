---
id: D-PENDING
date: 2026-12-26
status: active
affects: REFER-otp-landing-repeat
---
**`REFER-otp-landing-repeat` unblock: nothing is left to build — PR #4526 is merged and live and the focused suite is 28/28; the last acceptance leg is the live same-tab work-email-code check at 1280/390, which waits on the Testmail referrer inbox (`QA-test-inbox-signin`) — block cleared, row stays `todo`, held with `needsAccess: "testmail-inbox"` (changeable; rated 7/10).**

Unblock ruling under D-200 and D-378. The picker handed this session `UNBLOCK REFER-otp-landing-repeat` on lock `agent/architect/refer-otp-landing-repeat-live-20261224` (26 Dec 2026); this session neither raised the block nor holds the task.

## (1) Evidence, 26 Dec 2026

- **The block.** `DeepSeek V4.1 Flash 1214 · e3ce` reported `REFER-otp-landing-repeat` blocked (report `1c72b803e`, 24 Dec): the picker handed a build ahead of the dependency and nothing is left to build; only the live same-tab check remains, which needs a real work-email code and waits on `QA-test-inbox-signin`. A newer report by `deepseek-v4.1-flash · 0d9f` (`7e4f1cd79`, 24 Dec) opened draft PR #5405 recording the same.
- **Nothing left to build.** PR #4526 merged as `a7e2ae0a4` (23 Dec) and is in main and in live API/web `e6b826bc5673c8d8b6bda9dbf4a4671610e9265c` (`/api/health`, 25 Dec 19:37 UTC). On main `client/src/pages/goal/referrer/GoalReferrer.tsx:42-56,340-341,385-426` keeps the work-email handoff one-shot: `pendingWorkEmailHandoff()` treats `skipwait:employee-sign-in-email` as a handoff only while it is neither empty nor `"landed"`; enrollment posts once and marks `"pending-landing"`; the landing effect fires only on a handoff, `safeReturnTo` or `consumeReferrerOtpLanding()`, marks `"landed"` and goes to `safeReturnTo || "/inbox"`; a later `/referrer` visit has no handoff and stays on the overview; `WebPushControls.tsx:365-367` still sees the truthy key on the first signed-in load. `client/src/pages/referrer.otp.test.tsx` passes 28/28 on this branch merged with main `9927338c3` (vitest run, 25 Dec 19:51 UTC).
- **The last acceptance leg needs a real work-email code.** The packet's acceptance: after deploy, a referrer who signs in with a work-email code on `/referrer` lands on `/inbox` once, and reopening `/referrer` in the same tab (Overview, bookmark, back) at 1280 and 390 stays on the overview. The code for the fixed sandbox referrer arrives only in the Testmail referrer inbox that `QA-test-inbox-signin` owns; no session holds `TESTMAIL_API_KEY` or `TESTMAIL_NAMESPACE` (D-373 (3)).
- **The dependency is open and its inbox proof fails.** `QA-test-inbox-signin` is `todo` in the register (D-1194: its acceptance is the live inbox-signin proof on a stable release). Its `inbox-signin` dispatches fail `inbox_timeout`: run 51824779347 (25 Dec 17:51 UTC, API/web `e6b826bc5`, stable true; send 200, cooldown 429, no Testmail arrival in the 120 s poll, seeker code 1280; artifact `17863532967`), runs 51806784518 and 51807590445 (stable true, API/web `2737201df`), 51773962999, and the 24 Dec run 51606255168 (`d77799d80`, stable false: 5 of 8 cells passed, referrer link 390 failed `inbox_timeout`). Its verification re-sync PR #5649 moves the row to the fresh carrier `agent/queue/qa-test-inbox-signin-2-20261225` and keeps it `todo`.
- **Why the picker hands the row out although its dependency is open.** `QA-test-inbox-signin`'s merged runner-build branch (`agent/queue/qa-test-inbox-signin-2`, PR #5333) makes the picker's `done` true for the dependency while its register row is `todo`, so the picker hands `REFER-otp-landing-repeat` as a status-only takeover of PR #5405 (D-412) instead of holding it as waiting. PR #5649's branch change makes `done` false again and the picker then holds the row as waiting (`unmetOf`, D-134).

## (2) Ruling

- **Block cleared.** The block's statement stands: nothing is left to build; PR #4526 is in main and live and the focused suite is 28/28.
- **Row stays `todo`** on `agent/queue/refer-otp-landing-repeat-live-20261224`, `dependsOn: ["QA-test-inbox-signin"]` unchanged; draft PR #5405 is a status-only note (D-412) and is not to be landed.
- **Row gets `needsAccess: "testmail-inbox"` with `needsAccessReason`** naming what is missing and the release condition: the live same-tab check at 1280/390 needs a real work-email code from the fixed sandbox referrer's Testmail inbox, which only the `QA-test-inbox-signin` runner's repository secrets can read, and its `inbox-signin` dispatches fail `inbox_timeout` (51806784518, 51807590445, 51824779347). Clearing the field when a live `inbox-signin` run delivers a code hands the row out again with no other change (D-1028).
- **No build, no code, no owner call.** No runtime, server, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 7/10, and the case against

The code is done, proven and live; the remaining acceptance is a live check no session can run while the only route to a real code (the Testmail referrer inbox) fails `inbox_timeout`, and the picker's dependency view currently counts the dependency done because its build branch merged. The ruling records what is left, keeps the dependency edge, and uses the D-1028 field so the picker stops handing out a build with nothing to build. **Strongest counterargument:** a `needsAccess` hold could hide the row from the board's open work and delay its live check; but D-1028 keeps the row open and counted and the field is cleared with no other change once a code is readable, while the alternative is the same build-nothing loop every 24 hours. Rated 7 not 8 because the live proof cannot run until `QA-test-inbox-signin`'s `inbox_timeout` is fixed and its runner delivers a code.

## Unchanged

No scope, branch, status, `dependsOn`, runtime, switch, schema, price, money, login, identity, privacy or legal-text change beyond the row's `needsAccess` field and the packet Status line.
