-- 0197: JOBS-source-failure-state (BUG-7566, 31 Dec 2026). Storage only: no row changes, no backfill.
--
-- The defect: `companyJobSources.lastFailure` was written when a read failed and never cleared when a read succeeded,
-- so a healthy row kept carrying its last failure as if it were current. Read from production at 17:55 IST on served
-- 74fda109: id 787 (radancy, jobs.intuit.com) verified with lastCount 90 and lastFetchedAt 11:21:56Z still carried
-- "passing: invalid_payload - the board reports 585 postings and this read parsed none", and id 766 (workday,
-- genpact.wd108) fetched at 12:00:27Z with consecutiveRefusals 0 still carried "throttled: http_error (status 429)".
-- Any health check reading lastFailure IS NOT NULL as "this board is failing" was wrong on exactly the boards that
-- had recovered.
--
-- The split: `lastFailure` is the failure in force now and the next read that publishes clears it (NULL). The most
-- recent failure ever recorded lives in `lastFailureText` and `lastFailureAt`, which a success never touches, so the
-- history stays readable without the present tense lying.
--
-- lastFailureText is VARCHAR(500) NULL and lastFailureAt is TIMESTAMP NULL, both with no default: an existing row's
-- failure history is unknown and NULL says so. No backfill copies the old `lastFailure` into `lastFailureText`: that
-- text may be a failure that is no longer in force, and moving it would preserve the very confusion this fixes.
-- Dropping both columns is the rollback.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188, 0189,
-- 0195, 0196).

SET @job_source_failure_text_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailureText'
);
SET @job_source_failure_text_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailureText'
    AND COLUMN_TYPE = 'varchar(500)' AND IS_NULLABLE = 'YES'
);
SET @job_source_failure_text_ddl = CASE
  WHEN @job_source_failure_text_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `lastFailureText` VARCHAR(500) NULL'
  WHEN @job_source_failure_text_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.lastFailureText incompatible with BUG-7566'', ''$'')'
END;
PREPARE job_source_failure_text_stmt FROM @job_source_failure_text_ddl;
EXECUTE job_source_failure_text_stmt;
DEALLOCATE PREPARE job_source_failure_text_stmt;

SET @job_source_failure_at_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailureAt'
);
SET @job_source_failure_at_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailureAt'
    AND COLUMN_TYPE = 'timestamp' AND IS_NULLABLE = 'YES'
);
SET @job_source_failure_at_ddl = CASE
  WHEN @job_source_failure_at_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `lastFailureAt` TIMESTAMP NULL'
  WHEN @job_source_failure_at_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.lastFailureAt incompatible with BUG-7566'', ''$'')'
END;
PREPARE job_source_failure_at_stmt FROM @job_source_failure_at_ddl;
EXECUTE job_source_failure_at_stmt;
DEALLOCATE PREPARE job_source_failure_at_stmt;
