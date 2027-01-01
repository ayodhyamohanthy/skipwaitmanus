-- 0191: JOBS-full-read (owner, 25 Dec 2026). Storage only: no row changes, no backfill.
--
-- The defect: validThrough was derived from lastSeenAt, and lastSeenAt moves on a 304. A 304 is the board telling us its
-- list is unchanged, not us reading the posting, so a page could claim a role was still open on the strength of an
-- answer we took at face value. The two facts have to be separate columns: lastSeenAt stays "we believe this is live"
-- for the retire rule, and this one is "a full read returned this posting", which is the only thing a validity date may
-- rest on.
--
-- Nullable with no default, deliberately. A row that predates this column was never recorded as returned by a full
-- read, and a value backfilled from lastSeenAt would be the same confusion with a new name. Those rows emit no
-- validThrough until a full read gives them an honest one.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0136, 0188, 0189).

SET @catalog_jobs_last_full_read_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'lastFullReadAt'
);
SET @catalog_jobs_last_full_read_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'lastFullReadAt'
    AND COLUMN_TYPE = 'timestamp' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @catalog_jobs_last_full_read_ddl = CASE
  WHEN @catalog_jobs_last_full_read_exists = 0 THEN 'ALTER TABLE `catalogJobs` ADD COLUMN `lastFullReadAt` TIMESTAMP NULL'
  WHEN @catalog_jobs_last_full_read_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''catalogJobs.lastFullReadAt incompatible with JOBS-full-read'', ''$'')'
END;
PREPARE catalog_jobs_last_full_read_stmt FROM @catalog_jobs_last_full_read_ddl;
EXECUTE catalog_jobs_last_full_read_stmt;
DEALLOCATE PREPARE catalog_jobs_last_full_read_stmt;
