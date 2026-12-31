# REFER-queue-conversation-back-link: a conversation opened from the Referral queue says "Inbox" and goes to /inbox

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-11000.md) · `agent/queue/refer-queue-conversation-back-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on the Referral queue `/queue` taps a claimed request row, `Read next request`, J/K, or accepts a request. They land on `/conversation/<id>?from=inbox`, whose Back link says "Inbox" and goes to `/inbox` (the conversations inbox) — not the Referral queue they came from, even though the queue pane's own phone back link says "Referral queue" → `/queue`.

## Evidence (29 Dec 2026, origin/main `65b48e654`; code read)

- **The queue's six conversation navigations carry `?from=inbox`.** `client/src/pages/MyCompanyInbox.tsx:269` (`/queue?request=<id>` auto-open of a claimed/non-pending row), `:305` (`accepted()` after accepting), `:375` (J/K keyboard move), `:496` (`Read next request`), `:513` (row tap on a claimed row) and `:544` (detail pane next/previous) all call `go(\`/conversation/${id}?from=inbox\`)`.
- **`from=inbox` means `/inbox`.** `client/src/pages/ReferralConversation.tsx:29-33` sets `returnPath = …get("from") === "inbox" ? "/inbox" : role === "referrer-pending" || role === "referrer-claimed" ? "/queue" : "/requests"`. `client/src/pages/conversation/ReferrerConversation.tsx:206-209` renders the back link `href={returnPath}` with `{returnPath === "/inbox" ? "Inbox" : "All requests"}`, and the same `returnPath` is the only commit on its passed/stepped-back/colleague-held/closed states (`:303`).
- **The queue is not the inbox.** `client/src/App.tsx:347-348` routes `/inbox` to `UnifiedInbox` and `/queue` to `MyCompanyInbox`; the queue's own detail pane has `phoneBack={{ href: "/queue", label: "Referral queue" }}` (`MyCompanyInbox.tsx:622`).
- **D-853's rule.** `ReferralConversation.tsx:29-30` (D-853, row `REFER-conversation-back-link` 1281, done): a referrer returns to the queue when a link carries no `from=inbox`; an Inbox-opened conversation returns to the Inbox for both roles. The queue page is not the Inbox, yet it marks every conversation it opens as Inbox-opened.
- **Existing pins disagree.** `client/src/pages/myCompanyInbox.auth.test.tsx:124,151`, `myCompanyInbox.acceptStep.test.tsx:112`, `myCompanyInbox.goalReview.test.tsx:289,404,413` and `myCompanyInbox.vouch.test.tsx:70,78,86` assert `go("/conversation/<id>?from=inbox")`; `client/src/pages/referralConversation.test.tsx:304-352` pins the D-853 rule (no `from=inbox` → `/queue`, `from=inbox` → `/inbox`).
- **Not covered** (29 Dec 2026, origin/main `65b48e654`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): `REFER-conversation-back-link` (D-853, done) added the role-aware return path but left the queue's `from=inbox`; `REFER-queue-request-return` / `REFER-queue-bare-verify-return` (D-1356, D-2002) cover the queue's sign-in/verify return URLs; `REFER-conversation-unverified-gate` (D-1407, done) keeps `?from=inbox` through `/verify`; no row, packet, decision or open pull request names the queue-to-conversation `from=inbox` mark or the "Inbox" label on a queue-opened conversation.

## What to build (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/referralConversation.test.tsx`, `client/src/pages/myCompanyInbox.auth.test.tsx`, `client/src/pages/myCompanyInbox.acceptStep.test.tsx`, `client/src/pages/myCompanyInbox.goalReview.test.tsx`, `client/src/pages/myCompanyInbox.vouch.test.tsx`, `e2e/mobile-app-shell-release.e2e.ts`, `e2e/mobile-install-release.e2e.ts`, `e2e/mobile-v2-release.e2e.ts`, this packet and its row file.

- In `MyCompanyInbox.tsx`, remove `?from=inbox` from the six conversation navigations (`:269`, `:305`, `:375`, `:496`, `:513`, `:544`) so a conversation opened or accepted from the Referral queue uses the D-853 referrer return `/queue`. Leave every other `from=inbox` untouched (the Inbox rows in `client/src/components/inbox/inboxThreads.ts:142`, `/verify` return paths).
- In `ReferrerConversation.tsx:209`, label the `/queue` back link "Referral queue" (keep "Inbox" for `/inbox` and "All requests" for `/requests`); keep `active` and the passed/stepped-back/colleague-held/closed state links on the same `returnPath`.
- Red-first pins: update the pinned `go("/conversation/<id>?from=inbox")` assertions in the four `myCompanyInbox.*` suites to the no-query path (fail before), and add a `referralConversation.test.tsx` case for a referrer conversation without `from=inbox` whose back link and passed-state link read "Referral queue" → `/queue` (fails before: "All requests"), keeping the `from=inbox` → "Inbox" and seeker `/requests` pins green.
- e2e pins (added 30 Dec 2026 after PR #7206's failed e2e shards 2/4 and 3/4): the three mobile release journeys that accept from `/queue?request=<id>` also pinned the old URL — `e2e/mobile-app-shell-release.e2e.ts:426` (and its back-link regex at :429), `e2e/mobile-install-release.e2e.ts:252` and `e2e/mobile-v2-release.e2e.ts:315` — so they move to the no-query conversation URL and the `Referral queue|Inbox` back-link label. The inbox row links (`e2e/referrer-mark-referred.e2e.ts`, `e2e/devices/journeys.ts`) stay `from=inbox`.
- **Not in scope:** no server, API, route, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change; no change to inbox row URLs or email links.

## 10/10 precheck (D-437)

- **Truth (D-153):** the back label matches the page it opens; no copy outside the one label changes.
- **Any entry path:** a conversation opened from `/queue` (row, `/queue?request=<id>`, Read next, J/K, accept, previous/next) returns to `/queue`; one opened from `/inbox` still returns to `/inbox`; a seeker keeps `/requests`; email/Find-candidates links without `from=inbox` already return `/queue` (D-853).
- **Accessibility and phone rules:** same link role, height (min-h-11) and focus order; only the label text and href change.
- **Empty, error, offline:** unchanged.
- **Privacy:** no new read, link parameter or personal data.

## Acceptance

- Red-first tests fail before and pass after: the four `myCompanyInbox.*` suites assert the no-query conversation path, `referralConversation.test.tsx` asserts "Referral queue" → `/queue` for a referrer conversation without `from=inbox`, and the D-853 `from=inbox` → "Inbox" and seeker `/requests` pins stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused vitest on the five test files, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `65b48e654`: `client/src/pages/MyCompanyInbox.tsx:269,305,375,496,513,544,622`; `client/src/pages/ReferralConversation.tsx:29-33`; `client/src/pages/conversation/ReferrerConversation.tsx:206-209,303`; `client/src/App.tsx:347-348`; `client/src/components/inbox/inboxThreads.ts:142`.
- Tests: `client/src/pages/myCompanyInbox.auth.test.tsx:124,151`; `myCompanyInbox.acceptStep.test.tsx:112`; `myCompanyInbox.goalReview.test.tsx:289,404,413`; `myCompanyInbox.vouch.test.tsx:70,78,86`; `client/src/pages/referralConversation.test.tsx:304-352`.
- Decisions: D-853, D-1356, D-153, D-437, D-434, D-200, D-085, D-515. Rows: `REFER-conversation-back-link` (1281, done), `REFER-conversation-unverified-gate` (1653, done).

## Status

- REFER-queue-conversation-back-link: done — 7828a4a518 — DeepSeek V4.1 · 156d — 2026-12-30 — branch agent/queue/refer-queue-conversation-back-link (merged with main 65de5e646e as 22018a5ed1): `MyCompanyInbox.tsx` drops `?from=inbox` from the six conversation navigations (lines 340, 401, 480, 601, 619, 650) so a queue-opened conversation returns to `/queue`; `ReferrerConversation.tsx` labels the `/queue` back and state links `Referral queue`, keeping `Inbox` for `/inbox` and `All requests` otherwise. Red-first: the five suites failed 15/126 before and pass 126/126 after on the merged head; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; PR #7206's e2e shards 2/4 and 3/4 pinned the old `?from=inbox` URL in three mobile release e2e journeys (`mobile-app-shell-release.e2e.ts:426,429`, `mobile-install-release.e2e.ts:252`, `mobile-v2-release.e2e.ts:315`), now moved to the no-query URL and `Referral queue|Inbox` label; required CI and the live readback are unverified until the PR lands.
