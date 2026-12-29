# REFER-conversation-stepup capture proof (D-923, D-057, D-245)

A referrer whose session is `code_required` (a personal-login session, or a stale D-494 work-email
password / D-408 work-email passkey session) opens `/conversation/:id` from an email or link and now
sees the in-session work-email step-up in place instead of "This thread isn't available." with a
"Try again" that repeated the same 403 forever.

- **`client/src/lib/threadApi.ts`**: `authedFetch` throws the typed `ThreadCodeRequiredError`
  (status 403, code `work_email_code_required`) for that refusal; `loadThread` rethrows it from the
  preview catch instead of swallowing it as "not an available preview". Every other error keeps its
  existing path and message.
- **`client/src/pages/ReferralConversation.tsx`**: reads `useReferrerAccess()` and, when the thread
  load fails with that refusal, renders the shared `GoalWorkEmailStepUp` in place inside the goal
  shell. There is no `referrerSignInHref` or `/api/auth/otp/*` link. After the step-up confirms and
  `useReferrerAccess` flips to `verified`, the page calls `reload()` so the same conversation opens in
  place on the same account. Loading, signed-out, seeker, error and success paths stay unchanged; a
  two-role person's own seeker request still opens as the seeker.
- **`client/src/components/goal/goalBoundary.test.ts`**: registers `pages/ReferralConversation.tsx` in
  `MOVED_SURFACES` because the route entry now imports goal primitives directly.

Fictional account and data only; every `/api` call is answered over loopback by `capture.mjs` (no real
account, database or message).
Reproduce: `pnpm build && node design/goal-ui/captures/refer-conversation-stepup/capture.mjs`.

| State | 1280 | 390 | Checks |
|---|---|---|---|
| `/conversation/601` as a verified referrer whose session is `code_required` | `conversation-stepup-1280.png` | `conversation-stepup-390.png` | Step-up "Confirm you still work at Acme with a code to your work email." and "Send code" visible; no "This thread isn’t available."; no "Try again"; no standalone work-email sign-in link; scrollWidth = clientWidth |

`results.json`: 2/2 screens at 1280 and 390 with `errors: []`, `unmocked: []` and
`scrollWidth === clientWidth` (zero horizontal overflow).

Focused tests at the same source state: red-first
`client/src/pages/conversation/referralConversation.stepup.test.tsx` failed 2 of 4 before the change
(the two step-up cases) and passed 4 of 4 after; affected suites (conversation, threadApi and
`referralConversation*`) 17 files / 175 tests pass; `client/src/components/goal/goalBoundary.test.ts`
passes 3/3. `pnpm check`, `node scripts/design-token-audit.mjs`,
`bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build`
pass on the branch merged with current `main`.

Full local `LANG=en_US.UTF-8 pnpm vitest run` on the merged head: 28,185 passed, 70 skipped, 10
failed — 7 server files (`feedbackRoutes`, `locationRoutes`, `referrerReviewRules`, `resumeAutofill`,
`seekerAgentInviteLink`, `seekerAgentLandedJourney`, `seekerAgentSavedRoles`) pass alone (86 tests),
and 3 script tests (`branchHygiene`, `syncClone`, `syncTidy`) fail on this macOS host because `git init`
does not create `hooks/` and `/var` resolves to `/private/var`; all are unrelated to this client-only
change.

Unverified until deploy: the live signed-in `code_required` journey on `/conversation/:id` at 1280 and
390 (code confirmation opening the same conversation in place) and the canonical exact-release check;
both follow the deployed merge (D-547).
