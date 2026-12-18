-- 0138: REASONS-coach-migration. Additive, initially disabled budget storage.
-- Frozen contract: shared/reasonsCoachBudget.ts REASONS_COACH_STORAGE v1.
-- Validate all five existing tables before any DDL; compatible partial installs
-- resume without changing funding, liabilities, counters, receipts or root proof.
-- Incompatible definitions refuse through a read-only JSON error, never ALTER.
-- Application-sampled UTC only. No provider, runtime, flag or customer-ledger work.
-- JSON_TABLE comparisons preserve column/index order without GROUP_CONCAT limits.

SET @rc_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'reasonsCoachControl', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'tinyint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('enabled', 'tinyint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('activePoolId', 'char(36)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('policyRevision', 'int unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('rootKeyCheck', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('highWaterAt', 'datetime(3)', 'YES', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('coach_control_pool_idx', 1, JSON_ARRAY('activePoolId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('coach_control_pool_fk', 1, 'activePoolId', 'reasonsCoachFundingPools', 'id')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('coach_control_pool_fk', 'FOREIGN KEY'),
    JSON_ARRAY('coach_control_singleton_ck', 'CHECK'),
    JSON_ARRAY('coach_control_enabled_ck', 'CHECK'),
    JSON_ARRAY('coach_control_binding_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('coach_control_singleton_ck', '(`id` = 1)'),
    JSON_ARRAY('coach_control_enabled_ck', '(`enabled` in (0,1))'),
    JSON_ARRAY('coach_control_binding_ck', '(((`enabled` = 0) and (`activePoolId` is null) and (`policyRevision` = 0) and (`rootKeyCheck` is null) and (`highWaterAt` is null)) or ((`activePoolId` is not null) and (`policyRevision` > 0) and (`rootKeyCheck` is not null) and (`highWaterAt` is not null)))')
  )),
  JSON_OBJECT('name', 'reasonsCoachFundingPools', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('fundingAccountRef', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('state', 'enum(''disabled'',''unfunded'',''authorized'',''expired'',''revoked'')', 'NO', 'disabled', '', 'ascii_bin'),
    JSON_ARRAY('lifetimeCeilingMicros', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('consumedMicros', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('dailyCeilingMicros', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('policyRevision', 'int unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('policyJson', 'json', 'YES', NULL, '', NULL),
    JSON_ARRAY('fundingEvidenceRef', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('hardStopEvidenceRef', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('expiresAt', 'datetime(3)', 'YES', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('coach_funding_account_unique', 0, JSON_ARRAY('fundingAccountRef'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('coach_funding_account_unique', 'UNIQUE'),
    JSON_ARRAY('coach_pool_spent_ck', 'CHECK'),
    JSON_ARRAY('coach_pool_authorized_ck', 'CHECK'),
    JSON_ARRAY('coach_pool_policy_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('coach_pool_spent_ck', '(`consumedMicros` <= `lifetimeCeilingMicros`)'),
    JSON_ARRAY('coach_pool_authorized_ck', '((`state` <> _utf8mb4\\''authorized\\'') or ((`policyRevision` > 0) and (`policyJson` is not null) and (`fundingEvidenceRef` is not null) and (`hardStopEvidenceRef` is not null) and (`expiresAt` is not null)))'),
    JSON_ARRAY('coach_pool_policy_ck', '((`policyJson` is null) or (json_type(`policyJson`) = _utf8mb4\\''OBJECT\\''))')
  )),
  JSON_OBJECT('name', 'reasonsCoachGlobalDays', 'columns', JSON_ARRAY(
    JSON_ARRAY('dayUtc', 'date', 'NO', NULL, '', NULL),
    JSON_ARRAY('requestCount', 'smallint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('ceilingMicros', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('consumedMicros', 'bigint unsigned', 'NO', '0', '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('dayUtc'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('coach_global_count_ck', 'CHECK'),
    JSON_ARRAY('coach_global_spent_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('coach_global_count_ck', '(`requestCount` <= 200)'),
    JSON_ARRAY('coach_global_spent_ck', '(`consumedMicros` <= `ceilingMicros`)')
  )),
  JSON_OBJECT('name', 'reasonsCoachUserDays', 'columns', JSON_ARRAY(
    JSON_ARRAY('dayUtc', 'date', 'NO', NULL, '', NULL),
    JSON_ARRAY('principal', 'varchar(18)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('requestCount', 'tinyint unsigned', 'NO', '0', '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('dayUtc', 'principal')),
    JSON_ARRAY('coach_user_principal_day_idx', 1, JSON_ARRAY('principal', 'dayUtc'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('coach_user_day_fk', 1, 'dayUtc', 'reasonsCoachGlobalDays', 'dayUtc')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('coach_user_day_fk', 'FOREIGN KEY'),
    JSON_ARRAY('coach_user_count_ck', 'CHECK'),
    JSON_ARRAY('coach_user_principal_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('coach_user_count_ck', '(`requestCount` <= 5)'),
    JSON_ARRAY('coach_user_principal_ck', '(regexp_like(`principal`,_utf8mb4\\''^(person|account):[1-9][0-9]{0,9}$\\'',_utf8mb4\\''c\\'') and (ascii(right(`principal`,1)) between 48 and 57) and (cast(substring_index(`principal`,_utf8mb4\\'':\\'',-(1)) as unsigned) <= 2147483647))')
  )),
  JSON_OBJECT('name', 'reasonsCoachReceipts', 'columns', JSON_ARRAY(
    JSON_ARRAY('principal', 'varchar(18)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('keyDigest', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('accountId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('inputHmac', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('inputVersion', 'smallint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('hmacVersion', 'smallint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('poolId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('policyRevision', 'int unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('dayUtc', 'date', 'NO', NULL, '', NULL),
    JSON_ARRAY('liabilityMicros', 'bigint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('state', 'enum(''reserved'',''succeeded'',''failed'',''unknown'')', 'NO', 'reserved', '', 'ascii_bin'),
    JSON_ARRAY('reservedAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('dispatchedAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('completedAt', 'datetime(3)', 'YES', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('principal', 'keyDigest')),
    JSON_ARRAY('coach_receipt_account_principal_idx', 1, JSON_ARRAY('accountId', 'principal')),
    JSON_ARRAY('coach_receipt_pool_idx', 1, JSON_ARRAY('poolId')),
    JSON_ARRAY('coach_receipt_day_principal_idx', 1, JSON_ARRAY('dayUtc', 'principal'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('coach_receipt_account_fk', 1, 'accountId', 'users', 'id'),
    JSON_ARRAY('coach_receipt_pool_fk', 1, 'poolId', 'reasonsCoachFundingPools', 'id'),
    JSON_ARRAY('coach_receipt_user_day_fk', 1, 'dayUtc', 'reasonsCoachUserDays', 'dayUtc'),
    JSON_ARRAY('coach_receipt_user_day_fk', 2, 'principal', 'reasonsCoachUserDays', 'principal')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('coach_receipt_account_fk', 'FOREIGN KEY'),
    JSON_ARRAY('coach_receipt_pool_fk', 'FOREIGN KEY'),
    JSON_ARRAY('coach_receipt_user_day_fk', 'FOREIGN KEY'),
    JSON_ARRAY('coach_receipt_principal_ck', 'CHECK'),
    JSON_ARRAY('coach_receipt_version_ck', 'CHECK'),
    JSON_ARRAY('coach_receipt_day_ck', 'CHECK'),
    JSON_ARRAY('coach_receipt_time_ck', 'CHECK'),
    JSON_ARRAY('coach_receipt_state_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('coach_receipt_principal_ck', '(regexp_like(`principal`,_utf8mb4\\''^(person|account):[1-9][0-9]{0,9}$\\'',_utf8mb4\\''c\\'') and (ascii(right(`principal`,1)) between 48 and 57) and (cast(substring_index(`principal`,_utf8mb4\\'':\\'',-(1)) as unsigned) <= 2147483647))'),
    JSON_ARRAY('coach_receipt_version_ck', '((`inputVersion` = 1) and (`hmacVersion` = 1) and (`policyRevision` > 0) and (`accountId` > 0))'),
    JSON_ARRAY('coach_receipt_day_ck', '(cast(`reservedAt` as date) = `dayUtc`)'),
    JSON_ARRAY('coach_receipt_time_ck', '(((`dispatchedAt` is null) or (`dispatchedAt` >= `reservedAt`)) and ((`completedAt` is null) or (`completedAt` >= coalesce(`dispatchedAt`,`reservedAt`))))'),
    JSON_ARRAY('coach_receipt_state_ck', '(((`state` = _utf8mb4\\''reserved\\'') and (`completedAt` is null)) or ((`state` in (_utf8mb4\\''succeeded\\'',_utf8mb4\\''failed\\'')) and (`dispatchedAt` is not null) and (`completedAt` is not null)) or (`state` = _utf8mb4\\''unknown\\''))')
  ))
);

-- Reinitialize on every invocation, including reruns on the same connection.
-- The seed decision records TABLE existence, never row existence.
SELECT COUNT(*) INTO @rc_control_existed
FROM information_schema.TABLES AS t
WHERE t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
  BINARY t.TABLE_NAME = BINARY 'reasonsCoachControl',
  BINARY LOWER(t.TABLE_NAME) = BINARY LOWER('reasonsCoachControl'));

SET @rc_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);
SELECT COUNT(*) INTO @rc_table_mismatch
FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'ascii_bin')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position
      OR BINARY c.COLUMN_TYPE <> BINARY e.column_type OR c.IS_NULLABLE <> e.nullable
      OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
      OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
      OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY IF(e.collation_name = 'ascii_bin', 'ascii', NULL))
      OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
      OR NOT (BINARY c.GENERATION_EXPRESSION <=> BINARY ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE e.column_name IS NULL)
INTO @rc_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @rc_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', ordinal_position INT PATH '$[1]', column_name VARCHAR(64) PATH '$[2]',
      referenced_table VARCHAR(64) PATH '$[3]', referenced_column VARCHAR(64) PATH '$[4]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA, r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
    AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name
      OR NOT (IF(@@lower_case_table_names = 0, BINARY k.REFERENCED_TABLE_NAME = BINARY e.referenced_table, BINARY LOWER(k.REFERENCED_TABLE_NAME) = BINARY LOWER(e.referenced_table)))
      OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY e.referenced_column
      OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_NAME <> BINARY 'PRIMARY'
      OR k.POSITION_IN_UNIQUE_CONSTRAINT <> e.ordinal_position
      OR k.UPDATE_RULE <> 'RESTRICT' OR k.DELETE_RULE <> 'RESTRICT' OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @rc_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @rc_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text byte for byte. Literals, identifier
-- case, operators and grouping remain meaningful; never regex-normalize SQL.
-- A server-version representation difference refuses for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@rc_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @rc_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CHECK_CLAUSE <> BINARY e.expression_text;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @rc_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @rc_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@rc_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every existing-target incompatibility before the first CREATE.
SET @rc_ddl = IF(COALESCE(@rc_environment_mismatch + @rc_table_mismatch + @rc_column_mismatch
  + @rc_index_mismatch + @rc_fk_mismatch + @rc_constraint_mismatch + @rc_check_definition_mismatch
  + @rc_trigger_mismatch + @rc_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''reasonsCoach schema incompatible with REASONS-coach-migration 0138'', ''$'')');
PREPARE rc_stmt FROM @rc_ddl;
EXECUTE rc_stmt;
DEALLOCATE PREPARE rc_stmt;

-- Parent tables precede their children. No funding rows are created.
CREATE TABLE IF NOT EXISTS reasonsCoachFundingPools (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  fundingAccountRef CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('disabled','unfunded','authorized','expired','revoked') CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'disabled',
  lifetimeCeilingMicros BIGINT UNSIGNED NOT NULL DEFAULT 0,
  consumedMicros BIGINT UNSIGNED NOT NULL DEFAULT 0,
  dailyCeilingMicros BIGINT UNSIGNED NOT NULL DEFAULT 0,
  policyRevision INT UNSIGNED NOT NULL DEFAULT 0,
  policyJson JSON NULL DEFAULT NULL,
  fundingEvidenceRef CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  hardStopEvidenceRef CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  expiresAt DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY coach_funding_account_unique (fundingAccountRef),
  CONSTRAINT coach_pool_spent_ck CHECK (consumedMicros <= lifetimeCeilingMicros) ENFORCED,
  CONSTRAINT coach_pool_authorized_ck CHECK (state <> 'authorized' OR (policyRevision > 0 AND policyJson IS NOT NULL AND fundingEvidenceRef IS NOT NULL AND hardStopEvidenceRef IS NOT NULL AND expiresAt IS NOT NULL)) ENFORCED,
  CONSTRAINT coach_pool_policy_ck CHECK (policyJson IS NULL OR JSON_TYPE(policyJson) = 'OBJECT') ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin;

CREATE TABLE IF NOT EXISTS reasonsCoachControl (
  id TINYINT UNSIGNED NOT NULL,
  enabled TINYINT UNSIGNED NOT NULL DEFAULT 0,
  activePoolId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  policyRevision INT UNSIGNED NOT NULL DEFAULT 0,
  rootKeyCheck CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  highWaterAt DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY coach_control_pool_idx (activePoolId),
  CONSTRAINT coach_control_pool_fk FOREIGN KEY (activePoolId)
    REFERENCES reasonsCoachFundingPools (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coach_control_singleton_ck CHECK (id = 1) ENFORCED,
  CONSTRAINT coach_control_enabled_ck CHECK (enabled IN (0, 1)) ENFORCED,
  CONSTRAINT coach_control_binding_ck CHECK ((enabled = 0 AND activePoolId IS NULL AND policyRevision = 0 AND rootKeyCheck IS NULL AND highWaterAt IS NULL) OR (activePoolId IS NOT NULL AND policyRevision > 0 AND rootKeyCheck IS NOT NULL AND highWaterAt IS NOT NULL)) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin;

CREATE TABLE IF NOT EXISTS reasonsCoachGlobalDays (
  dayUtc DATE NOT NULL,
  requestCount SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  ceilingMicros BIGINT UNSIGNED NOT NULL DEFAULT 0,
  consumedMicros BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (dayUtc),
  CONSTRAINT coach_global_count_ck CHECK (requestCount <= 200) ENFORCED,
  CONSTRAINT coach_global_spent_ck CHECK (consumedMicros <= ceilingMicros) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin;

CREATE TABLE IF NOT EXISTS reasonsCoachUserDays (
  dayUtc DATE NOT NULL,
  principal VARCHAR(18) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  requestCount TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (dayUtc, principal),
  KEY coach_user_principal_day_idx (principal, dayUtc),
  CONSTRAINT coach_user_day_fk FOREIGN KEY (dayUtc)
    REFERENCES reasonsCoachGlobalDays (dayUtc) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coach_user_count_ck CHECK (requestCount <= 5) ENFORCED,
  CONSTRAINT coach_user_principal_ck CHECK (REGEXP_LIKE(principal, '^(person|account):[1-9][0-9]{0,9}$', 'c') AND ASCII(RIGHT(principal, 1)) BETWEEN 48 AND 57 AND CAST(SUBSTRING_INDEX(principal, ':', -1) AS UNSIGNED) <= 2147483647) ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin;

CREATE TABLE IF NOT EXISTS reasonsCoachReceipts (
  principal VARCHAR(18) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  keyDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  accountId INT NOT NULL,
  inputHmac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  inputVersion SMALLINT UNSIGNED NOT NULL,
  hmacVersion SMALLINT UNSIGNED NOT NULL,
  poolId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policyRevision INT UNSIGNED NOT NULL,
  dayUtc DATE NOT NULL,
  liabilityMicros BIGINT UNSIGNED NOT NULL,
  state ENUM('reserved','succeeded','failed','unknown') CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'reserved',
  reservedAt DATETIME(3) NOT NULL,
  dispatchedAt DATETIME(3) NULL DEFAULT NULL,
  completedAt DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (principal, keyDigest),
  KEY coach_receipt_account_principal_idx (accountId, principal),
  KEY coach_receipt_pool_idx (poolId),
  KEY coach_receipt_day_principal_idx (dayUtc, principal),
  CONSTRAINT coach_receipt_account_fk FOREIGN KEY (accountId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coach_receipt_pool_fk FOREIGN KEY (poolId)
    REFERENCES reasonsCoachFundingPools (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coach_receipt_user_day_fk FOREIGN KEY (dayUtc, principal)
    REFERENCES reasonsCoachUserDays (dayUtc, principal) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT coach_receipt_principal_ck CHECK (REGEXP_LIKE(principal, '^(person|account):[1-9][0-9]{0,9}$', 'c') AND ASCII(RIGHT(principal, 1)) BETWEEN 48 AND 57 AND CAST(SUBSTRING_INDEX(principal, ':', -1) AS UNSIGNED) <= 2147483647) ENFORCED,
  CONSTRAINT coach_receipt_version_ck CHECK (inputVersion = 1 AND hmacVersion = 1 AND policyRevision > 0 AND accountId > 0) ENFORCED,
  CONSTRAINT coach_receipt_day_ck CHECK (DATE(reservedAt) = dayUtc) ENFORCED,
  CONSTRAINT coach_receipt_time_ck CHECK ((dispatchedAt IS NULL OR dispatchedAt >= reservedAt) AND (completedAt IS NULL OR completedAt >= COALESCE(dispatchedAt, reservedAt))) ENFORCED,
  CONSTRAINT coach_receipt_state_ck CHECK ((state = 'reserved' AND completedAt IS NULL) OR (state IN ('succeeded','failed') AND dispatchedAt IS NOT NULL AND completedAt IS NOT NULL) OR state = 'unknown') ENFORCED
) ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin;

-- Only a newly created control TABLE receives the uninitialized disabled row.
-- An existing empty control table stays empty: never reseed or reset it.
INSERT INTO reasonsCoachControl (id, enabled, activePoolId, policyRevision, rootKeyCheck, highWaterAt)
SELECT 1, 0, NULL, 0, NULL, NULL WHERE @rc_control_existed = 0;
