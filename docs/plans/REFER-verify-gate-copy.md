# REFER-verify-gate-copy — the /referrer verify gate states the acceptance boundary truthfully (D-1022)

Packet for row `REFER-verify-gate-copy` (Tier 2, lane `refer-verify-gate-copy`, branch
`agent/queue/refer-verify-gate-copy`), registered by the CEO review recorded as D-1022.

## The moment (D-434)

A colleague signs in on `/referrer` and has not verified a work email yet. The page's one
"Your next step" block tells them what verifying gets them:

> Confirm a company email with a one-time code to see the request, resume, and forwardable note.
> Your identity stays private until you accept.

They verify expecting to open the resume. The queue then says "Resume and profile shared after
acceptance" and the accept step says "You'll both see names, and you'll get the resume." The
resume was never theirs to see before accepting (D-019(e), D-012(3)). The promise is the same
one the sign-in copy made and `UI-referrer-privacy-copy` already corrected there.

## What is live today (verified 21 Dec 2026, signed in as an unverified account, 390, web + API)

| Read | Answer |
|---|---|
| `/referrer` signed in, unverified | "Confirm a company email with a one-time code to see the request, resume, and forwardable note. Your identity stays private until you accept." |
| Live web SHA / API SHA | `433200ca957bb8c7a0582398eaad2b12a0957dcb` / `010c3e05d32d3f314c4c3c4a8cf13dde5870fb94` |

Code read (main `16cfeb4df`):

- `client/src/pages/goal/referrer/GoalReferrer.tsx:83-91` — `GoalVerifyGate` renders the sentence
  as the `GoalNextStep` reason; `:458` renders it for `access.status === "unverified"`.
- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:117` — the sign-in copy already corrected by
  `UI-referrer-privacy-copy` (packet `docs/plans/UI-referrer-privacy-copy.md`): "You can review
  the role and note before you choose. The seeker's name and resume stay hidden until you
  accept. After you accept, you can open the resume only while your document access is active."
- `client/src/pages/conversation/ReferrerConversation.tsx:376` — "Resume and profile shared after
  acceptance"; `client/src/pages/MyCompanyInbox.tsx:504` — "Identity and resume are shared after
  you accept".
- `client/src/components/referrerPrivacyCopy.test.tsx:64-66` imports only `ReferrerOtpSignIn`,
  `WorkEmailSignIn` and `GoalOtpSignIn`; it does not render `GoalReferrer`, so the same promise
  survived on the verify gate.

The board's record of this family: `UI-referrer-privacy-copy` (done) fixed the three sign-in
components; `REFER-verify-company-default` (D-997) is the Wipro default; `REFER-verify-company-context`
(D-1012) is the company-page link context; `REFER-verify-429-wait-copy` (D-1016) is the 429 wait
copy; `REFER-door-remaining-entries` (D-1017) is the employer-policy door. None owns the gate's
sentence.

## The fix (this row)

Replace the gate sentence with the truthful boundary, in the same `GoalNextStep` reason slot:

- The role and note can be reviewed before choosing.
- The seeker's name and resume stay hidden until the referrer accepts.
- After acceptance, the resume opens only while document access is active.
- Never promise a forwardable packet before the server supplies it.

The gate's link (`/verify`), layout, Goal primitives and every handler stay unchanged. Extend
`client/src/components/referrerPrivacyCopy.test.tsx` (or a focused sibling) to render the gate
and pin the truthful boundary, red-first.

### Out of scope

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, login, identity, privacy or legal-text change. No layout redesign or unrelated wording
cleanup.

## 10/10 precheck (D-437)

- **Any referrer, any device, any entry:** the sentence is one line at 320, 390, 1280 and 1920;
  its accessible name carries the boundary; the link's target, tap height (`min-h-11`) and
  keyboard path are unchanged.
- **Truth:** the copy matches what the queue and accept step say and what the server sends
  before acceptance (no name, no resume, no file link).
- **Empty and error:** the gate renders only for `access.status === "unverified"`; checking,
  error, code_required and verified states are untouched.
- **Agents (D-443):** no new endpoint, field or claim.
- **No new cost or risk:** no schema, migration, route, filter, ranking-order, switch, key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first test in `client/src/components/referrerPrivacyCopy.test.tsx` (or a focused sibling):
  the gate renders the truthful boundary sentence, does not promise resume visibility before
  acceptance, and keeps the `/verify` link.
- `pnpm check`, the design-token audit, migration lint, deploy-trigger check, `pnpm build`, and
  the referrer, verify and privacy-copy suites pass; required CI green on the exact head (D-082).
- Live after deploy: `/referrer` signed in as an unverified account prints the truthful boundary
  and no "see the request, resume" promise.
- `Gauge: intent 2 · win 1 · trust 2 · return 1 = 6/8` at the row's start: the gate tells the
  truth about what verifying unlocks (trust) and keeps the one next step (intent); it is not
  itself a new reason to return.

## Sources

- Live 21 Dec 2026: `/referrer` signed in as an unverified account at 390 (web `433200ca9`, API
  `010c3e05d`).
- `client/src/pages/goal/referrer/GoalReferrer.tsx:83-91,458`;
  `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:117`;
  `client/src/pages/conversation/ReferrerConversation.tsx:376`;
  `client/src/pages/MyCompanyInbox.tsx:504`;
  `client/src/components/referrerPrivacyCopy.test.tsx:64-66`;
  `docs/plans/UI-referrer-privacy-copy.md`.
- D-1022, D-019(e), D-012(3), D-153, D-437, D-434, D-200, D-085; related rows
  `UI-referrer-privacy-copy`, `REFER-verify-company-default`, `REFER-verify-company-context`,
  `REFER-verify-429-wait-copy`, `REFER-door-remaining-entries`.

## Status

- REFER-verify-gate-copy: in progress — Kimi k3.1 pro · 8972 — 2026-12-21 — branch agent/queue/refer-verify-gate-copy — GoalVerifyGate now says "review the role and note before you choose. Your name and resume stay hidden until you accept. After you accept, you can open the resume only while your document access is active." with a red-first sibling test `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx`; unverified: post-deploy `/referrer` read.
