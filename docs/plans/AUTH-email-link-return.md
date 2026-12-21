# AUTH-email-link-return: the emailed one-click sign-in link drops the return destination

| Field | Value |
|---|---|
| Task / tier | `AUTH-email-link-return` / Tier 2 |
| Lane / branch | `auth-email-link-return` / `agent/queue/auth-email-link-return` |
| Packet | `docs/plans/AUTH-email-link-return.md` |
| Depends on | none |
| Tracked issue | none open (filed with this packet) |
| Checked | main `5285552060e2`, D-998 |

## Why

D-406 gives every seeker and referrer one SkipWait sign-in email with a six-digit code
and a one-click link, and says both work once. The code works from the page that asked
for sign-in and returns there; the one-click link does not carry that destination.

The link is built with only the email, code and plane in the fragment:

- `shared/emailSignIn.ts:29-34`:
  `emailSignInLink(origin, { email, code, plane })` →
  `<origin>/sign-in#email-link&e=<email>&c=<code>&p=<plane>`; there is no `returnTo` value.
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:68-80,99-103` reads `returnTo` only from
  `searchParam("returnTo")` on the page URL. When the emailed link is opened from the email
  there is no query at all (`/sign-in#email-link&…`), so `requestedReturnTo` is `null`,
  `seekerReturnTo` falls back to `/explore` and `referrerReturnTo` to `/referrer-setup`.
- The send forms post only the email: `GoalSeekerEmailCode.tsx:57,68`
  (`/api/auth/workos/email-code/send` `{ email }`), `GoalReferrerCodeForm.tsx:51,64`
  (`/api/auth/otp/send` `{ email }`) and `client/src/components/goal/GoalSeekerSignIn.tsx:36`.
- Both server send routes read only `req.body?.email` (`server/_core/seekerEmailCode.ts:64,68,73`;
  `server/_core/otpLogin.ts:99,101,111`), and `server/workEmailOtp.ts:314` builds the link
  without a return destination.
- After Sign in, `client/src/pages/goal/sign-in/GoalEmailLinkConfirm.tsx:34-37` navigates to the
  `returnTo` prop that `GoalSignInPage.tsx:155,203` passed, which is the default above.
- The existing component test pins the loss: `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx:65-77`
  asserts `assign("/explore")` for an emailed link opened with no query, and `:188-196` keeps a
  query only when the link is opened over an already-existing `/sign-in?returnTo=…` URL — which
  is not the URL in the email.
- The typed-code path in the same tab does keep the destination
  (`GoalSeekerEmailCode.tsx:95` calls `postSignInDestination({ returnTo })`), so the two actions
  in one email disagree.

What a seeker or referrer hits: they start at a page that asked for sign-in and keeps their
place — `/ask` (job link and reasons saved in `skipwait-ask-prefill`), a company door
(`/explore/:slug?open=1`), a plan claim (`/plans?claim=early_to_mid`), an alert save, a
bonus-figure report, or a referrer returning to `/request-share/<token>` — enter their email,
open the SkipWait email and press the one-click Sign in link. After pressing Sign in they land
on `/explore` (seeker) or `/referrer-setup` (referrer), not the page that asked; in a new tab
the tab-scoped ask draft is not there either. They can go back to the original tab (the cookie
is browser-wide) or type the code there, but the one-click path itself drops them at search.

Live reads, 21 Dec 2026 (main `5285552060e2`, live API
`29749e9180015992d51820a11ec277903802c8f9`, live web
`1bec87b3a29da86596e3085d0322b3ff0c1e2241`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/sign-in?returnTo=%2Fask` | `200` (sign-in page with the return destination in its query) |
| open `https://skipwait.me/sign-in#email-link&e=asha%40example.com&c=123456&p=s` in a clean browser | the address becomes bare `https://skipwait.me/sign-in` (fragment cleared, no query) and the page shows `Sign in as asha@example.com`, `The link from your email works once.`, `Sign in` with no destination |

Prior related fixes leave this one hole: `PLANS-claim-signin-return` (D-776) keeps
`/plans?claim=…` through the sign-in URL but not through the emailed link;
`ALERTS-save-signin-return` (D-922) does the same for an alert save; `REFER-coverage-invite-goal-otp`
(D-990) is the coverage invite code in the goal work-email form; `AUTH-email-link-code` (D-406)
built the link and `AUTH-email-link-release` released it. No open row, packet or pull request
covers the emailed link's missing return destination (assignments and open PRs checked
21 Dec 2026).

## What to build (`owns`)

