-- 0172: ALERTS-channels-migration (D-571, D-031, D-428). Additive storage for alert
-- destinations and deliveries only; no route, model, runtime reader, seed, backfill or
-- switch change. ALERTS_CHANNELS_ENABLED and WHATSAPP_ALERTS_ENABLED stay false until
-- their own release rows. Rollback retains both tables; repair forward.
--
-- Blueprint: docs/plans/ALERTS-channels.md §3.6. InnoDB, utf8mb4 / utf8mb4_bin tables,
-- ascii_bin on hex/UUID keys, caller-supplied DATETIME(3) timestamps (never database
-- NOW()), no CHECK constraints, and ENUM values always explicitly bound by the caller.
-- 0171 was reserved by VERIFIED-history when claimed; 0172 is the next free number.

SET @ac_environment_bad = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);

SELECT COUNT(*) INTO @ac_parent_bad
FROM JSON_TABLE('["canonicalPeople","users"]', '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) AS e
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

SET @ac_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'alertChannelDestinations',
    'columns', JSON_ARRAY(
      JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
      JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('userId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('channel', 'enum(''slack'',''teams'',''whatsapp'')', 'NO', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('destinationCiphertext', 'text', 'NO', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('destinationLookup', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
      JSON_ARRAY('destinationHint', 'varchar(120)', 'NO', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('isActive', 'tinyint(1)', 'NO', '1', '', NULL),
      JSON_ARRAY('verifiedAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('verificationCodeHash', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
      JSON_ARRAY('verificationExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('verificationAttempts', 'int', 'NO', '0', '', NULL),
      JSON_ARRAY('verificationSentAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
      JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
    ),
    'indexes', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
      JSON_ARRAY('alertChannelDestinations_person_uq', 0, JSON_ARRAY('canonicalPersonId')),
      JSON_ARRAY('alertChannelDestinations_channel_lookup_uq', 0, JSON_ARRAY('channel', 'destinationLookup')),
      JSON_ARRAY('alertChannelDestinations_user_idx', 1, JSON_ARRAY('userId'))
    ),
    'fks', JSON_ARRAY(
      JSON_ARRAY('alertChannelDestinations_person_fk', 1, 'canonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT'),
      JSON_ARRAY('alertChannelDestinations_user_fk', 1, 'userId', 'users', 'id', 'RESTRICT', 'CASCADE')
    ),
    'constraints', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
      JSON_ARRAY('alertChannelDestinations_person_uq', 'UNIQUE'),
      JSON_ARRAY('alertChannelDestinations_channel_lookup_uq', 'UNIQUE'),
      JSON_ARRAY('alertChannelDestinations_person_fk', 'FOREIGN KEY'),
      JSON_ARRAY('alertChannelDestinations_user_fk', 'FOREIGN KEY')
    )
  ),
  JSON_OBJECT('name', 'alertChannelDeliveries',
    'columns', JSON_ARRAY(
      JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
      JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('destinationId', 'int', 'NO', NULL, '', NULL),
      JSON_ARRAY('channel', 'enum(''slack'',''teams'',''whatsapp'')', 'NO', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('utcDay', 'char(10)', 'NO', NULL, '', 'ascii_bin'),
      JSON_ARRAY('status', 'enum(''leased'',''sent'',''failed'',''unknown'')', 'NO', NULL, '', 'utf8mb4_bin'),
      JSON_ARRAY('leaseOwner', 'char(36)', 'YES', NULL, '', 'ascii_bin'),
      JSON_ARRAY('leaseExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('attemptCount', 'int', 'NO', '0', '', NULL),
      JSON_ARRAY('sentAt', 'datetime(3)', 'YES', NULL, '', NULL),
      JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
      JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
    ),
    'indexes', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
      JSON_ARRAY('alertChannelDeliveries_person_day_uq', 0, JSON_ARRAY('canonicalPersonId', 'utcDay')),
      JSON_ARRAY('alertChannelDeliveries_destination_idx', 1, JSON_ARRAY('destinationId')),
      JSON_ARRAY('alertChannelDeliveries_channel_sent_idx', 1, JSON_ARRAY('channel', 'sentAt'))
    ),
    'fks', JSON_ARRAY(
      JSON_ARRAY('alertChannelDeliveries_destination_fk', 1, 'destinationId', 'alertChannelDestinations', 'id', 'RESTRICT', 'CASCADE')
    ),
    'constraints', JSON_ARRAY(
      JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
      JSON_ARRAY('alertChannelDeliveries_person_day_uq', 'UNIQUE'),
      JSON_ARRAY('alertChannelDeliveries_destination_fk', 'FOREIGN KEY')
    )
  )
);

SELECT COUNT(*) INTO @ac_table_bad
FROM JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t
  ON t.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_bin') OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ac_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]', collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE()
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
INTO @ac_column_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ac_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]', NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name) OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE'
      OR NOT (s.COLLATION <=> 'A') OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @ac_index_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ac_schema, '$[*]' COLUMNS (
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
  JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE()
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
INTO @ac_fk_bad;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@ac_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]')
  )) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @ac_constraint_bad;

