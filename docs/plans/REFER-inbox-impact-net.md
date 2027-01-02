# REFER-inbox-impact-net: the inbox list read, the impact-summary read and the referral record show the browser's raw network error ("Failed to fetch" / "Load failed") on a dropped connection

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-ze40zryx4qsv1nz7t0bq2xfam15nsuy6z3vbj16uivz7n689tcqu4rmtvi9btqaggu1wyu3etl4grsoaadyzxcwwojiljh93ytuibu899e7e2ftc4wxwk4d99f0eh6d5xq2tmzax84g871ad4s6mansuoxw1n6hmyotov6bkygr8g0y6nsmfpdbxad9vvm72zyo25ui1cw6kgrn2k64xx8c8ne4umavmdybp0pek4ve946r1od9fz3ls.md) · `agent/queue/refer-inbox-impact-net` · no dependencies.

**Human:** a verified referrer reviewing or accepting on a phone in a lift or on a flaky connection opens `/inbox`, opens `/referrer/impact`, or reads their referral record. The read drops and the page shows "Failed to fetch" on Chrome or "Load failed" on Safari where it should say what happened, while the claimed review, the queue, the access read, the referrer writes and the evidence/fit-packet/hand-off trio already say plain words.

## Evidence

The full evidence is in the decision, recorded on origin/main `bee99c4d2f33310d9d35f02a20927c7a6699948b` (2 Jan 2027):

