# REFER-claimed-review-zero-files: the claimed review blocks approval after the seeker removed every resume

**Registration only · 26 Dec 2026 · `todo` · Tier 2 · P1 (named by D-1282).** [D-1282](../decisions/D-1282.md) · `agent/queue/refer-claimed-review-zero-files` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens a waiting request from their private review screen after the job seeker removed their resume. The screen says a document is required before the request can be submitted and disables Approve even after they answer how they know the candidate and tick the official-process line. The request is already submitted, the seeker removed the file themselves, and the same acceptance works from the queue and the email review link; the review screen should not invent a dead end or state something untrue.

## Evidence (26 Dec 2026; main `fa77198a3`; ASK-resume-remove merged `2737201df`)

- **The zero-file pending state is reachable.** `ASK-resume-remove` (D-1263) added `DELETE /api/documents/:attachmentId` (`server/privateReferralRoutes.ts:842`) and `removeOwnedReferralAttachment` (`server/db.ts:1633`): the route deletes the attachment row and its stored object and keeps the request in its state; no remaining-count or status check stops the seeker removing the only resume. The seeker's conversation page offers "Remove resume" for every attached file (`client/src/pages/conversation/SeekerConversation.tsx:217-240`).
- **The pending claimed review receives `attachments: []`.** `buildClaimedAskDetailView` (`server/referrerAskView.ts:79-107`) sends locked attachments for a pending request (`toLockedAskAttachment`, `:95`) and carries `resumeRemoved` only once accepted (`:102`, pinned by `server/referrerAskView.test.ts` "before acceptance the flag is never shown").
- **The client blocks approval and shows false copy.** `client/src/components/referrer/ClaimedReview.tsx:75-79`: `approveBlocked` is `!attachments.length ? "A document is needed before approving this request." : ...`, and `:100` passes it as `GoalButton disabledReason`, so Approve can never fire. `:247` renders "A document is required before this request can be submitted." when `received.length === 0`.
- **The server and the sibling accept paths do not require an attachment.** `POST /api/company-referrals/:requestId/review` (`server/privateReferralRoutes.ts:1916`), `/one-click-review` (`:1935`) and `/api/referrer-review-links/:linkToken/decision` (`:1980`) require the ethics confirmation and vouch answer only. The queue accept step (`client/src/pages/MyCompanyInbox.tsx:285`) checks no attachment count; the email-review page shows "No files attached" (`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:407`) and enables Accept on vouch + ethics only (`:430-441`); the invite page says "No files are attached." and still allows claiming (`client/src/pages/AskInviteLink.tsx:244`); the referrer home omits the count at zero (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:115-131`).
- **Proof of the block.** A temporary vitest render of `ClaimedReview` with `{ ...base, attachments: [] }` shows "0 attached" and "A document is required before this request can be submitted."; after choosing "I know their work" and ticking the official-process box the Approve button still has `aria-disabled="true"` and clicking it does not call `onDecide` (1/1 passed, 26 Dec 2026, main `fa77198a3`). The existing suite pins the zero-file copy at `claimedReview.test.tsx:156`, and its approve-enable test uses one locked file.
- **The referral-request email now lands on this screen.** `REFER-door-arrival-return` (D-1269) merged on 26 Dec 2026 (`303fd65af`, PR #5682): `client/src/lib/referrerSignIn.ts:29-38` carries an arrival link's request into sign-in as `/referrer?request=<id>`, and `GoalReferrer` renders `ClaimedReview` for it, so the email link reaches this blocked screen directly.
- No row or open PR covers it (board 1,571 rows and open pull requests checked 26 Dec 2026). `ASK-resume-remove` (D-1263) is the change that makes the state reachable; `REFER-door-arrival-return` (D-1269) now routes the email there; `A11Y-appshell-one-main` and the other referrer rows do not touch this screen.

## What to build (`owns`)

- **`client/src/components/referrer/ClaimedReview.tsx`**: remove the `!attachments.length` branch from `approveBlocked` (`:75-79`) so Approve is blocked only by `handedOff`, the missing vouch answer or the missing official-process tick, matching the server, `/queue` and the email-review page. Replace the zero-attachment line at `:247` ("A document is required before this request can be submitted.") with a truthful line such as "No resume attached." Keep the `N attached` count, the "Resume ready after acceptance" branch for locked files, the refusal to fetch anything pre-acceptance, and `resumeRemoved` staying accepted-only (D-1263).
- **`client/src/components/referrer/claimedReview.test.tsx`** (red first): a pending request with `attachments: []` renders the truthful zero-file line and never "A document is required before this request can be submitted."; after choosing a vouch answer and ticking the official-process box Approve is enabled and calls `onDecide(true)`; the existing locked-file, accepted, access-ended, decline and handoff tests are unchanged.
- **This packet**, **`docs/plans/tasks/1479-REFER-claimed-review-zero-files.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: server routes, the accepted view's `resumeRemoved` line, `/queue`'s accept flow, the email-review page, the invite page, the seeker's removal UI or its warning, D-1263's accepted-only flag, and any change to routes, data, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer, desktop and phone:** a pending claimed review with zero attachments renders plainly and Approve works after the vouch answer and the official-process tick; the normal locked-file review is unchanged.
- **Accessibility:** the Approve button's disabled-reason text no longer carries the false document line; focus order and the one primary commit are unchanged.
- **Truth (D-153):** no sentence claims the request was not submitted or that a document is required when the seeker cannot add one to a submitted ask.
- **Empty and error states:** zero attachments is the new state and reads plainly ("No resume attached."); the existing loading, error, resume-removed-after-acceptance and access-ended states are unchanged.

## Acceptance

- Red-first `client/src/components/referrer/claimedReview.test.tsx` fails before the change and passes after; the full `claimedReview.test.tsx` suite passes.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- D-1263 (`ASK-resume-remove`; PR #5641, merge `2737201df`), `server/privateReferralRoutes.ts:842,1916,1935,1980`, `server/db.ts:1633`, `server/referrerAskView.ts:95,102`, `server/referrerAskView.test.ts`, `client/src/components/referrer/ClaimedReview.tsx:75-79,247`, `client/src/components/referrer/claimedReview.test.tsx:156`, `client/src/pages/MyCompanyInbox.tsx:285`, `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:407,430-441`, `client/src/pages/AskInviteLink.tsx:244`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:115-131`, `client/src/pages/conversation/SeekerConversation.tsx:217-240`.
- D-1263, D-1269, D-1275, D-1277, D-437, D-153, D-434, D-200, D-085.

## Status

- REFER-claimed-review-zero-files: todo — registered by the CEO review (docs only, D-1282); no build yet.
- REFER-claimed-review-zero-files: re-synced to D-1289 (D-202) — new-provider-18/deepseekv4.1-flash-1214 · b234 — 2026-12-26 — read D-1280–D-1289 in full: D-1282 is this registration review and matches the packet; D-1281 (`REFER-request-verify-return`) and D-1286 (`REFER-otp-landing-repeat`) are sibling referrer rows on other files, and D-1280, D-1283–D-1285 and D-1287–D-1289 register or rule on other rows; none changes this packet's scope, owns or acceptance; no code change. `syncedTo: D-1289`.
- REFER-claimed-review-zero-files: in progress — DeepSeek V4.1 Flash 1214 · 48e3 — 2026-12-26 — branch agent/queue/refer-claimed-review-zero-files
- REFER-claimed-review-zero-files: done — c94c91214 — DeepSeek V4.1 Flash 1214 · 48e3 — 2026-12-26 — red-first `claimedReview.test.tsx` (zero-file pending review reads "No resume attached.", Approve enables on vouch + official-process tick and calls `onDecide(true)`; 19/19); `ClaimedReview.tsx` drops the `!attachments.length` guard and the false "document required" line; PR #5757 CI green on `556c017bd` (typecheck, unit shards 1-3, e2e 4/4, production build, queue checks); local `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; local full vitest 33,191 passed / 42 timing failures under load ~140 (CI unit shards green on the same head).
