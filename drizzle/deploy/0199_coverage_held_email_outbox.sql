-- 0199: ASK-held-email (D-060, D-047). One additive, empty outbox table for the pending-action email that tells a
-- seeker their waiting referral request is held for credit because an available verified employee can see it now
-- and the seeker has no credit to send it. Until this existed the hold wrote only an in-app notice and a web push,
-- so a seeker who was not in the app never learned to add credit (D-060 names adding a credit to release a held
-- ask as a pending action). No backfill, seed, route, model or switch change: the Drizzle model ships with this
-- migration and the sender lands under ASK-held-email. Rollback retains this table and its rows; repair forward.
--
-- coverageHeldEmailOutbox: exactly one durable email obligation per referral request (unique requestId),
-- recipient-bound (recipientUserId -> users.id), leased for one sender at a time, with bounded retry state. Never
-- a digest and never a second nudge for the same request, which the unique key is what enforces. No message text,
-- email address, link or request content is stored here.
--
-- All timestamps are application-supplied UTC DATETIME(3) values, never database NOW(). The full definition of
-- every existing target is checked before any CREATE; a drifted install fails through a read-only JSON error
-- without repairing or rewriting anything. Compatible partial installs resume by creating only the missing table.
-- Safe to apply twice.

SET @cheo_environment_bad = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);

SELECT COUNT(*) INTO @cheo_parent_bad
FROM JSON_TABLE('["users","referralRequests"]', '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) AS e
LEFT JOIN information_schema.TABLES AS t
  ON t.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
LEFT JOIN information_schema.COLUMNS AS c
  ON c.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
  AND BINARY c.COLUMN_NAME = BINARY 'id'
WHERE t.TABLE_NAME IS NULL OR t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR c.COLUMN_NAME IS NULL OR BINARY c.COLUMN_TYPE <> BINARY 'int' OR c.IS_NULLABLE <> 'NO' OR COALESCE(c.GENERATION_EXPRESSION, '') <> ''
  OR NOT EXISTS (
    SELECT 1 FROM information_schema.STATISTICS AS s
    WHERE s.TABLE_SCHEMA = DATABASE()
      AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
      AND s.INDEX_NAME = 'PRIMARY' AND s.SEQ_IN_INDEX = 1 AND BINARY s.COLUMN_NAME = BINARY 'id'
      AND s.NON_UNIQUE = 0 AND s.INDEX_TYPE = 'BTREE' AND s.SUB_PART IS NULL AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM information_schema.STATISTICS AS x
        WHERE x.TABLE_SCHEMA = s.TABLE_SCHEMA AND x.TABLE_NAME = s.TABLE_NAME AND x.INDEX_NAME = s.INDEX_NAME AND x.SEQ_IN_INDEX > 1
      )
  );

SET @cheo_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'coverageHeldEmailOutbox',
    'columns', JSON_ARRAY(
      JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
      JSON_ARRAY('requestId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('recipientUserId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('status', 'enum(''pending'',''leased'',''sent'',''failed'',''unknown'',''skipped'')', 'NO', 'pending', '', 'utf8mb4_bin'),
      JSON_ARRAY('attemptCount', 'int unsigned', 'NO', '0', '', NULL),
      JSON_ARRAY('leaseOwner', 'varchar(64)', 'YES', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('leaseExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('nextAttemptAt', 'datetime(3)', 'NO', NULL, '', NULL),
      JSON_ARRAY('sentAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('providerMessageId', 'varchar(255)', 'YES', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('failureCode', 'varchar(80)', 'YES', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
      JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
    ),
    'indexes', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
      JSON_ARRAY('coverage_held_email_outbox_request_uq', 0, JSON_ARRAY('requestId')),
      JSON_ARRAY('coverage_held_email_outbox_recipient_idx', 1, JSON_ARRAY('recipientUserId', 'createdAt')),
      JSON_ARRAY('coverage_held_email_outbox_claim_idx', 1, JSON_ARRAY('status', 'nextAttemptAt', 'leaseExpiresAt'))
    ),
    'fks', JSON_ARRAY(
      JSON_ARRAY('coverage_held_email_outbox_request_fk', 1, 'requestId', 'referralRequests', 'id', 'RESTRICT', 'CASCADE'),
      JSON_ARRAY('coverage_held_email_outbox_recipient_fk', 1, 'recipientUserId', 'users', 'id', 'RESTRICT', 'RESTRICT')
    ),
    'constraints', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
      JSON_ARRAY('coverage_held_email_outbox_request_uq', 'UNIQUE'),
      JSON_ARRAY('coverage_held_email_outbox_request_fk', 'FOREIGN KEY'),
      JSON_ARRAY('coverage_held_email_outbox_recipient_fk', 'FOREIGN KEY'),
      JSON_ARRAY('coverage_held_email_outbox_request_ck', 'CHECK'),
      JSON_ARRAY('coverage_held_email_outbox_recipient_ck', 'CHECK'),
      JSON_ARRAY('coverage_held_email_outbox_lease_ck', 'CHECK'),
      JSON_ARRAY('coverage_held_email_outbox_sent_ck', 'CHECK')
    )
  )
);

