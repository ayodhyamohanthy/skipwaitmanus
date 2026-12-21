# REFER-coverage-invite-goal-otp: the goal work-email sign-in drops a colleague's coverage invite code, so the invitation is never fulfilled

| Field | Value |
|---|---|
| Task / tier | `REFER-coverage-invite-goal-otp` / Tier 2 |
| Lane / branch | `refer-coverage-invite-goal-otp` / `agent/queue/refer-coverage-invite-goal-otp` |
| Packet | `docs/plans/REFER-coverage-invite-goal-otp.md` |
| Checked | main `240866bf6`, D-990 |
| Depends on | none |

## Why

D-064's coverage loop lets a seeker with a waiting referral request at a company with no referrer send
one colleague link: `/referrer?company=<domain>&invite=<code>`
(`client/src/pages/ReferralRequest.tsx:291-299`;
`client/src/components/referrer/CoverageInviteBanner.tsx:8-13`). When the invited colleague verifies
a matching work email, the server's `/api/company-referrals/verify-work-email` fulfils the
invitation and rewards the inviter (`server/privateReferralRoutes.ts:935-978`,
`fulfillCompanyCoverageInvitation` at `:974`; D-055 keeps basic referring free and never pays
referrers).

The `/referrer` goal page has the whole enrollment path already wired, but it keys off two session
values:

- `client/src/pages/goal/referrer/GoalReferrer.tsx:324` reads
  `sessionStorage["skipwait:employee-sign-in-email"]`; `:350-373` only POSTs
  `/api/company-referrals/verify-work-email` with `{ email, inviteCode }` when that email exists,
  reading the code from `sessionStorage["skipwait:company-coverage-invite"]` (`:361-367`).
- The goal sign-in dialog receives the link's `inviteCode` (`GoalReferrer.tsx:317-318,459`) and
  renders `ReferralCoverageInviteBanner` with it (`:129`) and `<GoalOtpSignIn />` (`:134`), but
  the banner only shares the link again and `GoalOtpSignIn` does not take an invite code.
- `GoalOtpSignIn`'s code verify sends only `{ email, code }` to `/api/auth/otp/verify`
  (`GoalOtpSignIn.tsx:77`); on success it remembers the email for the form, records telemetry and
  opens the password/passkey save steps or reloads (`:80-88`), and the password/passkey callbacks
  reload the same way (`:93-99`). It never writes `skipwait:employee-sign-in-email` or
  `skipwait:company-coverage-invite`.
- The only code that writes those two keys is `WorkEmailSignIn`
  (`client/src/components/WorkEmailSignIn.tsx:7-8,24-27,61`), and no page renders `WorkEmailSignIn`
  (the only non-test reference is the key import in `GoalReferrer.tsx:19`).
- The server already accepts the OTP-verified email path with an invite code
  (`server/privateReferralRoutes.ts:962-978`; `server/privateReferralRoutes.integration.test.ts:318-322`).

So a colleague who opens a coverage invitation link and signs in with the work-email code in the
goal dialog lands verified, but no request carries the invite code: the invitation is never
fulfilled, the inviter never receives the reward, and the "You joined from an invite…" line
(`GoalReferrer.tsx:363-366`) never shows. The `inviteCode` parsed at `GoalReferrer.tsx:318` is
dropped.

The tests mask it: `client/src/pages/referrer.otp.test.tsx:175,195-206` manually puts the two
session keys into storage before rendering, so the goal OTP sign-in path is never exercised with a
coverage invite.

What a colleague hits: they tap the invite link from a seeker waiting at their company, enter their
work email, type the code from the email, and land on the verified workspace with the invitation
silently lost and the inviter uncredited.