- **Inbox list read.** `client/src/components/inbox/inboxThreads.ts:193-200` — `getList` awaits `fetch(...)` at `:195` (inside `earlyOrRequest`) with no `try`/`catch`; only `readApiJson` at `:196` is guarded. `GoalInbox.tsx:44-46` `errorMessage` returns `error.message`; `failed` at `:169` collects `asking.error`, `access.error` and `referring.error`; the partial alert at `:205-216` renders `errorMessage(failed[0])` at `:212` under "Some conversations could not load." when another source loaded rows. No offline branch on this alert. The access half is covered by REFER-access-net; the two list reads are not.
- **Impact summary.** `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:87` awaits `fetch("/api/referrer/impact-summary")`; catch at `:93` sets `reason.message`; body at `:133` renders it in `GoalErrorState`. No offline branch on this read. The page's access-error body (`:119`) is covered by REFER-access-net.
- **Referral record.** `client/src/components/referrer-record/ReferrerRecordSections.tsx:55` awaits `fetch(REFERRER_RECORD_PATH)`; catch at `:67` sets `reason.message`; body at `:100`. Its offline card at `:80` shows only while `navigator.onLine === false`, so a rejected request while the browser reports online reaches the catch with the raw `TypeError` message. Mounted at `GoalReferrerImpact.tsx:146,182`.
- **Plain sentences already exist.** `GoalReferrer.tsx:63-70` `claimedReadFailureMessage` — offline → "You are currently offline. Check your connection and try again."; network `TypeError` → "Unable to reach the server. Please check your connection and try again." `GoalEmailReviewAction.tsx:94-106` uses the same. None of these three sites uses one.
- **Not covered** (2 Jan 2027, origin/main `bee99c4d2f33310d9d35f02a20927c7a6699948b`; rows, decisions and open pull requests checked): `REFER-queue-network-copy` (PR #7807), `REFER-access-net` (PR #7931), `REFER-write-net` (PR #8047), `REFER-claimed-review-network-error-copy`, `REFER-review-evidence-net` (landed PR #8082, done: FitPacket, VouchEvidence, Handoff) cover the other review surfaces; `PreAcceptQuestionPanel.tsx:57-70`, `AtsSubmitCard.tsx:120,163` and `InsiderPrepNoteCard.tsx:106` already map network failures to their own plain constants. Open PR #4852 touches `GoalInbox.tsx` (focus rings) for an unrelated reason.

## What to do (`owns`)

`client/src/components/inbox/inboxThreads.ts`, `client/src/pages/goal/inbox/GoalInbox.tsx`, `client/src/pages/inboxGoal.test.tsx`, `client/src/components/inbox/inboxThreads.test.ts`, `client/src/pages/goal/referrer/GoalReferrerImpact.tsx`, `client/src/pages/goal/referrer/goalReferrerImpact.network.test.tsx` (new), `client/src/components/referrer-record/ReferrerRecordSections.tsx`, `client/src/components/referrer-record/ReferrerRecordSections.test.tsx`, `client/src/lib/referrerNetworkCopy.ts` (new, optional shared helper), `client/src/lib/referrerNetworkCopy.test.ts` (new), this packet and its row file.

1. **Translate a dropped connection at each boundary.** Wrap the `fetch` (including `earlyOrRequest` in `getList`) in the three sites so a rejected `fetch` (`TypeError`, or `navigator.onLine === false`, messages "Failed to fetch" / "Load failed" / NetworkError) yields the existing plain sentences; a server refusal keeps its own message and an `AbortError` stays an abort. Keep the existing offline card, retry handlers and payload parsing unchanged.
2. **Red-first tests.**
   - Inbox: one list `fetch` rejecting `TypeError("Failed to fetch")` while another answers rows shows "Unable to reach the server. Please check your connection and try again." in the partial alert, never "Failed to fetch" or "Load failed"; `navigator.onLine === false` shows the offline sentence; a server error keeps its message.
   - Rendered `ReferrerRecordSections` and `GoalReferrerImpact`: a rejected `fetch` shows the plain network sentence, never the raw browser text; a server refusal keeps its message; existing offline-card and retry tests stay green.
3. **Validate.** `pnpm check`, affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers green on the branch merged with `origin/main`.

**Not in scope:** `GoalReferrer.tsx`, `GoalEmailReviewAction.tsx` page bodies, `MyCompanyInbox.tsx`, `referrerApi.ts` / `useReferrerAccess.ts`, `capacitySettingsData.ts`, `FitPacket.tsx` / `VouchEvidence.tsx` / `Handoff.tsx` (REFER-review-evidence-net, done PR #8082), `PreAcceptQuestionPanel.tsx`, `AtsSubmitCard.tsx`, `InsiderPrepNoteCard.tsx`, `useAskComposer.tsx`, any other surface's error copy, the server or API, and the write payloads, routes, query keys, retries, mutation flows, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any referrer on desk and phone:** a dropped connection while reading the inbox, opening `/referrer/impact` or reading the referral record says what happened and what to do in the sentences the claimed-review read already uses; a real server refusal keeps its own message.
- **Any person:** the sentence names no employer and no person, so sighted and screen-reader users get the same meaning; every existing `role="alert"`, `GoalErrorState` and focus order is unchanged.
- **No surprise:** the error clears on retry exactly as today; the saved state, numbers and records are unchanged; no layout, control or focus change; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests in `client/src/components/inbox/`, `client/src/pages/inboxGoal.test.tsx`, `client/src/components/referrer-record/` and `client/src/pages/goal/referrer/` cover the dropped-connection and offline paths for the three sites; they fail before and pass after.
- `pnpm check`, affected Vitest files (Node 22), `pnpm build`, design-token audit, lint-deploy-migrations and check-deploy-triggers pass on the branch merged with `origin/main`; required CI is green on the exact head.
- No change to the login rule, identity, money, schema, migrations, switches, environment keys, dependencies or legal text.

## Status

- REFER-inbox-impact-net: registered by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone) on `docs/ceo-review-refer-review-net-20270102`, 2 Jan 2027; narrowed after `REFER-review-evidence-net` (PR #8082) covered the evidence trio. `todo`, no claim or build yet.
- REFER-inbox-impact-net: in progress — Claude Code · db76 (takeover of new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 0a4c, quiet since 2027-01-02 00:50 UTC with the claim commit only) — 2027-01-02 — branch agent/queue/refer-inbox-impact-net. Plan: translate only the fetch rejection at each of the three boundaries through one helper (`client/src/lib/referrerNetworkCopy.ts`) built on the existing `reviewReadFailureMessage` sentences (`components/referrer-review/reviewReadFailure.ts`, REFER-review-evidence-net), so parse/schema errors and server refusals keep their own text and an `AbortError` stays an abort.
