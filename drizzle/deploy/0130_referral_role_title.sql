-- 0130: XP-request-role-title-migration (D-430). Add presentation metadata and
-- explicit private-target storage before runtime uses either column.
-- Only unambiguous local witnesses mark existing jobs private. No title recovery,
-- network access, financial change or rewrite of an existing job/request field.
-- Rollback retains both columns and every true privacy bit; repair forward.

-- Check BOTH existing definitions before changing schema or data. A mismatched
-- definition deliberately attempts the same ADD and fails ER_DUP_FIELDNAME:
-- the guarded runner stops, rather than accepting drift or using MODIFY.
SET @title_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobs' AND COLUMN_NAME = 'referralRoleTitle');
SET @title_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobs' AND COLUMN_NAME = 'referralRoleTitle' AND COLUMN_TYPE = 'varchar(180)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @ddl = IF(@title_exists = 0 OR @title_valid = 1, 'SELECT 1', 'ALTER TABLE `jobs` ADD COLUMN `referralRoleTitle` VARCHAR(180) NULL');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @privacy_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobs' AND COLUMN_NAME = 'isPrivateReferral');
SET @privacy_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobs' AND COLUMN_NAME = 'isPrivateReferral' AND COLUMN_TYPE = 'tinyint(1)' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0' AND EXTRA = '');
SET @ddl = IF(@privacy_exists = 0 OR @privacy_valid = 1, 'SELECT 1', 'ALTER TABLE `jobs` ADD COLUMN `isPrivateReferral` BOOLEAN NOT NULL DEFAULT FALSE');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@title_exists = 0, 'ALTER TABLE `jobs` ADD COLUMN `referralRoleTitle` VARCHAR(180) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@privacy_exists = 0, 'ALTER TABLE `jobs` ADD COLUMN `isPrivateReferral` BOOLEAN NOT NULL DEFAULT FALSE', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Binary equality keeps lookalike public text (case or trailing whitespace)
-- outside the exact sentinel witnesses. Explicit self-assignment prevents the
-- automatic ON UPDATE timestamp from rewriting jobs.updatedAt.
UPDATE `jobs` AS j
SET j.`isPrivateReferral` = TRUE, j.`updatedAt` = j.`updatedAt`
WHERE j.`isPrivateReferral` = FALSE
  AND (
    BINARY j.`title` = BINARY 'Role from shared job link'
    OR BINARY j.`description` = BINARY 'Private referral request routed from a Target Role URL.'
    OR BINARY j.`description` = BINARY 'Private referral request to this company, with no specific job selected.'
    OR EXISTS (
      SELECT 1 FROM `referralRequests` AS r
      WHERE r.`jobId` = j.`id` AND r.`idempotencyKey` IS NOT NULL
    )
  );
