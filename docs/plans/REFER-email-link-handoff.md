# REFER-email-link-handoff: the referrer's one-click sign-in link skips the work-email and coverage-invite handoff

**Registration · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-161803398874989484820458683436563811.md) · `agent/queue/refer-email-link-handoff` · no dependencies.

**Human:** A colleague opens a coverage-invite link from a seeker waiting at their company (`/referrer?company=<domain>&invite=<code>`), goes through the `/refer` door and `/sign-in`, gets the work-email code email and clicks its one-click link (`D-406`) instead of typing the code. They are signed in, but the session never receives the work-email or invite handoff the code form writes: `/referrer`'s enrollment effect finds no handoff, `POST /api/company-referrals/verify-work-email` is never called with the invite code, the invitation is never fulfilled and the inviting seeker is never rewarded. The one-time `/inbox` landing and the work-email push offer are skipped too, and the email is not remembered for next time.

## Evidence (1 Jan 2027; origin/main `0287ce99d2`; code read, no signed-in live probe)

- **The handoff the other paths write.** `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:31-45` `rememberGoalWorkEmail` stores `skipwait:employee-sign-in-email` (lowercased work email) and `skipwait:company-coverage-invite` (the `invite` query of the sign-in URL's `returnTo`); the code path calls it with `rememberSignInEmail` (`:109-110`), the password wrapper at `:125`, the passkey handler at `:70`. `WorkEmailSignIn.tsx` writes the same email key.
- **The link path writes none of it.** `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:21-40`: after a successful `POST /api/auth/otp/verify` (`EMAIL_LINK_VERIFY_PATH.r`, `shared/emailSignIn.ts`) it calls `recordReferDoorSignInFinish()` (`:35`) and assigns `postSignInDestination({ plane: "referrer", method: "link", returnTo })` (`:36-38`) — for the referrer plane that is `returnTo` itself (`postSignInCompletion.ts:48-49`) — and touches no sessionStorage and never calls `rememberSignInEmail`.
- **`/referrer`'s effect then skips enrollment.** `pendingWorkEmailHandoff` reads `skipwait:employee-sign-in-email` (`client/src/pages/goal/referrer/GoalReferrer.tsx:49-54`); with the key absent `employeeSignInEmail` is `""`, so the effect returns early (`:452-454`) and `POST /api/company-referrals/verify-work-email` (`:458`, `inviteCode: savedInviteCode`) never runs. `/api/auth/otp/verify` already called `db.saveVerifiedWorkEmail` (`server/_core/otpLogin.ts:180`), so `/api/company-referrals/access` is `verified` and the unverified-only invite-store effect (`GoalReferrer.tsx:427-429`) does not run either.
- **The invite is never fulfilled by sign-in.** `saveVerifiedWorkEmail` (`server/db.ts:2521-2539`) renews the profile and delivers waiting asks but does not fulfill invitations; fulfillment happens only in `POST /api/company-referrals/verify-work-email` (`server/privateReferralRoutes.ts:1089-1102`, `deps.fulfillCompanyCoverageInvitation(...)` with the reward record) and in `enrollWorkEmail` on `/verify`. The invite code only reaches that route through the handoff `GoalReferrerCodeForm` writes — the fix D-990 (`REFER-coverage-invite-goal-otp`, row 1367) made for the code form.
- **Also skipped.** The one-time `/inbox` landing (`GoalReferrer.tsx:539-545`, gated on `workEmailHandoff`) and the work-email push offer (`client/src/components/push/WebPushControls.tsx:365` reads the same key); and the sign-in page's remembered email (`rememberSignInEmail`), so a returning referrer's next visit is not prefilled.
- **Not covered** (1 Jan 2027, origin/main `0287ce99d2`; `docs/plans/rows/`, `docs/decisions/` and all 167 open pull requests' files checked): no row, packet, decision or open PR names this handoff on the email-link path. `REFER-signin-email-link-return` (D-10000000000000000000) made the link carry `returnTo`; `REFER-door-signin-finish-telemetry` added `recordReferDoorSignInFinish` to the same function; `REFER-coverage-invite-goal-otp` (D-990) fixed the code form only; open PR #7760 (`REFER-signin-consent-band`) is the cookie-band layout; #4173 touches `GoalAuthFrame` only.

## What to do (`owns`)

`client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx`, `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`, `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`, `client/src/pages/goal/referrer/goalReferrer.emailLinkHandoff.test.tsx` (new), this packet and its row file.

1. **Share the handoff helper.** Extract `rememberGoalWorkEmail` from `GoalReferrerCodeForm.tsx:31-45` (or an equivalent exported helper) so the code and link paths write identical values: `skipwait:employee-sign-in-email` = lowercased work email, `skipwait:company-coverage-invite` = the `invite` query value of the sign-in URL's `returnTo` (removed when absent). The code form's own behaviour is unchanged.
2. **Write it on the referrer link path.** In `GoalEmailLinkConfirm.tsx` `signIn()` (`:21-40`), for `link.plane === "r"` on a successful verify (before `window.location.assign(destination)`), call `rememberSignInEmail("referrer", link.email)` and the same handoff (email + invite from the current `/sign-in` URL's `returnTo` query). Keep the seeker plane (`"s"`), `postSignInDestination`, `recordReferDoorSignInFinish`, the verify POST and session unchanged. `/referrer`'s existing effect then calls `verify-work-email` with the invite code, fulfils the invitation, marks the handoff landed and redirects to `/inbox` once, and the push offer sees its signal.
3. **Red-first tests.**
   - `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`: a valid plane-`r` link clicked at `/sign-in?returnTo=%2Freferrer%3Fcompany%3Dacme.com%26invite%3Dabc123` writes `skipwait:employee-sign-in-email` = `ref@acme.com` and `skipwait:company-coverage-invite` = `abc123` before navigating (fails before the change: both null); a bare referrer link writes the email key and no invite key; the seeker plane (`s`) writes neither key; existing landing, expiry and no-spend cases stay green.
   - `client/src/pages/goal/referrer/goalReferrer.emailLinkHandoff.test.tsx` (new; scaffold `goalReferrer.*.test.tsx`): with those keys present (as the link path writes them), `/referrer` posts `/api/company-referrals/verify-work-email` with `{ email, inviteCode }` and redirects to `/inbox` once; without them it does not.
4. **Validate.** `pnpm check`, the two test files and the existing sign-in/referrer suites, `pnpm build`, and required CI on the exact head.

**Not in scope:** the verify routes, `saveVerifiedWorkEmail`, `fulfillCompanyCoverageInvitation`, `/referrer`'s effects, `/verify`, the D-495/D-494 post-sign-in passkey/password offer on the link path, the door, `postSignInDestination`, copy, schema, migrations, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text or ranking order.

## Red-first test (fails before the change)

`emailLinkSignIn.test.tsx`: on origin/main `0287ce99d2` the referrer link sign-in writes no sessionStorage keys, so the email/invite assertions fail; after the change they pass and the seeker-plane case stays empty. `goalReferrer.emailLinkHandoff.test.tsx` pins the `/referrer` effect's dependency on those keys.

## 10/10 precheck (D-437)

- **Any referrer, any device:** a colleague who clicks the emailed link gets the same enrollment, invite redemption and one-time `/inbox` landing as one who types the code, on desktop and phone; the seeker plane and every other method are unchanged.
- **Truth (D-153):** no copy changes; the invitation reward the seeker is promised (D-064) is actually fulfilled.
- **Privacy:** only the same sessionStorage values the code form already writes on the same account; no new field or actor.
- **Failure stays honest:** if storage is unavailable the sign-in still stands (the helper's existing try/catch); a failed `verify-work-email` shows the existing error on `/referrer`.

## Acceptance

- Red-first tests fail on origin/main `0287ce99d2` and pass after; `emailLinkSignIn.test.tsx`, `goalReferrer.emailLinkHandoff.test.tsx` and the existing sign-in/referrer suites stay green.
- `pnpm check`, affected suites and `pnpm build` pass on the branch merged with `origin/main`; required CI green on the exact head (D-082).
- No change to verify routes, session, `saveVerifiedWorkEmail`, `fulfillCompanyCoverageInvitation`, `/referrer` effects, `/verify`, `postSignInDestination`, copy, schema, migration, switch, environment key, dependency, price, money, privacy, legal text or ranking order.

## Sources

- `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:12-14,21-40`; `client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx:31-45,70,109-110,125`; `client/src/pages/goal/sign-in/postSignInCompletion.ts:48-49`; `client/src/pages/goal/referrer/GoalReferrer.tsx:49-54,427-429,452-470,539-545`; `client/src/components/push/WebPushControls.tsx:365`; `server/_core/otpLogin.ts:180`; `server/privateReferralRoutes.ts:1089-1102`; `server/db.ts:2521-2539`; `docs/plans/REFER-coverage-invite-goal-otp.md`.
- D-990, D-406, D-064, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-email-link-handoff: registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept) on `docs/ceo-review-refer-email-link-handoff-20270101`. `todo`, no claim or build yet.
