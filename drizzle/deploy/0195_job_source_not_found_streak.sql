-- 0195: JOBS-not-found-streak (29 Dec 2026). Storage only: no row changes, no backfill.
--
-- The defect: a board that no longer exists answers 404, and the catalog had no way to act on that. Every close in
-- catalogSyncStore.ts is evidence from a read, so a board that is never read again closes nothing; and the one
-- clock-based close (retireQuietSources, JOBS-quiet-source) filters status = 'verified' on purpose, because a failing
-- board may be a provider outage or a throttle rather than a board nobody reads. A 404ing board is failing, so it was
-- excluded from both rules and kept serving its last good list for ever: swiftskuinc and treasuryprime served 8 and 2
-- postings on pages inviting a referral for roles that no longer exist.
--
-- This column counts consecutive reads that answered "this board does not exist" (404/410 from the provider's own API)
-- and nothing else. A throttle, a 5xx or an unparseable body resets it to 0, because three not-founds separated by
-- other failures are not the same evidence. Three in a row closes the source's open postings and marks it dead in one
-- transaction.
--
-- NOT NULL DEFAULT 0 so every existing row is correct without a backfill, and dropping the column is the rollback.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188, 0189).

SET @job_source_not_found_streak_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'consecutiveNotFound'
);
SET @job_source_not_found_streak_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'consecutiveNotFound'
    AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0'
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @job_source_not_found_streak_ddl = CASE
  WHEN @job_source_not_found_streak_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `consecutiveNotFound` INT NOT NULL DEFAULT 0'
  WHEN @job_source_not_found_streak_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.consecutiveNotFound incompatible with JOBS-not-found-streak'', ''$'')'
END;
PREPARE job_source_not_found_streak_stmt FROM @job_source_not_found_streak_ddl;
EXECUTE job_source_not_found_streak_stmt;
DEALLOCATE PREPARE job_source_not_found_streak_stmt;
