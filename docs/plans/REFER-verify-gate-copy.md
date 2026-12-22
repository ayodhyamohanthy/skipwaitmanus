# REFER-verify-gate-copy — name the seeker's private documents on the /referrer verify gate (D-1022)

Packet for existing row `REFER-verify-gate-copy` (Tier 2, lane `refer-verify-gate-copy`, branch
`agent/queue/refer-verify-gate-copy-seeker-20261222`), registered under D-1022. The original
implementation landed; the remaining wrong-person sentence is reopened in the same FIFO slot.
This is an execution correction under that decision, not a new decision or product policy.

## The moment (D-434)

A colleague signed in through a personal account, without verified work-email access, reaches
`/referrer`. The gate now correctly offers the role and note before choosing, but says **"Your
name and resume stay hidden until you accept."** The reader is the referrer; D-1022 requires
**the seeker's** name and resume. Name the right person without changing anyone's access.

## Original evidence and implementation history (21 Dec 2026)

The original gate told the signed-in, unverified account:

> Confirm a company email with a one-time code to see the request, resume, and forwardable note.
> Your identity stays private until you accept.

They would verify expecting to open the resume. The queue instead said "Resume and profile
shared after acceptance" and the accept step said "You'll both see names, and you'll get the
resume." The resume was never theirs to see before accepting (D-019(e), D-012(3)). This was
the same promise `UI-referrer-privacy-copy` had corrected on the sign-in components.

| Historical read, 21 Dec 2026 | Answer |
|---|---|
| `/referrer` signed in, unverified, width 390 | "Confirm a company email with a one-time code to see the request, resume, and forwardable note. Your identity stays private until you accept." |
| Live web SHA / API SHA | `433200ca957bb8c7a0582398eaad2b12a0957dcb` / `010c3e05d32d3f314c4c3c4a8cf13dde5870fb94` |

Historical code read (main `16cfeb4df`):

- `client/src/pages/goal/referrer/GoalReferrer.tsx:83-91` — `GoalVerifyGate` rendered the sentence
  as the `GoalNextStep` reason; `:458` rendered it for `access.status === "unverified"`.
- `client/src/pages/goal/referrer/GoalOtpSignIn.tsx:117` — the sign-in copy already corrected by
  `UI-referrer-privacy-copy` (packet `docs/plans/UI-referrer-privacy-copy.md`): "You can review
  the role and note before you choose. The seeker's name and resume stay hidden until you
  accept. After you accept, you can open the resume only while your document access is active."
- `client/src/pages/conversation/ReferrerConversation.tsx:376` — "Resume and profile shared after
  acceptance"; `client/src/pages/MyCompanyInbox.tsx:504` — "Identity and resume are shared after
  you accept".
- `client/src/components/referrerPrivacyCopy.test.tsx:64-66` imported only `ReferrerOtpSignIn`,
  `WorkEmailSignIn` and `GoalOtpSignIn`, not `GoalReferrer`, leaving the gate uncovered then.

The board's historical record of this family: `UI-referrer-privacy-copy` fixed the three sign-in
components; `REFER-verify-company-default` (D-997) is the Wipro default;
`REFER-verify-company-context` (D-1012) is the company-page link context;
`REFER-verify-429-wait-copy` (D-1016) is the 429 wait copy; `REFER-door-remaining-entries`
(D-1017) is the employer-policy door. None replaces this gate-copy row.

Original implementation `8f050ba79`, by `Kimi k3.1 pro · 8972`, added the role/note boundary,
active-document-access qualifier and focused sibling test. It landed through PR #4401
(merge `8a4b917dc`); PR #4415 (merge `4485ff6d8`) later carried the done marker. All three
commits are ancestors of continuation base `b61c9ccf5`. The old packet status was "in progress"
with post-deploy `/referrer` unverified; its quoted implementation already used "Your name and
resume". Landing that implementation did not satisfy D-1022's seeker-subject requirement.

## Continuation evidence (22 Dec 2026)

Primary session `new-provider-6/gpt-6.1-sol · a629` observed the anonymous gate region's DOM on
`https://skipwait.me/referrer`, personal-account signed-in/unverified access, at actual inner
viewports **390×844 and 1280×900**, web SHA
`c8eaf4028dacfcb8a9fbb4b6d21ae2c39ee26739`:

> Confirm a company email with a one-time code to review the role and note before you choose.
> Your name and resume stay hidden until you accept. After you accept, you can open the resume
> only while your document access is active.

Current code on `b61c9ccf5` hardcodes this in
`client/src/pages/goal/referrer/GoalReferrer.tsx:92`; the sibling
`client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx:15` pins the same wrong subject.
The original resume-before-acceptance promise has been removed; the remaining defect is the
person named in the privacy sentence, not evidence of an underlying access-control defect.

This is sanitized DOM evidence, not pixel/visual acceptance or a completed signed-in referrer
review/accept journey. Cropped anonymous-region captures exist locally only; they are not a
public proof link or inspected visual acceptance. Publish no personal identity, account data
or identity-bearing screenshot. Primary checked current PR titles and available refs and found
no pending exact follow-up. The replacement branch is uncreated at registration.

Decisions newer than D-1022 were checked through **D-1117**: none changes this copy scope.
D-1096 defers the task-row-directory migration, so the existing assignments row and additive
file remain the execution records. D-1117's P0 service-worker fix is unrelated. Keep the existing
id, FIFO slot, lane, dependencies and tier; let D-509's picker order P0, then P1, then P2 work.

