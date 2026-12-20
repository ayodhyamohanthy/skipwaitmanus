# REFER-email-review-evidence: a referral request opened from the review email shows no pinned work, verified past employers or AI evidence

| Field | Value |
|---|---|
| Task / tier | `REFER-email-review-evidence` / Tier 2 |
| Lane / branch | `refer-email-review-evidence` / `agent/queue/refer-email-review-evidence` |
| Packet | `docs/plans/REFER-email-review-evidence.md` |
| Checked | main `68b702292`, D-908 |
| Depends on | none |

## Why

D-572 (3) gives the referrer one shared `VouchEvidence` section — the send-time pinned work
snapshot, the verified past-employer domains and date with the honest "address, not employment"
note, and the opted-in AI brief — released as `VOUCH_EVIDENCE_ENABLED = true` in
`shared/vouchEvidence.ts`. The queue detail mounts it for an unclaimed pending ask
(`client/src/pages/MyCompanyInbox.tsx:574`), the old `/referrer?request=:id` claimed review card
mounts it too (`client/src/components/referrer/ClaimedReview.tsx:120`), and D-899 registers the
same mount for the deciding conversation page.

Every review email links to `/email-review/:linkToken` (`server/referralReviewDispatch.ts:39`),
and `prepareReferrerReviewEmailNotifications` (`server/db.ts:3356-3394`) prepares that link for
every eligible employee at the company; a rules request sends it to the poster alone. On that
page:

- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:34-42` — `ReviewReadySchema`
  reads `review: { ready, decisions, ask, rules }`; no `requestId` and no evidence.
- `:366-388` — the ask summary shows Role, Company, Note, Files, then `PostRulesReview`; `:392`
  `VouchChoice`; `:417` `PostRulesDeclineChoices`.
- `shared/referrerAskView.ts:62-81` — the strict ask summary and rules schemas carry no evidence
  and no request id.
- `server/privateReferralRoutes.ts:1820-1836` — `GET /api/referrer-review-links/:linkToken`
  answers `{ review: { ready, decisions, ask?, rules? } }`; `link.requestId` is read at `:1828`
  (the block check) but is not sent.
- `server/db.ts:3432` — `resolveReferrerReviewEmailLink` already returns
  `{ requestId, ask?, rules? }`.
- `server/vouchEvidenceService.ts:53-59` — the evidence route authorizes through
  `getClaimedCompanyReferralDetail` (pending with `referrerId = userId`, `server/db.ts:5193-5202`)
  or `getUnclaimedCompanyReferralPreview` (any verified employee at the company,
  `server/db.ts:3694`); review-email recipients are already filtered by the same first-look,
  employment, block, pass and assignment rules (`server/db.ts:3374-3384`).
- `client/src/components/referrer-review/VouchEvidence.tsx` — the shared section already fetches
  `GET /api/company-referrals/:requestId/evidence`, hides while `VOUCH_EVIDENCE_ENABLED` is off,
  and handles loading, empty, error, offline and retry;
  `client/src/test/goalPagesBoundary.test.ts:66` already records it as `goal-styled`.

What a referrer hits: the review email is the direct way a verified employee is asked to decide
on a request. Its page shows the role, company, note, locked-file count and rules (since D-893)
but none of the evidence the queue detail shows for the same request — no pinned work, no
verified past-employer domains, no AI brief. The queue path needs a second visit; the email
path — the one most referrers take first — is the one that drops the evidence.

No open row or pull request covers it: `VOUCH-evidence` is done, `REFER-email-review-rules`
(D-893) added only the rules facts and the rule-named decline, `REFER-conversation-evidence`
(D-899) is the conversation page, and no open row or PR names `VouchEvidence` on `/email-review`
or `GoalEmailReviewAction` (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`server/privateReferralRoutes.ts`**: in `GET /api/referrer-review-links/:linkToken`
  (`:1820-1836`) include `requestId: link.requestId` in the `review` payload beside `ask` and
  `rules`; keep the existing strict parses, block check and `Cache-Control: private, no-store`,
  and every other field and response shape unchanged.
- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`**: read
  `requestId: z.number().int().positive().optional()` on `ReviewReadySchema`; keep it in state
  from both load paths and in `resumeAfterStepUp`; in the `review` state mount
  `{requestId ? <VouchEvidence requestId={requestId} /> : null}` after the ask summary section
  beside `PostRulesReview` (same section and placement as the queue detail,
  `client/src/pages/MyCompanyInbox.tsx:572-574`). When the payload carries no `requestId` (an
  older API during a deploy) the page renders no evidence block and otherwise stays as it is.
