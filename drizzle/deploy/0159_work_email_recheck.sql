-- 0158: AUTH-password-everyone (D-494, D-529). Storage for the background work-email re-check.
-- Additive only, both columns nullable, no backfill, no runtime change on its own.
--   profiles.workEmailConfirmSentAt  last day-25 / renewal confirm email sent (D-060 at most one a day)
--   profiles.workEmailBouncedAt      a hard bounce or suppression makes the work email stale at once;
--                                    a fresh email code or one-click confirm clears it and renews the 30 days
-- Rollback retains the columns and stored values; repair forward.

SET @wec_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profiles' AND COLUMN_NAME = 'workEmailConfirmSentAt'
);
SET @wec_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profiles' AND COLUMN_NAME = 'workEmailConfirmSentAt'
    AND COLUMN_TYPE = 'timestamp' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @wec_ddl = CASE
  WHEN @wec_exists = 0 THEN 'ALTER TABLE `profiles` ADD COLUMN `workEmailConfirmSentAt` TIMESTAMP NULL'
  WHEN @wec_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT work_email_confirm_sent_at_definition_mismatch FROM information_schema.TABLES'
END;
PREPARE wec_stmt FROM @wec_ddl;
EXECUTE wec_stmt;
DEALLOCATE PREPARE wec_stmt;

SET @web_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profiles' AND COLUMN_NAME = 'workEmailBouncedAt'
);
SET @web_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profiles' AND COLUMN_NAME = 'workEmailBouncedAt'
    AND COLUMN_TYPE = 'timestamp' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @web_ddl = CASE
  WHEN @web_exists = 0 THEN 'ALTER TABLE `profiles` ADD COLUMN `workEmailBouncedAt` TIMESTAMP NULL'
  WHEN @web_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT work_email_bounced_at_definition_mismatch FROM information_schema.TABLES'
END;
PREPARE web_stmt FROM @web_ddl;
EXECUTE web_stmt;
DEALLOCATE PREPARE web_stmt;
