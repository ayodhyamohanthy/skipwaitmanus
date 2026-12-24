-- 0145: OUTCOME-migration (D-426 v1.1). One additive, empty table for private
-- participant outcome reports, exactly the locked blueprint in
-- docs/plans/OUTCOME-tracking.md §5: 13 columns, 6 indexes (with the primary
-- key), 4 cascading foreign keys and 4 enforced CHECKs. No seed, backfill,
-- lifecycle, money, grant or outbox change; REFERRAL_OUTCOMES_ENABLED stays
-- false and no runtime reads the table yet.
-- An existing table must match byte for byte or the file refuses through a
-- read-only JSON error before any DDL; it never ALTERs. Safe to apply twice.
-- The two string literals in outcome_counts_ck carry an explicit _utf8mb4
-- introducer so MySQL stores the same CHECK text whatever the client charset;
-- the comparison means exactly what the blueprint says.

SET @ro_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'referralOutcomeReports', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('requestId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('acceptEventId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('reporterPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('actorUserId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('reporterRole', 'enum(''seeker'',''referrer'')', 'NO', NULL, '', 'utf8mb4_unicode_ci'),
    JSON_ARRAY('operationId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('bodyHash', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('revision', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('value', 'enum(''referred'',''interview'',''offer'',''hired'',''no_news'')', 'YES', NULL, '', 'utf8mb4_unicode_ci'),
    JSON_ARRAY('shareWithPartner', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('includeInCompanyCounts', 'tinyint(1)', 'NO', '0', '', NULL),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('outcome_operation_uq', 0, JSON_ARRAY('reporterPersonId', 'operationId')),
    JSON_ARRAY('outcome_revision_uq', 0, JSON_ARRAY('requestId', 'acceptEventId', 'reporterPersonId', 'revision')),
    JSON_ARRAY('outcome_latest_idx', 1, JSON_ARRAY('requestId', 'acceptEventId', 'reporterPersonId', 'id')),
    JSON_ARRAY('outcome_accept_idx', 1, JSON_ARRAY('acceptEventId')),
    JSON_ARRAY('outcome_actor_idx', 1, JSON_ARRAY('actorUserId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('outcome_request_fk', 1, 'requestId', 'referralRequests', 'id'),
    JSON_ARRAY('outcome_accept_fk', 1, 'acceptEventId', 'referralTransitionEvents', 'id'),
    JSON_ARRAY('outcome_person_fk', 1, 'reporterPersonId', 'canonicalPeople', 'id'),
    JSON_ARRAY('outcome_actor_fk', 1, 'actorUserId', 'users', 'id')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('outcome_operation_uq', 'UNIQUE'),
    JSON_ARRAY('outcome_revision_uq', 'UNIQUE'),
    JSON_ARRAY('outcome_request_fk', 'FOREIGN KEY'),
    JSON_ARRAY('outcome_accept_fk', 'FOREIGN KEY'),
    JSON_ARRAY('outcome_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('outcome_actor_fk', 'FOREIGN KEY'),
    JSON_ARRAY('outcome_revision_ck', 'CHECK'),
    JSON_ARRAY('outcome_flags_ck', 'CHECK'),
    JSON_ARRAY('outcome_removal_ck', 'CHECK'),
    JSON_ARRAY('outcome_counts_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('outcome_revision_ck', '(`revision` > 0)'),
    JSON_ARRAY('outcome_flags_ck', '((`shareWithPartner` in (0,1)) and (`includeInCompanyCounts` in (0,1)))'),
    JSON_ARRAY('outcome_removal_ck', '((`value` is not null) or ((`shareWithPartner` = 0) and (`includeInCompanyCounts` = 0)))'),
    JSON_ARRAY('outcome_counts_ck', '((`includeInCompanyCounts` = 0) or ((`reporterRole` = _utf8mb4\\''seeker\\'') and (`value` is not null) and (`value` <> _utf8mb4\\''no_news\\'')))')
  ))
);

-- Reinitialize on every invocation, including reruns on the same connection.
SET @ro_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);
SELECT COUNT(*) INTO @ro_table_mismatch
FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_unicode_ci')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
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
INTO @ro_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @ro_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (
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
  JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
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
      OR k.UPDATE_RULE <> 'NO ACTION' OR k.DELETE_RULE <> 'CASCADE' OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @ro_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @ro_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text byte for byte. Literals, identifier
-- case, operators and grouping remain meaningful; never regex-normalize SQL.
-- A server-version representation difference refuses for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ro_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @ro_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CHECK_CLAUSE <> BINARY e.expression_text;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @ro_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @ro_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@ro_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every existing-target incompatibility before the CREATE.
SET @ro_ddl = IF(COALESCE(@ro_environment_mismatch + @ro_table_mismatch + @ro_column_mismatch
  + @ro_index_mismatch + @ro_fk_mismatch + @ro_constraint_mismatch + @ro_check_definition_mismatch
  + @ro_trigger_mismatch + @ro_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''referralOutcomeReports schema incompatible with OUTCOME-migration 0145'', ''$'')');
PREPARE ro_stmt FROM @ro_ddl;
EXECUTE ro_stmt;
DEALLOCATE PREPARE ro_stmt;

CREATE TABLE IF NOT EXISTS referralOutcomeReports (
  id INT NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  acceptEventId INT NOT NULL,
  reporterPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  reporterRole ENUM('seeker','referrer') NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT NOT NULL,
  value ENUM('referred','interview','offer','hired','no_news') NULL,
  shareWithPartner TINYINT(1) NOT NULL DEFAULT 0,
  includeInCompanyCounts TINYINT(1) NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY outcome_operation_uq (reporterPersonId, operationId),
  UNIQUE KEY outcome_revision_uq (requestId, acceptEventId, reporterPersonId, revision),
  KEY outcome_latest_idx (requestId, acceptEventId, reporterPersonId, id),
  KEY outcome_accept_idx (acceptEventId),
  KEY outcome_actor_idx (actorUserId),
  CONSTRAINT outcome_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE,
  CONSTRAINT outcome_accept_fk FOREIGN KEY (acceptEventId)
    REFERENCES referralTransitionEvents (id) ON DELETE CASCADE,
  CONSTRAINT outcome_person_fk FOREIGN KEY (reporterPersonId)
    REFERENCES canonicalPeople (id) ON DELETE CASCADE,
  CONSTRAINT outcome_actor_fk FOREIGN KEY (actorUserId)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT outcome_revision_ck CHECK (revision > 0) ENFORCED,
  CONSTRAINT outcome_flags_ck CHECK (
    shareWithPartner IN (0,1) AND includeInCompanyCounts IN (0,1)
  ) ENFORCED,
  CONSTRAINT outcome_removal_ck CHECK (
    value IS NOT NULL OR (shareWithPartner = 0 AND includeInCompanyCounts = 0)
  ) ENFORCED,
  CONSTRAINT outcome_counts_ck CHECK (
    includeInCompanyCounts = 0 OR
    (reporterRole = _utf8mb4'seeker' AND value IS NOT NULL AND value <> _utf8mb4'no_news')
  ) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
