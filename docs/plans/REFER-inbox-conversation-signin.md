# REFER-inbox-conversation-signin: the signed-out Inbox and conversation gates keep the referrer work-email sign-in

Status: registered by CEO review D-716 (D-085, D-434) from the live referrer journey review, 2026-12-19.
Focus: the referrer journey (sign-in, review, accept) on desktop and phone; the signed-out states of the
referrer's Inbox and conversation links.

## Finding (live, 19 Dec 2026; live web and API `e57f015d5957204503d55dc3de16c2491cfe1bec`)

- **`/inbox` signed out (1280 and 390).** The page says "Every referrer is work-email verified. Names stay
  private until they accept." and its one action, **Sign in**, lands on `/sign-in?returnTo=%2Finbox`. At 1280
  that page opens with the seeker **Find a referral / I am looking for a job** card selected
  (`aria-pressed="true"`), the "Use your personal email or Google" form and placeholder `you@example.com`;
  **Give a referral** is unselected. At 390 it asks "What brings you here?" again. A referrer has no
  work-email-only door from the Inbox.
- **`/conversation/:id` signed out (1280 and 390), including the referrer's `?from=inbox` path.** The gate
  shows the back link "Inbox" and "Sign in to see this conversation."; its one action, **Sign in**, lands on
  `/sign-in?returnTo=%2Fconversation%2F123%3Ffrom%3Dinbox` (or `...%2Fconversation%2F123` without `from`),
  again with **Find a referral** selected at 1280 and `you@example.com`. Referrer emails link to
  `/conversation/<id>` without `from=inbox` (the pre-accept reply email in `server/preAcceptQuestionStore.ts:526`;
  the seeker's Referred email in `server/privateReferralRoutes.ts:1885`), so a referrer following an email
  link is also sent to the seeker sign-in default.

## Source (main `7f0023dd5`)

- `client/src/pages/goal/inbox/GoalInbox.tsx:89,125-131` — signed-out gate renders
  `<GoalButton ... onClick={() => openSignIn()}>Sign in</GoalButton>`; `openSignIn` is the full AuthKit
  sign-in, which lands on the shared `/sign-in` with the seeker card preselected.
- `client/src/pages/conversation/SeekerConversation.tsx:270-282` — `ConversationSignInGate` uses
  `useAuth().openSignIn` for its only action, including when `returnPath === "/inbox"` (the referrer path).
- `client/src/lib/referrerSignIn.ts` — `referrerSignInHref(returnTo)` builds
  `/sign-in?intent=referrer&returnTo=<path>`; every other referrer surface uses it or its own work-email OTP
  dialog (D-030/D-081). The live target `/sign-in?intent=referrer&returnTo=%2Finbox` opens with
  **Give a referral** selected (`aria-pressed="true"`) and `you@company.com`.
- `client/src/pages/loginRule.test.tsx:160-175` — the no-`SignInButton|openSignIn|auth/workos` pin loops list
  `ReferrerSetup`, `ReferrerHome`, `ReferrerImpact`, `Verify`, `Referrer`, `MyCompanyInbox`, `ReferDoor` and the
  `pages/goal/referrer/*` files, but not `pages/goal/inbox/GoalInbox.tsx` or
  `pages/conversation/SeekerConversation.tsx`, so this drift was not caught.
- Existing coverage: row `REFER-queue-signin-intent` (D-708) owns `client/src/pages/MyCompanyInbox.tsx` only;
  PR #3474 registers the `/email-review` dead end; no row or PR covers these two gates (checked
  `docs/plans/assignments.json` and open PRs on 19 Dec 2026).

## Fix

- **Inbox (`/inbox`) signed-out gate:** offer the referrer work-email path. Either make the primary action a
  clear role-aware entry to the shared `/sign-in?returnTo=%2Finbox` chooser, or (preferred, matching the
  existing "Give referrals? Sign in with your work email" pattern in `CheckEmailStep.tsx` / `PasswordForm.tsx`)
  keep **Sign in** for the asking side and add **Give a referral? Sign in with your work email** linking to
  `referrerSignInHref("/inbox")`. Never leave `openSignIn()` as the only door on `/inbox`.