- **`shared/emailSignIn.ts`**: add optional `returnTo?: string` to `EmailSignInLink` and the
  strict `linkSchema` (fragment key `r`). `emailSignInLink(origin, link)` includes `r` only
  when `safeSignInReturnTo(returnTo, origin)` (`shared/authReturnTo.ts`) returns a same-site
  non-auth return path that differs from the plane's default (`s` `/explore`, `r`
  `/referrer-setup`) and the whole link stays within 2048 characters; every other value is
  silently omitted (never throw, never break a send). `parseEmailSignInHash` reads an optional
  `r` through the same safe check (a pure relative/same-site check; the page still re-validates
  with the live origin) and returns `returnTo` only when valid; unknown keys stay rejected.
- **`shared/emailSignIn.test.ts`**: link with `/ask`, `/plans?claim=early_to_mid`,
  `/explore/acme?open=1`, `/request-share/<token>` round-trips `r`; plain link bytes equal
  today's link; external (`https://evil.example/…`), `//`, auth (`/sign-in`, `/forgot-password`,
  `/reset-password`), root, `/pricing`, over-long and malformed values are dropped; parser
  rejects an unsafe `r` and still accepts no `r`; both planes' defaults are omitted.
- **`client/src/pages/goal/sign-in/GoalSignInPage.tsx`**: resolve the requested destination as
  `searchParam("returnTo") ?? (link.status === "valid" ? link.link.returnTo : undefined)` so
  `seekerReturnTo`/`referrerReturnTo` (existing validators) pass the emailed link's destination
  into `GoalEmailLinkConfirm`; an expired link's `onRestart` keeps it for the new send.
- **`client/src/pages/goal/sign-in/GoalSeekerEmailCode.tsx`**: include `returnTo` in the send
  and resend bodies only when it differs from `/explore`.
- **`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`**: accept an optional `returnTo`
  prop from `GoalSignInPage` and include it in the send and resend bodies only when it differs
  from `/referrer-setup`.
- **`client/src/components/goal/GoalSeekerSignIn.tsx`**: include `returnTo` in its send body
  only when it differs from `/explore`.
- **`server/_core/seekerEmailCode.ts`** and **`server/_core/otpLogin.ts`**: read an optional
  `returnTo` string (max 2048) from the send body and pass it to the existing `sendCode` context
  (`seeker: true, plane: "s"` / `plane: "r"`); never log it.
- **`server/workEmailOtp.ts`**: carry optional `returnTo` on the `sendCode` context and the
  delivery input into `signInEmailMessage` → `emailSignInLink` (the shared builder is the one
  validation gate); the step-up and work-email confirm messages keep their current content
  and add no link or return value.
- **Tests (red first)**: `server/workEmailOtp.test.ts`, `server/_core/seekerEmailCode.test.ts`
  and `server/_core/otpLogin.test.ts` assert the signed link carries a safe `returnTo` and
  drops unsafe or absent values while the send still succeeds and the response/logs never
  contain `returnTo` or the code; `client/src/pages/goal/sign-in/emailLinkSignIn.test.tsx`
  proves a link built with a destination lands on it after Sign in (seeker `/ask` and
  `/plans?claim=early_to_mid`, referrer `/request-share/<token>`), plain links still land on
  `/explore` and `/referrer-setup`, an unsafe `r` is ignored, and the send bodies carry
  `returnTo` only when non-default. Keep existing plain-link send-body assertions unchanged.
- **Proof**: red-first failing count on the new tests then green; focused Vitest for the
  changed files; `pnpm check`; `pnpm build`; exact-head required CI; after deploy a live
  readback of the emailed link through the existing protected sandbox Testmail path
  (`QA-test-inbox-signin`, D-516) where it is available — if it is not, report the live email
  leg unverified with the exact missing capability rather than claiming it.

## Never

- Change any login method, login-rule order (D-030/D-049/D-406/D-494/D-495), session or
  credential semantics, identity/alias resolution, password, passkey, social or One Tap flow,
  or the code-entry path's destination.
- Put a return destination into a step-up code email, the work-email confirm email, a subject,
  body or log line; the fragment is the only place, and only through the shared safe check.
- Accept an off-site, protocol-relative, auth-page, root, `/pricing` or over-long destination,
  or break an email send because its return value was invalid.
- Change the email wording, the send/verify endpoints' contracts beyond the additive optional
  `returnTo`, a schema, migration, switch, environment key, dependency, price, money, legal,
  privacy or ranking rule.
- Change `GoalOtpSignIn`/`ReferrerOtpSignIn` (their pages reload in place) or any
  `/api/auth/*/verify` behaviour.

## Status

- `AUTH-email-link-return`: registered by CEO review D-998 on 21 Dec 2026 (main `5285552060e2`);
  build not started.
