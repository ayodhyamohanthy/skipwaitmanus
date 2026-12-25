-- 0190: GROWTH-signup-attribution (D-1245). Two nullable closed-label columns on accountPreferences
-- beside signupLanguage: the experiment and channel the landing URL named when the account was
-- created, written once inside the first 24 h. Additive and idempotent: each column is guarded by
-- information_schema and run through PREPARE (the 0065 idiom); the rollback removes the two columns.
SET NAMES utf8mb4;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'signupExperiment');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `accountPreferences` ADD COLUMN `signupExperiment` VARCHAR(40) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'accountPreferences' AND COLUMN_NAME = 'signupChannel');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `accountPreferences` ADD COLUMN `signupChannel` VARCHAR(40) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
