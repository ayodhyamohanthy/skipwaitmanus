# AUTH-email-link-return: the emailed sign-in link returns the seeker to their request, and their draft survives the new tab

| Field | Value |
|---|---|
| Task / tier | `AUTH-email-link-return` / Tier 2 |
| Lane / branch | `auth-email-link-return` / `agent/queue/auth-email-link-return` |
| Packet | `docs/plans/AUTH-email-link-return.md` |
| Checked | main `40b0c3351`, D-1101 (D-095, D-406) |
| Depends on | none |

## Why

The emailed one-click sign-in link is the default seeker sign-in (D-406), and it is the path a seeker reaches
when they have just written the most valuable thing on the site: their job link and their three reasons.
`Sign in and send` saves the draft and sends them to `/sign-in?returnTo=%2Fask`; the sign-in page's primary
action is `Email me a sign-in link`; the email carries one code and a one-click link, and the copy on both the
drawer and `/ask` says "We keep your link and reasons" (`AskDrawer.tsx:243`, `Ask.tsx:159`; D-095: a seeker
returns to the page that asked for sign-in, their half-written request included).

Live, 22 Dec 2026, 390x852, signed out (main `40b0c3351`):

1. `/explore?q=product+designer` -> `Ask for a referral` on the Cambly role -> the ask drawer; typed one
   reason (60/140) -> `Sign in and send` -> `/sign-in?returnTo=%2Fask`; chose `I want a referral`; the form's
   default method is `Email me a sign-in link`.
2. In that tab, `/ask` restored Cambly, the Ashby job link and the 60/140 reason.
3. A **second `/ask` tab** at 390x852 showed `All companies`, an empty job link and `01Reason 1 0/140`: the
   prefill is tab-scoped (`sessionStorage`).
4. The emailed link is `/sign-in#marker&e=...&c=...&p=s` with **no query**, so the new tab signs in and lands
   `/explore` (`SEEKER_DEFAULT_RETURN_TO`), not `/ask`.

Code (main `40b0c3351`):

- `emailSignInLink` (`shared/emailSignIn.ts:30-34`) builds `${origin}/sign-in#${marker}&e&c&p` and takes no
  returnTo; the link is built from email, code and plane only (`server/workEmailOtp.ts:332-335`).
- The seeker send route reads only `req.body.email` (`server/_core/seekerEmailCode.ts:64-73`); the client
  posts `{ email }` (`GoalSeekerEmailCode.tsx:21,57`).
- The sign-in page reads `returnTo` from the query (`GoalSignInPage.tsx:99-103`); with no query,
  `seekerSignInReturnTo` falls back to `/explore` (`seekerReturnTo.ts:5,11-21`); the emailed-link confirm
  page uses that returnTo (`GoalSignInPage.tsx:155,203`, `GoalEmailLinkConfirm.tsx:34`).
- The ask prefill is `window.sessionStorage` (`client/src/lib/askPrefill.ts:9,51-54,57-90`), one-hour TTL,
  strict schema, no resume bytes.

`PLANS-claim-signin-return` (D-776) and `ALERTS-save-signin-return` (D-922) fixed the same-tab `returnTo`
for the plan claim and the saved alert; `AUTH-email-link-code` (D-406) built the emailed link. The emailed
link still drops the returnTo, and the draft is lost when the link opens a new tab. No open row or pull
request covers this (board and open pull requests checked 22 Dec 2026; D-1090, D-1091, D-1094, D-1095,
D-1096, D-1097 are other gaps).

## What to build (`owns`)

- **`shared/emailSignIn.ts`** and **`shared/emailSignIn.test.ts`**: `emailSignInLink` takes an optional,
  already-validated same-site `returnTo` path and adds it as the link's query (`?returnTo=<encoded>`),
  keeping the fragment (`#marker&e&c&p`) unchanged; absent returnTo returns today's link byte for byte. A
  test pins an encoded returnTo, no duplicate query, the fragment unchanged, and that an unsafe value is
  never put in the link.
