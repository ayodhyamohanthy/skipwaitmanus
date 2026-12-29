-- 0193: RECOVERY-site-from-intent (owner, 28 Dec 2026). One additive column on `subscriptionCheckoutIntents`.
--
-- A checkout intent now records the billing site that issued its hosted page. Until this, recovery re-resolved
-- `BILLING_ENV` at read time, so on 28 Dec a TEST-site hosted page was looked up on the LIVE site, answered null, and
-- the buyer's paid checkout sat "pending" forever with nothing credited. The row is the only thing that knows which
-- site issued the page, so the row has to carry it.
--
-- Every row that predates this column was created against the live pair - the demo path writes
-- `bandedCheckoutIntents`, which has carried its own `site` since D-393 - so `live` is the honest default and no
-- backfill is needed.
--
-- Additive and idempotent: one guarded ADD COLUMN, no existing column changes type, no row is rewritten.
SET NAMES utf8mb4;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptionCheckoutIntents' AND COLUMN_NAME = 'site');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `subscriptionCheckoutIntents` ADD COLUMN `site` ENUM(''test'',''live'') NOT NULL DEFAULT ''live''', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
