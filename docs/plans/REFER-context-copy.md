# REFER-context-copy

**Row:** ROADMAP · **Tier:** 3 · **Lane:** refer-context-copy · **Synced to:** D-550

## Why

The desktop referrer sign-in and the referrer landing's "How it works" disclosure tell a referrer they can
"Decline or ask for context." before accepting a request. Asking for context is the Pre-accept Anonymous
1-Question Clarification, and it is switched off:

- `PRE_ACCEPT_QUESTION_ENABLED = false` (`shared/preAcceptQuestion.ts:5`), and `PreAcceptQuestionPanel` returns
  `null` while the switch is off (`client/src/components/requests/PreAcceptQuestionPanel.tsx:169`). CLARIFY-backend
  is still an open pull request (#2838) and CLARIFY-release is not started.
- The pending review screen from the referrer-journey Live QA run
  [50095792632](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50095792632) (live web `68417eebc`,
  API `ad248de4`) offers only "Accept & connect" and "Pass privately" (`open-390.yml`).
- A signed-out headless load of `https://skipwait.me/sign-in?intent=referrer&returnTo=%2Freferrer-setup` at 1280 on
  live web `68417eebc` renders the sentence above the work-email field; `https://skipwait.me/referrer` at 1280 shows
  it when "How it works" is opened (same component at 390, collapsed). The 390 compact sign-in form hides that
  paragraph.

D-153 (frozen writing rule) says names, CTAs and benefit wording promise only what works today. The copy is pinned
by `client/src/components/referrerPrivacyCopy.test.tsx:395-404`, whose `expectPreservedPromises` helper requires
`/\bcontext\b/i` (line 398) and is called for `ReferrerOtpSignIn`, `WorkEmailSignIn` and `GoalOtpSignIn`; the same
sentence is also in `GoalReferrerCodeForm`, the visible paragraph on desktop `/sign-in?intent=referrer`.

No queue row, open pull request or issue covers this copy on main `8c74b4e24`; the CLARIFY rows build and release
the feature itself, not the sign-in promise.

## What

- In the four pre-choice copies (`GoalReferrerCodeForm.tsx:110`, `GoalOtpSignIn.tsx:111`,
  `ReferrerOtpSignIn.tsx:44`, `WorkEmailSignIn.tsx:70`), replace the sentence "Decline or ask for context." with a
  true sentence about today's actions, for example "Decline or pass privately with a reason." Keep the existing
  hidden-until-acceptance sentence ("The seeker's name and resume stay hidden until you accept."), the conditional
  document-access sentence and "Nothing is sent from your account." unchanged. Do not promise asking a question or
  context while `PRE_ACCEPT_QUESTION_ENABLED` is false.
- Update `client/src/components/referrerPrivacyCopy.test.tsx` red first: while the switch is off, the pre-choice
  copy must keep the decline and no-send promises and must not mention `context`; make the context requirement
  apply only when `PRE_ACCEPT_QUESTION_ENABLED` is true, so turning CLARIFY on can restore it. Keep the existing
  hidden-until-acceptance, conditional-file-access and no-resume-before-choice checks intact.
- Copy and its pinning test only. No change to `PRE_ACCEPT_QUESTION_ENABLED`, CLARIFY code, routes, login, money,
  privacy rules, switches, dependencies or legal text. Keep both kit twins aligned so every copy of the sentence
  matches.
- Check the four affected copy paths at 1280 and 390 after the change in a local build if a visual is needed; no
  design-token or layout change is planned.

## Owns

`client/src/pages/goal/sign-in/GoalReferrerCodeForm.tsx`,
`client/src/pages/goal/referrer/GoalOtpSignIn.tsx`,
`client/src/components/ReferrerOtpSignIn.tsx`,
`client/src/components/WorkEmailSignIn.tsx`,
`client/src/components/referrerPrivacyCopy.test.tsx`,
`docs/plans/REFER-context-copy.md`

## Acceptance

- Red-first: the new assertion fails on the current sentence (it contains `context`) and passes after the copy
  change; the existing privacy-copy checks and login pins (`client/src/pages/loginRule.test.tsx`,
  `client/src/pages/signIn.test.tsx`, `client/src/pages/goal/sign-in/**`) pass.
- `pnpm check` and focused Vitest files pass; required CI green on the pull request head merged with latest main.
- After deploy, a signed-out 1280 load of `/sign-in?intent=referrer` and a `/referrer` "How it works" open at 1280
  and 390 show no "ask for context" promise; the work-email field, "Send sign-in code" and the other kept sentences
  are unchanged. No dead end, no new untrue sentence.
- `PRE_ACCEPT_QUESTION_ENABLED` stays false and CLARIFY-release remains its own row.

## Status

REFER-context-copy: in progress — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 28d0 — 2026-12-17 — branch agent/queue/refer-context-copy

- 17 Dec 2026: registered by CEO review D-550 under D-200 as a docs-only carrier. Copy fix, pinning-test update and
  live proof remain unverified.
- 2026-12-17 · 28d0: red-first `referrerPrivacyCopy.test.tsx` (4 failed on "ask for context" while the switch is off, 34 passed; now 38/38) incl. a new GoalReferrerCodeForm desktop path; copy changed in the four pre-choice components to "Decline or pass privately with a reason."; focused 80/80 incl. login pins, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 22,229 passed / 4 failures unrelated to this diff (3 known macOS `/var` path fixtures, skippieRedteam passes alone 20/20); local built app at 1280 shows the new sentence and no ask-for-context, `/referrer` How it works at 1280/390 the same. PR open; required CI and the post-deploy live check remain.
