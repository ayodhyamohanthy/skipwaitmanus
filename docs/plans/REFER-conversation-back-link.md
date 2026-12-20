# REFER-conversation-back-link: a referrer who opens a conversation without `from=inbox` gets "All requests" pointing at the seeker's `/requests` page

| Field | Value |
|---|---|
| Task / tier | `REFER-conversation-back-link` / Tier 2 |
| Lane / branch | `refer-conversation-back-link` / `agent/queue/refer-conversation-back-link` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `22e0c47bd`, D-853 |

## Why

`ReferralConversation` computes one return path for both roles from the query string alone:
`client/src/pages/ReferralConversation.tsx:23` sets `returnPath = "?from=inbox" ? "/inbox" : "/requests"`. `/requests`
is the seeker's "My referrals" page (`client/src/pages/MyRequests.tsx:152,280`: "Get your referral requests
answered.", pageTitle "My referrals"), with no role redirect for a referrer. When the role is a referrer
(`referrer-pending` or `referrer-claimed`), `ReferrerConversation` renders that `returnPath` as the back link
"All requests" (`client/src/pages/conversation/ReferrerConversation.tsx:141-143`) and as the only commit on
the passed, stepped-back, colleague-held and closed states (`:236-237`, `<Link href={returnPath}>All requests</Link>`).
Its own tests pass `returnPath: "/queue"` for referrers (`client/src/pages/referralConversation.outcomes.test.tsx:70`,
`client/src/pages/conversation/ReferrerConversation.packet.test.tsx:34`), so the intended referrer destination is
the queue.

A referrer arrives at `/conversation/:id` without `from=inbox` from at least three links:

1. **The pre-accept question reply email** (sent to the referrer): `server/preAcceptQuestionStore.ts:441` sets the
   reply recipient to the referrer's canonical person, `:526` builds `${origin}/conversation/${question.referralRequestId}`,
   and the email says "Open the request to review it and choose Accept or Pass" (`:528-529`).
2. **The outcome-capture prompt email for a referrer:** `shared/outcomeCapture.ts:142` sets
   `href: /conversation/${input.requestId}` and `server/outcomeCapture.ts:148` turns it into the email link
   ("Any news on the person you referred at {company}?").
3. **The "Open the referral request" link on the referrer's Find candidates page** for an accepted interest:
   `client/src/pages/goal/referrer/FindCandidates.tsx:379`.

