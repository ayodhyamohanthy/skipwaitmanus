-- 0180: PAY-invoice-reconcile (owner, 22 Dec 2026). Two additive nullable columns on billingReviewOutbox recording
-- what closed a parked row, or why it is still parked. Why: invoice #1 was parked as an unmatched paid invoice at
-- 2026-12-20T23:21:05Z and the plan it paid for was granted at 2026-12-21T00:00:22Z, and nothing ever went back to
-- the row. A row closed without its evidence is the same silence in a different place, so the note names the record
-- that matched, the field it matched on, and when. No backfill: rows written before this keep NULL, which reads as
-- "no reconciliation has looked at this row", and the reconciler treats NULL as unseen rather than resolved.
--
-- Safe to apply twice: both ALTERs are guarded by information_schema. No index, constraint, default or existing row
-- is changed, so a drifted install is unaffected and repair is forward-only.
SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billingReviewOutbox' AND COLUMN_NAME = 'resolution');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `billingReviewOutbox` ADD COLUMN `resolution` varchar(200) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billingReviewOutbox' AND COLUMN_NAME = 'resolvedAt');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `billingReviewOutbox` ADD COLUMN `resolvedAt` timestamp(3) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
