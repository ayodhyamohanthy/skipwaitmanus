-- 0189: OPS-dead-source-status (owner, 25 Dec 2026). Storage only: no row changes, no backfill.
--
-- The defect: a board that is gone for good - the employer retired the tenant, the token stopped resolving, the
-- provider moved off the platform - answers the same way as a board that is having a bad afternoon. Both are
-- "failing", so the sweep keeps reading a board that will never answer, and the freshness watchdog keeps alerting on
-- it as though a retry could fix it. "failing" is a fact with a reason and a next attempt; "dead" is neither.
--
-- The rule that follows from it: dead is never swept (it stays out of SYNCABLE_SOURCE_STATUSES), and it is never
-- counted as failing. There are exactly two ways out, and both are a person's decision: an explicit repoint, which
-- writes "verified" directly once the new board answers with jobs, or a manual status change.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188).

SET @job_source_status_has_dead = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'status'
    AND COLUMN_TYPE LIKE '%''dead''%'
);
SET @job_source_status_is_expected = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'status'
    AND COLUMN_TYPE = 'enum(''verified'',''unverified'',''failing'')'
);
SET @job_source_status_ddl = CASE
  WHEN @job_source_status_has_dead = 1 THEN 'SELECT 1'
  WHEN @job_source_status_is_expected = 1 THEN 'ALTER TABLE `companyJobSources` MODIFY COLUMN `status` ENUM(''verified'',''unverified'',''failing'',''dead'') NOT NULL DEFAULT ''unverified'''
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.status incompatible with OPS-dead-source-status'', ''$'')'
END;
PREPARE job_source_status_stmt FROM @job_source_status_ddl;
EXECUTE job_source_status_stmt;
DEALLOCATE PREPARE job_source_status_stmt;
