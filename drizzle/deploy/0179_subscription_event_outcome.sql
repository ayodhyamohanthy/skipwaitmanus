-- 0179: PAY-receipt-outcome (owner, 22 Dec 2026). One additive nullable column on subscriptionEvents recording what
-- happened to a provider event: applied, parked or dropped. No backfill: rows written before this column keep NULL,
-- which reads as "we do not know", and the redelivery path treats an unknown receipt by checking the account's own
-- state rather than trusting the row. Why it exists: a receipt proves we received an event, not that we applied it, so
-- a receipt with no outcome made a dropped cancellation look like completed work for ten hours.
--
-- Safe to apply twice: the ALTER is guarded by information_schema. No index, constraint, default or existing row is
-- changed, so a drifted install is unaffected and repair is forward-only.
SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptionEvents' AND COLUMN_NAME = 'outcome');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `subscriptionEvents` ADD COLUMN `outcome` varchar(16) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
