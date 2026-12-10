-- 0131: OPEN-migration (D-425). Exact additive six-table contract; no activation,
-- seed, backfill, timestamp default or existing-table/data mutation.
-- DDL is not transactional. Validate EVERY existing target before the first
-- CREATE, including populated partial installs. Replay runs these guards too.
-- Rollback retains these tables, historical consent and durable receipts.
-- Only session variables, information_schema reads and normal CREATE privileges
-- are needed; there are no helper tables, routines or persistent guard state.

SET @open_collation = (SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE());
SET @open_charset = (SELECT DEFAULT_CHARACTER_SET_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE());
SET @open_environment_mismatch = IF(DATABASE() IS NULL OR @open_collation IS NULL OR LOWER(@@default_storage_engine) <> 'innodb', 1, 0);
SET @open_generated = 'CASE WHEN state = ''open'' THEN 1 ELSE NULL END';

-- Columns: name, exact COLUMN_TYPE (including enum order), nullability, default,
-- EXTRA, collation, generated expression. Non-ASCII text inherits the database
-- default exactly as the blueprint does. Indexes include InnoDB's FK indexes.
SET @open_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'openReferralConsents', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL, ''),
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('actorUserId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('idempotencyKey', 'char(36)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('bodyHash', 'char(64)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('policyVersion', 'varchar(32)', 'NO', NULL, '', @open_collation, ''),
    JSON_ARRAY('consent', 'tinyint(1)', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('source', 'enum(''after_request'',''settings'')', 'NO', NULL, '', @open_collation, ''),
    JSON_ARRAY('jobFunction', 'varchar(60)', 'YES', NULL, '', @open_collation, ''),
    JSON_ARRAY('levelBand', 'enum(''early'',''mid'',''senior'',''executive'')', 'YES', NULL, '', @open_collation, ''),
    JSON_ARRAY('preferenceKind', 'enum(''remote'',''region'')', 'YES', NULL, '', @open_collation, ''),
    JSON_ARRAY('countryCode', 'char(2)', 'YES', NULL, '', @open_collation, ''),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('open_consent_person_id', 1, JSON_ARRAY('canonicalPersonId', 'id')),
    JSON_ARRAY('open_consent_replay', 0, JSON_ARRAY('canonicalPersonId', 'idempotencyKey')),
    JSON_ARRAY('open_consent_actor_fk', 1, JSON_ARRAY('actorUserId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_consent_person_fk', 'canonicalPersonId', 'canonicalPeople'),
    JSON_ARRAY('open_consent_actor_fk', 'actorUserId', 'users')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('open_consent_fields_ck', '(consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL) OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND ((preferenceKind = ''remote'' AND countryCode IS NULL) OR (preferenceKind = ''region'' AND countryCode IS NOT NULL)))')
  )),
  JSON_OBJECT('name', 'openReferralTargets', 'columns', JSON_ARRAY(
    JSON_ARRAY('consentId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('companyId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('catalogJobId', 'int', 'NO', NULL, '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('consentId', 'companyId', 'catalogJobId')),
    JSON_ARRAY('open_target_company', 1, JSON_ARRAY('companyId', 'consentId')),
    JSON_ARRAY('open_target_job_fk', 1, JSON_ARRAY('catalogJobId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_target_consent_fk', 'consentId', 'openReferralConsents'),
    JSON_ARRAY('open_target_company_fk', 'companyId', 'companies'),
    JSON_ARRAY('open_target_job_fk', 'catalogJobId', 'catalogJobs')
  ), 'checks', JSON_ARRAY()),
  JSON_OBJECT('name', 'openReferralWeekCounters', 'columns', JSON_ARRAY(
    JSON_ARRAY('referrerPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('weekStart', 'date', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('used', 'int', 'NO', '0', '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('referrerPersonId', 'weekStart'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_week_person_fk', 'referrerPersonId', 'canonicalPeople')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('open_week_used_ck', 'used >= 0 AND used <= 5')
  )),
  JSON_OBJECT('name', 'openReferralCardGrants', 'columns', JSON_ARRAY(
    JSON_ARRAY('tokenHash', 'char(64)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('referrerPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('seekerPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('consentId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('companyId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('expiresAt', 'datetime(3)', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('tokenHash')),
    JSON_ARRAY('open_card_expiry', 1, JSON_ARRAY('expiresAt')),
    JSON_ARRAY('open_card_referrer_fk', 1, JSON_ARRAY('referrerPersonId')),
    JSON_ARRAY('open_card_seeker_fk', 1, JSON_ARRAY('seekerPersonId')),
    JSON_ARRAY('open_card_consent_fk', 1, JSON_ARRAY('consentId')),
    JSON_ARRAY('open_card_company_fk', 1, JSON_ARRAY('companyId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_card_referrer_fk', 'referrerPersonId', 'canonicalPeople'),
    JSON_ARRAY('open_card_seeker_fk', 'seekerPersonId', 'canonicalPeople'),
    JSON_ARRAY('open_card_consent_fk', 'consentId', 'openReferralConsents'),
    JSON_ARRAY('open_card_company_fk', 'companyId', 'companies')
  ), 'checks', JSON_ARRAY()),
  JSON_OBJECT('name', 'openReferralInterests', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL, ''),
    JSON_ARRAY('publicRef', 'char(36)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('referrerPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('seekerPersonId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('consentId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('companyId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('catalogJobId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('cardTokenHash', 'char(64)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('idempotencyKey', 'char(36)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('state', 'enum(''open'',''accepted'',''closed'')', 'NO', 'open', '', @open_collation, ''),
    JSON_ARRAY('openSlot', 'tinyint', 'YES', NULL, 'STORED GENERATED', NULL, @open_generated),
    JSON_ARRAY('referralRequestId', 'int', 'YES', NULL, '', NULL, ''),
    JSON_ARRAY('closedReason', 'enum(''declined'',''expired'',''revoked'',''role_closed'',''access_lost'')', 'YES', NULL, '', @open_collation, ''),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('expiresAt', 'datetime(3)', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('decidedAt', 'datetime(3)', 'YES', NULL, '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('open_interest_public_ref', 0, JSON_ARRAY('publicRef')),
    JSON_ARRAY('open_interest_replay', 0, JSON_ARRAY('referrerPersonId', 'idempotencyKey')),
    JSON_ARRAY('open_interest_pair', 0, JSON_ARRAY('referrerPersonId', 'seekerPersonId', 'openSlot')),
    JSON_ARRAY('open_interest_request', 0, JSON_ARRAY('referralRequestId')),
    JSON_ARRAY('open_interest_seeker', 1, JSON_ARRAY('seekerPersonId', 'state', 'id')),
    JSON_ARRAY('open_interest_expiry', 1, JSON_ARRAY('state', 'expiresAt', 'id')),
    JSON_ARRAY('open_interest_consent_fk', 1, JSON_ARRAY('consentId')),
    JSON_ARRAY('open_interest_company_fk', 1, JSON_ARRAY('companyId')),
    JSON_ARRAY('open_interest_job_fk', 1, JSON_ARRAY('catalogJobId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_interest_referrer_fk', 'referrerPersonId', 'canonicalPeople'),
    JSON_ARRAY('open_interest_seeker_fk', 'seekerPersonId', 'canonicalPeople'),
    JSON_ARRAY('open_interest_consent_fk', 'consentId', 'openReferralConsents'),
    JSON_ARRAY('open_interest_company_fk', 'companyId', 'companies'),
    JSON_ARRAY('open_interest_job_fk', 'catalogJobId', 'catalogJobs'),
    JSON_ARRAY('open_interest_request_fk', 'referralRequestId', 'referralRequests')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('open_interest_self_ck', 'referrerPersonId <> seekerPersonId'),
    JSON_ARRAY('open_interest_window_ck', 'expiresAt = DATE_ADD(createdAt, INTERVAL 14 DAY)'),
    JSON_ARRAY('open_interest_state_ck', '(state = ''open'' AND referralRequestId IS NULL AND decidedAt IS NULL AND closedReason IS NULL) OR (state = ''accepted'' AND referralRequestId IS NOT NULL AND decidedAt IS NOT NULL AND closedReason IS NULL) OR (state = ''closed'' AND referralRequestId IS NULL AND decidedAt IS NOT NULL AND closedReason IS NOT NULL)')
  )),
  JSON_OBJECT('name', 'openReferralOutbox', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL, ''),
    JSON_ARRAY('eventKey', 'varchar(190)', 'NO', NULL, '', 'ascii_bin', ''),
    JSON_ARRAY('eventName', 'enum(''consent_granted'',''consent_revoked'',''cards_viewed'',''interest_created'',''interest_accepted'',''interest_closed'',''request_created'')', 'NO', NULL, '', @open_collation, ''),
    JSON_ARRAY('consentId', 'int', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('interestId', 'int', 'YES', NULL, '', NULL, ''),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL, ''),
    JSON_ARRAY('deliveredAt', 'datetime(3)', 'YES', NULL, '', NULL, '')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('open_outbox_event', 0, JSON_ARRAY('eventKey')),
    JSON_ARRAY('open_outbox_pending', 1, JSON_ARRAY('deliveredAt', 'id')),
    JSON_ARRAY('open_outbox_consent_fk', 1, JSON_ARRAY('consentId')),
    JSON_ARRAY('open_outbox_interest_fk', 1, JSON_ARRAY('interestId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('open_outbox_consent_fk', 'consentId', 'openReferralConsents'),
    JSON_ARRAY('open_outbox_interest_fk', 'interestId', 'openReferralInterests')
  ), 'checks', JSON_ARRAY())
);

-- Parent keys are the existing signed INT primary keys, never UNSIGNED keys
-- or a different schema's lookalike. Do not create anything if they drifted.
SELECT COUNT(*) INTO @open_parent_mismatch
FROM JSON_TABLE('["canonicalPeople","users","companies","catalogJobs","referralRequests"]', '$[*]'
  COLUMNS (table_name VARCHAR(64) PATH '$')) AS e
LEFT JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
LEFT JOIN information_schema.COLUMNS AS c ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY 'id'
WHERE t.TABLE_NAME IS NULL OR t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR c.COLUMN_NAME IS NULL OR BINARY c.COLUMN_TYPE <> BINARY 'int' OR c.IS_NULLABLE <> 'NO' OR COALESCE(c.GENERATION_EXPRESSION, '') <> ''
  OR NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS s
    WHERE s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND s.INDEX_NAME = 'PRIMARY'
      AND s.SEQ_IN_INDEX = 1 AND BINARY s.COLUMN_NAME = BINARY 'id' AND s.NON_UNIQUE = 0
      AND s.INDEX_TYPE = 'BTREE' AND s.SUB_PART IS NULL AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL
      AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS x WHERE x.TABLE_SCHEMA = s.TABLE_SCHEMA AND x.TABLE_NAME = s.TABLE_NAME AND x.INDEX_NAME = s.INDEX_NAME AND x.SEQ_IN_INDEX > 1));

SELECT COUNT(*) INTO @open_table_mismatch
FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB' OR NOT (BINARY t.TABLE_COLLATION <=> BINARY @open_collation);

-- Bidirectional comparisons reject missing AND unexpected members. Restrict
-- expected rows to tables already present, so exact partial installs resume.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]', generation_expression VARCHAR(512) PATH '$[6]'
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@open_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
    ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
  WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position OR BINARY c.COLUMN_TYPE <> BINARY e.column_type
    OR c.IS_NULLABLE <> e.nullable OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
    OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
    OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY CASE WHEN e.collation_name = 'ascii_bin' THEN 'ascii' WHEN e.collation_name IS NOT NULL THEN @open_charset ELSE NULL END)
    OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
    OR (e.generation_expression = '' AND COALESCE(c.GENERATION_EXPRESSION, '') <> '')
    OR (e.generation_expression <> '' AND COALESCE(c.GENERATION_EXPRESSION, '') = ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name WHERE e.column_name IS NULL)
INTO @open_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@open_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
    ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
  WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name) OR s.NON_UNIQUE <> e.non_unique
    OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A') OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index WHERE e.index_name IS NULL)
INTO @open_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', column_name VARCHAR(64) PATH '$[1]', referenced_table VARCHAR(64) PATH '$[2]'
    ))) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@open_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
    ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = 1
  WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name OR IF(@@lower_case_table_names = 0, BINARY k.REFERENCED_TABLE_NAME <> BINARY e.referenced_table, BINARY LOWER(k.REFERENCED_TABLE_NAME) <> BINARY LOWER(e.referenced_table))
    OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY 'id' OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
    OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE() OR k.POSITION_IN_UNIQUE_CONSTRAINT <> 1
    OR k.UPDATE_RULE NOT IN ('RESTRICT', 'NO ACTION') OR k.DELETE_RULE <> 'RESTRICT' OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = 1 WHERE e.constraint_name IS NULL)
INTO @open_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]')
  )) AS e
  JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@open_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
    ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE c.CONSTRAINT_TYPE = 'CHECK'
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name WHERE c.CONSTRAINT_NAME IS NULL OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name WHERE e.constraint_name IS NULL)
INTO @open_check_mismatch;

-- Normalize expressions lexically, NOT by deleting all parentheses/whitespace.
-- Preserve literal bytes, token boundaries, constants and operators. Ignore only
-- whitespace outside literals, identifier backticks and literal charset prefixes.
-- A small shunting-yard comparison then ignores redundant grouping but retains
-- AND/OR/comparison/addition precedence. Thus a changed logical grouping fails.
-- MySQL may print DATE_ADD as addition; admit exactly that equivalent spelling.
-- INFORMATION_SCHEMA escapes quote delimiters as backslash-quote; decode that
-- metadata layer before tokenizing, without dropping literal or grouping bytes.
-- Each recursive CTE is capped below MySQL's default 1,000 iterations. Reaching
-- either cap is a mismatch, not a truncated successful comparison.
SET @open_token_pattern = CONCAT(
  '^[[:space:]]+|^is[[:space:]]+(not[[:space:]]+)?null(?![[:alnum:]_])|^_[[:alnum:]]+(?=', CHAR(39), ')|^',
  CHAR(39), '(', CHAR(39), CHAR(39), '|[^', CHAR(39), '])*', CHAR(39), '|^',
  CHAR(96), '[^', CHAR(96), ']+', CHAR(96), '|^[[:alpha:]_][[:alnum:]_]*|^[0-9]+|^<>|^>=|^<=|^[()=+,<>!-]'
);
WITH RECURSIVE expected_expressions AS (
  SELECT e.table_name, CONCAT('column:', e.column_name) AS expression_name, e.expression_text
  FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (column_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(4096) PATH '$[6]')
  )) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.expression_text <> ''
  UNION ALL
  SELECT e.table_name, CONCAT('check:', e.constraint_name), e.expression_text
  FROM JSON_TABLE(@open_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(4096) PATH '$[1]')
  )) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), sources AS (
  SELECT table_name, expression_name, 'expected' AS side, 0 AS variant, expression_text FROM expected_expressions
  UNION ALL
  SELECT table_name, expression_name, 'expected', 1, 'expiresAt = (createdAt + INTERVAL 14 DAY)'
  FROM expected_expressions WHERE expression_name = 'check:open_interest_window_ck'
  UNION ALL
  SELECT e.table_name, e.expression_name, 'actual', 0, REPLACE(c.GENERATION_EXPRESSION, CONCAT(CHAR(92), CHAR(39)), CHAR(39))
  FROM expected_expressions AS e JOIN information_schema.COLUMNS AS c
    ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY CONCAT('column:', c.COLUMN_NAME) = BINARY e.expression_name
  UNION ALL
  SELECT e.table_name, e.expression_name, 'actual', 0, REPLACE(c.CHECK_CLAUSE, CONCAT(CHAR(92), CHAR(39)), CHAR(39))
  FROM expected_expressions AS e JOIN information_schema.TABLE_CONSTRAINTS AS t
    ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY CONCAT('check:', t.CONSTRAINT_NAME) = BINARY e.expression_name
  JOIN information_schema.CHECK_CONSTRAINTS AS c ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
), lex AS (
  SELECT table_name, expression_name, side, variant,
    CAST(expression_text AS CHAR(4096) CHARACTER SET utf8mb4) AS rest, JSON_ARRAY() AS tokens,
    CAST('' AS CHAR(512) CHARACTER SET utf8mb4) AS token_text, 0 AS phase, 0 AS step_count FROM sources
  UNION ALL
  SELECT table_name, expression_name, side, variant,
    IF(phase = 0, rest, SUBSTRING(rest, CHAR_LENGTH(token_text) + 1)),
    CASE WHEN phase = 1 AND NOT REGEXP_LIKE(token_text, '^[[:space:]]+$')
      AND NOT (LEFT(token_text, 1) = '_' AND SUBSTRING(rest, CHAR_LENGTH(token_text) + 1, 1) = CHAR(39))
      THEN JSON_ARRAY_APPEND(tokens, '$', IF(LEFT(token_text, 1) = CHAR(39), token_text, LOWER(REGEXP_REPLACE(token_text, '[[:space:]`]', '')))) ELSE tokens END,
    IF(phase = 0, COALESCE(REGEXP_SUBSTR(rest, @open_token_pattern, 1, 1, 'i'), ''), token_text), 1 - phase, step_count + 1
  FROM lex WHERE step_count < 512 AND ((phase = 0 AND rest <> '') OR (phase = 1 AND token_text <> ''))
), shunt AS (
  SELECT table_name, expression_name, side, variant, tokens, IF(phase = 0 AND rest = '', 0, -1) AS pos,
    JSON_ARRAY() AS operators, CAST('' AS CHAR(8192) CHARACTER SET utf8mb4) AS result_text,
    CAST('' AS CHAR(512) CHARACTER SET utf8mb4) AS token_text, CAST('' AS CHAR(512) CHARACTER SET utf8mb4) AS stack_top,
    CAST('' AS CHAR(16)) AS action_name, 0 AS phase, 0 AS step_count
  FROM lex WHERE (phase = 0 AND rest = '') OR (phase = 1 AND token_text = '') OR step_count = 512
  UNION ALL
  SELECT table_name, expression_name, side, variant, tokens,
    pos + IF(phase = 2 AND action_name IN ('push', 'close', 'emit'), 1, 0),
    CASE WHEN phase = 2 AND action_name = 'push' THEN JSON_ARRAY_APPEND(operators, '$', token_text)
      WHEN phase = 2 AND action_name IN ('pop', 'close') THEN JSON_REMOVE(operators, CONCAT('$[', GREATEST(JSON_LENGTH(operators) - 1, 0), ']')) ELSE operators END,
    CASE WHEN phase = 2 AND action_name = 'emit' THEN CONCAT(result_text, token_text, CHAR(31))
      WHEN phase = 2 AND action_name = 'pop' THEN CONCAT(result_text, stack_top, CHAR(31)) ELSE result_text END,
    IF(phase = 0, JSON_UNQUOTE(JSON_EXTRACT(tokens, CONCAT('$[', GREATEST(pos, 0), ']'))), token_text),
    IF(phase = 0, JSON_UNQUOTE(JSON_EXTRACT(operators, CONCAT('$[', GREATEST(JSON_LENGTH(operators) - 1, 0), ']'))), stack_top),
    CASE WHEN phase <> 1 THEN action_name
      WHEN pos < 0 THEN 'invalid'
      WHEN pos = JSON_LENGTH(tokens) THEN IF(JSON_LENGTH(operators) = 0, 'done', IF(stack_top = '(', 'invalid', 'pop'))
      WHEN token_text = '(' THEN 'push'
      WHEN token_text = ')' THEN IF(JSON_LENGTH(operators) = 0, 'invalid', IF(stack_top = '(', 'close', 'pop'))
      WHEN token_text IN ('then', 'else', 'end') AND stack_top IS NOT NULL AND stack_top <> '(' THEN 'pop'
      WHEN token_text IN ('or', 'and', '=', '<>', '>=', '<=', '>', '<', '+', 'isnull', 'isnotnull') THEN
        IF(stack_top IS NOT NULL AND stack_top <> '('
          AND CASE stack_top WHEN 'or' THEN 1 WHEN 'and' THEN 2 WHEN '+' THEN 4 ELSE 3 END
            >= CASE token_text WHEN 'or' THEN 1 WHEN 'and' THEN 2 WHEN '+' THEN 4 ELSE 3 END, 'pop', 'push')
      ELSE 'emit' END,
    MOD(phase + 1, 3), step_count + 1
  FROM shunt WHERE step_count < 768 AND NOT (phase = 2 AND action_name IN ('done', 'invalid'))
), normalized AS (
  SELECT table_name, expression_name, side, variant, IF(phase = 2 AND action_name = 'done', result_text, NULL) AS result_text
  FROM shunt WHERE (phase = 2 AND action_name IN ('done', 'invalid')) OR step_count = 768
)
SELECT COUNT(*) INTO @open_expression_mismatch FROM normalized AS a WHERE a.side = 'actual'
  AND NOT EXISTS (SELECT 1 FROM normalized AS e WHERE e.side = 'expected' AND IF(@@lower_case_table_names = 0, BINARY e.table_name = BINARY a.table_name, BINARY LOWER(e.table_name) = BINARY LOWER(a.table_name))
    AND BINARY e.expression_name = BINARY a.expression_name AND BINARY e.result_text = BINARY a.result_text);

