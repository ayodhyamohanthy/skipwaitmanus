-- 0194: CHECKOUT-anchored-identity (owner, 28 Dec 2026). One nullable column and two unique indexes.
--
-- Two paths describe one checkout with different ids: the webhook carries the provider's `ev_...` id, recovery
-- carries `hosted_page:<id>`. The duplicate check selects on `providerEventId`, so the pair never collided and both
-- paths could credit the same payment. Anchor identity on the hosted page, which both paths agree on.
--
-- THE INDEXES ARE ALSO THE DETECTOR, and they fail loudly on purpose. MySQL rejects a unique index over existing
-- duplicates with "Duplicate entry '<value>' for key '<index>'", naming the hosted page ids that were credited twice.
-- If that happens this migration stops, no index is created and the deploy does not proceed: a named list of affected
-- buyers is what to look at then, not a code change. An index that skipped its own constraint would hide exactly the
-- case it exists to find. (The guard below is idempotence for a re-run, not a way past the check: on the first run the
-- index is created and the duplicate is found.)
--
-- NULL is fine and expected: MySQL allows many NULLs in a unique index, and rows with no known hosted page (older
-- subscription events, paid-evidence rows) must stay insertable. Do not make either column NOT NULL.
--
-- Additive and idempotent: one guarded ADD COLUMN, two guarded unique indexes, no data change.
SET NAMES utf8mb4;

SET @idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'paymentFulfillments' AND INDEX_NAME = 'payment_fulfillments_hosted_page_unique');
SET @ddl = IF(@idx_exists = 0, 'ALTER TABLE `paymentFulfillments` ADD UNIQUE INDEX `payment_fulfillments_hosted_page_unique` (`provider`,`providerHostedPageId`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptionEvents' AND COLUMN_NAME = 'providerHostedPageId');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `subscriptionEvents` ADD COLUMN `providerHostedPageId` varchar(255) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscriptionEvents' AND INDEX_NAME = 'subscription_events_hosted_page_unique');
SET @ddl = IF(@idx_exists = 0, 'ALTER TABLE `subscriptionEvents` ADD UNIQUE INDEX `subscription_events_hosted_page_unique` (`provider`,`providerHostedPageId`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
