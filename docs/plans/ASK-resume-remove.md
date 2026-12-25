# ASK-resume-remove: a seeker can remove a resume from a live ask without withdrawing the ask

**Registration only · 25 Dec 2026 · `todo` · Tier 1.** [D-1263](../decisions/D-1263.md) · `agent/queue/ask-resume-remove` · no dependencies. Implementation needs a separate assignment.

**Human:** The resume is the person's; the ask is a request for a referral, not a transfer of a document. Today a seeker who wants their document gone has to withdraw the ask or erase the whole account, and "withdraw your request and start again" is the answer that reads worst in a privacy review. Under DPDP, withdrawal of consent does not come with losing your place in the queue.

## Evidence (25 Dec 2026, main `ed67bf8e6`)

Issue [#5439](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5439) (24 Dec 2026):

- `DELETE /api/documents/draft` (`server/privateReferralRoutes.ts:828`) clears a person's **unattached** resume uploads (`clearUnattachedResumeUploads`, `server/db.ts:1618`). Its only client caller is the start-fresh flow on `/start` (`client/src/pages/goal/start/GoalStart.tsx:75`).
- Account erasure covers documents: `server/privacyErasureSteps.ts:111` `deleteDocuments`.
- Uploads: `POST /api/documents`, `/raw`, `/opaque` and the chunked `/api/documents/uploads*`; reads: `GET /api/documents/:attachmentId` (`server/privateReferralRoutes.ts:832`).
- There is **no delete by document id**: `DELETE /api/documents/287` answers 404 because the route does not exist.
- The seeker's thread view carries `attachments: []` and only `attachmentCount` (`client/src/lib/threadApi.ts:209`), so the seeker's conversation page cannot show or remove their own attached resume (`client/src/pages/conversation/SeekerConversation.tsx`).
- The referrer's accepted view lists the attachments (`client/src/pages/conversation/ReferrerConversation.tsx:400-409`); `accessEnded` (`:198`) is the existing "document access has ended" state when a file has no url.
- `server/storage.ts` and `server/storageCloudflare.ts` expose put/get/signed-url/bytes and no delete.
- No row or open pull request covers it (board and open PRs checked 25 Dec 2026).

## What to build (`owns`)

- **Remove the bytes, keep the ask.** `DELETE /api/documents/:attachmentId` in `server/privateReferralRoutes.ts`: signed-in only (401), owner only (404 for another person's or a missing id — never an oracle), deletes the stored object and the `referralAttachments` row, keeps the `referralRequests` row and its state, records one `document.removed` activity event with no file name in the detail. A `server/db.ts` function `removeOwnedReferralAttachment(ownerId, attachmentId)` deletes the row and returns the `fileKey` for the storage delete; never deletes another owner's row; never touches the ask. A `storageDelete(relKey)` in `server/storage.ts` and `server/storageCloudflare.ts` (S3 `DeleteObjectCommand`), wired through `server/_core/index.ts`, removes the object; if the object delete fails the row is still removed and the failure is logged, not silent.
- **Tell the referrer the resume is gone, in the ask they are looking at.** The referrer's accepted view shows "Resume removed by the seeker" (or the existing `accessEnded` line) instead of a dead link or a stale copy: a `resumeRemoved` flag on the ask view (`server/referrerAskView.ts`, `shared/referrerAskView.ts`, `client/src/lib/threadApi.ts`, `client/src/pages/conversation/ReferrerConversation.tsx`), keeping the existing `accessEnded` behaviour.
- **The seeker's action and the warning before it.** On the seeker's conversation page, show the attached resume (file name) and a "Remove resume" action; before the removal, say what the referrer will see once it is gone (the ask stays; the referrer sees the resume is no longer available; a copy the referrer already downloaded cannot be recalled). Confirm step with the existing GoalButton/GoalNextStep pattern; loading/busy/error states; the ask stays.
- **Tests (red first)**: `server/privateReferralRoutes.integration.test.ts` (401 signed out, 404 for another person's document, 200 for the owner, the ask row and state unchanged, the attachment row and stored object gone, the activity event), `server/referrerAskView.test.ts` (the `resumeRemoved` flag), `client/src/pages/conversation/SeekerConversation.goal.test.tsx` (the remove action, the warning and the error state), `client/src/pages/conversation/ReferrerConversation.goal.test.tsx` (the "resume removed" line and no dead link).
- This packet, `docs/plans/tasks/1470-ASK-resume-remove.json` and `docs/plans/assignments.json` (the row, `node scripts/taskRows.mjs --write` canonical form).

## Never

- Do not withdraw, decline, expire or change the ask's state, credit, slot, deadline or delivery.
- Do not delete another person's document; do not make the route an oracle (404 for not-own and missing alike).
- Do not change the upload routes, the draft clear route, account erasure, the referrer's access rules (D-019(e)), privacy/legal text, prices, money, login, identity, schema, migration, switch, environment key, dependency or ranking order.
- Do not promise recall of a copy already downloaded.

## 10/10 precheck (D-437)

- **Truth (D-153):** the warning says exactly what the referrer will see and that a downloaded copy cannot be recalled; the referrer's view says the resume is gone instead of showing a dead link.
- **Privacy (D-019(e)):** the seeker's own document only; the referrer sees the removal in the ask they already hold, nothing else.
- **States:** loading, busy, error and offline on the seeker's action; the ask stays in every state.

## Acceptance

- A seeker removes a resume from a live ask; the ask stays in its state; the bytes and row are gone; the referrer's view says the resume is no longer available and shows no dead link.
- Red-first tests fail before and pass after; `pnpm check`, design-token audit, migration lint, deploy-trigger check, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change.

## Sources

- Issue [#5439](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5439) (24 Dec 2026).
- `server/privateReferralRoutes.ts:828,832`; `server/db.ts:1618`; `server/privacyErasureSteps.ts:111`; `server/referrerAskView.ts`; `shared/referrerAskView.ts`; `client/src/lib/threadApi.ts:209`; `client/src/pages/conversation/SeekerConversation.tsx`; `client/src/pages/conversation/ReferrerConversation.tsx:198,400-409`; `server/storage.ts`; `server/storageCloudflare.ts`.
- D-1263, D-437, D-153, D-434, D-200, D-085.

## Status

- ASK-resume-remove: in progress — new-provider-19/deepseekv4.1-flash-1214 · cae5 — 2026-12-25 — branch agent/queue/ask-resume-remove
