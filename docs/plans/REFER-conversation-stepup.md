# REFER-conversation-stepup: the conversation page never shows the in-session work-email step-up — a referrer arriving at `/conversation/:id` from an email or link sees "This thread isn't available." and a "Try again" that can never succeed (D-057, D-245, D-494, D-408, D-153)

| Field | Value |
|---|---|
| Task / tier | `REFER-conversation-stepup` / Tier 2 |
| Lane / branch | `refer-conversation-stepup` / `agent/queue/refer-conversation-stepup` |
| Depends on | none |
| Tracked issue | none open (CEO review finding, filed with this packet) |
| Checked | main `d218554fa` (20 Dec 2026), D-923 |

## Why

D-057 (with D-245) lets a referrer add a personal login and keeps their verified work email on the same
account. A session made by that personal login, or a D-494 work-email password or D-408 work-email
passkey session whose work email was verified more than 30 days ago (or bounced), has no current
work-email proof, so every referrer action is gated: `GET /api/company-referrals/access` answers
`verifiedCompanyAccess: true` with `codeRequired: true` (`server/privateReferralRoutes.ts:1354`),
`useReferrerAccess` returns `{ status: "code_required", access }`
(`client/src/hooks/useReferrerAccess.ts:21,47`), and the gated routes answer 403
`work_email_code_required` (`server/referrerSessionGate.ts:111-112,262-290`,
`shared/referrerStepUp.ts:25-26`: "Confirm your work email with a code to continue.") until the person
confirms their work email in the same session through the shared `GoalWorkEmailStepUp` component
(`client/src/components/goal/GoalWorkEmailStepUp.tsx:20`).

Ten signed-in referrer surfaces render that step-up for `code_required`:
`MyCompanyInbox.tsx:316`, `GoalReferrer.tsx:431`, `GoalReferrerImpact.tsx:104`,
`GoalPostOpportunity.tsx:95`, `GoalAlerts.tsx:142`, `GoalEmailReviewAction.tsx:121,304-321`,
`RequestShare.tsx:61`, `AskInviteLink.tsx:124`, and the two D-901 registers by
`REFER-inbox-home-stepup` (`/inbox` and `/referrer-home`).

The conversation page does not. `/conversation/:id` is the referrer's deciding page (Accept & connect
and Pass privately) and is where they open a request from `/queue`, `/referrer-home`, the unified Inbox
and the review emails (`client/src/pages/MyCompanyInbox.tsx:182,215,275,370,381,387,416`;
`client/src/components/inbox/inboxThreads.ts:114,140`), and where three emails link directly: the
pre-accept question reply (`server/preAcceptQuestionStore.ts:526`), the acceptance confirmation
(`server/privateReferralRoutes.ts:1887`) and the outcome capture notice (`shared/outcomeCapture.ts:142`).

When the session is `code_required`:

- `ReferralConversation` (`client/src/pages/ReferralConversation.tsx:1-11`) imports neither
  `useReferrerAccess` nor `GoalWorkEmailStepUp`, and its `reload()` (`:59-74`) calls
  `loadThread(requestId, fetchToken)`.
- `loadThread` (`client/src/lib/threadApi.ts:179-226`) reads `/api/company-referrals/mine` (seeker, not
  gated, empty for a referrer), then `GET /api/company-referrals/:id/preview` (`:194`), which the gate
  refuses with 403 `work_email_code_required` (`server/referrerSessionGate.ts:111`). `authedFetch`
  raises the step-up signal (`:162`) and throws the server's message, but the preview `catch` swallows
  that error (`:195`), and the detail read `GET /api/company-referrals/:id` (`:211`, gated at
  `server/referrerSessionGate.ts:112`) throws the same message.
- `reload` sets `failure` to that message (`ReferralConversation.tsx:71,73`). While `role` is `null`
  the wrapper renders `SeekerConversation`'s null-request state (`:115-138`), which shows
  `GoalErrorState title="This thread isn’t available."` with the server message as its body and a
  `Try again` button (`client/src/pages/conversation/SeekerConversation.tsx:116-127`; the referrer-side
  branch has the same card at `ReferrerConversation.tsx:152-163`).
