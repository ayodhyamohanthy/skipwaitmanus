# REFER-otp-landing-repeat: a work-email sign-in lands on /inbox from every later /referrer visit in the same tab

| Field | Value |
|---|---|
| Task / tier | `REFER-otp-landing-repeat` / Tier 2 |
| Lane / branch | `refer-otp-landing-repeat` / `agent/queue/refer-otp-landing-repeat` |
| Packet | `docs/plans/REFER-otp-landing-repeat.md` |
| Checked | main `b003f08b6`, D-1062; checked through D-1144 |
| Depends on | none |

## Why

`GoalReferrer` (`client/src/pages/goal/referrer/GoalReferrer.tsx`) redirects a verified referrer
to `/inbox` (or `returnTo=/post-opportunity`) once after sign-in. The redirect effect runs on every
mount and treats the legacy session key `skipwait:employee-sign-in-email` as a permanent trigger:

```ts
const employeeSignInEmail = typeof window === "undefined" ? "" : window.sessionStorage.getItem("skipwait:employee-sign-in-email")?.trim().toLowerCase() || ""; // :353
...
useEffect(() => {
  if (!isSignedIn || !verified || !inboxReady || claimedRequest || hasClaimedRequestId || inboxError || view !== "overview") return;
  if (employeeSignInEmail || safeReturnTo || consumeReferrerOtpLanding()) go(safeReturnTo || "/inbox"); // :424-427
}, [...]);
```

`employeeSignInEmail` is a plain string read from sessionStorage on every render, not a one-shot.
The key is written by the goal work-email code sign-in (`GoalOtpSignIn.tsx:29-38`, also called by the
password and passkey success paths at `:88`/`:96-99`) and by the legacy enrollment form
(`components/WorkEmailSignIn.tsx:22-28`). Nothing in the signed-in flow removes it: the only removal
is `logoutPrivacy.ts:20,22` at sign-out. The enrollment effect (`GoalReferrer.tsx:391-407`) does not
remove it either; it only removes `skipwait:company-coverage-invite` (`:401`).

So a referrer who signs in with a work-email code on `/referrer`:

1. reloads onto `/referrer`, the enrollment effect posts `/api/company-referrals/verify-work-email`,
   and the effect at `:424-427` redirects to `/inbox` (the intended first landing);
2. later, in the same tab, opening `/referrer` again (the "Overview" link in `GoalWorkspaceNav` on
   `/referrer` and `/referrer/impact`, a bookmark, or browser back) runs the same effect with the
   key still present and redirects to `/inbox` again — the Overview workspace (`GoalOverview`,
   "Preview incoming referral requests") cannot be reached until sign-out clears sessionStorage.

Every later visit also re-posts `/api/company-referrals/verify-work-email` (`:397`). Code, password
and passkey sign-in all write the key, so all three paths repeat.

The existing test `client/src/pages/referrer.otp.test.tsx:173-189` (and the coverage-invite test at
`:192-210`) pins only the first landing (`sessionStorage.setItem("skipwait:employee-sign-in-email",
...)`, render `/referrer`, expect `/inbox`); no test renders `/referrer` a second time after the
landing. `consumeReferrerOtpLanding()` is a one-shot for the dialog path only; the `employeeSignInEmail`
branch bypasses it and is never consumed.

D-913 flagged the sibling `skipwait:referrer-otp-landing` marker left set (fixed by
`REFER-password-signin-landing`); this is the same user-visible symptom from the other session key
and is untouched by that fix.