- **Conversation gate (`/conversation/:id`):** when `returnPath === "/inbox"` (the referrer path), the work-email
  sign-in is the action, linking to `referrerSignInHref(<current path incl. search>)`. On the generic gate
  (seeker or a referrer from a bare email link) keep the seeker sign-in and show the same work-email link to
  `referrerSignInHref(<current path>)`.
- **Pins:** add both files to the `loginRule.test.tsx` referrer-surface pin set (no `SignInButton`,
  `auth/workos`, or `openSignIn` on the referrer path; `referrerSignInHref` present); update the signed-out
  assertions in `client/src/pages/inboxGoal.test.tsx:199-207` and `client/src/pages/referralConversation.test.tsx:97-106`
  for the new actions and keep every other assertion.
- Keep copy, layout, the shared `/sign-in` page, the work-email-only rule (no personal email, social or
  password before a work-email first sign-in beyond D-494's work-email password) and every other surface
  unchanged.

## Owns

`client/src/pages/goal/inbox/GoalInbox.tsx`, `client/src/pages/conversation/SeekerConversation.tsx`,
`client/src/pages/loginRule.test.tsx`, `client/src/pages/inboxGoal.test.tsx`,
`client/src/pages/referralConversation.test.tsx`, `docs/plans/REFER-inbox-conversation-signin.md`,
`docs/plans/assignments.json`.

## Acceptance

- Focusing tests: `inboxGoal.test.tsx` signed-out gate exposes the work-email action with the
  `referrerSignInHref("/inbox")` target and fetches nothing; `referralConversation.test.tsx` signed-out gate
  with `returnPath=/inbox` uses the work-email sign-in and generic path includes the work-email link;
  `loginRule.test.tsx` pins both files; existing tests unchanged otherwise.
- `pnpm check`, focused Vitest files, `pnpm build`; exact-head required CI.
- Live readback at 1280 and 390 after release: signed-out `/inbox` and `/conversation/123?from=inbox` offer
  the work-email sign-in; clicking it lands on `/sign-in?intent=referrer&returnTo=...` with **Give a
  referral** selected and `you@company.com`; Gauge 8/8 with captures and the `Gauge:` line; Human line
  ("a referrer is never defaulted into a personal-email sign-in; the button's promise matches the page").
- No schema, migration, route, API shape, switch, env key, dependency, price, money, login, identity,
  privacy or legal-text change. Rollback: one-line revert.

## Why now

A signed-out referrer opening their Inbox or a conversation link (from the Inbox or an email) is at the
first step of the referrer journey. Defaulting them into the seeker's personal-email/Google sign-in makes
the locked work-email-only rule look broken at the exact moment they decide whether to continue. Growth
loop L4.

## Status

- REFER-inbox-conversation-signin: done — 1c94383f3 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 2655 — 2026-12-19 — branch agent/queue/refer-inbox-conversation-signin — the signed-out `/inbox` gate now keeps **Sign in** for the asking side and adds **Give referrals? You can sign in with your work email** linking to `referrerSignInHref("/inbox")`; `ConversationSignInGate` uses the work-email sign-in as the action when `returnPath === "/inbox"` (link to `referrerSignInHref(<current conversation path incl. search>)`) and offers the same work-email link beside the seeker sign-in on the generic gate (bare `/conversation/<id>` email links); `loginRule.test.tsx` now pins both files (D-716). Focused tests: `inboxGoal.test.tsx`, `referralConversation.test.tsx`, `loginRule.test.tsx`, `SeekerConversation.goal.test.tsx` — 119 passed; `pnpm check` 0, token audit OK, scope-check clean, `pnpm build` 0. Local full gate/required CI, landing and live 1280/390 readback follow.
