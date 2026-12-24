-- 0169: GIVING-card (D-557). Additive giving-card opt-in preferences on the existing per-user
-- accountPreferences row. Off by default: sharing is enabled only when givingCardEnabled = 1.
-- The three placement flags choose where an enabled card may appear (the referrer's link, the
-- LinkedIn share line, and beside their name for seekers); they expose nothing while disabled.
-- No backfill beyond the defaults, no new table, no request/outcome/money write.
-- Rollback is turning the preference off in the API; columns and stored values are retained.

SET @gc_enabled_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'givingCardEnabled'
);
SET @gc_enabled_ddl = IF(@gc_enabled_exists = 0,
  'ALTER TABLE `accountPreferences` ADD COLUMN `givingCardEnabled` TINYINT(1) NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE gc_enabled_stmt FROM @gc_enabled_ddl;
EXECUTE gc_enabled_stmt;
DEALLOCATE PREPARE gc_enabled_stmt;

SET @gc_link_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'givingCardShowOnLink'
);
SET @gc_link_ddl = IF(@gc_link_exists = 0,
  'ALTER TABLE `accountPreferences` ADD COLUMN `givingCardShowOnLink` TINYINT(1) NOT NULL DEFAULT 1',
  'SELECT 1');
PREPARE gc_link_stmt FROM @gc_link_ddl;
EXECUTE gc_link_stmt;
DEALLOCATE PREPARE gc_link_stmt;

SET @gc_linkedin_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'givingCardShowOnLinkedIn'
);
SET @gc_linkedin_ddl = IF(@gc_linkedin_exists = 0,
  'ALTER TABLE `accountPreferences` ADD COLUMN `givingCardShowOnLinkedIn` TINYINT(1) NOT NULL DEFAULT 1',
  'SELECT 1');
PREPARE gc_linkedin_stmt FROM @gc_linkedin_ddl;
EXECUTE gc_linkedin_stmt;
DEALLOCATE PREPARE gc_linkedin_stmt;

SET @gc_beside_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'givingCardShowBesideName'
);
SET @gc_beside_ddl = IF(@gc_beside_exists = 0,
  'ALTER TABLE `accountPreferences` ADD COLUMN `givingCardShowBesideName` TINYINT(1) NOT NULL DEFAULT 1',
  'SELECT 1');
PREPARE gc_beside_stmt FROM @gc_beside_ddl;
EXECUTE gc_beside_stmt;
DEALLOCATE PREPARE gc_beside_stmt;
