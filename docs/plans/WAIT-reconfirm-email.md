# WAIT-reconfirm-email: an old waiting request's reconfirm prompt is emailed with a direct link (D-060, D-061)

| Field | Value |
|---|---|
| Task / tier | `WAIT-reconfirm-email` / Tier 1 |
| Lane / branch | `wait-reconfirm-email` / `agent/queue/wait-reconfirm-email` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `deb0d4184`, D-631 |

## Why

D-060 (owner, Oct 18): "always email users if any action is pending from their side". Its first named
pending action is "a seeker confirming a waiting ask (D-061)": one transactional email with a direct
link, at most one such email per person per UTC day, truthful copy, no false urgency. D-061: "on day
30 the seeker is emailed to confirm they still want it (D-060)". D-174 removed the death clocks and
D-411 turned on `ASK_NO_EXPIRY_ENABLED` and `ASK_RECONFIRM_ENABLED` together, so a waiting request
older than 30 days that finally meets a referrer now stops at the seeker's one-tap reconfirm before
any spend (`server/db.ts:4233-4242`, `shared/askReconfirm.ts:4`, `shared/askNoExpiry.ts:15`).

The reconfirm prompt is never emailed. In the `reconfirm_requested` branch,
`deliverWaitingAskTx` writes the durable event plus one in-app notification row (`kind: "ask_reconfirm"`,
`server/db.ts:4239`) and enqueues a web push (`server/db.ts:4240`), then returns
`awaiting_reconfirm`; it makes no email call. Web push is off (`shared/pushNotifications.ts:8`
`WEB_PUSH_ENABLED = false`; `PUSH-notifications` is parked at `owner`). No scheduled job sends this
email: `server/scheduledJobRegistry.ts:57-316` and `shared/scheduledJobs.ts:10` list every job and none
reads `ask_reconfirm` or `reconfirm_requested`; the only other pending-action email outbox is
`preAcceptQuestionOutbox`, keyed to `questionId`. `docs/plans/D-174-expiry-clock-removal.md:17`
records that the D-061 email never reached runtime. The reconfirm Confirm control exists only in the
app (`client/src/components/requests/ReconfirmRequest.tsx:24`; mounted on `/requests` at
`client/src/pages/MyRequests.tsx:136`; endpoint `POST /api/company-referrals/:requestId/reconfirm`,
`server/privateReferralRoutes.ts:1740`), and `e2e/reconfirm-money.e2e.ts:56` asserts only the
in-app notification row.

Consequence on the D-064 corridor: a waiting request at a company seekers ask for most finally meets a
new verified employee, and the handoff stops at `awaiting_reconfirm`; unless the seeker happens to
open My referrals, they are never told, never confirm, the request is never sent and the employee is
never offered anything. D-060 names this exact email as owed.

## What to build (`owns`)

- **`drizzle/deploy/0175_ask_reconfirm_email_outbox.sql`** (next free number on `main` at build time):
  one additive guarded table `askReconfirmEmailOutbox` holding `id`, `requestId` (unique, FK to
  `referralRequests` with `ON DELETE CASCADE ON UPDATE RESTRICT`), recipient `userId` (FK to `users`),
  `status` (`pending` / `leased` / `sent` / `failed` / `unknown` / `skipped`), `attemptCount`,
  `leaseOwner`, `leaseExpiresAt`, `nextAttemptAt`, `sentAt`, `providerMessageId`, `failureCode`,
  `createdAt`, `updatedAt`, with the same checks style as `preAcceptQuestionOutbox`
  (`server/preAcceptQuestionStore.ts:453-520`). No other table changes.
- **`drizzle/schema.ts`** and **`server/schemaReconcile.ts`**: the Drizzle model, `createSql` and
  declared columns for the new table (same pattern as `preAcceptQuestionOutbox`).
- **`server/db.ts`** (`deliverWaitingAskTx`, only the `reconfirm_requested` branch at `:4233-4242`):
  inside the same transaction that records `reconfirm_requested` and the in-app notice, insert one
  `askReconfirmEmailOutbox` row for the seeker (`onDuplicateKeyUpdate` no-op on the unique
  `requestId`), so a repeated delivery or sweep never enqueues a second email. No change to when
  reconfirm is requested, no change to `reconfirmWaitingAsk`, credits, locks or outcomes.
- **`shared/askReconfirmEmail.ts`** (new, pure): the email contract and copy — subject from
  `ASK_RECONFIRM_NOTICE_TITLE` (`shared/moneyCopy.ts:226`), body built from `ASK_RECONFIRM_PROMPT`
  (`:223`) plus the cost line `ASK_RECONFIRM_COST` and the direct link `${origin}/requests`; strict
  types for the sweep decision (send / skip with reason / defer to next UTC day), the one-email-per-
  request rule and the D-060 one-per-person-per-UTC-day cap. No urgency, no invented deadline, no
  request text or documents in the email.
