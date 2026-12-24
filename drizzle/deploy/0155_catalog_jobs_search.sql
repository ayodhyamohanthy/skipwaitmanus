-- 0155: JOBS-search-scale-migration (D-501, packet docs/plans/JOBS-global-search.md
-- section 4.3). Additive storage on the existing catalogJobs table only:
--   employmentType  ENUM('full_time','part_time','contract','temporary','internship','unknown')
--                   CHARACTER SET ascii COLLATE ascii_bin NULL
--   salaryMin, salaryMax   signed INT NULL
--   salaryCurrency  CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL
--   salaryPeriod    ENUM('year','month','day','hour') CHARACTER SET ascii COLLATE ascii_bin NULL
--   dedupeKey       CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL
--   catalog_jobs_title_fulltext   FULLTEXT on exactly title
--   catalog_jobs_dedupe_idx       nonunique BTREE on exactly dedupeKey
-- No backfill and no runtime reader, API or UI change: every legacy row reads
-- NULL in the six new columns, and an insert that names only the legacy columns
-- is unaffected. Rollback retains every added column, index and stored value.
-- Number 0155 was checked free on main (0154 is RULES-migration's file) and on
-- every published origin branch on 2026-12-16. SQL only: the later schema.ts
-- and schemaReconcile.ts mirrors wait for production migration proof.
--
-- One read-only preflight runs before ANY DDL. It validates the InnoDB parent
-- table, the existing title column, and every already-present target column
-- and index. A compatible partial install adds only its missing pieces, so any
-- subset of this file replays to the same schema. Any mismatch raises a named
-- ER_BAD_FIELD_ERROR from the read-only check, before any DDL, so the runner
-- stops rather than repairing, rewriting or partially changing anything.
-- Nothing is inserted, updated or deleted by this file. Safe to apply twice.

SET @cjs_table_ok = (
  SELECT COUNT(*) = 1
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs'
    AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
);

SET @cjs_title_ok = (
  SELECT COUNT(*) = 1
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'title'
    AND COLUMN_TYPE = 'varchar(300)' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL
    AND CHARACTER_SET_NAME = 'utf8mb4' AND EXTRA = ''
);

SET @cjs_bad_columns = (
  SELECT COUNT(*)
  FROM information_schema.COLUMNS c
  JOIN (
    SELECT 'employmentType' AS name, 'enum(''full_time'',''part_time'',''contract'',''temporary'',''internship'',''unknown'')' AS type, 'YES' AS nullable, 'ascii' AS charset, 'ascii_bin' AS collation
    UNION ALL SELECT 'salaryMin', 'int', 'YES', NULL, NULL
    UNION ALL SELECT 'salaryMax', 'int', 'YES', NULL, NULL
    UNION ALL SELECT 'salaryCurrency', 'char(3)', 'YES', 'ascii', 'ascii_bin'
    UNION ALL SELECT 'salaryPeriod', 'enum(''year'',''month'',''day'',''hour'')', 'YES', 'ascii', 'ascii_bin'
    UNION ALL SELECT 'dedupeKey', 'char(64)', 'YES', 'ascii', 'ascii_bin'
  ) AS expected ON c.COLUMN_NAME = expected.name
  WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'catalogJobs'
    AND NOT (
      c.COLUMN_TYPE = expected.type
      AND c.IS_NULLABLE = expected.nullable
      AND c.COLUMN_DEFAULT IS NULL
      AND c.EXTRA = ''
      AND (c.CHARACTER_SET_NAME <=> expected.charset)
      AND (c.COLLATION_NAME <=> expected.collation)
    )
);

SET @cjs_bad_indexes = (
  SELECT COUNT(*)
  FROM information_schema.STATISTICS s
  WHERE s.TABLE_SCHEMA = DATABASE() AND s.TABLE_NAME = 'catalogJobs'
    AND s.INDEX_NAME IN ('catalog_jobs_title_fulltext', 'catalog_jobs_dedupe_idx')
    AND NOT (
      (s.INDEX_NAME = 'catalog_jobs_title_fulltext'
        AND s.SEQ_IN_INDEX = 1 AND s.COLUMN_NAME = 'title' AND s.NON_UNIQUE = 1
        AND s.COLLATION IS NULL AND s.SUB_PART IS NULL AND s.INDEX_TYPE = 'FULLTEXT'
        AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL)
      OR (s.INDEX_NAME = 'catalog_jobs_dedupe_idx'
        AND s.SEQ_IN_INDEX = 1 AND s.COLUMN_NAME = 'dedupeKey' AND s.NON_UNIQUE = 1
        AND s.COLLATION = 'A' AND s.SUB_PART IS NULL AND s.INDEX_TYPE = 'BTREE'
        AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL)
    )
);

SET @cjs_mismatch = CASE
  WHEN @cjs_table_ok = 0 THEN 'catalog_jobs_search_table_mismatch'
  WHEN @cjs_title_ok = 0 THEN 'catalog_jobs_search_title_mismatch'
  WHEN @cjs_bad_columns > 0 THEN 'catalog_jobs_search_column_mismatch'
  WHEN @cjs_bad_indexes > 0 THEN 'catalog_jobs_search_index_mismatch'
  ELSE ''
END;
SET @ddl = IF(@cjs_mismatch = '', 'SELECT 1',
  CONCAT('SELECT ', @cjs_mismatch, ' FROM information_schema.TABLES'));
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Each missing column is added on its own, after the complete preflight has passed.

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'employmentType');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `employmentType` ENUM(''full_time'',''part_time'',''contract'',''temporary'',''internship'',''unknown'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'salaryMin');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `salaryMin` INT NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'salaryMax');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `salaryMax` INT NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'salaryCurrency');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `salaryCurrency` CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'salaryPeriod');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `salaryPeriod` ENUM(''year'',''month'',''day'',''hour'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND COLUMN_NAME = 'dedupeKey');
SET @ddl = IF(@cjs_col_exists = 0, 'ALTER TABLE `catalogJobs` ADD COLUMN `dedupeKey` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Indexes after the columns: exact column lists, no prefix or expression.

SET @cjs_idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND INDEX_NAME = 'catalog_jobs_title_fulltext');
SET @ddl = IF(@cjs_idx_exists = 0, 'ALTER TABLE `catalogJobs` ADD FULLTEXT INDEX `catalog_jobs_title_fulltext` (`title`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @cjs_idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalogJobs' AND INDEX_NAME = 'catalog_jobs_dedupe_idx');
SET @ddl = IF(@cjs_idx_exists = 0, 'ALTER TABLE `catalogJobs` ADD INDEX `catalog_jobs_dedupe_idx` (`dedupeKey`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
