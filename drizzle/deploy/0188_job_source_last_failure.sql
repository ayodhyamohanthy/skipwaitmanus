-- 0188: the last failed read says what it was (owner, 25 Dec 2026).
--
-- The defect: three sources went quiet and the row could not say why. markFetchFailed wrote status and updatedAt
-- only, so a board that answered 403, a board whose payload was refused, and a read that threw all looked the same;
-- and a throttled or refused read wrote nothing at all, so a source could be unreadable for days with no trace.
-- Phenom's readers already produce the sentence - status, byte count, body snippet - and the store discarded it.
--
-- Storage only: no backfill, no behaviour change. A nullable column with no default is honest about the rows that
-- already exist - their failure history is unknown, and a backfilled value would be a guess with a timestamp on it.
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136).

SET @job_source_last_failure_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailure'
);
SET @job_source_last_failure_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'lastFailure'
    AND COLUMN_TYPE = 'varchar(500)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @job_source_last_failure_ddl = CASE
  WHEN @job_source_last_failure_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `lastFailure` VARCHAR(500) NULL'
  WHEN @job_source_last_failure_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.lastFailure incompatible with source-failure-record'', ''$'')'
END;
PREPARE job_source_last_failure_stmt FROM @job_source_last_failure_ddl;
EXECUTE job_source_last_failure_stmt;
DEALLOCATE PREPARE job_source_last_failure_stmt;
