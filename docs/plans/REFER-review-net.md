# REFER-review-net: six referrer review-and-accept fetches show the browser's raw network error ("Failed to fetch" / "Load failed") on a dropped connection

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-ze40zryx4qsv1nz7t0bq2xfam15nsuy6z3vbj16uivz7n689tcqu4rmtvi9btqaggu1wyu3etl4grsoaadyzxcwwojiljh93ytuibu899e7e2ftc4wxwk4d99f0eh6d5xq2tmzax84g871ad4s6mansuoxw1n6hmyotov6bkygr8g0y6nsmfpdbxad9vvm72zyo25ui1cw6kgrn2k64xx8c8ne4umavmdybp0pek4ve946r1od9fz3ls.md) · `agent/queue/refer-review-net` · no dependencies.

**Human:** a verified referrer reviewing a request on a phone in a lift or on a flaky connection opens the inbox, the evidence section, the fit packet, hands the request to a colleague, or opens `/referrer/impact`. The read drops and the page shows "Failed to fetch" on Chrome or "Load failed" on Safari where it should say what happened, while the claimed review, the queue, the access read and the referrer writes already say plain words.

## Evidence

The full evidence is in the decision, recorded on origin/main `bee99c4d2f33310d9d35f02a20927c7a6699948b` (2 Jan 2027):

- **Inbox list read.** `client/src/components/inbox/inboxThreads.ts:193-200` — `getList` awaits `fetch(...)` at `:195` with no `try`/`catch`; only `readApiJson` at `:196` is guarded. `GoalInbox.tsx:44-46` `errorMessage` returns `error.message`; the partial alert at `:205-216` renders `errorMessage(failed[0])` at `:212`.
- **Review-pane reads and write.**
  - `client/src/components/referrer-review/VouchEvidence.tsx:39,53,80` — fetch rejection → `setError(reason.message)` → `GoalErrorState` body. Used by `ClaimedReview.tsx:166`, `MyCompanyInbox.tsx:832`, `ReferrerConversation.tsx:341` and `GoalEmailReviewAction.tsx:523`.
  - `client/src/components/referrer-review/FitPacket.tsx:29,42,75` — same; rendered at `ClaimedReview.tsx:164`.
  - `client/src/components/referrer-review/Handoff.tsx:75,96,148` — `POST` rejection → `setError(reason.message)` → `role="alert"` at `:148`; rendered at `ClaimedReview.tsx:136`.
  - `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:87,93,133` — `/api/referrer/impact-summary` rejection → `GoalErrorState` body.
  - `client/src/components/referrer-record/ReferrerRecordSections.tsx:55,67,100` — same; rendered at `GoalReferrerImpact.tsx:146,182`.
