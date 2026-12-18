-- 0136: SEARCH-board-validator-migration (D-452 (8)). Storage only.
-- No backfill, fetch, freshness update or catalog mutation. Rollback retains
-- the column and every validator; schema-dependent readers follow live proof.
-- Refuse incompatible definitions instead of silently accepting or repairing.

SET @job_source_etag_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'etag'
);
SET @job_source_etag_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'etag'
    AND COLUMN_TYPE = 'varchar(255)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @job_source_etag_ddl = CASE
  WHEN @job_source_etag_exists = 0 THEN 'ALTER TABLE `companyJobSources` ADD COLUMN `etag` VARCHAR(255) NULL'
  WHEN @job_source_etag_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''companyJobSources.etag incompatible with SEARCH-board-validator-migration'', ''$'')'
END;
PREPARE job_source_etag_stmt FROM @job_source_etag_ddl;
EXECUTE job_source_etag_stmt;
DEALLOCATE PREPARE job_source_etag_stmt;
