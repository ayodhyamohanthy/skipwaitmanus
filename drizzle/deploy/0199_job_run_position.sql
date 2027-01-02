-- 0199: JOBS-tick-budget (2 Jan 2027). Storage only: no row changes, no backfill.
--
-- The defect this column exists for: the hourly tick runs every job in registry order inside one Worker invocation that
-- has 15 minutes of wall clock (src/worker.ts, shared/jobsTick.ts). company-seo-refresh needs 180 copies at 2 at a time
-- and 12 s each = 18 minutes worst case, and its lease had been raised to 25 minutes so a slow run would not be declared
-- abandoned. The lease was raised; the invocation was not, and cannot be. A run that overruns is killed mid-flight, so
-- scheduledJobRunner.ts's try/catch never sees it, no outcome is recorded, and every job after it in the registry is
-- starved: on 2 Jan 2027 positions 25-39 of 41 were overdue at 13:35, all fifteen contiguous.
--
-- A run record can now carry a position: a resumable job stops at its own slice deadline, records where it got to, and
-- the next tick continues from there instead of restarting the pass. NULL means "no position" - every job that is not
-- resumable, and every run that finished its cycle - so existing rows and existing jobs behave exactly as before.
--
-- Additive and idempotent: one guarded ADD COLUMN, no data change. Dropping the column is the rollback. Refuse an
-- incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188, 0189, 0195, 0197,
-- 0198).
SET NAMES utf8mb4;

SET @job_run_position_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobRuns' AND COLUMN_NAME = 'position'
);
SET @job_run_position_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jobRuns' AND COLUMN_NAME = 'position'
    AND COLUMN_TYPE = 'varchar(64)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @job_run_position_ddl = CASE
  WHEN @job_run_position_exists = 0 THEN 'ALTER TABLE `jobRuns` ADD COLUMN `position` varchar(64) NULL'
  WHEN @job_run_position_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''jobRuns.position incompatible with JOBS-tick-budget'', ''$'')'
END;
PREPARE job_run_position_stmt FROM @job_run_position_ddl;
EXECUTE job_run_position_stmt;
DEALLOCATE PREPARE job_run_position_stmt;
