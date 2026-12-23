-- 0181: PAY-invoice-reconcile backfill (owner, 22 Dec 2026). Invoice #1 (22900 INR, paid 2026-12-20T23:21:05Z) was
-- parked `no_subscription_on_invoice` because the plan it paid for was granted thirty-nine minutes later. The park was
-- correct when it happened; what was missing was the durable half - the incident left an `operationalActivityLogs` line
-- and no `billingReviewOutbox` row, so no sweep had anything to revisit. This backfills exactly that one row, once.
--
-- Keyed by the activity row's own id, so a re-run is a no-op: the obligation key is derived from `a.id` and the insert
-- is skipped when that key is already present. It is scoped to the one incident by its Chargebee event id and invoice,
-- so no other historical activity line is turned into a queue row. The payload is the same shape the webhook's
-- unmatched branch writes (`payloadSchema`: version, classification, trigger, evidence), which is what the outbox
-- runner and the reconciler both parse; nothing is resolved here - the reconciler decides, and records its evidence.
SET NAMES utf8mb4;

INSERT INTO `billingReviewOutbox`
  (`obligationKey`, `conflictDigest`, `payload`, `status`, `submissionState`, `attempts`, `nextAttemptAt`, `updatedAt`, `createdAt`)
SELECT
  SHA2(CONCAT('backfill:unmatched-invoice:', a.id), 256),
  SHA2(CONCAT('backfill-unmatched-invoice-v1:', a.id), 256),
  JSON_OBJECT(
    'version', 1,
    'classification', 'unapplied',
    'trigger', 'subscription',
    'evidence', JSON_OBJECT(
      'reason', 'unapplied_event',
      'detail', CONCAT(
        'unmatched_invoice invoice=', a.resourceId,
        ' amount=', JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.amount')),
        ' ', JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.currency')),
        ' reason=', JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.reason'))
      ),
      'eventId', JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.eventId'))
    )
  ),
  'pending', 'never_submitted', 0, NOW(3), NOW(3), a.createdAt
FROM `operationalActivityLogs` a
WHERE a.action = 'billing.payment_unmatched'
  AND a.resourceType = 'chargebee_invoice'
  AND a.resourceId = '1'
  AND JSON_VALID(a.metadata)
  AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.eventId')) = 'ev_16CYkqVeOCgPKBMoy'
  AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.amount')) REGEXP '^[0-9]+$'
  AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.currency')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM `billingReviewOutbox` b
    WHERE b.obligationKey = SHA2(CONCAT('backfill:unmatched-invoice:', a.id), 256)
  );
