# REFER-queue-detail-decision-deadline: the queue's request detail never shows the 48-hour decision deadline the queue's own auto-claim starts

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50000000.md) · row `docs/plans/rows/50000000-REFER-queue-detail-decision-deadline.json` · branch `agent/queue/refer-queue-detail-decision-deadline`.

**Human:** a verified employee on `/queue` opens a pending request to read it before deciding. Opening it claims it for them (D-4600) and starts the 48-hour decision clock (D-038 (a): the claim lapses after 48 h, the ask returns to colleagues and the claim spends no credit), but the request detail says nothing about any deadline. The preview was read before the claim and is never read again; the server would now return `decisionDueAt` because the viewer holds the claim. On a phone the list — the only place the queue can print "Decide within N hours" — is hidden while the detail is open, so a referrer reviewing a request on a phone is never told it lapses (or is already due).

## Evidence (31 Dec 2026; origin/main `eecce05d7fa24d67dd53deac6218cb15297679fb`; live API/web `f4a874f03c084bcb41870a9633ad003238723d45`, builtAt `2026-12-30T21:30:50.218Z`)

- **The rule.** D-038 (a): "A claim ('I'm on it') lapses after 48 h without an accept or decline (reminder at 24 h): the ask returns to colleagues and that claim spends no credit. A referrer holds at most 5 claims at once." `shared/referral.ts:107` `CLAIM_LAPSE_HOURS = 48`, `:112` `MAX_ACTIVE_CLAIMS = 5`, `:115` `claimLapseAtMs`.
- **Opening claims.** `client/src/pages/MyCompanyInbox.tsx:315-326`: selecting a pending request that is not claimed by you POSTs `/api/company-referrals/${requestId}/claim` once (`claimAttempted` set). `server/privateReferralRoutes.ts:2318` → `server/db.ts:5148` `claimCompanyReferralRequest`, claim transition at `:5197`, 5-claim cap at `:5195`. The deadline follows from the claim event: `server/db.ts:5227-5233` `decisionDueAtForHolder` → `claimLapseAtMs(claimedAt)`.
- **The preview carries `decisionDueAt` only once the viewer holds the claim.** `server/db.ts:4040` `getUnclaimedCompanyReferralPreview`: `:4066-4068` reads `holder` (`referrerId = userId`, `status = pending`) and computes `decisionDueAt`; `:4078` includes it in the answer when present. `GET /api/company-referrals/:requestId/preview` (`server/privateReferralRoutes.ts:2270`) serves it.
- **The queue reads the preview once, before the claim exists, and never again.** `MyCompanyInbox.tsx:367-382` fetches the preview on `[selectedId, previewAttempt]`; `openDetail` changes `selectedId`, the claim success (`:320-321` `.then(() => setClaimStates(...))`) does not bump `previewAttempt`, and only the "Try preview again" retry (`:641`) does. So the preview answers before the claim (no `decisionDueAt`) and no later read asks again.
- **The detail pane has no deadline line and the type has no field.** `MyCompanyInbox.tsx:87` `type Preview` has no `decisionDueAt`. `QueueDetail` (`:687-730`) computes `left = daysLeft(item, nowMs)` (`:707`) and its meta (`:721-727`) renders only `left`, `closes`, `received`, `sentViaAssistant`. No "Decide within" / "Decision due" text renders in the detail pane.
- **The only queue deadline line is the list row, hidden on a phone and stale after the claim.** `MyCompanyInbox.tsx:611-613` computes `due = decisionDue(item, nowMs)` from the inbox row and renders it at `:622`; the inbox read happened before the claim and is not re-read (server computes `decisionDueAt` only for `referrerId === userId`, `server/db.ts:3984-4015`, `:4036`). With `ASK_NO_EXPIRY_ENABLED = true` (`shared/askNoExpiry.ts:15`, `shared/referral.ts:198-202`) `expiresAt` is null so `daysLeft` (`MyCompanyInbox.tsx:117-124`) also renders nothing. The list section is hidden below 641 px whenever a detail is open: `:605` `selected ? "max-gdesk:hidden" : ""`. The row's `claimed` label (`:613,620-621`) likewise reads the pre-claim inbox data.
- **Sibling surfaces already show the line.** `/conversation/<id>` `ReferrerConversation.tsx:287,305` (REFER-conversation-decision-deadline, D-25000); `/referrer?request=<id>` `ClaimedReview.tsx:83,108` (REFER-claimed-review-decision-deadline, D-4700); the queue row pin `myCompanyInbox.pendingStates.test.tsx:324-336`.
- **Probe (31 Dec 2026, origin/main `eecce05d7f`, temporary jsdom test on the real `MyCompanyInbox`, mocks of `myCompanyInbox.acceptStep.test.tsx`, removed after the run; 2/2 passed = the gap):**
  1. Unclaimed inbox row (`isClaimedByYou: false`, no `decisionDueAt`), preview mock answers `decisionDueAt` 30 h ahead only once the claim POST has set claimed (the server's holder condition). Click "Product Designer": claim POST fires once, preview answers once before the claim and is never re-read (`previews.length === 1`), and `within(detailPane).queryByText(/Decide within|Decision due/)` is null; `document.body.textContent` has no match either.
  2. Preview always carries `decisionDueAt` 30 h ahead: `within(pane)` still renders no deadline line (pane shows "Received").
- **Not covered** (31 Dec 2026; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): D-4700 owns `ClaimedReview` only; D-25000 owns `ReferrerConversation`/`threadApi`/the preview path only and names no queue detail; D-35000 owns the detail's history/focus only; no row, packet, decision or open PR names the queue request detail's missing deadline or the missing preview re-read after the auto-claim; no open PR touches `client/src/pages/MyCompanyInbox.tsx`.

## What to build (`owns`)

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.pendingStates.test.tsx`, `client/src/pages/myCompanyInbox.detailDeadline.test.tsx` (new), this packet and its row file.

1. **`MyCompanyInbox.tsx` `Preview` (`:87`)** — add `decisionDueAt?: string | null`.
2. **Re-read the preview after the claim resolves (`:315-326`)** — in the claim success branch bump `previewAttempt` so the preview effect (`:367-382`) runs again for the claimed request and receives the holder-aware `decisionDueAt`; a refused claim keeps today's error and shows no deadline; no second claim POST (`claimAttempted` unchanged).
3. **`QueueDetail` (`:687-730`)** — compute the same `decisionDue` line from `preview?.decisionDueAt ?? item.decisionDueAt` with the existing helper (`:132-137`) and render it in the meta list (`:721-727`) as its own `<span key="due"><GoalNum>{due}</GoalNum></span>` beside `received`, so the detail itself states "Decide within N hours" / "Decision due now" on both widths, including the phone detail where the list row is hidden (`:605`). Render nothing when the preview carries no `decisionDueAt`; never invent a deadline.
4. **`client/src/pages/myCompanyInbox.detailDeadline.test.tsx`** (new, red first; scaffold the mocks from `myCompanyInbox.acceptStep.test.tsx`):
   - opening an unclaimed pending request whose claim succeeds and whose post-claim preview carries `decisionDueAt` 30 h ahead shows "Decide within 30 hours" inside `[data-testid="goal-detail-pane"]`, with exactly one claim POST and a preview read after the claim;
   - a preview with no `decisionDueAt` renders no deadline line;
   - a refused claim shows the existing cap message and no deadline;
   - the existing queue row pin in `myCompanyInbox.pendingStates.test.tsx:324-336` stays green (one "Decide within 30 hours" chip for the viewer's own claim, none for an unclaimed ask).
5. **This packet and its row file.**

**Not in scope:** the queue row's `claimed`/"New" label after the auto-claim (`:613,620-621`), `server/db.ts` (`getUnclaimedCompanyReferralPreview`, `decisionDueAtForHolder`, `claimCompanyReferralRequest`, `listCompanyReferralInboxByState`), the person or agent routes, `ReferrerConversation.tsx`, `ClaimedReview.tsx`, `threadApi`, the email-review or `/referrer?request=` pages, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy text, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the line comes only from the server's own `decisionDueAt` for the viewer's own claim/allocation (`server/db.ts:4066-4078`); no value is invented when the preview lacks it.
- **Any visitor and device:** both widths; the phone detail (where the list is hidden) shows the same line; screen readers read plain text in the detail's metadata line, `GoalNum` styled, no new control or focus trap.
- **Empty, error, offline:** a preview without `decisionDueAt` renders nothing; a refused claim keeps the existing error and no deadline; the preview retry re-reads the same data and shows the line once it arrives.
- **Privacy and money:** no new read, route or field beyond the viewer's own preview; the D-038-A rule, the 5-claim cap and every money path are unchanged; no other person's deadline is reachable (the preview is the viewer's own read).

## Acceptance

- Red-first `client/src/pages/myCompanyInbox.detailDeadline.test.tsx` fails on current main (the probe above) and passes after; `pnpm check`, focused vitest on `myCompanyInbox.detailDeadline.test.tsx` and `client/src/pages/myCompanyInbox.*.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback once released: a signed-in referrer who opens a pending request on `/queue` sees "Decide within N hours" in the request detail at 390 and 1280 once the claim stands; the conversation and claimed-review deadline lines are unchanged; an unclaimed ask with no holding preview shows none.
- No change to the queue row label, the server, API routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `eecce05d7fa24d67dd53deac6218cb15297679fb`: `client/src/pages/MyCompanyInbox.tsx:87,117-124,132-137,315-326,367-382,605,611-613,620-622,630,641,687-730`; `server/db.ts:3984-4015,4036,4040,4066-4068,4078,5148,5195,5197,5227-5233`; `server/privateReferralRoutes.ts:2270,2318`; `shared/referral.ts:107,112,115,198-202`; `shared/askNoExpiry.ts:15`; `client/src/components/referrer/ClaimedReview.tsx:33-38,83,108`; `client/src/pages/conversation/ReferrerConversation.tsx:52-57,287,305`; `client/src/pages/myCompanyInbox.pendingStates.test.tsx:324-336`; `client/src/pages/myCompanyInbox.acceptStep.test.tsx:242-281`.
- Decisions: D-038, D-038-A, D-4600, D-35000, D-25000, D-4700, D-1163, D-153, D-437, D-434, D-200, D-085, D-515, D-50000000.
- Live probe, 31 Dec 2026: `GET https://skipwait.me/api/health/ready` → `f4a874f03c084bcb41870a9633ad003238723d45`; `/build-info.json` targetSha the same, builtAt `2026-12-30T21:30:50.218Z`.

## Status

- REFER-queue-detail-decision-deadline: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey: sign-in, review, accept on desktop and phone), 31 Dec 2026, origin/main `eecce05d7fa24d67dd53deac6218cb15297679fb`; live API/web `f4a874f03c084bcb41870a9633ad003238723d45`.
- REFER-queue-detail-decision-deadline: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · dbc5 — 2026-12-31 — branch agent/queue/refer-queue-detail-decision-deadline
- REFER-queue-detail-decision-deadline: built, gate green — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · dbc5 — 2026-12-31 — branch @ `6761b03317` (merged origin/main `51557b979b`). `Preview` carries `decisionDueAt`; the claim success quietly re-reads the preview for the holder-aware deadline and `QueueDetail` renders the queue's own `decisionDue` line in its meta beside `received` at both widths; red-first `client/src/pages/myCompanyInbox.detailDeadline.test.tsx` (3 tests) and all `myCompanyInbox.*` tests (13 files, 118 tests) pass; the five key queue test files (75 tests) re-run green after the merge; `pnpm check` and `pnpm build` pass; live readback pending the release.