No open row or pull request covers it (board and open PRs checked 22 Dec 2026):
`REFER-password-signin-landing` (D-913) is the password path's marker and navigation;
`REFER-coverage-invite-goal-otp` (D-990) introduced the key storage; `REFER-door-referrer-pages`
(D-973) and `REFER-door-remaining-entries` (D-1017) are the `/refer` door; none names this repeat.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: make the post-sign-in landing one-shot.
  The first landing after a work-email sign-in still goes to `safeReturnTo || "/inbox"`; after that
  landing, a later `/referrer` visit in the same tab stays on the overview (`view === "overview"`)
  and does not redirect or re-post `/api/company-referrals/verify-work-email`. Keep `safeReturnTo`
  and the dialog path's `consumeReferrerOtpLanding()` behaviour unchanged, keep the enrollment effect
  and invite redemption working on the first load, and keep the one-time work-email push offer's
  read of `skipwait:employee-sign-in-email` working on the first signed-in load
  (`client/src/components/push/WebPushControls.tsx:358-369` and `webPushControls.test.tsx:290-299`).
  For example, consume a one-shot landing trigger (the existing dialog marker, or a dedicated
  one-shot key written by the sign-in paths) instead of treating `employeeSignInEmail` itself as a
  permanent trigger, or clear the landing effect's trigger after it fires while preserving the push
  offer's first-load read; whichever mechanism is chosen must satisfy the tests below.
