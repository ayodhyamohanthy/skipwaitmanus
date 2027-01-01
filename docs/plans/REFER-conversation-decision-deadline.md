# REFER-conversation-decision-deadline: the referrer conversation page never shows the 48-hour decision deadline

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-25000.md) · `agent/queue/refer-conversation-decision-deadline` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens a pending request they claimed or were allocated from the queue and lands on `/conversation/<id>` to decide (Accept & connect / Pass privately). The request lapses to colleagues after 48 hours, and the queue row and `/referrer?request=<id>` both say "Decide within N hours" — the conversation page says nothing, because its pending view reads the preview, which carries no deadline.

## Evidence (29 Dec 2026, origin/main `19616f455e`; code read and a temporary vitest probe on the real `ReferrerConversation` and `loadThread`)

- **The rule.** D-038 (a): "A claim ('I'm on it') lapses after 48 h without an accept or decline (reminder at 24 h): the ask returns to colleagues and that claim spends no credit." `shared/referral.ts:107-108` `CLAIM_LAPSE_HOURS = 48`; `claimLapseAtMs` (`:115-117`) and `allocationLapseAtMs` (`:121-125`) add 48 h; `server/db.ts:5170-5215` enforces the lapse.
- **The queue row shows it.** `client/src/pages/MyCompanyInbox.tsx:113-118` renders "Decision due now" / "Decide within N hours", shown at `:512`; the server computes `decisionDueAtByRequest` at `server/db.ts:3960-3989`; pinned by `client/src/pages/myCompanyInbox.pendingStates.test.tsx:326-336`.
- **The claimed review shows it (D-4700).** `server/referrerAskView.ts:52-53,81-82,112-114` carries `decisionDueAt` for a pending request the viewer holds; `client/src/components/referrer/ClaimedReview.tsx:32-36,80,105` renders the same line at `/referrer?request=<id>`. D-4700 explicitly left the conversation page.
- **The queue sends a claimed pending row to the conversation.** `MyCompanyInbox.tsx:513` `const claimed = item.status !== "pending" || item.isClaimedByYou`; `:519` selecting a claimed row runs `go('/conversation/<id>?from=inbox')`; "Read next request" and J/K do the same (`:501-504`, `:381`, `:550`). The deciding state renders Accept & connect and Pass privately (`ReferrerConversation.tsx:310-313`).
- **The pending conversation reads the preview, which has no deadline.** `loadThread` (`client/src/lib/threadApi.ts:210-258`) tries `GET /api/company-referrals/:id/preview` first. The route (`server/privateReferralRoutes.ts:2254-2271`) returns `getUnclaimedCompanyReferralPreview` (`server/db.ts:4018-4052`), whose select list has no `decisionDueAt` and whose return (`:4049-4052`) adds only title, `sentViaAssistant`, attachments, `workItems` and rules facts. The query admits the viewer's own pending claim/allocation (`:4033`: `or(isNull(referralRequests.referrerId), eq(referralRequests.referrerId, userId))`), so that is the branch a claimed row takes. `previewSchema` (`threadApi.ts:61-75`) has no `decisionDueAt` and the preview branch (`:232-245`) maps none; the detail branch maps it (`:92,143,256`).
- **The conversation page renders no deadline.** `ReferrerConversation.tsx:262-265` still says "#831 F1: no decision deadline here. `GET /api/company-referrals/:id` serves buildClaimedAskDetailView, whose allow-list carries no decisionDueAt, so no client source can fill that line". `referrerPendingCopy` (`client/src/components/thread/threadModel.ts:98-104`) reads `createdAt`, which both thread branches set to `null` (`threadApi.ts:243,256`), so it renders only "No reply needed to pass — but a quick answer helps.".
- **Probe (29 Dec 2026, origin/main `19616f455e`, temporary vitest file, 2/2 failed = the gap; removed after the run):**
  1. `ReferrerConversation` with a pending request (id 601, referrerId 77) carrying `decisionDueAt` 30 h ahead → `queryByText(/Decide within/i)` is `null`.
  2. `loadThread` against a preview payload carrying `decisionDueAt` (no detail read) → the returned `referrer-pending` request's `decisionDueAt` is `undefined`.
- **Not covered** (29 Dec 2026, origin/main `19616f455e`; `docs/plans/rows/`, `docs/decisions/` and every open pull request checked): D-4700/row 4700 owns `ClaimedReview` only; `#831 F1` is the comment above; `REFER-conversation-*` rows cover focus, rules, evidence, step-up, touch targets, back link and accept fields, none the deadline; `myCompanyInbox.pendingStates.test.tsx` pins the queue line only.

## What to build (`owns`)

`server/db.ts`, `server/referralConversation.test.ts`, `client/src/lib/threadApi.ts`, `client/src/lib/threadApi.decisionDue.test.ts`, `client/src/pages/conversation/ReferrerConversation.tsx`, `client/src/pages/conversation/ReferrerConversation.goal.test.tsx`, this packet and its row file.