SELECT COUNT(*) INTO @ac_trigger_bad FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name, BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @ac_partition_bad FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@ac_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE()
  AND IF(@@lower_case_table_names = 0, BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

SET @ac_ddl = IF(COALESCE(@ac_environment_bad + @ac_parent_bad + @ac_table_bad + @ac_column_bad + @ac_index_bad
  + @ac_fk_bad + @ac_constraint_bad + @ac_trigger_bad + @ac_partition_bad, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''alertChannelDestinations or alertChannelDeliveries schema incompatible with ALERTS-channels-migration 0172'', ''$'')');
PREPARE ac_stmt FROM @ac_ddl;
EXECUTE ac_stmt;
DEALLOCATE PREPARE ac_stmt;

CREATE TABLE IF NOT EXISTS `alertChannelDestinations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `canonicalPersonId` INT NOT NULL,
  `userId` INT NOT NULL,
  `channel` ENUM('slack','teams','whatsapp') NOT NULL,
  `destinationCiphertext` TEXT NOT NULL,
  `destinationLookup` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `destinationHint` VARCHAR(120) NOT NULL,
  `isActive` BOOLEAN NOT NULL DEFAULT TRUE,
  `verifiedAt` DATETIME(3) NULL,
  `verificationCodeHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `verificationExpiresAt` DATETIME(3) NULL,
  `verificationAttempts` INT NOT NULL DEFAULT 0,
  `verificationSentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `alertChannelDestinations_person_uq` (`canonicalPersonId`),
  UNIQUE KEY `alertChannelDestinations_channel_lookup_uq` (`channel`, `destinationLookup`),
  KEY `alertChannelDestinations_user_idx` (`userId`),
  CONSTRAINT `alertChannelDestinations_person_fk` FOREIGN KEY (`canonicalPersonId`) REFERENCES `canonicalPeople` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `alertChannelDestinations_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `alertChannelDeliveries` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `canonicalPersonId` INT NOT NULL,
  `destinationId` INT NOT NULL,
  `channel` ENUM('slack','teams','whatsapp') NOT NULL,
  `utcDay` CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `status` ENUM('leased','sent','failed','unknown') NOT NULL,
  `leaseOwner` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `leaseExpiresAt` DATETIME(3) NULL,
  `attemptCount` INT NOT NULL DEFAULT 0,
  `sentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `alertChannelDeliveries_person_day_uq` (`canonicalPersonId`, `utcDay`),
  KEY `alertChannelDeliveries_destination_idx` (`destinationId`),
  KEY `alertChannelDeliveries_channel_sent_idx` (`channel`, `sentAt`),
  CONSTRAINT `alertChannelDeliveries_destination_fk` FOREIGN KEY (`destinationId`) REFERENCES `alertChannelDestinations` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
