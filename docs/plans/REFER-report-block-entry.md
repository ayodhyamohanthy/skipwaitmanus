# REFER-report-block-entry: the referrer's conversation "Report or block" link drops the ask

| Field | Value |
|---|---|
| Task / tier | `REFER-report-block-entry` / Tier 2 |
| Lane / branch | `refer-report-block-entry` / `agent/queue/refer-report-block-entry` |
| Packet | `docs/plans/REFER-report-block-entry.md` |
| Depends on | none |
| Tracked issue | none open (filed with this packet) |
| Checked | main `9b2c34d69`, D-984 |

## Why

On the seeker's conversation page the "Report or block" link carries the ask id when the
request is accepted, so `/report?request=<id>` offers "Also block this person" and files the
safety report with `referralRequestId` (D-278, `CONV-report-entry`, landed):

- `client/src/pages/conversation/SeekerConversation.tsx:269`:
  `href={isAccepted(request) ? \`/report?request=${request.id}\` : "/report"}`

The referrer's conversation page never got the other half of the same rule:

- `client/src/pages/conversation/ReferrerConversation.tsx:433` renders the footer link
  `Report or block` with `href="/report"` for every state, including an accepted request.
- `client/src/pages/goal/support/GoalReport.tsx:69-73` reads `request` from the URL and `:139`
  stores it as `reportRequestId`; the "Also block this person" toggle renders only when
  `reportRequestId` is present (`:247-253`), the submit body sends `referralRequestId` only then
  (`:176`), and without it the page shows `NO_CONTEXT_BLOCK_NOTE` (`:55`), "Blocking isn't
  available on this report. You can still file it, keep the reference it gives you, and contact
  support with that reference." The live `/report` page still tells every visitor "With a
  conversation open, you can also block the person."

The server already supports both participants; the gap is only the referrer's href:

- `server/blocksRoutes.ts:77-85` `defaultFindCounterpart(userId, referralRequestId)` accepts either
  `jobSeekerId === userId` or `referrerId === userId` and returns the other participant;
  `POST /api/blocks` (`:168-222`) blocks by `referralRequestId`.
- `server/db.ts:1279-1328` `createSafetyReport` accepts a report from either participant
  (`:1296-1299`, `You can only report conversations you are part of`) and snapshots up to 50
  messages between reporter and counterpart into the moderation evidence (`:1316-1327`).
- A referrer has no other block affordance in the app: the only client `POST /api/blocks` is in
  `GoalReport.tsx:154`; Settings' `BlockedPeoplePanel`
  (`client/src/pages/goal/settings/privacyPanels.tsx:25-45`) only lists and removes blocks through
  `GET /api/blocks/mine` and `DELETE /api/blocks/:id` (`client/src/components/settings/settingsApi.ts:192-196`),
  with no add form. `ChatMoneyGuard.tsx` files reports only, never blocks.

Live reads, 21 Dec 2026 (main `9b2c34d69`):

| Call | Answer |
|---|---|
| `GET https://skipwait.me/report` | `200`; HTML carries "With a conversation open, you can also block the person." |
| `GET https://skipwait.me/report?request=1` | `200` |
| `GET https://skipwait.me/conversation/1` | `200` (signed-out shell) |

The signed-in referrer footer is a code read on `9b2c34d69`, not a signed-in live capture.

What a referrer hits: a referrer in an accepted conversation with a seeker who is harassing them
or asking for money sees "Report or block", clicks it, and lands on `/report` with no "Also block
this person" toggle — they cannot block the seeker from the product UI, and the report they file
carries no `referralRequestId`, so the admin queue gets no thread evidence snapshot. Their report
does not fail; it is just less useful and the block is unavailable.