- **`server/db.ts`**: in `getUnclaimedCompanyReferralPreview`, when the pending row is the viewer's own (`referrerId === userId`), compute `decisionDueAt` by the same rule the inbox and claimed detail use — latest `claim` event → `claimLapseAtMs(claimedAt)`; else no pickup/release event and an active allocation slot for this viewer (`referralAvailabilitySlots.status = "allocated"`) → `allocationLapseAtMs(coverageVisibleAt)` — preferably via one shared helper with `getClaimedCompanyReferralDetail` so the two cannot drift. Return `decisionDueAt` for that viewer only, omitted when the viewer holds no claim/allocation.
- **`client/src/lib/threadApi.ts`**: add `decisionDueAt: z.string().nullish()` to `previewSchema` and map `decisionDueAt: request.decisionDueAt ?? null` in the preview branch of `loadThread`.
- **`client/src/pages/conversation/ReferrerConversation.tsx`**: render the queue's own deadline line ("Decision due now" / "Decide within N hours") beside the pending decision heading/reason when the request is pending and `decisionDueAt` parses to a valid timestamp; render nothing when absent, null or invalid (no invented deadline); replace the stale `#831 F1` comment with the served-field note. Accepted, passed, declined, stepped-back, colleague-held and message states unchanged.
- **Red-first tests**: `server/referralConversation.test.ts` (or the preview coverage it drives) — a pending request claimed by the viewer returns `decisionDueAt` from `getUnclaimedCompanyReferralPreview` / the preview route, and an unclaimed or unallocated row returns none; `client/src/lib/threadApi.decisionDue.test.ts` — `loadThread` keeps `decisionDueAt` from a preview payload; `ReferrerConversation.goal.test.tsx` — a pending request with `decisionDueAt` 30 h ahead shows "Decide within 30 hours", absent/null/invalid shows nothing, existing cases stay green.
- **Not in scope:** no change to the queue, claimed review, email-review page, login, money, identity, privacy rules, schema, migration, switch, environment key, dependency, price, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the line is the queue's own words for the same claim/allocation; absent, null or invalid values render nothing, never a guessed deadline.
- **Any referrer, any device:** 390, 320 and 1280 on `/conversation/<id>` with a pending payload carrying `decisionDueAt`; plain text in the existing decision block, no new control or dialog, 0 horizontal overflow.
- **Accessibility and phone rules:** no new target; the existing heading/reason and focus order are unchanged.
- **Empty, error, offline, other states:** accepted, passed, declined, stepped back, colleague-held, loading and load-error states are unchanged; a non-holder's pending request carries no deadline and renders none.

## Acceptance

- Red-first pins fail before (conversation shows no "Decide within"; `loadThread` drops the field; preview returns none) and pass after; all named files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused vitest files and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/conversation/<id>` with a pending payload carrying `decisionDueAt` 30 h ahead: "Decide within 30 hours" renders; absent/null renders nothing; 0 horizontal overflow.
- No server route shape beyond the allow-listed field for the viewer, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Never

- Do not compute or show a deadline for an unclaimed, released or accepted request; do not change `claimLapseAtMs` / `allocationLapseAtMs` or the 48-hour rule.
- Do not touch `ClaimedReview` (D-4700 already fixed it) or any login, money or privacy boundary.

## Sources

- Code on origin/main `19616f455e`: `shared/referral.ts:107-125`; `server/db.ts:3960-3989,4018-4052,5170-5215,5631-5648`; `server/privateReferralRoutes.ts:2254-2271`; `server/referrerAskView.ts:52-53,81-82,112-114`; `client/src/lib/threadApi.ts:61-75,92,143,210-258`; `client/src/pages/conversation/ReferrerConversation.tsx:262-265,310-313`; `client/src/components/thread/threadModel.ts:98-104`; `client/src/pages/MyCompanyInbox.tsx:113-118,381,501-504,512-519,550`; `client/src/components/referrer/ClaimedReview.tsx:32-36,80,105`; `client/src/pages/myCompanyInbox.pendingStates.test.tsx:326-336`.
- Vitest probe on the real `ReferrerConversation` and `loadThread`, 29 Dec 2026.
- Related rows and decisions: D-038, D-038-A, D-4700, D-1115, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-conversation-decision-deadline: in progress — DeepSeek V4.1 Flash · f4f0 — 29 Dec 2026 — branch agent/queue/refer-conversation-decision-deadline — implementing per packet; tests and build pending.
- REFER-conversation-decision-deadline: verification re-sync (D-986) — DeepSeek V4.1 Flash · 439e — 2026-12-30 — PR #6912 on agent/queue/refer-conversation-decision-deadline merged as `14796bda3fff164d24f72d81aa1fbe848383fbac` (2026-12-29T20:05:03Z) while the row is `todo`. Merged tree read: `server/db.ts` `decisionDueAtForHolder` used by `getClaimedCompanyReferralDetail` and `getUnclaimedCompanyReferralPreview`; `client/src/lib/threadApi.ts` `previewSchema` accepts `decisionDueAt` and `loadThread` keeps it; `ReferrerConversation.tsx:52-57,283` renders "Decision due now" / "Decide within N hours" and the stale `#831 F1` comment is replaced. Focused tests on this branch: 7 files / 119 tests pass (`server/referralConversation.test.ts`, `server/askNoteProjection.test.ts`, `server/db.referralTimerLapses.test.ts`, `server/db.workEmailBounceRecovery.test.ts`, `client/src/lib/threadApi.decisionDue.test.ts`, `client/src/pages/conversation/ReferrerConversation.goal.test.tsx`, `client/src/pages/referralConversation.test.tsx`); PR #6912 had 18 successful checks, 0 failed. **Live readback NOT verified**: live API/web at `508e36cb77` (19:53 UTC) predates the merge `14796bda3` (20:05 UTC); the Deploy API runs for commits including it have not deployed: `d2e2e871c7` (run 52610876993) failed its release-gate re-check on a GitHub API 403 write-limit (resets 2026-12-29T21:01:25Z), and `f66a2a1cc3` (run 52616911478, 21:21 UTC) failed in `resolve-target`; live still `508e36cb77` at 21:35 UTC. Remaining leg: after live descends from `14796bda3`, readback at 390x844 and 1280x900 on `/conversation/<id>` with a pending payload carrying `decisionDueAt` 30 h ahead shows "Decide within 30 hours", absent/null renders nothing, 0 horizontal overflow. Row stays `todo` on fresh carrier `agent/queue/refer-conversation-decision-deadline-20261230`.
