---
id: D-PENDING
date: 2026-12-26
status: active
affects: REFER-claimed-review-zero-files
---
**Register `REFER-claimed-review-zero-files`: a pending claimed request whose resumes the seeker removed cannot be approved on `/referrer?request=<id>` - `ClaimedReview` disables Approve with "A document is needed before approving this request." and prints "A document is required before this request can be submitted." for an already-submitted request, while the server, `/queue` and the email-review page all accept it (ASK-resume-remove, D-1263; changeable; rated 7/10).**

## (1) Evidence, 26 Dec 2026 (main `fa77198a3`; ASK-resume-remove merged `2737201df`)

**The zero-file pending state is reachable since ASK-resume-remove.** D-1263 added `DELETE /api/documents/:attachmentId` (`server/privateReferralRoutes.ts:842`) and `removeOwnedReferralAttachment` (`server/db.ts:1633`): it deletes the attachment row and its stored object and keeps the request in its state. There is no remaining-count or status check, so a seeker can remove the only resume from a live pending ask; the seeker's conversation page offers "Remove resume" for every attached file (`client/src/pages/conversation/SeekerConversation.tsx:217-240`).

**What the claimed review receives.** For a pending request `buildClaimedAskDetailView` (`server/referrerAskView.ts:79-107`) returns locked attachments (`toLockedAskAttachment`, `:95`) and carries `resumeRemoved` only once accepted (`:102`; pinned by `server/referrerAskView.test.ts` "before acceptance the flag is never shown"). A pending request whose only resume was removed therefore arrives as `attachments: []`.

**The client blocks an acceptance the server allows.** `client/src/components/referrer/ClaimedReview.tsx:75-79`: `approveBlocked = handedOff ? ... : !attachments.length ? "A document is needed before approving this request." : !vouch ? ... : !ethicsConfirmed ? ... : undefined`, and `:100` hands that to `GoalButton disabledReason`, so Approve can never fire. `:247` renders "A document is required before this request can be submitted." when `received.length === 0` - untrue for a request that is already submitted and under review.

**The server and the sibling accept paths do not require an attachment.** `POST /api/company-referrals/:requestId/review` (`server/privateReferralRoutes.ts:1916`), `/one-click-review` (`:1935`) and `/api/referrer-review-links/:linkToken/decision` (`:1980`) require the ethics confirmation and vouch answer only. The queue's accept step (`client/src/pages/MyCompanyInbox.tsx:285`) checks no attachment count; the email-review page shows "No files attached" (`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:407`) and enables Accept on vouch + ethics only (`:430-441`); the invite page says "No files are attached." and still allows claiming (`client/src/pages/AskInviteLink.tsx:244`); the referrer home simply omits the count at zero (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:115-131`).

**Proof of the block.** A temporary vitest render of `ClaimedReview` with `{ ...base, attachments: [] }` (main `fa77198a3`, 26 Dec 2026) shows "0 attached" and "A document is required before this request can be submitted.", and after choosing "I know their work" and ticking the official-process box the Approve button still has `aria-disabled="true"` and clicking it does not call `onDecide` (1/1 passed). The existing suite pins only the non-empty locked case: `claimedReview.test.tsx:156` asserts the zero-file copy, and the approve-enable test uses one locked file.

**The referral-request email now lands on this screen.** `REFER-door-arrival-return` (D-1269) merged on 26 Dec 2026 (`303fd65af`, PR #5682): `client/src/lib/referrerSignIn.ts:29-38` carries an arrival link's request into sign-in as `/referrer?request=<id>`, and `GoalReferrer` renders `ClaimedReview` for it, so the email link reaches this blocked screen directly.

**No row or open PR covers it** (board 1,571 rows and open pull requests checked 26 Dec 2026). `ASK-resume-remove` (D-1263) is the change that makes the state reachable; `REFER-door-arrival-return` (D-1269) now routes the email there; `A11Y-appshell-one-main` and the other referrer rows do not touch this screen.

## (2) Ruling

Register Tier 2 row `REFER-claimed-review-zero-files` (lane `refer-claimed-review-zero-files`, branch `agent/queue/refer-claimed-review-zero-files`, packet `docs/plans/REFER-claimed-review-zero-files.md`, task row `docs/plans/tasks/1479-REFER-claimed-review-zero-files.json`, `syncedTo: D-1279`, `dependsOn: []`, owns `client/src/components/referrer/ClaimedReview.tsx`, `client/src/components/referrer/claimedReview.test.tsx`, the packet, its task row file and `docs/plans/assignments.json`):

- **Approve needs only the vouch answer and the official-process tick.** Drop the `!attachments.length` branch from `approveBlocked` in `ClaimedReview.tsx` so the claimed review matches the server, `/queue` and the email-review page; the `handedOff` block, the vouch requirement and the ethics tick stay.
- **Truthful zero-file copy on the pre-acceptance review.** Where `DocumentReview` renders the zero-file line (`ClaimedReview.tsx:247`), replace "A document is required before this request can be submitted." with a truthful line matching the sibling surfaces (for example "No resume attached."). Keep the `N attached` count and the "Resume ready after acceptance" branch for locked files unchanged; do not start sending `resumeRemoved` before acceptance (D-1263 keeps it accepted-only).
- **Red-first tests in `claimedReview.test.tsx`:** a pending request with `attachments: []` renders the truthful zero-file line and never "A document is required before this request can be submitted."; after choosing a vouch answer and ticking the official-process box Approve is enabled and calls `onDecide(true)`; the existing locked-file, accepted, access-ended, decline and handoff tests are unchanged.
- No server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## (3) Why 7/10, and the case against

A referrer who opens the claimed review of a pending request after the seeker removed the last resume cannot approve it: the button stays disabled with a reason naming a document the seeker cannot re-add to a submitted ask, and the page says the request has not been submitted, while every other accept path allows the same acceptance. The fix is one guard and one line of copy with tests. Rated 7 not 8 because the state needs the seeker to remove every resume first and the normal review flow is untouched.

**Strongest counterargument:** before D-1263 the state could not happen (submit required at least one resume), so no referrer may hit it in practice yet, and blocking approval without a resume could be defended as "you cannot judge a candidate you could not read". Answer: the server and two sibling accept paths do not impose that rule, and the page's own copy is false for a submitted request; if the product wants a required-resume rule it belongs in the server and every path, not as a disabled button on one of three controls.

## (4) Unchanged

No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change in this registration. No report is rewritten; no block is lifted.

Affects tasks: REFER-claimed-review-zero-files
