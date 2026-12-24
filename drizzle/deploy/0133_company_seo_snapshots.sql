-- 0133: SEO-company-migration. Empty additive public-cache storage only.
-- No directory/job/user/financial mutation, backfill or feature activation.
-- Refresh order is reserved durably before I/O; a successful public snapshot
-- replaces only its own reserved generation. Application code validates the
-- complete public payload/tuple and current identity before every write/read.
-- Rollback retains the table, counters and successful payloads.

-- Validate existing storage before any DDL. A named nonexistent column on the
-- system catalog deliberately raises ER_BAD_FIELD_ERROR on drift; nothing is
-- modified or silently accepted. Missing later indexes/FK are replayable below.
SET @seo_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots');
SET @seo_engine_ok = (SELECT COUNT(*) = 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB');
SET @seo_column_count = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots');
SET @seo_columns_ok = (
  SELECT COUNT(*) = 12
  FROM information_schema.COLUMNS c
  JOIN (
    SELECT 'domain' AS name, 'varchar(255)' AS type, 'NO' AS nullable, NULL AS defaultValue, 'ascii_bin' AS collationName
    UNION ALL SELECT 'companyId', 'int', 'YES', NULL, NULL
    UNION ALL SELECT 'schemaVersion', 'tinyint unsigned', 'NO', '1', NULL
    UNION ALL SELECT 'refreshGeneration', 'bigint unsigned', 'NO', '0', NULL
    UNION ALL SELECT 'generation', 'bigint unsigned', 'YES', NULL, NULL
    UNION ALL SELECT 'payload', 'json', 'YES', NULL, NULL
    UNION ALL SELECT 'digest', 'char(64)', 'YES', NULL, 'ascii_bin'
    UNION ALL SELECT 'checkedAt', 'datetime(3)', 'YES', NULL, NULL
    UNION ALL SELECT 'expiresAt', 'datetime(3)', 'YES', NULL, NULL
    UNION ALL SELECT 'generatedAt', 'datetime(3)', 'YES', NULL, NULL
    UNION ALL SELECT 'contentLastmod', 'datetime(3)', 'YES', NULL, NULL
    UNION ALL SELECT 'updatedAt', 'datetime(3)', 'NO', NULL, NULL
  ) expected ON c.COLUMN_NAME = expected.name
    AND c.COLUMN_TYPE = expected.type AND c.IS_NULLABLE = expected.nullable
    AND (c.COLUMN_DEFAULT <=> expected.defaultValue)
    AND (c.COLLATION_NAME <=> expected.collationName) AND c.EXTRA = ''
  WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'companySeoSnapshots'
);
SET @seo_primary_ok = (
  SELECT COUNT(*) = 1 AND COALESCE(SUM(COLUMN_NAME = 'domain' AND SEQ_IN_INDEX = 1
    AND NON_UNIQUE = 0 AND SUB_PART IS NULL AND COLLATION = 'A'
    AND INDEX_TYPE = 'BTREE' AND IS_VISIBLE = 'YES'), 0) = 1
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME = 'PRIMARY'
);
SET @seo_expiry_ok = (
  SELECT COUNT(*) = 0 OR (COUNT(*) = 2 AND COALESCE(SUM(
    ((COLUMN_NAME = 'expiresAt' AND SEQ_IN_INDEX = 1) OR (COLUMN_NAME = 'domain' AND SEQ_IN_INDEX = 2))
    AND NON_UNIQUE = 1 AND SUB_PART IS NULL AND COLLATION = 'A'
    AND INDEX_TYPE = 'BTREE' AND IS_VISIBLE = 'YES'), 0) = 2)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME = 'company_seo_snapshots_expiry_idx'
);
SET @seo_company_idx_ok = (
  SELECT COUNT(*) = 0 OR (COUNT(*) = 1 AND COALESCE(SUM(COLUMN_NAME = 'companyId' AND SEQ_IN_INDEX = 1
    AND NON_UNIQUE = 1 AND SUB_PART IS NULL AND COLLATION = 'A'
    AND INDEX_TYPE = 'BTREE' AND IS_VISIBLE = 'YES'), 0) = 1)
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME = 'company_seo_snapshots_company_idx'
);
SET @seo_fk_count = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots');
SET @seo_fk_ok = (
  SELECT COUNT(*) = 1
  FROM information_schema.REFERENTIAL_CONSTRAINTS r
  JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA
    AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME AND k.TABLE_NAME = r.TABLE_NAME
  WHERE r.CONSTRAINT_SCHEMA = DATABASE() AND r.TABLE_NAME = 'companySeoSnapshots'
    AND r.CONSTRAINT_NAME = 'company_seo_snapshots_company_fk'
    AND r.DELETE_RULE = 'SET NULL' AND r.UPDATE_RULE = 'RESTRICT'
    AND k.COLUMN_NAME = 'companyId' AND k.ORDINAL_POSITION = 1
    AND k.REFERENCED_TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME = 'companies'
    AND k.REFERENCED_COLUMN_NAME = 'id'
);
SET @seo_other_indexes = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME NOT IN ('PRIMARY', 'company_seo_snapshots_expiry_idx', 'company_seo_snapshots_company_idx'));
SET @seo_other_checks = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND CONSTRAINT_TYPE = 'CHECK');
SET @ddl = IF(@seo_exists = 0 OR (
  @seo_engine_ok AND @seo_column_count = 12 AND @seo_columns_ok AND @seo_primary_ok
  AND @seo_expiry_ok AND @seo_company_idx_ok
  AND @seo_other_indexes = 0 AND @seo_other_checks = 0
  AND (@seo_fk_count = 0 OR (@seo_fk_count = 1 AND @seo_fk_ok))
), 'SELECT 1', 'SELECT company_seo_snapshot_schema_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS `companySeoSnapshots` (
  `domain` VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `companyId` INT NULL,
  `schemaVersion` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `refreshGeneration` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `generation` BIGINT UNSIGNED NULL,
  `payload` JSON NULL,
  `digest` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `checkedAt` DATETIME(3) NULL,
  `expiresAt` DATETIME(3) NULL,
  `generatedAt` DATETIME(3) NULL,
  `contentLastmod` DATETIME(3) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`domain`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

SET @seo_idx = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME = 'company_seo_snapshots_expiry_idx');
SET @ddl = IF(@seo_idx = 0, 'ALTER TABLE companySeoSnapshots ADD INDEX company_seo_snapshots_expiry_idx (expiresAt, domain)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @seo_idx = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND INDEX_NAME = 'company_seo_snapshots_company_idx');
SET @ddl = IF(@seo_idx = 0, 'ALTER TABLE companySeoSnapshots ADD INDEX company_seo_snapshots_company_idx (companyId)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @seo_fk = (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'companySeoSnapshots' AND CONSTRAINT_NAME = 'company_seo_snapshots_company_fk');
SET @ddl = IF(@seo_fk = 0, 'ALTER TABLE companySeoSnapshots ADD CONSTRAINT company_seo_snapshots_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE SET NULL ON UPDATE RESTRICT', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