- The step-up signal makes `useReferrerAccess` flip to `code_required`
  (`client/src/hooks/useReferrerAccess.ts:41,47`), but nothing on this page reads that status: no code
  field, no step-up, no one-click renewal. `Try again` repeats the same 403 forever.

What a referrer hits today: signed in with their saved work-email password or passkey (their work email
verified 30 or more days ago, or a personal-login session), they open a pre-accept reply or conversation
link and land on "This thread isn't available." with a retry that never works, instead of the work-email
confirmation their other referrer pages show.

No open row or pull request covers it (board and open PRs checked 20 Dec 2026):
`REFER-inbox-home-stepup` (D-901) owns `/inbox` and `/referrer-home` only; `REFER-email-review-evidence`
(D-908, open PR #4054) is the evidence section on the review-email page; `REFER-conversation-rules`
(D-886, merged), `REFER-conversation-evidence` (D-899, merged), `REFER-conversation-back-link` (D-853)
and `REFER-password-signin-landing` (D-913) are other surfaces. `referralConversation*.test.tsx` and
`threadApi` have no `code_required` case.

## What to build (`owns`)

- **`client/src/lib/threadApi.ts`**: surface the `work_email_code_required` refusal as a typed,
  catchable value (for example an exported `ThreadCodeRequiredError` or a `ThreadApiError` carrying
  status and code) from `authedFetch` (`:152-167`), and in `loadThread` (`:194-195`) rethrow that
  refusal instead of swallowing it as "not an available preview"; every other error (404, 400, network,
  malformed payload) keeps today's path and message.
- **`client/src/pages/ReferralConversation.tsx`**: when the thread load fails with that refusal, render
  the existing `GoalWorkEmailStepUp` in place inside the goal shell (the pattern on
  `MyCompanyInbox.tsx:316` and `GoalReferrerImpact.tsx:104`), with the access verdict from
  `useReferrerAccess()` (`code_required` carries `access`); never navigate a signed-in person to the
  standalone work-email sign-in (`referrerSignInHref` or `/api/auth/otp/*`). After the step-up confirms
  (`GoalWorkEmailStepUp.tsx:104` invalidates `referrerAccessKey`) and `useReferrerAccess` flips to
  `verified`, call `reload()` so the same conversation opens in place without the person reopening the
  link. Keep the loading, signed-out, seeker, error and success paths unchanged; a two-role person's own
  seeker request still opens as the seeker (`/api/company-referrals/mine` is read first and is not
  gated).
- **Tests (red-first):** `client/src/pages/conversation/referralConversation.stepup.test.tsx` (new):
  - a signed-in referrer whose preview and detail reads answer 403 `work_email_code_required` sees the
    step-up (`referrer-step-up` / its heading) and never "This thread isn’t available." or a `Try again`
    retry card, and no `referrerSignInHref` link;
  - after the step-up confirms and the access verdict flips to `verified` with the gated reads now
    succeeding, the same thread opens in place as the referrer-pending deciding view (Accept & connect
    and Pass privately) with no navigation;
  - a two-role person's own seeker request still renders the seeker conversation and never the step-up
    even when `/api/company-referrals/access` reports `codeRequired: true`;
  - a non-code failure keeps the existing "This thread isn’t available." card with `Try again`.
- **`design/goal-ui/captures/refer-conversation-stepup/**`**: 1280 and 390 captures of the step-up on
  `/conversation/:id` (D-437).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No server, API shape, schema, migration, switch, environment key,
dependency, price, money, login-rule, identity, privacy or legal-text change; the session gate and every
server rule stay unchanged.

## 10/10 precheck (D-437)

- **Any signed-in person, keyboard and screen-reader users included:** `GoalWorkEmailStepUp` is the same
  labelled form (`GoalField`, `GoalTextInput`, `GoalButton`, with status and alert regions) already used
  on ten surfaces; keyboard and screen-reader reachable at 1280 and 390.
- **Any device and entry path:** reachable from email links, the inbox/queue and a pasted
  `/conversation/:id` link at desktop and phone width; the step-up replaces the error in place and never
  navigates a signed-in person to the standalone code sign-in.
- **Truth:** the page stops saying "This thread isn’t available." and offering a retry that cannot
  succeed, and states the one next step, the work-email code, while confirming that requests and history
  stay as they are.
- **Empty, error and offline states:** the step-up owns loading, error, rate-limited and offline states;
  non-step-up failures keep the existing retry card; the seeker and signed-out views are unchanged.
- **Trust:** the person confirms the work email they already verified, in the same session and on the
  same account; nothing is linked, merged or signed out, and no request detail is shown before the code.

## Acceptance

- Red-first tests fail before the change and pass after; the conversation, `threadApi` and affected goal
  suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current
  `main`.
- Required CI green on the exact head; after deploy, a signed-in referrer session whose access verdict is
  `code_required` (a stale password or passkey session, or a personal-login session) opens
  `/conversation/:id` from an email link at 1280 and 390, sees the step-up, confirms the code, and the
  same conversation opens in place on the same account (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Code read 20 Dec 2026 (main `d218554fa`): `client/src/pages/ReferralConversation.tsx:1-11,59-74,96,115-139`;
  `client/src/lib/threadApi.ts:152-167,179-226`;
  `client/src/pages/conversation/SeekerConversation.tsx:116-127`;
  `client/src/pages/conversation/ReferrerConversation.tsx:152-163`;
  `client/src/hooks/useReferrerAccess.ts:19-21,40-47`;
  `client/src/components/goal/GoalWorkEmailStepUp.tsx:20,32-54,104`;
  `client/src/components/referrer-home/referrerData.ts:122,139,160`;
  `server/referrerSessionGate.ts:105-123,262-290`;
  `server/privateReferralRoutes.ts:1354,1887`;
  `shared/referrerStepUp.ts:25-26`;
  `server/preAcceptQuestionStore.ts:526`;
  `shared/outcomeCapture.ts:142`;
  `client/src/pages/MyCompanyInbox.tsx:182,215,275,316,370,381,387,416`;
  `client/src/components/inbox/inboxThreads.ts:114,140`;
  `client/src/pages/goal/alerts/GoalAlerts.tsx:142`;
  `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:121,304-321`;
  `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx:95`;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:431`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:104`;
  `docs/plans/D-057-session-gate.md:116,245`.
- Live read 20 Dec 2026 (API `e94810f76`): `GET https://skipwait.me/api/health` answers `ok: true`;
  `GET https://skipwait.me/conversation/1` answers 200 (signed out);
  `GET https://skipwait.me/api/company-referrals/1/preview` and `GET /api/company-referrals/1` answer
  401 signed out; `GET /api/company-referrals/access` answers 401 signed out. The `code_required` state
  needs a signed-in session of a verified referrer and is evidenced by the code and test-gap reads
  above.
- D-057, D-245, D-494, D-408, D-901, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-conversation-stepup: done — 3ab31ef9c — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · b1c8 — 2026-12-21 — branch agent/queue/refer-conversation-stepup. Built: `threadApi.ts` throws typed `ThreadCodeRequiredError` (403 `work_email_code_required`) and rethrows it from the `loadThread` preview catch; `ReferralConversation.tsx` reads `useReferrerAccess()` and renders `GoalWorkEmailStepUp` in place inside `GoalAppShell` for that refusal, never `referrerSignInHref`, and reloads the same thread when the verdict flips to `verified`; seeker, signed-out, loading, error and success paths unchanged; `goalBoundary.test.ts` registers `pages/ReferralConversation.tsx` in `MOVED_SURFACES`.
- Evidence: red-first `client/src/pages/conversation/referralConversation.stepup.test.tsx` (2 of 4 failed before the change, 4/4 pass after); conversation/threadApi/`referralConversation*` suites 17 files / 175 tests pass; `goalBoundary.test.ts` 3/3; captures at 1280 and 390 with `results.json` (errors [], unmocked [], no overflow) in `design/goal-ui/captures/refer-conversation-stepup/PROOF.md`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main; full local vitest 28,185 passed / 70 skipped with 10 failures (7 server files pass alone; 3 script tests hit this macOS host's git-hooks template and `/private/var` path, unrelated). Live signed-in `code_required` journey and exact-release check unverified until deploy.
- 20 Dec 2026: registered by CEO review (D-923).