No open row or pull request covers it: `REFER-coverage-invite-domain-family` (D-956) is another
listed domain of the same company; `AGENT-ACT-invite-link` is the seeker's one-time personal invite
link; `REFER-door-entries`, `REFER-setup-gate` and `REFER-setup-dialog-capacity` are other `/referrer`
surfaces; open PRs checked 21 Dec 2026.

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`** and
  **`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`**: carry the invite code through the goal
  sign-in and write the two existing session keys so the existing enrollment effect redeems the
  invite. On a successful work-email code verify (and on the password/passkey success path if a
  first invite sign-in completes there), store the verified work email in
  `skipwait:employee-sign-in-email`; when the dialog was opened with an `invite` value, store it
  in `skipwait:company-coverage-invite` before the reload, so `GoalReferrer.tsx:350-373` POSTs
  `/api/company-referrals/verify-work-email` with `{ email, inviteCode }` once, removes the invite
  key and shows the existing join-from-invite line. A sign-in without `invite` stores no invite
  code and pays no reward. Keep the `/api/auth/otp/send|verify` contract, the D-030/D-049/D-057/D-494
  sign-in rule, the password/passkey flows and the server's domain-family and idempotency rules
  unchanged.
- **`client/src/pages/referrer.otp.test.tsx`** (red first): signed out at
  `/referrer?company=acme.com&invite=cov-acme-1`, completing the work-email code sign-in leaves
  `skipwait:employee-sign-in-email` and `skipwait:company-coverage-invite` set and the next load
  POSTs `/api/company-referrals/verify-work-email` with `{ email: "employee@acme.com", inviteCode:
  "cov-acme-1" }` and shows the join-from-invite line; the same sign-in without an `invite` posts no
  invite code and shows no invite line; the existing sign-in tests stay green. Use the real
  `GoalOtpSignIn` code path, not a pre-filled sessionStorage key.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1297-REFER-coverage-invite-goal-otp.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any invited colleague, desktop and phone:** opens `/referrer?company=<domain>&invite=<code>`,
  enters the work-email code and lands verified; the invite is redeemed once and the inviter is
  rewarded on the server's answer.
- **Truth:** the inviter's reward and the colleague's join-from-invite line follow the server
  response, never a client promise; D-055 never pays referrers.
- **Keyboard and screen reader:** the existing code form and dialog focus behavior are unchanged.
- **Failure stays honest:** a failed enrollment shows the existing error; an invalid or expired
  invite does not block work-email verification.
- **No new cost or risk:** writes two existing session keys; one existing preferences/enrollment
  endpoint and one existing invite field.

## Acceptance

- Red-first `referrer.otp.test.tsx` fails before the fix (the goal OTP code sign-in sets neither
  key and no `verify-work-email` POST carries the invite code) and passes after; affected referrer
  suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main;
  required CI green on the exact head (D-082).
- After deploy, a signed-out visitor opens `/referrer?company=<domain>&invite=<code>`, completes
  the work-email code sign-in, and the enrollment POST carries the invite code with the inviter's
  reward recorded once.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `240866bf6`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:19,107-138,129,134,317-318,324,350-373,392,459`;
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:77-99`;
  `client/src/components/referrer/CoverageInviteBanner.tsx:8-13`;
  `client/src/components/WorkEmailSignIn.tsx:7-8,24-27,61`;
  `client/src/pages/ReferralRequest.tsx:291-299`;
  `server/privateReferralRoutes.ts:935-978`;
  `server/privateReferralRoutes.integration.test.ts:318-322`;
  `client/src/pages/referrer.otp.test.tsx:175,195-206`.
- D-064, D-055, D-030, D-049, D-057, D-494, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-coverage-invite-goal-otp: done — 6553fe5c0 — DeepSeek V4.1 Flash 1214 · cb01 — 2026-12-21 — branch agent/queue/refer-coverage-invite-goal-otp. `GoalOtpSignIn` takes the dialog's `inviteCode` and, on a successful work-email code sign-in (and on the password/passkey success paths), writes `sessionStorage["skipwait:employee-sign-in-email"]` and, when the link carries one, `sessionStorage["skipwait:company-coverage-invite"]`; `GoalReferrer` passes the link's invite code to the dialog, so the existing enrollment effect POSTs `/api/company-referrals/verify-work-email` with `{ email, inviteCode }` once, removes the invite key and shows the join-from-invite line; a sign-in without an invite stores no invite code. Red-first `client/src/pages/referrer.otp.test.tsx` (3 new tests failed before the fix; 20/20 pass) and focused `referrerGoal`/`GoalOtpSignIn` suites 47/47. `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green on the branch merged with origin/main; full vitest 28,673 passed (2 known macOS sync-script failures, one oauthRoutes load flake that passes alone). Live readback after deploy remains.