The signed-out conversation gate already notes this ("referrer reply emails link to /conversation/<id> without
from=inbox", `client/src/pages/conversation/SeekerConversation.tsx:298`) and offers the work-email sign-in beside
the seeker one (D-716), but the signed-in referrer's back link and "All requests" CTA were never made role-aware.

### Evidence (main `22e0c47bd`, live API `f3d46a346…`, live web `aa70aba2f…`, 20 Dec 2026)

- Live 20 Dec 2026: `GET https://skipwait.me/api/health` → `commitSha f3d46a346ffbe56c676bb71ca6348ae82a980976`,
  `schemaReconciled: true`, `schemaReconcileState: "ready"`; `<meta name="git-commit">` on `/` →
  `aa70aba2f102561d3ee2c478f0fdb0a87846035f`; every file below is identical between both live SHAs and main
  `22e0c47bd` (`git diff` empty).
- Fixture (temporary Vitest test on `ReferralConversation`, then deleted; referrer preview at `/conversation/601`):
  - without the query: `All requests` link href = **`/requests`** (the seeker's My referrals);
  - with `/conversation/601?from=inbox`: back link label `Inbox`, href = `/inbox`.
- Code: `client/src/pages/ReferralConversation.tsx:23,92,118,145`;
  `client/src/pages/conversation/ReferrerConversation.tsx:141-143,236-237`; `client/src/pages/MyRequests.tsx:152,280`;
  `client/src/pages/conversation/SeekerConversation.tsx:274-300`; `server/preAcceptQuestionStore.ts:441,526-529`;
  `shared/outcomeCapture.ts:142`; `server/outcomeCapture.ts:148`;
  `client/src/pages/goal/referrer/FindCandidates.tsx:379`.

### Duplicate check

Board and open pull requests checked 20 Dec 2026: no open row or PR covers the signed-in referrer conversation
return path. `REFER-inbox-conversation-signin` and D-716 cover the signed-out gate sign-in; `REFER-review-link-dead-end`
covers `/email-review/:token`; `AUTH-referrer-passkey-gates` (D-838) covers the gates' passkey. None changes
`returnPath` when signed in.

## What to build (`owns`)

- **`client/src/pages/ReferralConversation.tsx`**: compute the return path from role and query together:
  - `?from=inbox` keeps `/inbox` for both roles (unchanged);
  - a referrer role (`referrer-pending` or `referrer-claimed`) without `from=inbox` returns to `/queue`;
  - a seeker role, and the signed-out/unknown role gate, keep `/requests` without `from=inbox` (unchanged).
  Pass the role-aware `returnPath` to `ReferrerConversation`; its existing back link and "All requests" CTA then
  reach the referrer's queue. Keep the signed-out `ConversationSignInGate` behaviour and its sign-in links unchanged.
- **Tests (red first) in `client/src/pages/referralConversation.test.tsx`**: at `/conversation/601` with no query and a
  referrer response, the back link and the passed/stepped-back "All requests" CTA point to `/queue`; with
  `?from=inbox` they stay `/inbox`; a seeker at `/conversation/601` still has `/requests`. Existing tests stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No server, schema, migration, API shape, route, switch, environment key, dependency, provider, price, money, login,
identity, privacy, legal-text or ranking-order change. No URL in any email or link changes; the fix is in the
conversation page's own back destination for a signed-in referrer.

## 10/10 precheck (D-437)

- Any referrer opening a conversation from the pre-accept question email, the outcome-capture email or Find
  candidates reaches `/queue` from "All requests"; from the Inbox or queue (with `from=inbox`) they still reach
  `/inbox`.
- Truth: the back label and destination agree for both roles; a seeker is never sent to the referrer queue and a
  referrer is never sent to the seeker's My referrals.
- Device: the existing link and button styles at 1280 and 390 are unchanged; only the destination changes.
- Failure stays honest: an unknown role (loading or signed out) keeps today's behaviour.
- No new cost or risk: one role-aware expression and focused regression tests; no new dependency or API.

## Acceptance

- Red-first `client/src/pages/referralConversation.test.tsx`; existing conversation, inbox, queue and referrer suites
  stay green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass. Live check after release: a signed-in referrer
  opening a conversation without `from=inbox` sees "All requests" → `/queue` (and `/inbox` when from the Inbox).

## Sources

- Fixture run 20 Dec 2026 on main `22e0c47bd` (temporary Vitest test `/tmp`-style file in the clone, then deleted):
  referrer preview at `/conversation/601` → `All requests` href `/requests`; at `/conversation/601?from=inbox` →
  `Inbox` href `/inbox`.
- Live 20 Dec 2026: `GET https://skipwait.me/api/health` → `commitSha f3d46a346ffbe56c676bb71ca6348ae82a980976`;
  `<meta name="git-commit">` on `/` → `aa70aba2f102561d3ee2c478f0fdb0a87846035f`.
- Code on main `22e0c47bd`: `client/src/pages/ReferralConversation.tsx:23,92,118,145`;
  `client/src/pages/conversation/ReferrerConversation.tsx:141-143,236-237`; `client/src/pages/MyRequests.tsx:152,280`;
  `client/src/pages/conversation/SeekerConversation.tsx:274-300`; `server/preAcceptQuestionStore.ts:441,526-529`;
  `shared/outcomeCapture.ts:142`; `server/outcomeCapture.ts:148`;
  `client/src/pages/goal/referrer/FindCandidates.tsx:379`.
- Decisions: D-716, D-467, D-549, D-838, D-153, D-437, D-434, D-085.

## Status

- REFER-conversation-back-link: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 83f2 — 2026-12-20 — branch agent/queue/refer-conversation-back-link. Commit b8a8b5c16: `ReferralConversation.tsx` derives `returnPath` from role and query (`from=inbox` → `/inbox`; referrer → `/queue`; seeker/signed-out → `/requests`); red-first tests in `referralConversation.test.tsx` (66/66) and 12 related files (145 tests) pass; `pnpm check`, token audit, migration lint, deploy triggers and build pass; full local Vitest running; no live proof yet.