-- Intentional PREPARE syntax failure has a distinct, searchable error marker.
-- The normal fail-fast deploy runner stops here, before ANY schema/data write.
SET @ddl = IF(@open_environment_mismatch + @open_parent_mismatch + @open_table_mismatch + @open_column_mismatch
  + @open_index_mismatch + @open_fk_mismatch + @open_check_mismatch + @open_expression_mismatch = 0,
  'SELECT 1', 'OPEN_REFERRALS_0131_SCHEMA_MISMATCH');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS openReferralConsents (
  id INT NOT NULL AUTO_INCREMENT,
  canonicalPersonId INT NOT NULL,
  actorUserId INT NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bodyHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policyVersion VARCHAR(32) NOT NULL,
  consent BOOLEAN NOT NULL,
  source ENUM('after_request','settings') NOT NULL,
  jobFunction VARCHAR(60) NULL,
  levelBand ENUM('early','mid','senior','executive') NULL,
  preferenceKind ENUM('remote','region') NULL,
  countryCode CHAR(2) NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  KEY open_consent_person_id (canonicalPersonId,id),
  UNIQUE KEY open_consent_replay (canonicalPersonId,idempotencyKey),
  CONSTRAINT open_consent_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_actor_fk FOREIGN KEY (actorUserId) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT open_consent_fields_ck CHECK (
    (consent = 0 AND jobFunction IS NULL AND levelBand IS NULL AND preferenceKind IS NULL AND countryCode IS NULL)
    OR (consent = 1 AND jobFunction IS NOT NULL AND levelBand IS NOT NULL AND preferenceKind IS NOT NULL AND
      ((preferenceKind = 'remote' AND countryCode IS NULL) OR (preferenceKind = 'region' AND countryCode IS NOT NULL)))
  )
);
CREATE TABLE IF NOT EXISTS openReferralTargets (
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  PRIMARY KEY (consentId,companyId,catalogJobId),
  KEY open_target_company (companyId,consentId),
  CONSTRAINT open_target_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_target_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS openReferralWeekCounters (
  referrerPersonId INT NOT NULL,
  weekStart DATE NOT NULL,
  used INT NOT NULL DEFAULT 0,
  PRIMARY KEY (referrerPersonId,weekStart),
  CONSTRAINT open_week_person_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_week_used_ck CHECK (used >= 0 AND used <= 5)
);
CREATE TABLE IF NOT EXISTS openReferralCardGrants (
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (tokenHash),
  KEY open_card_expiry (expiresAt),
  CONSTRAINT open_card_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_card_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS openReferralInterests (
  id INT NOT NULL AUTO_INCREMENT,
  publicRef CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referrerPersonId INT NOT NULL,
  seekerPersonId INT NOT NULL,
  consentId INT NOT NULL,
  companyId INT NOT NULL,
  catalogJobId INT NOT NULL,
  cardTokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('open','accepted','closed') NOT NULL DEFAULT 'open',
  openSlot TINYINT GENERATED ALWAYS AS (CASE WHEN state = 'open' THEN 1 ELSE NULL END) STORED,
  referralRequestId INT NULL,
  closedReason ENUM('declined','expired','revoked','role_closed','access_lost') NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  decidedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_interest_public_ref (publicRef),
  UNIQUE KEY open_interest_replay (referrerPersonId,idempotencyKey),
  UNIQUE KEY open_interest_pair (referrerPersonId,seekerPersonId,openSlot),
  UNIQUE KEY open_interest_request (referralRequestId),
  KEY open_interest_seeker (seekerPersonId,state,id),
  KEY open_interest_expiry (state,expiresAt,id),
  CONSTRAINT open_interest_referrer_fk FOREIGN KEY (referrerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_seeker_fk FOREIGN KEY (seekerPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_company_fk FOREIGN KEY (companyId) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_job_fk FOREIGN KEY (catalogJobId) REFERENCES catalogJobs(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests(id) ON DELETE RESTRICT,
  CONSTRAINT open_interest_self_ck CHECK (referrerPersonId <> seekerPersonId),
  CONSTRAINT open_interest_window_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 14 DAY)),
  CONSTRAINT open_interest_state_ck CHECK (
    (state = 'open' AND referralRequestId IS NULL AND decidedAt IS NULL AND closedReason IS NULL)
    OR (state = 'accepted' AND referralRequestId IS NOT NULL AND decidedAt IS NOT NULL AND closedReason IS NULL)
    OR (state = 'closed' AND referralRequestId IS NULL AND decidedAt IS NOT NULL AND closedReason IS NOT NULL)
  )
);
CREATE TABLE IF NOT EXISTS openReferralOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  eventKey VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  eventName ENUM('consent_granted','consent_revoked','cards_viewed','interest_created','interest_accepted','interest_closed','request_created') NOT NULL,
  consentId INT NOT NULL,
  interestId INT NULL,
  createdAt DATETIME(3) NOT NULL,
  deliveredAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY open_outbox_event (eventKey),
  KEY open_outbox_pending (deliveredAt,id),
  CONSTRAINT open_outbox_consent_fk FOREIGN KEY (consentId) REFERENCES openReferralConsents(id) ON DELETE RESTRICT,
  CONSTRAINT open_outbox_interest_fk FOREIGN KEY (interestId) REFERENCES openReferralInterests(id) ON DELETE RESTRICT
);