- **`server/_core/seekerEmailCode.ts`** and **`server/_core/seekerEmailCode.test.ts`**: the send route reads
  `req.body.returnTo`, validates it with `safeSignInReturnTo` from `shared/authReturnTo.ts` (same-site, not
  an auth, API, root or pricing page, <=2048), and passes it to `service.sendCode`. An absent, malformed or
  external value is ignored (today's link); no error is shown to the person.
- **`server/workEmailOtp.ts`** and **`server/workEmailOtp.test.ts`**: thread the validated seeker `returnTo`
  through `sendCode` to `signInEmailMessage`/`emailSignInLink`; the referrer work-email OTP link and the
  D-494 confirm link pass no returnTo and stay byte-identical.
- **`client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx`**: send the `returnTo` prop (already validated
  by the sign-in page) with the email-code send request, both first send and resend.
- **`client/src/pages/goal/sign-in/GoalSignInPage.tsx`** and **`emailLinkSignIn.test.tsx`**: a well-formed
  emailed link with `?returnTo=%2Fask` lands `/ask`; without it lands `/explore`; an external or malformed
  returnTo lands `/explore`, never off-site; the code and fragment are spent only by pressing `Sign in`.
- **`client/src/lib/askPrefill.ts`** and **`client/src/lib/askPrefill.test.ts`**: the signed-out prefill
  store uses `localStorage` (same key, or a versioned key that clears the old session key), still validated
  by the strict schema, 600-character note bound, one-hour TTL, resume-reference-only (no resume
  bytes), cleared on send or discard. Tests: a new storage instance (new tab) reads the draft back; expired,
  malformed and resume-byte-bearing drafts are rejected; send/discard clears it.
- **`client/src/pages/explore/useAskComposer.tsx`** and the ask tests that seed `sessionStorage`
  (`client/src/pages/explore/draftsKeep.test.tsx`, `client/src/pages/ask.test.tsx`): save/clear/read the
  device store; the same-tab restoration stays; no other behaviour changes.
- **This packet**, **`docs/plans/tasks/1378-AUTH-email-link-return.json`**,
  **`docs/plans/assignments.json`**, and **`docs/decisions/D-1101.md`**.

No other files are owned. No schema, migration, route, switch, environment key, dependency, price, money,
login-method, identity, privacy-text, legal-text or ranking-order change. The referrer work-email OTP link,
the D-494 renewal/confirm link, the code/CSRF/expiry rules and the button-click spending rule are unchanged.

## 10/10 precheck (D-437)

- **First time, every time, any audience:** a seeker on a phone or desktop, signed out, fills the ask form,
  signs in by the emailed link in a new tab (or by the code in the same tab), and lands on the page that
  asked with the company, job link and reasons still there. Screen readers hear no change to the confirm
  screen or the link; keyboard order is unchanged.
- **Any device and entry path:** the link is same-site and validated on both the server and the client; a
  crafted returnTo never leaves skipwait.me; a mail app's in-app browser, a new tab and the same tab all
  behave; a blocked or full device store falls back to today's session-only behaviour with the existing
  honest message, never a dead end.
- **Empty, error and offline states:** an expired or used link keeps today's "This sign-in link has expired
  or was already used" message; an invalid returnTo lands `/explore`; offline still uses the existing
  connection message and keeps the draft in the device store.
- **Trust:** the link still spends the code only when the person presses `Sign in`; the fragment still
  carries only the email, code and plane; the query carries only the page path; the draft stays on the
  person's device for at most an hour, holds no resume bytes and is cleared on send or discard; no new
  storage of personal data on the server. The copy "We keep your link and reasons" becomes true on the
  default sign-in path.
- **Failure stays honest:** a failed send or a failed sign-in shows the existing message; nothing is sent,
  charged or created by the hand-off.

## Acceptance

- Red-first tests fail before the change and pass after: `shared/emailSignIn.test.ts`; the send-route
  returnTo cases in `server/_core/seekerEmailCode.test.ts`; `server/workEmailOtp.test.ts`; the emailed-link
  cases in `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`; the new-tab, TTL, malformed and
  no-resume-bytes cases in `client/src/lib/askPrefill.test.ts`; the existing ask tests stay green.
- `pnpm check`; `node scripts/design-token-audit.mjs`; migration lint; deploy triggers; focused vitest and
  `pnpm build`; required CI green on the exact head (D-082).
- Live proof on the release containing the fix: at 390x852 and 1280x800, signed out on `/ask` with a
  written draft, `Sign in and send` -> `Email me a sign-in link` -> open the link in a new tab -> press
  `Sign in` -> lands `/ask` with the company, job link and reasons restored; the code path still restores
  them in the same tab; a link without returnTo still lands `/explore`. Evidence recorded in this packet
  and the session report.

## Sources

- Live reads 22 Dec 2026 (390x852; `/explore?q=product+designer`, the Cambly ask drawer, `/sign-in?returnTo=%2Fask`,
  `/ask` in the original tab and in a new tab); main `40b0c3351`.
- `shared/emailSignIn.ts:30-34`; `server/workEmailOtp.ts:332-335`; `server/_core/seekerEmailCode.ts:64-73`;
  `client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx:21,57`; `GoalSignInPage.tsx:99-103,155,203`;
  `GoalEmailLinkConfirm.tsx:34`; `seekerReturnTo.ts:5,11-21`; `client/src/lib/askPrefill.ts:9,51-54,57-90`;
  `client/src/pages/explore/useAskComposer.tsx:847,861,1181`; `client/src/pages/explore/AskDrawer.tsx:243`;
  `client/src/pages/Ask.tsx:159`; `shared/authReturnTo.ts` (`safeSignInReturnTo`).
- D-095, D-406, D-776, D-922, D-153, D-437, D-434, D-200, D-085; `FIRSTVISIT-drafts-keep` (D-549, packet §2.26);
  D-1101.

## Status

- `AUTH-email-link-return`: done — 25f66a22d — new-provider-18/deepseekv4.1-flash-1214 · 8669 — 2026-12-22 — branch agent/queue/auth-email-link-return.
- Implementation: `emailSignInLink` (`shared/emailSignIn.ts`) takes an optional same-site `returnTo`, validated with `safeSignInReturnTo`, and adds `?returnTo=<encoded>` to the link query while the fragment stays unchanged; absent or unsafe values return today's link byte for byte. The seeker send route (`server/_core/seekerEmailCode.ts`) reads `req.body.returnTo`, validates it with `safeSignInReturnTo` against the configured public origin, and passes it to `sendCode`; `server/workEmailOtp.ts` threads it to `signInEmailMessage`/`emailSignInLink` for the seeker plane only (the referrer work-email link and the D-494 confirm link stay byte-identical). `GoalSeekerEmailCode.tsx` sends the validated non-default `returnTo` on first send and resend (the default `/explore` needs no query, so the default email link is unchanged). `client/src/lib/askPrefill.ts` moves the signed-out `skipwait-ask-prefill` draft to `localStorage` (one-hour TTL, strict schema, no resume bytes, cleared on send/discard), mirroring and falling back to the legacy tab key so a cached tab and the existing ask tests stay compatible; `useAskComposer.tsx` reads, saves and clears the device store.
- Red-first tests: `shared/emailSignIn.test.ts` (encoded returnTo query, no duplicate query, fragment unchanged, unsafe values dropped, absent byte-identical), `server/_core/seekerEmailCode.test.ts` (valid returnTo passed; absent/external/auth/pricing/api/root/non-string ignored with no error), `server/workEmailOtp.test.ts` (seeker returnTo threaded through `sendCode`; referrer and confirm links unchanged), `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx` (lands `/ask` with returnTo, `/explore` without, crafted returnTo never off-site, code spent only on press, returnTo sent on first send and resend), `client/src/lib/askPrefill.test.ts` (new tab reads the device draft, legacy tab draft migrated, expired/malformed/resume-byte rejected) failed before the change and pass after; 333 focused tests across 17 files pass.
- Gate: `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass. Full local vitest: 30,826 passed / 70 skipped with 9 failures that are the known macOS script flakes (`branchHygiene`, `syncClone`, `syncTidy`), load flakes that pass alone (`blocksRoutes`, `firstVisitSeekerEmailSteps`, `seekerAgentRequests`, `workosAuth`, `seekerAgentConversation`) and a pre-existing main decision-file failure fixed on main (`decisionFileShape` D-1096); none touch this change.
- Live proof on the release containing the fix (390x852 and 1280x800, signed out on `/ask` with a written draft, `Sign in and send` -> `Email me a sign-in link` -> open the link in a new tab -> `Sign in` -> lands `/ask` with the company, job link and reasons restored; the code path restores them in the same tab; a link without returnTo lands `/explore`) is pending the merge and deploy.
- `AUTH-email-link-return` registered by the CEO review (Claude Code · 2ca0) on 22 Dec 2026, status `todo`, synced to
  D-1101. No build yet. Live proof waits for the fix's release.