D-278 registered and landed the seeker side only. Its packet §9 deferred the referrer-side rules
(K/G) to a future step while `D-048-p3-conversation` (#831) was held; `D-048-p3-conversation` and
the kit retirement `D-048-K-kit` are now done, so the goal conversation page is the live page and
the referrer half is still open. No open row, packet or pull request covers it (assignments and
open PRs checked 21 Dec 2026): `REFER-claimed-review-ethics` (D-970) is the claimed review accept
step; `REFER-conversation-rules` (D-886) and `REFER-conversation-evidence` (D-899) are different
conversation surfaces; `AGENT-ACT-blocks` (D-722) is the agent API for blocks.

## What to build (`owns`)

- **`client/src/pages/conversation/ReferrerConversation.tsx`**: change only the footer link at
  `:433` from `href="/report"` to
  `accepted && !passed ? "/report?request=" + request.id : "/report"`, reusing the
  existing `accepted` at `:168` (`isAccepted(request) && !steppedBack`) and the existing `passed`
  prop. Never use a user id, viewer id, `referenceId`, candidate name or `publicRef` in the href.
  Keep the link label, copy, styles, `Share proof` link, and every other surface unchanged.
- **`client/src/pages/conversation/referrerReportEntry.test.tsx`** (new, red first; scaffold from
  `client/src/pages/conversation/reportEntry.test.tsx` and `ReferrerConversation.goal.test.tsx`):
  request id `601`, viewer `77`, `role: "referrer-claimed"`, accepted state
  (`status: "approved"`, `referrerId: 77`) → the "Report or block" link's `href` is
  `/report?request=601`; `intro_made`, `interview`, `offer` and `closed` → the same; pending
  (`status: "pending", referrerId: null`, `referrer-pending`) → `/report`; claimed-not-accepted
  (`status: "pending", referrerId: 77`, `referrer-pending`) → `/report`; stepped back
  (`steppedBack: true`, accepted request) → `/report`; passed (`passed: true`) → `/report`; a
  withdrawn or declined request with `referrerId: null` → `/report`; every href matches
  `^/report(\?request=601)?$` and never contains `77` or the reference id. The tests must fail on
  the current bare `href="/report"` before the fix.
- **`e2e/report-from-conversation.e2e.ts`**: extend the existing journey without changing its
  seeker steps or block-last order: after the seeded referrer accepts on `/queue` and the
  conversation is open, assert the referrer's "Report or block" link has
  `href="/report?request=<id>"`; open it and assert "Also block this person" is visible (do not
  submit a referrer block or report in this shared journey). Keep the existing seeker report,
  admin evidence read and seeker block-last steps intact.
- **Proof**: red-first failing count on the new component test, then green; focused Vitest
  (`referrerReportEntry.test.tsx`, `ReferrerConversation.goal.test.tsx`, `reportEntry.test.tsx`),
  `pnpm check`, and the `e2e journeys` job with the extended journey green. No visual change, so no
  new capture is required; note the phone and desktop reading are unchanged.

## Never

- Change `/report`, `GoalReport.tsx`, the server block or safety-report routes, the seeker
  conversation rule (`SeekerConversation.tsx:269`), the report copy, the support copy, the
  block-last order, or the D-278 seeker tests.
- Offer the context link before acceptance (pending, claimed-not-accepted, passed, stepped back,
  withdrawn, declined, expired) — the referrer must not be able to block someone they have not
  been connected to (the D-278 rule rejected the pre-acceptance link).
- Add a schema, migration, route, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Status

- `REFER-report-block-entry`: in progress — DeepSeek V4.1 Flash · b94b — 2026-12-21 — branch agent/queue/refer-report-block-entry
- `REFER-report-block-entry`: done — `742439c6e` — DeepSeek V4.1 Flash · 2daa — 2026-12-23 — verification re-sync: [PR #4241](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4241) (head `59ae6fc9d`, merged 2026-12-21T09:23:02Z) required CI green ([run 50734883490](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50734883490), all four e2e shards passed, including the referrer link/toggle journey). The merge is in main and in live web build `e65530e26`; live `/report?request=1` and `/conversation/1` return 200. The signed-in referrer path is covered by that e2e; no signed-in production capture was taken (pipeline-only credentials), and the two-journey live-device workflow does not cover this path. No visual change, phone and desktop reading unchanged; row marked done.