- **`client/src/pages/goal/email-review/GoalEmailReviewAction.evidence.test.tsx`** (new, red
  first):
  - a review payload with `requestId` calls `/api/company-referrals/<id>/evidence` and renders the
    pinned work, the verified past-employer domain with the exact note and the AI brief labels;
  - the same page with no `requestId` (an older API) renders no evidence block and makes no
    `/evidence` request;
  - while `VOUCH_EVIDENCE_ENABLED` is off the page renders nothing and makes no request.
- **`server/referrerReviewLinkEvidence.test.ts`** (new): the GET review-link payload carries
  `requestId` equal to the resolved link's request id; an unauthorized or invalid link still
  answers its existing 409 with no id; `requestId` is not added to the decision response.
- **`client/src/test/goalPagesBoundary.test.ts`**: confirm the existing `goal-styled` entry for
  `components/referrer-review/VouchEvidence.tsx` covers the new mount; change it only if the
  boundary test asks for it.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other email-review behavior, copy, privacy rule, the shared evidence component and
the queue/conversation mounts unchanged. No schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal or ranking-order change. Shares
`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`,
`server/privateReferralRoutes.ts` and the review-link payload with `REFER-email-review-rules`
(D-893; code merged in PR #4031, row remains todo for acceptance) — whoever edits second merges
current main and keeps both.

## 10/10 precheck (D-437)

- **Any referrer:** a referrer who opens the review email on desktop or phone sees the same
  pinned work, verified past employers and AI brief as the queue detail, before the
  Accept/Decline buttons, at 320, 390 and 1280.
- **Truth:** the data and copy are the shared `VouchEvidence` section's own: send-time pinned
  snapshot, the "address, not employment" note, the brief labels; no score, rank or verdict.
- **Privacy:** identical to the queue detail; before acceptance no seeker name or file name; the
  raw resume and work emails never reach the component (D-019(e)); the numeric `requestId` goes
  only to the authorized link holder and is never displayed.
- **Failure stays honest:** loading, empty, error, offline and retry come from the shared
  component; a payload without `requestId` renders no block; switch off renders nothing and
  requests nothing.
- **No new cost or risk:** one existing component mounted on the existing review page; one field
  already returned by the resolver added to the authorized payload.

## Acceptance

- Red-first tests; affected email-review, evidence, review-link and boundary suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in referrer opening a pending request from the review email at 1280 and
  390 sees the Evidence section (pinned work, verified past-employer domains with the note, AI
  brief state) before Accept & connect.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `0b1be7b9c`, web `0b1be7b9c`):
  `GET https://skipwait.me/email-review/not-a-real-token` answers 200;
  `GET https://skipwait.me/api/referrer-review-links/not-a-real-token` signed out answers 401
  `{"error":"Sign in with your verified company email to use this private review link"}`;
  `GET https://skipwait.me/api/company-referrals/1/evidence` signed out answers 401
  `{"error":"Sign in with your work email to review this request"}`.
- Code read 20 Dec 2026 (main `68b702292`):
  `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:34-42,359-425`;
  `shared/referrerAskView.ts:62-81`;
  `server/privateReferralRoutes.ts:1820-1836`;
  `server/db.ts:3356-3394,3396-3432,3694,5193-5202`;
  `server/vouchEvidenceService.ts:53-59`;
  `client/src/components/referrer-review/VouchEvidence.tsx`;
  `client/src/pages/MyCompanyInbox.tsx:572-574`;
  `client/src/components/referrer/ClaimedReview.tsx:120`;
  `client/src/test/goalPagesBoundary.test.ts:66`; `server/referralReviewDispatch.ts:39`.
- D-572, D-893, D-899, D-517, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-email-review-evidence: done — 5d4db4f1f — ZCode · 3dab — 2026-12-20 — branch agent/queue/refer-email-review-evidence. Built: `GET /api/referrer-review-links/:linkToken` includes `requestId: link.requestId` in the `review` payload; `GoalEmailReviewAction` parses optional `requestId` on `ReviewReadySchema`, keeps it in state from both load paths, and mounts `{requestId ? <VouchEvidence requestId={requestId} /> : null}` after the ask summary beside `PostRulesReview`; no `requestId` renders no evidence block and the decision response is unchanged.
- Evidence: red-first `server/referrerReviewLinkEvidence.test.ts` (3 tests; the requestId assertion failed before the change) and `client/src/pages/goal/email-review/GoalEmailReviewAction.evidence.test.tsx` (3 tests; the evidence render failed before the change); affected suites 11 files / 236 tests pass (email-review, vouchEvidence, goalPagesBoundary, oneClick, vouch, block availability, session gate) and the new/updated review-link payload suites 5 files / 31 tests pass; existing exact-payload assertions in `server/referrerReviewRules.test.ts`, `server/firstVisitSeekerEmailSteps.test.ts` and `server/blockEnforcement.test.ts` updated for the new `requestId` field; `pnpm check`, `pnpm build`, design-token audit, migration lint, deploy-trigger check and shared-file-drift pass. Live post-deploy readback is reported separately.