- **`server/askReconfirmEmail.ts`** (new): the `ask-reconfirm-email` sweep and sender, following
  `preAcceptQuestionStore.sweepOutbox` (`server/preAcceptQuestionStore.ts:453-520`): claim a due
  outbox row with a lease, load the seeker (`users.email`, `suspended`), skip with a recorded reason
  when the request is no longer `pending` + `waitingForCoverage`, when `reconfirmed`/`withdrawn`/
  `closed` was recorded, when the seeker is suspended or erased or has no email, or when the same
  person already got a pending-action email that UTC day (check this outbox and
  `preAcceptQuestionOutbox`); otherwise send one `sendTransactionalEmail` and mark `sent` with the
  provider message id; a provider failure records `failed`/`unknown` with a bounded backoff and is
  retried idempotently (the same request's row is the only dedupe; the email links to the signed-in
  `/requests` page, never a tokenized URL). Inert while `ASK_RECONFIRM_ENABLED` is false.
- **`server/scheduledJobRegistry.ts`** and **`shared/scheduledJobs.ts`**: register
  `ask-reconfirm-email` (hourly window, bounded lease) so the scheduled runner runs it; no new
  environment key or binding.
- **Tests (red first):**
  - `server/askReconfirm.test.ts`: on the 31-day held/waiting case, the `reconfirm_requested` outcome
    writes exactly one `askReconfirmEmailOutbox` row; a second retry adds none; confirmed requests add
    none; switch-off adds none; existing reconfirm/money assertions stay green.
  - `server/askReconfirmEmail.test.ts` (new): one email per enqueued request with the direct
    `/requests` link and no request text; a retry or re-lease sends nothing twice (one row, one send);
    two due requests for one person on one UTC day send only the first and defer the second to the
    next day; skip cases (already reconfirmed, withdrawn/closed, suspended, erased, missing email,
    no longer waiting) record no send; a provider failure records `failed` and retries once; the
    one-per-day cap counts a same-day `preAcceptQuestionOutbox` send; switch off sends nothing.
  - `server/askReconfirmEmail.test.ts` pure cases for copy and the decision function;
    `e2e/reconfirm-money.e2e.ts` adds one assertion that the 31-day reconfirm enqueues the email
    outbox row (and no second row after the confirmation retry).
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No change to when a request waits, when reconfirm is asked, what costs a credit, or how credits are
refunded; no new switch, environment key, dependency, provider, price, login, identity or privacy
rule; email copy is transactional pending-action copy (not the owner-controlled legal text).

## 10/10 precheck (D-437)

- **Any seeker, any device:** a pending action reaches them by email with one direct link to the
  signed-in `/requests` page where the Confirm control already sits; if they already confirmed or
  withdrew before the email sends, no email is sent; a failed send is recorded and retried once per
  window without duplicates.
- **Truth:** the email states only the pending action, the existing cost line and the link; no false
  urgency, no countdown, no claim that a referral is made or guaranteed.
- **Privacy:** the email goes only to the seeker's own account address, carries no name/resume/request
  text and no tokenized or single-use URL; erased, suspended or deleted accounts get nothing; logs and
  Sentry carry no email address or request text.
- **Failure stays honest:** a send failure is a recorded `failed`/`unknown` state with backoff and
  Sentry context; it never blocks the confirmation path or the delivery transaction.
- **Cost:** one existing transactional email per reconfirmed request at most; no new provider,
  account, dependency or paid capacity.

## Acceptance

- Red-first tests fail before the change and pass after; `server/askReconfirm.test.ts`,
  `server/askReconfirmEmail.test.ts`, the scheduled-jobs contract, the migration lint and schema
  reconcile checks pass; `pnpm check`, design-token audit and `pnpm build`; required CI green on the
  exact head; the composed real-MySQL `e2e/reconfirm-money.e2e.ts` journey shows one outbox row and
  one email in the test email transport for the 31-day request (no real send), plus the live D-060
  pending-action readback on the D-393 sandbox.

## Status

- WAIT-reconfirm-email: done — ead49df02 — DeepSeek V4.1 Flash 1214 · dc3b — 2026-12-19 — branch agent/queue/wait-reconfirm-email — takeover of · 5f3d's claim (only claim/status committed). Migration 0175 adds askReconfirmEmailOutbox (guarded additive table, unique requestId, recipientUserId, lease/sent checks); drizzle/schema.ts and server/schemaReconcile.ts declare it; deliverWaitingAskTx enqueues one pending row in the same reconfirm_requested transaction (idempotent on requestId); shared/askReconfirmEmail.ts holds the copy, direct /requests link, send/skip/defer decision and D-060 UTC-day cap; server/askReconfirmEmail.ts is the leased hourly sweep (at most one email per request, one pending-action email per person per UTC day counting preAcceptQuestionOutbox, skip reasons recorded, failed/unknown backoff with one retry, inert while ASK_RECONFIRM_ENABLED is false) registered as ask-reconfirm-email in scheduledJobRegistry/shared/scheduledJobs. Red-first server/askReconfirmEmail.test.ts (27 pass) and server/askReconfirm.test.ts (19 pass); schemaDeployGuard, scheduled-jobs contract, scheduledJobRegistry/Runner, schemaReconcile and preAcceptQuestion suites pass (249 focused); migration 0175 applied twice on local MySQL 8 with the guarded check and the real-MySQL e2e/reconfirm-money.e2e.ts journey passes (one outbox row, one injected-transport email, no second row after confirmation); pnpm check, migration lint, token audit and deploy triggers pass. Required CI at exact head, deploy and the live D-060 sandbox readback remain unverified.
