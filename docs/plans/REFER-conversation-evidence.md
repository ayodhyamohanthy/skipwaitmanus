# REFER-conversation-evidence: a pending request opened on the conversation page shows no pinned work, verified past employers or AI evidence

| Field | Value |
|---|---|
| Task / tier | `REFER-conversation-evidence` / Tier 2 |
| Lane / branch | `refer-conversation-evidence` / `agent/queue/refer-conversation-evidence` |
| Packet | `docs/plans/REFER-conversation-evidence.md` |
| Checked | main `c507cf05b`, D-899 |
| Depends on | none |

## Why

D-572 (3) gives the referrer one shared `VouchEvidence` section — the send-time pinned work
snapshot, the verified past-employer domains and date with the honest "address, not employment"
note, and the opted-in AI brief — and `VOUCH-evidence` released it (`VOUCH_EVIDENCE_ENABLED = true`
in `shared/vouchEvidence.ts`). The queue detail pane mounts it for an unclaimed pending ask
(`client/src/pages/MyCompanyInbox.tsx:572-574`), and the old `/referrer?request=:id` claimed
review card mounts it too (`client/src/components/referrer/ClaimedReview.tsx:120`).

A pending ask that is assigned to the referrer never reaches the queue detail pane: the queue
sends every `isClaimedByYou` row (pending with `referrerId = me`, or any non-pending row) to
`/conversation/:id?from=inbox` (`client/src/pages/MyCompanyInbox.tsx:381,387`, and the same in
the request-link, J/K and Read-next handlers at `:182,275,370,416`). Pending asks carry
`referrerId` from a direct or personal-link ask (`server/db.ts:3163`), a delivered waiting ask or
queue allocation (`server/db.ts:4365`), an open-referral interest acceptance (D-480) and a claim
(`server/db.ts:4760`).

On that page `client/src/lib/threadApi.ts:179-226` `loadThread` returns `role:
"referrer-pending"` and `ReferrerConversation`'s deciding state shows:

- `client/src/pages/conversation/ReferrerConversation.tsx:173` — `deciding` is true for a
  pending request assigned to this viewer (or unassigned);
- `:242-244` — `PostRulesReview` (D-886);
- `:245-252` — Accept & connect / Pass privately and `PreAcceptQuestionPanel` (D-475);
- `:366-384` — the Referral request section with the pitch only (`Resume and profile shared
  after acceptance`).

It never mounts `VouchEvidence`: the only `VOUCH_EVIDENCE_ENABLED` use is the intro-call draft at
`:403`, and the import list (`:16-41`) has no `VouchEvidence`. `previewSchema`
(`client/src/lib/threadApi.ts:55-71`) also parses no `workItems`, so the pinned work does not
arrive with the preview either.

The evidence endpoint already serves this caller with no server change:
`server/vouchEvidenceService.ts:53-59` authorizes through `getClaimedCompanyReferralDetail` or
`getUnclaimedCompanyReferralPreview`. The claimed detail accepts a pending ask with
`referrerId = userId` (`server/db.ts:5193-5202`), and the preview accepts
`or(isNull(referrerId), eq(referrerId, userId))` (`server/db.ts:3694`).

What a referrer hits: a request sent to them directly (or a waiting ask delivered after they
opened capacity) lands in their queue as "Under review"; clicking it opens
`/conversation/:id`, where they see the note, the rules and the buttons, but not the pinned work,
verified past employers or AI brief the same request shows in the queue detail pane for an
unclaimed ask. The page that invites them to accept is the one page missing the evidence built
for that decision.

