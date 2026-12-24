-- 0186: PAY-invoice-reconcile (owner, 24 Dec 2026). `billingReviewOutbox`.`lastError` was VARCHAR(80) and the
-- reconciler writes "<reason>: <sentence>" into it, so every verdict was cut mid-word. The row an operator read said
-- "no_subscription_on_invoice: the invoice names no subscription and the provider a", which turns a clear answer into
-- a mystery and hides real failures next to a known-harmless one. Widen the column so the composed line survives
-- whole; the reconciler now writes up to 255 characters to match.
--
-- Additive and idempotent: MODIFY to a wider length is a no-op when it already holds the wider type, so a re-run
-- changes nothing and no row is rewritten.
SET NAMES utf8mb4;

-- The ALTER is guarded by information_schema and run through PREPARE, which is the rule every deploy migration here
-- follows (0065 and its neighbours): scripts/lint-deploy-migrations.sh refuses a bare ALTER, and a bare one also fails
-- the e2e replay, which takes every table after it down with it - which is exactly what happened on main's tip
-- 35010f472, where all four e2e shards failed with "tables the head schema declares are missing". Guarding also makes
-- the statement a true no-op on a column that is already wide enough, rather than relying on MODIFY being harmless.
SET @needs_wider = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billingReviewOutbox' AND COLUMN_NAME = 'lastError'
    AND (CHARACTER_MAXIMUM_LENGTH IS NULL OR CHARACTER_MAXIMUM_LENGTH < 255));
SET @ddl = IF(@needs_wider > 0,
  'ALTER TABLE `billingReviewOutbox` MODIFY COLUMN `lastError` VARCHAR(255) NULL',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
