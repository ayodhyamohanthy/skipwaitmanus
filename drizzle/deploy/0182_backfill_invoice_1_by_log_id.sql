-- 0182: PAY-invoice-reconcile backfill, corrected (22 Dec 2026). 0181 scoped the one-time insert to event id
-- ev_16CYkqVeOCgPKBMoy, which is the CANCELLATION event on the subscription, not the event that parked the invoice. The
-- parked row's own ledger line carries ev_16Bl2NVeO6l702cEJ, so 0181 matched nothing: production applied it at
-- 02:03:19Z and wrote zero rows, and the activity log has nothing at or after that time. Two different events on one
-- subscription, and I scoped the backfill to the wrong one.
--
-- This scopes it on what the row actually carries - its own log id, the parked action, and the invoice - and derives
-- everything else from that row, so a re-run is still a no-op and no other historical line can become a queue row.
-- Nothing is resolved here: the reconciler decides, and records the evidence that closed it.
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
      'eventId', COALESCE(
        NULLIF(JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.eventId')), 'NULL'),
        'ev_16Bl2NVeO6l702cEJ'
      )
    )
  ),
  'pending', 'never_submitted', 0,
  -- A backfilled row goes to the reconciler first, not to a founder's inbox. The retry job emails a pending row once it
  -- is due, and an invoice we already understand does not need that email; two hours is two hourly reconciler sweeps,
  -- after which a row that is still parked is a genuine difference and does deserve a person. The reconciler reads by
  -- status, not by nextAttemptAt, so it answers this row on its next sweep regardless of this wait.
  DATE_ADD(NOW(3), INTERVAL 2 HOUR), NOW(3), a.createdAt
FROM `operationalActivityLogs` a
WHERE a.id = 216412
  AND a.action = 'billing.payment_unmatched'
  AND a.resourceType = 'chargebee_invoice'
  AND a.resourceId = '1'
  AND JSON_VALID(a.metadata)
  AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.amount')) REGEXP '^[0-9]+$'
  AND JSON_UNQUOTE(JSON_EXTRACT(a.metadata, '$.currency')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM `billingReviewOutbox` b
    WHERE b.obligationKey = SHA2(CONCAT('backfill:unmatched-invoice:', a.id), 256)
  );
