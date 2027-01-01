# PAY-billing-review-outbox-read: an admin read of the billing-review outbox

**Row:** `PAY-billing-review-outbox-read` (Tier 2). Registered 22 Dec 2026 by the CEO review (D-515 stand-in, D-481
focus) from decision D-1090, which had no queue row.

## 1. Why

On 22 Dec 2026 the payment watch lane waited from 07:47 for a billing-review email that never arrived and could not
tell whether the mail step exists, is broken, or targets an address nobody reads. The step does exist:
`server/billingReviewOutbox.ts` `runBillingReviewOutbox` sends through ZeptoMail to `ayodhya@skipwait.me` and
`admin@skipwait.me`, drained by the scheduled job `billing-review-retry` (`server/scheduledJobRegistry.ts:158`,
60-minute window, 5-minute lease). What nobody can see is whether a given row was attempted, what the provider
answered, or when the next attempt is: the rows live in MySQL, `/api/admin/billing/ledger` covers only the last 24
hours by default and does not carry them, and the seven plausible outbox paths all answered 404 on 22 Dec.

D-1090 records the rule; this row is its carrier.

## 2. Build

1. **`server/billingReviewOutbox.ts`:** add a read-only `listBillingReviewOutboxRows(limit)` returning the newest N
   rows with exactly `id`, `status`, `attemptCount`, `lastError`, `nextAttemptAt`, `providerMessageId`,
   `submissionState`, `createdAt`, `updatedAt`. It never selects or returns `payload`, `envelope`, `conflictDigest`,
   `obligationKey`, `leaseOwner`, `leaseUntil` or any subject, body or recipient.
2. **`server/adminBillingReviewOutbox.ts`:** `registerAdminBillingReviewOutboxRoutes(app, deps)` serving
   `GET /api/admin/billing/review-outbox`, admin-gated the way the other admin reads are gated (an admin session;
   non-admin or signed-out answers 403 `Administrator access is required`), read-only, `limit` an integer 1..100
   (default 50), 503 when the database is unavailable, 500 with a generic message on failure. No read token, no
   write, no body content.
3. **`server/_core/index.ts`:** mount the route beside the admin billing ledger.
4. **Tests (`server/adminBillingReviewOutbox.test.ts`):** 403 for a signed-out or non-admin caller; 200 for an admin
   with exactly the nine fields; the response carries no `payload`, `envelope`, `subject`, `body`, `to` or recipient
   key; a never-attempted row shows `attemptCount: 0` and `lastError: null` while a failed row shows its
   `attemptCount` and `lastError`; limit validation; 503 when the store is unavailable.

## 3. Acceptance

An admin session reads the newest outbox rows and can tell a never-attempted row from a failed one by `attemptCount`
and `lastError`, with the provider's answer in `providerMessageId`/`submissionState`; the response carries no body,
subject, recipient or provider payload. No money path, send path, schema, migration, switch, environment key,
dependency, price, login, identity, privacy or legal-text change.

## 4. Never

- Return a subject, body, recipient address or provider payload.
- Write to the outbox or change the send/retry path.
- Add a read token or any new credential.

## Status

`PAY-billing-review-outbox-read`: done — ae898c2c2 — new-provider-19/deepseekv4.1-flash-1214 · 81ec — 2026-12-22 —
branch `agent/queue/pay-billing-review-outbox-read`, PR #4647 merged as `ae898c2c2`; `listBillingReviewOutboxRows`,
`GET /api/admin/billing/review-outbox` and `server/adminBillingReviewOutbox.test.ts` (7 tests) landed; focused
suites (33 tests) and `pnpm check` pass; all required checks green on `1ea9af8fd`.
