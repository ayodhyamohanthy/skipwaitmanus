# REFER-coverage-invite-signed-in: a signed-in colleague who opens a coverage invite link loses the invite code and company context

| Field | Value |
|---|---|
| Task / tier | `REFER-coverage-invite-signed-in` / Tier 2 |
| Lane / branch | `refer-coverage-invite-signed-in` / `agent/queue/refer-coverage-invite-signed-in` |
| Packet | `docs/plans/REFER-coverage-invite-signed-in.md` |
| Checked | main `8cbd28744`, D-1002 |
| Depends on | none |

## Why

D-064's coverage loop lets a seeker with a waiting referral request at a company with no referrer send
one colleague link: `/referrer?company=<domain>&invite=<code>`
(`client/src/pages/ReferralRequest.tsx:291-299`;
`client/src/components/referrer/CoverageInviteBanner.tsx:8-13`). When the invited colleague verifies
a matching work email, the server's `/api/company-referrals/verify-work-email` fulfils the
invitation and rewards the inviter only when the body carries `inviteCode`
(`server/privateReferralRoutes.ts:962-978`, `fulfillCompanyCoverageInvitation` at `:974`).

The goal `/referrer` page has the enrollment path for a signed-out colleague (D-990,
`REFER-coverage-invite-goal-otp`), but a colleague who is already signed in (for example a seeker
with a personal account) loses the invitation:

- `client/src/pages/goal/referrer/GoalReferrer.tsx:340` parses `inviteCode` from the URL, but it is
  passed only to `GoalSignInDialog` (`:481`), which renders only when `!isSignedIn` (`:481`).
- A signed-in unverified colleague (`access.status === "unverified"`, `:458`) gets
  `<GoalVerifyGate />` (`:83-91`), which links to `/verify` with no company and no invite code; the
  `ReferralCoverageInviteBanner` (`:129`) is not shown.
- `client/src/pages/goal/verify/GoalVerify.tsx:239` calls
  `enrollWorkEmail(email.trim(), proof, fetchToken)`, and
  `client/src/components/verify/verifyApi.ts:69-70` posts `{ email, receipt }` to
  `/api/company-referrals/verify-work-email` with no `inviteCode`.
- `GoalVerify.tsx:34,142,163` preselects Wipro and ignores any `company` query param (D-997 removes
  the default, but the signed-in invite path still drops the company context).
- The only writers of the two enrollment session keys are `WorkEmailSignIn`
  (`client/src/components/WorkEmailSignIn.tsx:7-8,27`), which no page renders, and the D-990
  sign-in path; `/verify` writes neither.

So a signed-in colleague who opens the invite link, clicks "Verify your work email", picks the
company and verifies lands verified, but no request carries the invite code: the invitation is never
fulfilled, the inviter never receives the reward, and the "You joined from an invite…" line
(`GoalReferrer.tsx:389-390`) never shows. The company context is lost too, so the colleague has to
pick the company by hand.

