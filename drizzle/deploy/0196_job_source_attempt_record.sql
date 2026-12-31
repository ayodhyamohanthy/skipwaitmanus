-- 0196: JOBS-refusal-record (31 Dec 2026). Storage only: no row changes, no backfill.
--
-- The defect: a board that is throttled or refused is re-attempted every hour and left exactly as it was, because the
-- sweep's lane loop breaks before the read's failure is recorded (sync.ts:498-505). Intuit's radancy board sat verified,
-- lastFailure null, consecutiveNotFound 0, lastFetchedAt and updatedAt identical for 21h48m while 753 other boards were
-- written in the same window. Nothing anywhere said "we tried this and were turned away", so every health check read it
-- as healthy, and one throttling host also stopped every board behind it in its own provider lane.
--
-- These two columns are attempt metadata, never board state. `lastAttemptAt` is when we last asked, whatever the answer.
-- `consecutiveRefusals` counts refusals and throttles in a row and is reset by any read that publishes. Neither touches
-- status, lastFailure, lastCount or lastFetchedAt: D-1099 still holds, a challenge is the host's answer and not the
-- board's condition, but "nothing happened" and "we were refused" must not be the same record.
--
-- lastAttemptAt is nullable with no default: an existing row's attempt history is unknown, and NULL says so.
-- consecutiveRefusals is NOT NULL DEFAULT 0 so every existing row is correct without a backfill.
-- Dropping both columns is the rollback.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188, 0189, 0195).

SET @job_source_attempt_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastAttemptAt'
);
SET @job_source_attempt_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastAttemptAt'
    AND COLUMN_TYPE = 'timestamp' AND IS_NULLABLE = 'YES'
);
SET @job_source_attempt_ddl = CASE
  WHEN @job_source_attempt_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `lastAttemptAt` TIMESTAMP NULL'
  WHEN @job_source_attempt_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.lastAttemptAt incompatible with JOBS-refusal-record'', ''$'')'
END;
PREPARE job_source_attempt_stmt FROM @job_source_attempt_ddl;
EXECUTE job_source_attempt_stmt;
DEALLOCATE PREPARE job_source_attempt_stmt;

SET @job_source_refusals_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'consecutiveRefusals'
);
SET @job_source_refusals_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'consecutiveRefusals'
    AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0'
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @job_source_refusals_ddl = CASE
  WHEN @job_source_refusals_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `consecutiveRefusals` INT NOT NULL DEFAULT 0'
  WHEN @job_source_refusals_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.consecutiveRefusals incompatible with JOBS-refusal-record'', ''$'')'
END;
PREPARE job_source_refusals_stmt FROM @job_source_refusals_ddl;
EXECUTE job_source_refusals_stmt;
DEALLOCATE PREPARE job_source_refusals_stmt;