- **`client/src/pages/referrer.otp.test.tsx`** (red first) and/or a focused sibling:
  - with the key set and a verified signed-in session, the first render lands on `/inbox` (existing);
  - after that landing, a later render of `/referrer` in the same tab stays on `/referrer`, shows the
    overview ("Preview incoming referral requests"), and does not navigate to `/inbox` or re-post
    `verify-work-email`;
  - a fresh code sign-in still lands once, and the coverage-invite redemption still posts
    `verify-work-email` once with the invite code (existing tests);
  - the work-email push offer still appears once after sign-in (`webPushControls.test.tsx`).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1362-REFER-otp-landing-repeat.json`** and **`docs/plans/assignments.json`**:
  the row (added with `node scripts/taskRows.mjs --write`).

Keep every other sign-in surface, copy, label, header, API and server contract unchanged. No server,
API shape, schema, migration, route, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer, desktop and phone:** a work-email code, password or passkey sign-in on `/referrer`
  lands once on the inbox (or `returnTo`), and every later `/referrer` visit stays on the overview.
  No repeated redirect and no repeated enrollment POST.
- **Truth (D-153):** the "Overview" link opens the overview on every later visit.
- **Keyboard and screen reader:** no control, label, focus or ARIA change.
- **No new cost or risk:** a client-side sessionStorage/effect change only; no fetch, no server
  change, no data or privacy change.

## Acceptance

- Red-first `client/src/pages/referrer.otp.test.tsx` (fails before the change, passes after);
  affected sign-in, referral-desk and push-offer suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After deploy, a referrer who signs in with a work-email code on `/referrer` lands on `/inbox`
  once; opening `/referrer` again in the same tab (Overview link, bookmark, back) at 1280 and 390
  stays on the overview.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 22 Dec 2026 (main `1f5b29b9c`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:353,391-407,424-427`;
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:24-39,88,96-99`;
  `client/src/components/WorkEmailSignIn.tsx:22-28`;
  `client/src/lib/logoutPrivacy.ts:20,22`;
  `client/src/components/referrer/ReferrerSignInDialog.tsx:1-29`;
  `client/src/pages/referrer.otp.test.tsx:173-210`;
  `client/src/components/push/WebPushControls.tsx:358-369`, `webPushControls.test.tsx:290-299`.
- D-913, D-990, D-064, D-153, D-437, D-434, D-200, D-085.

## Status

- 2026-12-22 — Initial fix and regression tests: `0cf11bca3`, new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · e3c8. The integration below supersedes the separate email marker.
- 2026-12-23 — REFER-otp-landing-repeat takeover: GPT-6.3 Astra (Xingchi 5) · cd24, PR #4526, integrating `50b75fdb6` and the earlier ab2b patch. The `/refer` door stays in place. Only after successful enrollment and inbox loading does `/referrer` consume the legacy landing marker and replace the email in the existing key with a non-email signal for the deferred push offer. Failed enrollment keeps both handoffs and the invite for retry. A fresh `/sign-in` with the same email lands once again.
- Local proof: `referrer.otp.test.tsx` was red on main (4 failed, 23 passed) and green after the fix (27/27). The focused sign-in, door, workspace, logout and push-offer run passed 341/341 tests in 21 files including OTP. Exact-head CI, deployment and same-tab live checks at 1280 and 390 remain pending.
- REFER-otp-landing-repeat: GPT-6.3 Astra (Xingchi 2) · 66f8, 2026-12-23, [PR #4526](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4526) — takeover integrating `b003f08b6` for queue drift and catalog fixture failures. Stays `todo` (D-1129): exact-head CI and post-deploy same-tab work-email live acceptance at 1280/390 remain pending.
- REFER-otp-landing-repeat: blocked — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-24 — branch `agent/queue/refer-otp-landing-repeat-live-20261224` — the picker handed this row out as BUILD ahead of its dependency, but nothing is left to build: PR #4526 (`a7e2ae0a4`) is merged and live in web/API `21c4f7e71`, `client/src/pages/referrer.otp.test.tsx` passes 28/28 on main, and the only remaining leg is the live same-tab work-email-code check at 1280 and 390, which needs a real work-email code and waits on `QA-test-inbox-signin` (todo, D-1198). No code change made; the row stays `todo` with `dependsOn: ["QA-test-inbox-signin"]`.
- REFER-otp-landing-repeat: todo — verification re-sync (D-986), fresh carrier and dependency — Claude Code · db76 — 2026-12-24. Passed: PR #4526 merged as `a7e2ae0a4`, and the live web and API at `21c4f7e71` contain it. `client/src/pages/referrer.otp.test.tsx` passes 28/28 on main. The marker key is still written only by the code sign-in forms (`GoalOtpSignIn.tsx`, `GoalReferrerCodeForm.tsx`, `WorkEmailSignIn.tsx`), read by `GoalReferrer.tsx` and `WebPushControls.tsx`, and cleared on logout (`logoutPrivacy.ts`). Still open: the live same-tab check. A referrer signs in with a work-email code on `/referrer`, lands on `/inbox` once, and reopening `/referrer` stays on the overview, at 1280 and 390. That needs a real work-email code, which no session here holds. The first non-founder route is the Testmail referrer inbox from QA-test-inbox-signin (todo, D-1198). The row now depends on it, so the picker hands out the live check after it lands, and its `branch` moves to the fresh carrier `agent/queue/refer-otp-landing-repeat-live-20261224`. A verification that leaves the row open would otherwise be re-issued by D-986 indefinitely (#5357). Nothing is left to build.
- REFER-otp-landing-repeat: todo — takeover — deepseek-v4.1-flash · 0d9f — 2026-12-24 — branch `agent/queue/refer-otp-landing-repeat-live-20261224` — nothing left to build (D-399 build-ahead): PR #4526 (`a7e2ae0a4`) is in main and live web/API `d77799d80`, `client/src/pages/referrer.otp.test.tsx` 28/28 passes on main, and the only remaining leg is the live same-tab work-email-code check at 1280/390, which needs a real work-email code and waits on `QA-test-inbox-signin` (todo, D-1198). Row stays `todo` with `dependsOn: ["QA-test-inbox-signin"]`; no code change.
- REFER-otp-landing-repeat: todo — takeover — DeepSeek V4.1 Flash 1214 Free · ce14 — 2026-12-25 — branch `agent/queue/refer-otp-landing-repeat-live-20261224` — nothing left to build: PR #4526 (`a7e2ae0a4`) is in origin/main `17cfe5a21`, `client/src/pages/referrer.otp.test.tsx` passes 28/28 on files unchanged since `3646e6884`, and the only remaining leg is the live same-tab work-email-code check at 1280/390, still waiting on `QA-test-inbox-signin` (todo; PR #5649 open). Row stays `todo` with `dependsOn: ["QA-test-inbox-signin"]`; no code change; draft PR #5405 unchanged.