SELECT COUNT(*) INTO @cheo_table_bad
FROM JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t
  ON t.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_bin') OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]', collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position OR BINARY c.COLUMN_TYPE <> BINARY e.column_type
      OR c.IS_NULLABLE <> e.nullable OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
      OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name) OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
      OR NOT (BINARY c.GENERATION_EXPRESSION <=> BINARY ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE e.column_name IS NULL)
INTO @cheo_column_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]', NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name) OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE'
      OR NOT (s.COLLATION <=> 'A') OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @cheo_index_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', ordinal_position INT PATH '$[1]', column_name VARCHAR(64) PATH '$[2]',
      referenced_table VARCHAR(64) PATH '$[3]', referenced_column VARCHAR(64) PATH '$[4]', update_rule VARCHAR(64) PATH '$[5]', delete_rule VARCHAR(64) PATH '$[6]'
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA, r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name
      OR NOT (IF(@@lower_case_table_names = 0, BINARY k.REFERENCED_TABLE_NAME = BINARY e.referenced_table, BINARY LOWER(k.REFERENCED_TABLE_NAME) = BINARY LOWER(e.referenced_table)))
      OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY e.referenced_column OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE() OR k.UNIQUE_CONSTRAINT_NAME <> 'PRIMARY' OR k.POSITION_IN_UNIQUE_CONSTRAINT <> e.ordinal_position
      OR BINARY k.UPDATE_RULE <> BINARY e.update_rule OR BINARY k.DELETE_RULE <> BINARY e.delete_rule OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @cheo_fk_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]')
  )) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @cheo_constraint_bad;

SELECT COUNT(*) INTO @cheo_trigger_bad FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name, BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @cheo_partition_bad FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@cheo_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

SET @cheo_ddl = IF(COALESCE(@cheo_environment_bad + @cheo_parent_bad + @cheo_table_bad + @cheo_column_bad + @cheo_index_bad
  + @cheo_fk_bad + @cheo_constraint_bad + @cheo_trigger_bad + @cheo_partition_bad, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''coverageHeldEmailOutbox schema incompatible with ASK-held-email 0199'', ''$'')');
PREPARE cheo_stmt FROM @cheo_ddl;
EXECUTE cheo_stmt;
DEALLOCATE PREPARE cheo_stmt;

CREATE TABLE IF NOT EXISTS `coverageHeldEmailOutbox` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `recipientUserId` INT NOT NULL,
  `status` ENUM('pending','leased','sent','failed','unknown','skipped') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending',
  `attemptCount` INT UNSIGNED NOT NULL DEFAULT 0,
  `leaseOwner` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `leaseExpiresAt` DATETIME(3) NULL,
  `nextAttemptAt` DATETIME(3) NOT NULL,
  `sentAt` DATETIME(3) NULL,
  `providerMessageId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `failureCode` VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `coverage_held_email_outbox_request_uq` (`requestId`),
  KEY `coverage_held_email_outbox_recipient_idx` (`recipientUserId`, `createdAt`),
  KEY `coverage_held_email_outbox_claim_idx` (`status`, `nextAttemptAt`, `leaseExpiresAt`),
  CONSTRAINT `coverage_held_email_outbox_request_fk` FOREIGN KEY (`requestId`)
    REFERENCES `referralRequests` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `coverage_held_email_outbox_recipient_fk` FOREIGN KEY (`recipientUserId`)
    REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `coverage_held_email_outbox_request_ck` CHECK (`requestId` > 0),
  CONSTRAINT `coverage_held_email_outbox_recipient_ck` CHECK (`recipientUserId` > 0),
  CONSTRAINT `coverage_held_email_outbox_lease_ck` CHECK (
    (`status` = 'leased' AND `leaseOwner` IS NOT NULL AND `leaseExpiresAt` IS NOT NULL)
    OR (`status` <> 'leased' AND `leaseOwner` IS NULL AND `leaseExpiresAt` IS NULL)
  ),
  CONSTRAINT `coverage_held_email_outbox_sent_ck` CHECK (
    (`status` = 'sent' AND `sentAt` IS NOT NULL) OR (`status` <> 'sent' AND `sentAt` IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