- **Offline cards do not cover it.** `VouchEvidence.tsx:73`, `FitPacket.tsx:55` and `ReferrerRecordSections.tsx:80` show the offline card only while `navigator.onLine === false`; a rejected request while the browser still reports online reaches the catch and renders the raw `TypeError` message. Handoff still shows the raw catch message; GoalReferrerImpact and the inbox partial alert have no offline branch.
- **Plain sentences already exist.** `GoalReferrer.tsx:63-70` `claimedReadFailureMessage` — offline → "You are currently offline. Check your connection and try again."; network `TypeError` → "Unable to reach the server. Please check your connection and try again." `GoalEmailReviewAction.tsx:94-106` uses the same. None of the six sites uses one.
- **Not covered** (2 Jan 2027, origin/main `bee99c4d2f33310d9d35f02a20927c7a6699948b`; rows, decisions and open pull requests checked): `REFER-queue-network-copy` (PR #7807), `REFER-access-net` (PR #7931), `REFER-write-net` (PR #8047), `REFER-claimed-review-network-error-copy` cover `MyCompanyInbox.tsx`, `referrerApi.ts` / `useReferrerAccess.ts` and `GoalReferrer.tsx` page bodies; `PreAcceptQuestionPanel.tsx:57-70`, `AtsSubmitCard.tsx:120,163` and `InsiderPrepNoteCard.tsx:106` already map network failures to their own plain constants. Open PRs #4852 (`GoalInbox.tsx`, focus rings) and #4173 (`GoalReferrerImpact.tsx`, landing language) touch two files for unrelated reasons.

## What to do (`owns`)

`client/src/components/inbox/inboxThreads.ts`, `client/src/pages/goal/inbox/GoalInbox.tsx`, `client/src/pages/inboxGoal.test.tsx`, `client/src/components/inbox/inboxThreads.test.ts`, `client/src/components/referrer-review/VouchEvidence.tsx`, `client/src/components/referrer-review/vouchEvidence.test.tsx`, `client/src/components/referrer-review/FitPacket.tsx`, `client/src/components/referrer-review/FitPacket.test.tsx`, `client/src/components/referrer-review/Handoff.tsx`, `client/src/components/referrer-review/handoff.test.tsx`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/goal/referrer/goalReferrerImpact.network.test.tsx` (new), `client/src/components/referrer-record/ReferrerRecordSections.tsx`, `client/src/components/referrer-record/ReferrerRecordSections.test.tsx`, `client/src/lib/referrerNetworkCopy.ts` (new, optional shared helper), `client/src/lib/referrerNetworkCopy.test.ts` (new), this packet and its row file.

1. **Translate a dropped connection at each boundary.** Wrap the `fetch` (including `earlyOrRequest` in `getList`) in the six sites so a rejected `fetch` (`TypeError`, or `navigator.onLine === false`, messages "Failed to fetch" / "Load failed" / NetworkError) yields the existing plain sentences; a server refusal keeps its own message and an `AbortError` stays an abort. Keep the existing offline cards, disabled reasons, retry handlers and the Handoff `operationId` replay unchanged.
2. **Red-first tests.**
   - Inbox: one list `fetch` rejecting `TypeError("Failed to fetch")` while another answers rows shows "Unable to reach the server. Please check your connection and try again." in the partial alert, never "Failed to fetch" or "Load failed"; `navigator.onLine === false` shows the offline sentence; a server error keeps its message.
   - Rendered `VouchEvidence`, `FitPacket`, `Handoff` (POST), `ReferrerRecordSections` and `GoalReferrerImpact`: a rejected `fetch` shows the plain network sentence, never the raw browser text; a server refusal keeps its message; existing offline-card, retry and replay tests stay green.
3. **Validate.** `pnpm check`, affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`.

**Not in scope:** `GoalReferrer.tsx`, `GoalEmailReviewAction.tsx` page bodies, `MyCompanyInbox.tsx`, `referrerApi.ts` / `useReferrerAccess.ts`, `capacitySettingsData.ts`, `useAskComposer.tsx`, `PreAcceptQuestionPanel.tsx`, `AtsSubmitCard.tsx`, `InsiderPrepNoteCard.tsx`, any other surface's error copy, the server or API, and the write payloads, routes, query keys, retries, mutation flows, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer on desk and phone:** a dropped connection while reading the inbox, evidence, fit packet, handing off, or opening the impact page says what happened and what to do in the sentences the claimed-review read already uses; a real server refusal keeps its own message.
- **Any person:** the sentence names no employer and no person, so sighted and screen-reader users get the same meaning; every existing `role="alert"`, `GoalErrorState` and focus order is unchanged.
- **No surprise:** the error clears on retry exactly as today; the saved state, vouch choices and Handoff operation replay are unchanged; no layout, control or focus change; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/components/inbox/`, `client/src/pages/inboxGoal.test.tsx`, `client/src/components/referrer-review/`, `client/src/components/referrer-record/` and `client/src/pages/goal/referrer/` cover the dropped-connection and offline paths for the six sites; they fail before and pass after.
- `pnpm check`, affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI is green on the exact head.
- No change to the login rule, identity, money, schema, migrations, switches, environment keys, dependencies or legal text.

## Status

- REFER-review-net: registered by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone) on `docs/ceo-review-refer-review-net-20270102`, 2 Jan 2027. `todo`, no claim or build yet.