## The fix (remaining work on this row)

In the same `GoalNextStep` reason slot, use exactly:

> Confirm a company email with a one-time code to review the role and note before you choose.
> The seeker's name and resume stay hidden until you accept. After you accept, you can open the
> resume only while your document access is active.

Only the wrong-person subject changes. Preserve the role/note-before-choice wording and the
entire active-document-access sentence. Never promise a forwardable packet before the server
supplies it. Preserve `/verify` without company context and
`/verify?company=${encodeURIComponent(inviteCompany)}` with it, the invite banner/code,
accessible link name, layout, Goal primitives and every handler.

Use the existing focused sibling
`client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx`, not a broad rewrite of the
shared privacy-copy suite. First make the exact seeker-subject assertion and negative
`Your name and resume` assertion fail against the current source; then correct the source.
Retain the existing negative checks for the old resume/forwardable-note promise and link tests,
and cover unchanged company-query semantics. Preserve every existing owned path and add only
this exact sibling to `owns` in both row records.

### Out of scope

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, authentication, login, identity, privacy-access or legal-text change. No layout redesign,
unrelated wording cleanup, new decision or new queue row. This registration changes no runtime
and does not claim to have built or released the remaining correction.

## 10/10 precheck target, not a score (D-437)

- **Any referrer, any device, any entry:** the sentence wraps readably at 320, 390, 1280 and 1920
  without clipping or overflow, in the unchanged layout. The accessible text names the seeker;
  the link target, accessible name, tap height and keyboard path remain unchanged.
- **Truth and trust:** name whose documents stay private, retain acceptance plus active access,
  and match the existing queue/server boundary (no name, resume or file link before acceptance).
- **Empty, error and offline:** the gate still renders only for `access.status === "unverified"`;
  checking, error, code_required, verified and network-failure behavior remain unchanged. Do not
  imply verification can finish offline.
- **Agents (D-443):** no new endpoint, field or claim; the same accessible sentence is readable.
- **No new cost or access:** no ranking, money, auth, data-access or legal behavior changes.

## Acceptance still required

- Red-first focused sibling proof: the exact sentence names **"The seeker's name and resume"**,
  rejects **"Your name and resume"**, preserves the active-access qualifier and prior negative
  checks, and retains the accessible `/verify` link and encoded company-query behavior.
- `pnpm check`, the design-token audit, migration lint, deploy-trigger check, `pnpm build`, and
  focused referrer, verify and privacy-copy suites pass; required CI green on the exact runtime
  head (D-082). Docs-only registration uses focused row/canonical checks and their script tests;
  those checks do not satisfy runtime acceptance.
- After deployment, verify the exact web SHA and corrected gate as a signed-in unverified
  account on desktop and phone, with sanitized 1280/390 captures and a 320 readability check.
  Review/accept completion is not claimed by the gate's DOM read and remains separate proof.
- The original packet's `Gauge: intent 2 · win 1 · trust 2 · return 1 = 6/8` was a starting
  estimate, not a new measured score. Current gauge and visual/journey acceptance remain
  unverified; this registration claims neither 8/8 nor 10/10.

## Correction assessment

**7/10:** correct the referrer's privacy mental model at the verification step under D-1022
and D-153; accurate subject wording supports trust without widening document access.
**Strongest counterargument:** this is a local copy correction, not an underlying access defect,
and there is no measured conversion effect. It ranks below P0/P1 work according to D-509;
registration is not a priority override. Observe verification completion or confusion reports
if evidence becomes available; claim no conversion, revenue or happiness improvement now.
Growth loop: L4, the existing employee request-inbox journey; no new instrumentation or cost.

## Sources

- Historical live/code evidence and implementation ancestry above; D-1022, D-019(e), D-012(3),
  D-153, D-437, D-434, D-200, D-085; related packets/rows named above.
- Primary's sanitized DOM read, 22 Dec 2026, web
  `c8eaf4028dacfcb8a9fbb4b6d21ae2c39ee26739`, 390×844 and 1280×900;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:92` and
  `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx:15` on `b61c9ccf5`.
- D-509 priority order; D-1096's deferred row migration; checked through D-1117.

## Status

- `REFER-verify-gate-copy`: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-23 — takeover on `agent/queue/refer-verify-gate-copy-seeker-20261222` (quiet since 2026-12-22T17:36:32Z, started by idle-retry-2311 · c896; the branch held only claim markers): `client/src/pages/goal/referrer/GoalReferrer.tsx:92` now reads "The seeker's name and resume stay hidden until you accept." in the same GoalNextStep reason slot; `client/src/pages/goal/referrer/goalReferrer.verifyGate.test.tsx` asserts the exact seeker-subject sentence, rejects "Your name and resume", keeps the active-document-access qualifier and prior negative checks, and covers the /verify link and encoded company query; red-first (1 failed, 2 passed) then 3/3; related suites 145/145; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; live 1280/390/320 acceptance after deploy pending.
- `REFER-verify-gate-copy`: todo — `new-provider-6/gpt-6.1-sol · a629` — 2026-12-22 — branch `agent/queue/refer-verify-gate-copy-seeker-20261222` (uncreated) — docs-only reopening under D-1022; remaining seeker-subject correction not built; live runtime acceptance unverified.