No open row or pull request covers it: the `VOUCH-*` rows and `VOUCH-evidence` are done
(`VOUCH_EVIDENCE_ENABLED = true`), `REFER-conversation-rules` (D-886, merged #4018) added only
`PostRulesReview` and the rule-named decline, and no open row or PR names `VouchEvidence` on
`ReferrerConversation` (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`**: import `VouchEvidence` from
  `@/components/referrer-review/VouchEvidence` and render `{deciding ? <VouchEvidence
  requestId={request.id} /> : null}` in the deciding block beside `PostRulesReview` (same
  placement as the queue detail, `client/src/pages/MyCompanyInbox.tsx:572-574`). Keep the rest
  of the page unchanged.
- **`client/src/pages/conversation/ReferrerConversation.evidence.test.tsx`** (new, red first):
  - a deciding pending request calls `/api/company-referrals/<id>/evidence` and renders the pinned
    work, the verified past-employer domain with the exact note and the AI brief labels;
  - an accepted request, a passed request and a colleague-held request render no evidence block;
  - while `VOUCH_EVIDENCE_ENABLED` is off the page renders no evidence block and makes no
    `/evidence` request.
- **`client/src/test/goalPagesBoundary.test.ts`**: confirm the existing `goal-styled` entry for
  `components/referrer-review/VouchEvidence.tsx` covers the new mount (it is already mounted by
  the moved queue page); change it only if the boundary test asks for it.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep every other conversation, queue, review-email, accept and evidence behavior, copy, privacy
rule and the shared component itself unchanged. No server, schema, migration, switch, environment
key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer:** on a pending request opened at `/conversation/:id` (direct ask, delivered
  waiting ask, claim) the deciding page shows the same pinned work, verified past employers and
  AI brief as the queue detail, at 320, 390 and 1280.
- **Truth:** the data and copy are the shared `VouchEvidence` section's own: the send-time pinned
  snapshot, the "address, not employment" note and the brief's labels; no score, rank or verdict.
- **Privacy:** identical to the queue detail; before acceptance there is no seeker name and no
  file name; the raw resume and work emails never reach the component (D-019(e)).
- **Failure stays honest:** loading, empty, error, offline and retry come from the shared
  component; switch off renders nothing and requests nothing.
- **No new cost or risk:** one existing component mounted in one existing deciding block; no
  server, payload or switch change.

## Acceptance

- Red-first tests; affected conversation, evidence and boundary suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head (D-082).
- After deploy, a signed-in referrer on a pending direct or assigned request at
  `/conversation/:id` at 1280 and 390 sees the Evidence section (pinned work, verified
  past-employer domains with the note, AI brief state) before Accept & connect.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `29163acb2`, web `194643ed1`):
  `GET https://skipwait.me/conversation/1` answers 200;
  `GET https://skipwait.me/api/company-referrals/1/evidence` signed out answers 401
  `{"error":"Sign in with your work email to review this request"}`;
  `GET https://skipwait.me/api/company-referrals/1` signed out answers 401
  `{"error":"Sign in to view this request"}`.
- Code read 20 Dec 2026 (main `c507cf05b`):
  `client/src/pages/conversation/ReferrerConversation.tsx:16-41,173,242-252,366-384,403`;
  `client/src/lib/threadApi.ts:55-71,179-226`;
  `client/src/pages/MyCompanyInbox.tsx:182,275,370,381,387,416,572-574`;
  `client/src/components/referrer/ClaimedReview.tsx:120`;
  `server/vouchEvidenceService.ts:53-59`;
  `server/db.ts:3163,3694,4365,4760,5193-5202`.
- D-572, D-886, D-475, D-517, D-480, D-425, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-conversation-evidence: in progress — new-provider-19/deepseekv4.1-flash-1214 · a289 — 2026-12-20 — branch agent/queue/refer-conversation-evidence.
- 20 Dec 2026 (new-provider-19/deepseekv4.1-flash-1214 · a289): implemented in 901605b4b — `client/src/pages/conversation/ReferrerConversation.tsx` imports `VouchEvidence` and renders `{deciding ? <VouchEvidence requestId={request.id} /> : null}` beside `PostRulesReview` (same placement as the queue detail); `client/src/pages/referralConversation.test.tsx` `stubFetch` answers `/evidence` with an empty payload (the deciding page now mounts the section). Red-first `client/src/pages/conversation/ReferrerConversation.evidence.test.tsx` (3 tests: deciding pending request fetches `/api/company-referrals/601/evidence` and renders pinned work, the verified past-employer domain with the exact note and the AI brief labels; accepted, passed and colleague-held requests render no evidence block; switch off renders nothing and makes no request) pass; evidence + related suites 117/117 and conversation suites 163/163 pass; `goalPagesBoundary.test.ts` 83/83 passes with the existing `VouchEvidence.tsx` `goal-styled` entry. `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 27,672 passed / 70 skipped with 7 failures that pass alone (3 known macOS script flakes: branchHygiene, syncClone, syncTidy; 4 load flakes: resumeAutofill, vouchEvidenceRoutes x2, otpLogin). Live readback pending the merge and deploy.
- 20 Dec 2026: registered by CEO review (D-899), 2026-12-20.
