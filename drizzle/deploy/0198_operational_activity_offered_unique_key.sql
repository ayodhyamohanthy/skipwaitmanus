-- 0198: BOTH-ROLES-OFFERED-UNIQUE (1 Jan 2027). Storage only: no row changes, no backfill.
--
-- The offered receipt is the denominator of the owner's cohort test ("of the next 20 offered, how many verify within
-- 7 days"), and until now nothing at the schema level stopped two `both_roles_prompt.offered` rows for one person.
-- The write guard added earlier today serialises them with the canonical person row lock, which is correct but is a
-- lock, not a constraint: it protects the paths that take it and leaves the invariant invisible to every reader and
-- to every future writer. A count that spans rows written before that guard still needs DISTINCT on the person key,
-- which is the tell.
--
-- Same shape as privacyRequests.activeKey (drizzle/0018) and dataExports.activeKey: a nullable key column with a
-- unique index, set to the canonical person key on this one action and left NULL everywhere else. MySQL allows many
-- NULLs in a unique index, so every other operational receipt is unaffected, and rows written before this migration
-- stay NULL and insertable. The write path switches to ON DUPLICATE KEY UPDATE, so a second offer is a no-op rather
-- than an error a caller has to interpret.
--
-- Additive and idempotent: one guarded ADD COLUMN, one guarded unique index, no data change. Dropping both is the
-- rollback. Refuse an incompatible definition instead of silently accepting it (same shape as 0136, 0188, 0189, 0195).
SET NAMES utf8mb4;

SET @offered_key_col_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operationalActivityLogs' AND COLUMN_NAME = 'activeKey'
);
SET @offered_key_col_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operationalActivityLogs' AND COLUMN_NAME = 'activeKey'
    AND COLUMN_TYPE = 'varchar(80)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @offered_key_col_ddl = CASE
  WHEN @offered_key_col_exists = 0 THEN 'ALTER TABLE `operationalActivityLogs` ADD COLUMN `activeKey` varchar(80) NULL'
  WHEN @offered_key_col_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''operationalActivityLogs.activeKey incompatible with BOTH-ROLES-OFFERED-UNIQUE'', ''$'')'
END;
PREPARE offered_key_col_stmt FROM @offered_key_col_ddl;
EXECUTE offered_key_col_stmt;
DEALLOCATE PREPARE offered_key_col_stmt;

-- A duplicate here would mean the guard never held for some rows. The index creation stops the deploy and names the
-- table, which is the right outcome: an index that skipped its own constraint would hide the case it exists to find.
SET @offered_key_idx_exists = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operationalActivityLogs' AND INDEX_NAME = 'operational_activity_active_key_unique'
);
SET @offered_key_idx_ddl = CASE
  WHEN @offered_key_idx_exists = 0 THEN 'ALTER TABLE `operationalActivityLogs` ADD UNIQUE INDEX `operational_activity_active_key_unique` (`activeKey`)'
  ELSE 'SELECT 1'
END;
PREPARE offered_key_idx_stmt FROM @offered_key_idx_ddl;
EXECUTE offered_key_idx_stmt;
DEALLOCATE PREPARE offered_key_idx_stmt;
