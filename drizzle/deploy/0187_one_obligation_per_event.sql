-- 0187: one provider event, one obligation (owner, 24 Dec 2026).
--
-- The defect: ev_16Bl2NVeO6l702cEJ produced two rows. Migration 0182 keyed its row on the activity-log row
-- (SHA2('backfill:unmatched-invoice:216412', 256)); the webhook keys its row on the provider event
-- (SHA2 of ["billing-review-v1","chargebee",environment,site,"event",eventId]). Two schemes for one event means a
-- Chargebee redelivery - normal provider behaviour - writes a second row that looks like a second charge.
--
-- Which side owns identity: the provider event. A redelivery carries the same event id by definition, so keying on it
-- makes a redelivery idempotent by construction; the activity-log row is our own record of a decision, and there can
-- legitimately be several for one event, so it cannot be an identity.
--
-- What this does, for every row that carries an event id but is not keyed on it:
--   1. If a row already holds the event key, that row is a duplicate of the same event. It is not deleted - evidence is
--      never deleted - it is tombstoned: re-keyed to SHA2('superseded:<id>'), marked resolved, with a note naming the
--      surviving obligation. The surviving row is the one that carries unmatched_invoice evidence, because that is the
--      shape the reconciler can act on; a duplicate that the reconciler cannot parse must not be the one that survives.
--   2. The surviving row is then re-keyed onto the event key, so any later redelivery collides with it and inserts
--      nothing.
--
-- The event key is built by hand rather than with JSON_ARRAY, because MySQL renders JSON_ARRAY with ", " separators
-- and billingReviewKey (server/billingReviewOutbox.ts) hashes JSON.stringify output, which has none. The two strings
-- must be byte-identical or the keys will not collide.
--
-- Environment and site are the live pair, which is what production runs (wrangler.jsonc: BILLING_ENV=live,
-- CHARGEBEE_LIVE_SITE=skipwait). A row parked on any other pair is left alone: this migration re-keys only the rows
-- whose event key it can compute exactly.
--
-- Idempotent: after the first run every row that carries an event id is either on its event key or tombstoned, so the
-- candidate set is empty and a re-run changes nothing.
SET NAMES utf8mb4;

CREATE TEMPORARY TABLE `_br_event_keys` (
  `rowId` INT NOT NULL PRIMARY KEY,
  `eventKey` CHAR(64) NOT NULL,
  `twinId` INT NULL
);

INSERT INTO `_br_event_keys` (`rowId`, `eventKey`, `twinId`)
SELECT b.id,
       SHA2(CONCAT('["billing-review-v1","chargebee","live","skipwait","event","',
                   JSON_UNQUOTE(JSON_EXTRACT(b.payload, '$.evidence.eventId')), '"]'), 256),
       t.id
FROM `billingReviewOutbox` b
LEFT JOIN `billingReviewOutbox` t
       ON t.id <> b.id
      AND t.obligationKey = SHA2(CONCAT('["billing-review-v1","chargebee","live","skipwait","event","',
                   JSON_UNQUOTE(JSON_EXTRACT(b.payload, '$.evidence.eventId')), '"]'), 256)
WHERE b.payload IS NOT NULL
  AND JSON_VALID(b.payload)
  AND JSON_UNQUOTE(JSON_EXTRACT(b.payload, '$.evidence.eventId')) IS NOT NULL
  AND JSON_UNQUOTE(JSON_EXTRACT(b.payload, '$.evidence.eventId')) <> 'null'
  AND b.obligationKey <> SHA2(CONCAT('["billing-review-v1","chargebee","live","skipwait","event","',
                   JSON_UNQUOTE(JSON_EXTRACT(b.payload, '$.evidence.eventId')), '"]'), 256);

-- 1. Tombstone the duplicate that holds the event key, so the surviving row can take it.
UPDATE `billingReviewOutbox` d
JOIN `_br_event_keys` k ON k.twinId = d.id
SET d.obligationKey = SHA2(CONCAT('superseded:', d.id), 256),
    d.status = 'resolved',
    d.resolution = LEFT(CONCAT('superseded: one provider event is one obligation; this row duplicated event ',
                               JSON_UNQUOTE(JSON_EXTRACT(d.payload, '$.evidence.eventId')),
                               ' and the surviving obligation carries the evidence the reconciler reads'), 200),
    d.resolvedAt = NOW(3),
    d.updatedAt = NOW(3);

-- 2. Move the surviving row onto the event key, so a redelivery of the same event adds nothing.
UPDATE `billingReviewOutbox` s
JOIN `_br_event_keys` k ON k.rowId = s.id
SET s.obligationKey = k.eventKey,
    s.updatedAt = NOW(3);

DROP TEMPORARY TABLE `_br_event_keys`;
