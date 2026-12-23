-- 0147: ALERTS-migration (D-426, D-475). Two additive, empty tables, exactly
-- docs/plans/ALERTS-referrer-joins.md §3 "Additive storage" and its migration
-- physical contract:
--   seekerJobAlerts: 12 columns, 3 indexes (with the primary key), 2 foreign
--     keys (person ON DELETE RESTRICT, account ON DELETE CASCADE, both
--     ON UPDATE RESTRICT);
--   seekerAlertDigestReceipts: 8 columns, the primary key and the unique
--     (canonicalPersonId, utcDay) daily receipt; no foreign key.
-- InnoDB, utf8mb4 / utf8mb4_bin at table level and on every text column;
-- signed INT ids; every timestamp is a caller-supplied DATETIME(3) with no
-- default or ON UPDATE; no CHECK and no request-idempotency field.
-- No seed, backfill, runtime reader or activation: ALERTS_DIGEST_ENABLED stays
-- false, and ALERTS-backend owns schema.ts, reconciliation and erasure.
-- Numbered 0147, not the packet's earlier 0143 reservation: open pull requests
-- hold 0141, 0143 (twice) and 0146, and main holds 0142 and 0145.
-- Read-only preflight before the first CREATE: both parents must keep their
-- signed INT single-column primary key `id`, and every existing target must
-- match byte for byte, or the file refuses through a read-only JSON error
-- before any DDL. An exact table already present (a replay, or an install
-- interrupted after one table) keeps its rows; only a missing table is
-- created. It never ALTERs. Safe to apply twice. Rollback retains both tables.

SET @sja_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'seekerJobAlerts', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('userId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('query', 'varchar(120)', 'NO', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('location', 'varchar(120)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('workMode', 'enum(''remote'',''hybrid'',''onsite'')', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('companySlug', 'varchar(64)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('paused', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('lastMatchedJobId', 'int', 'NO', '0', '', NULL),
    JSON_ARRAY('lastDigestAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('seekerJobAlerts_person_paused_idx', 1, JSON_ARRAY('canonicalPersonId', 'paused')),
    JSON_ARRAY('seekerJobAlerts_user_idx', 1, JSON_ARRAY('userId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('seekerJobAlerts_person_fk', 1, 'canonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('seekerJobAlerts_user_fk', 1, 'userId', 'users', 'id', 'RESTRICT', 'CASCADE')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('seekerJobAlerts_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('seekerJobAlerts_user_fk', 'FOREIGN KEY')
  )),
  JSON_OBJECT('name', 'seekerAlertDigestReceipts', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('utcDay', 'char(10)', 'NO', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('itemCount', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('status', 'enum(''leased'',''sent'',''failed'')', 'NO', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('leaseOwner', 'char(36)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('leaseExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('seekerAlertDigestReceipts_person_day_uq', 0, JSON_ARRAY('canonicalPersonId', 'utcDay'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('seekerAlertDigestReceipts_person_day_uq', 'UNIQUE')
  ))
);

-- Reinitialize on every invocation, including reruns on the same connection.
SET @sja_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);

-- Parent keys are the existing signed INT single-column primary keys of base
-- InnoDB tables, never UNSIGNED/BIGINT keys or a lookalike unique key.
SELECT COUNT(*) INTO @sja_parent_mismatch
FROM JSON_TABLE('["canonicalPeople","users"]', '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) AS e
LEFT JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
LEFT JOIN information_schema.COLUMNS AS c ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY 'id'
WHERE t.TABLE_NAME IS NULL OR t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR c.COLUMN_NAME IS NULL OR BINARY c.COLUMN_TYPE <> BINARY 'int' OR c.IS_NULLABLE <> 'NO' OR COALESCE(c.GENERATION_EXPRESSION, '') <> ''
  OR NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS s
    WHERE s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND s.INDEX_NAME = 'PRIMARY'
      AND s.SEQ_IN_INDEX = 1 AND BINARY s.COLUMN_NAME = BINARY 'id' AND s.NON_UNIQUE = 0
      AND s.INDEX_TYPE = 'BTREE' AND s.SUB_PART IS NULL AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL
      AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS x WHERE x.TABLE_SCHEMA = s.TABLE_SCHEMA AND x.TABLE_NAME = s.TABLE_NAME AND x.INDEX_NAME = s.INDEX_NAME AND x.SEQ_IN_INDEX > 1));

SELECT COUNT(*) INTO @sja_table_mismatch
FROM JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_bin')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

-- Bidirectional comparisons reject missing AND unexpected members. Expected rows
-- are limited to tables already present, so an exact partial install resumes.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@sja_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position
      OR BINARY c.COLUMN_TYPE <> BINARY e.column_type OR c.IS_NULLABLE <> e.nullable
      OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
      OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
      OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY SUBSTRING_INDEX(e.collation_name, '_', 1))
      OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
      OR NOT (BINARY c.GENERATION_EXPRESSION <=> BINARY ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE e.column_name IS NULL)
INTO @sja_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@sja_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @sja_index_mismatch;

-- Each foreign key carries its own ON UPDATE and ON DELETE rule. A receipts
-- table yields no expected key, so any key found on it is unexpected.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@sja_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', ordinal_position INT PATH '$[1]', column_name VARCHAR(64) PATH '$[2]',
      referenced_table VARCHAR(64) PATH '$[3]', referenced_column VARCHAR(64) PATH '$[4]',
      update_rule VARCHAR(64) PATH '$[5]', delete_rule VARCHAR(64) PATH '$[6]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA, r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
    AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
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
      OR BINARY k.UPDATE_RULE <> BINARY e.update_rule OR BINARY k.DELETE_RULE <> BINARY e.delete_rule
      OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @sja_fk_mismatch;

-- Every PRIMARY KEY, UNIQUE, FOREIGN KEY and CHECK constraint is listed here,
-- so any CHECK (none is in the contract) counts as unexpected.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@sja_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @sja_constraint_mismatch;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @sja_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @sja_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@sja_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every parent or existing-target incompatibility before either CREATE.
SET @sja_ddl = IF(COALESCE(@sja_environment_mismatch + @sja_parent_mismatch + @sja_table_mismatch
  + @sja_column_mismatch + @sja_index_mismatch + @sja_fk_mismatch + @sja_constraint_mismatch
  + @sja_trigger_mismatch + @sja_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''seekerJobAlerts or seekerAlertDigestReceipts schema incompatible with ALERTS-migration 0147'', ''$'')');
PREPARE sja_stmt FROM @sja_ddl;
EXECUTE sja_stmt;
DEALLOCATE PREPARE sja_stmt;

CREATE TABLE IF NOT EXISTS seekerJobAlerts (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  userId INT NOT NULL,
  `query` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  location VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  workMode ENUM('remote','hybrid','onsite') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  companySlug VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  lastMatchedJobId INT NOT NULL DEFAULT 0,
  lastDigestAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY seekerJobAlerts_person_paused_idx (canonicalPersonId, paused),
  KEY seekerJobAlerts_user_idx (userId),
  CONSTRAINT seekerJobAlerts_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT seekerJobAlerts_user_fk FOREIGN KEY (userId)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS seekerAlertDigestReceipts (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  utcDay CHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  itemCount INT NOT NULL,
  status ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  leaseOwner CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY seekerAlertDigestReceipts_person_day_uq (canonicalPersonId, utcDay)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