The signed-out sibling is D-990 (`REFER-coverage-invite-goal-otp`, PR #4230), which covers the goal
OTP sign-in path only; the signed-in path is not covered by any open row or PR (board and open PRs
checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: on the signed-in unverified path
  (`access.status === "unverified"`), show the existing `ReferralCoverageInviteBanner` when the link
  carries `company`/`invite`, and carry the invite code and company into `/verify` (for example the
  existing `skipwait:company-coverage-invite` session key and a safe `company` query param on the
  `/verify` link). Keep the signed-out `GoalSignInDialog` path, the OTP/password/passkey flows and
  the D-030/D-049/D-057/D-494 sign-in rule unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`** and
  **`client/src/components/verify/verifyApi.ts`**: read the invite code from the existing session key
  (or a safe query param) and the company from a safe `company` query param; preselect the matching
  listed company when one matches; include `inviteCode` in the `verify-work-email` body once and
  remove the invite key after a successful enrollment; show the existing join-from-invite line from
  the server response. A link without `invite` stores no invite code and pays no reward. Keep the
  D-997 no-default-company behavior (no company preselected without a matching `company` param) and
  the server's domain-family and idempotency rules unchanged.
- **Red-first tests**: `client/src/pages/referrer.otp.test.tsx` (or a new focused test beside it) and
  `client/src/pages/goal/verify/verifyGoal.test.tsx` — a signed-in unverified colleague opening
  `/referrer?company=acme.com&invite=cov-acme-1` sees the invite context, verifies through `/verify`
  with the company preselected, and the `verify-work-email` POST carries
  `{ email, receipt, inviteCode: "cov-acme-1" }` once; a link without `invite` sends no invite code
  and pays no reward; the existing sign-in and verify tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1340-REFER-coverage-invite-signed-in.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any invited colleague, desktop and phone:** opens `/referrer?company=<domain>&invite=<code>`
  while signed in, sees the invite context, verifies with the company preselected, and the invite is
  redeemed once with the inviter rewarded on the server's answer.
- **Truth:** the inviter's reward and the colleague's join-from-invite line follow the server
  response, never a client promise; D-055 never pays referrers.
- **Keyboard and screen reader:** the existing verify form and dialog focus behavior are unchanged.
- **Failure stays honest:** a failed enrollment shows the existing error; an invalid or expired
  invite does not block work-email verification.
- **No new cost or risk:** writes the existing session key and one existing invite field; one
  existing enrollment endpoint.

## Acceptance

- Red-first tests fail before the fix (the signed-in invite path shows no invite context and the
  `verify-work-email` POST carries no `inviteCode`) and pass after; affected referrer and verify
  suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main;
  required CI green on the exact head (D-082).
- After deploy, a signed-in unverified colleague opens `/referrer?company=<domain>&invite=<code>`,
  completes `/verify`, and the enrollment POST carries the invite code with the inviter's reward
  recorded once.
- No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
  login, identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `8cbd28744`):
  `client/src/pages/goal/referrer/GoalReferrer.tsx:83-91,107-138,129,340,346,381-395,458,481`;
  `client/src/pages/goal/verify/GoalVerify.tsx:34,142,163,239`;
  `client/src/components/verify/verifyApi.ts:69-72`;
  `client/src/components/WorkEmailSignIn.tsx:7-8,27`;
  `client/src/components/referrer/CoverageInviteBanner.tsx:8-13`;
  `client/src/pages/ReferralRequest.tsx:291-299`;
  `server/privateReferralRoutes.ts:962-978`.
- D-064, D-055, D-030, D-049, D-057, D-494, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-coverage-invite-signed-in: done — 1f99d8c31 — new-provider-18/deepseekv4.1-flash-1214 · c24c — 2026-12-21 — branch agent/queue/refer-coverage-invite-signed-in. `GoalReferrer.tsx` on the signed-in unverified path shows the existing `ReferralCoverageInviteBanner` when the link carries a real company domain, links `/verify?company=<domain>` and stores a bounded invite code in the existing `skipwait:company-coverage-invite` session key; `GoalVerify.tsx` reads the invite code (session key or safe `invite` query param) and the company domain (`company` query param, `normalizeAlertDomain`), preselects the matching listed company, sends `inviteCode` once in the `verify-work-email` body through `verifyApi.enrollWorkEmail`, removes the invite key after a successful enrollment and shows the server-confirmed join-from-invite line (`JOINED_FROM_INVITE_MESSAGE`, shared with GoalReferrer); a link without `invite` stores no code and sends none. Red-first tests: `client/src/pages/referrer.otp.test.tsx` (3 new tests) and `client/src/pages/goal/verify/verifyGoal.test.tsx` (4 new tests) failed before the fix (banner missing, company not preselected, no inviteCode) and pass after; focused 6 files / 103 tests pass; `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass. Landing held by the red live release (incident #4262) per D-212/D-520 (5); live readback after deploy remains.
