-- 0162: CLARIFY-migration (D-475). Two additive, empty tables for the pre-accept
-- anonymous one-question clarification, exactly the handoff in
-- docs/plans/TOP-ten-ten-gaps.md Feature 1 and the locked blueprint recorded
-- there after this row:
--   preAcceptQuestions      one question row per (referralRequestId, claimEventId),
--                           with the one nullable reply stored inline, both
--                           canonical participant owners, the existing claim
--                           deadline and the durable ask/reply idempotency
--                           receipts (UUID key + body fingerprint);
--   preAcceptQuestionOutbox one durable notice/outbox obligation per operation
--                           (ask|reply), recipient-bound for the D-060 daily cap,
--                           retry-lease state, and no message text or contact
--                           evidence. It carries no in-app message content.
-- No route, model, schema.ts entry, reconciliation, runtime reader, seed,
-- backfill or switch change: PRE_ACCEPT_QUESTION_ENABLED stays false and
-- CLARIFY-backend owns schema.ts, schemaReconcile, stores, routes, delivery and
-- erasure wiring. Rollback retains both tables; repair forward.
--
-- Blueprint (byte-for-byte):
--   InnoDB, utf8mb4 / utf8mb4_bin at table level and on text/enum columns;
--   ascii_bin on every UUID and hex digest; every id signed INT; every
--   timestamp is a caller-supplied DATETIME(3) with no default or ON UPDATE.
--   All numbers (0162) were free on main 14deeb1f4 (main ended at 0161) and in
--   every open pull request's deploy paths at claim; no migration is altered.
--   preAcceptQuestions:
--     questionId                 opaque UUID, primary key
--     referralRequestId          referralRequests.id, ON DELETE CASCADE
--     claimEventId               referralTransitionEvents.id (the claim action
--                                event), ON DELETE CASCADE
--     referrerCanonicalPersonId  claiming referrer, canonicalPeople.id RESTRICT
--     seekerCanonicalPersonId    request owner, canonicalPeople.id RESTRICT
--     questionText               1..280 characters, trimmed plain text by contract
--     askedAt / replyDeadlineAt  replyDeadlineAt > askedAt and at most 48 h
--                                after it (the existing claim deadline, never an
--                                extension: no answer grace)
--     questionIdempotencyKey     owner-bound ask idempotency UUID
--     questionFingerprint        sha256 hex of owner/request/claim/operation/body
--     replyText / repliedAt      both null or both set; repliedAt in
--                                [askedAt, replyDeadlineAt)
--     replyIdempotencyKey        question's seeker-bound reply UUID
--     replyFingerprint           sha256 hex of the bound reply body
--     UNIQUE(referralRequestId, claimEventId)     one question per claim
--     UNIQUE(referrerCanonicalPersonId, questionIdempotencyKey)  ask replay key
--     UNIQUE(seekerCanonicalPersonId, replyIdempotencyKey)       reply replay key
--     reply and question idempotency keys are UUIDs accepted by the shared
--     preAcceptQuestion contract (z.uuid: versions 1-8, variant 8-9-a-b, nil,
--     max, either letter case); fingerprints are lowercase 64-hex.
--   preAcceptQuestionOutbox:
--     id                         auto-increment primary key
--     questionId                 preAcceptQuestions.questionId ON DELETE CASCADE
--     operation                  enum('ask','reply'); ask -> seeker, reply -> referrer
--     recipientCanonicalPersonId canonicalPeople.id RESTRICT, > 0
--     status                     enum('pending','leased','sent','failed','unknown')
--                                NOT NULL DEFAULT 'pending'
--     attemptCount               int unsigned NOT NULL DEFAULT 0
--     leaseOwner / leaseExpiresAt set together and only while status = 'leased'
--     nextAttemptAt              caller-supplied due time for retry
--     sentAt                     set iff status = 'sent'
--     providerMessageId          provider receipt id (no body, no link)
--     failureCode                closed failure code only (never message text,
--                                contact evidence or a contact-match result)
--     createdAt / updatedAt      caller-supplied, no default or ON UPDATE
--     UNIQUE(questionId, operation)                exactly one obligation each
--     recipient/createdAt index for the D-060 daily email cap lookup
--     status/nextAttemptAt/leaseExpiresAt index for the retry sweep claim
--
-- A read-only preflight before the first CREATE: the three parent columns must
-- keep their signed INT single-column primary key `id`, and every existing
-- target must match byte for byte, or the file refuses through a read-only
-- JSON error before any DDL. An exact partial install resumes; only a missing
-- table is created. It never ALTERs. Safe to apply twice.

SET @paq_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'preAcceptQuestions', 'columns', JSON_ARRAY(
    JSON_ARRAY('questionId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('referralRequestId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('claimEventId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('referrerCanonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('seekerCanonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('questionText', 'varchar(280)', 'NO', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('askedAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('replyDeadlineAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('questionIdempotencyKey', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('questionFingerprint', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('replyText', 'varchar(500)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('repliedAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('replyIdempotencyKey', 'char(36)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('replyFingerprint', 'char(64)', 'YES', NULL, '', 'ascii_bin')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('pre_accept_questions_ask_replay_uq', 0, JSON_ARRAY('referrerCanonicalPersonId', 'questionIdempotencyKey')),
    JSON_ARRAY('pre_accept_questions_claim_event_idx', 1, JSON_ARRAY('claimEventId')),
    JSON_ARRAY('pre_accept_questions_claim_uq', 0, JSON_ARRAY('referralRequestId', 'claimEventId')),
    JSON_ARRAY('pre_accept_questions_reply_replay_uq', 0, JSON_ARRAY('seekerCanonicalPersonId', 'replyIdempotencyKey')),
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('questionId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('pre_accept_questions_claim_event_fk', 1, 'claimEventId', 'referralTransitionEvents', 'id', 'RESTRICT', 'CASCADE'),
    JSON_ARRAY('pre_accept_questions_referrer_fk', 1, 'referrerCanonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('pre_accept_questions_request_fk', 1, 'referralRequestId', 'referralRequests', 'id', 'RESTRICT', 'CASCADE'),
    JSON_ARRAY('pre_accept_questions_seeker_fk', 1, 'seekerCanonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('pre_accept_questions_ask_replay_uq', 'UNIQUE'),
    JSON_ARRAY('pre_accept_questions_claim_event_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_questions_claim_uq', 'UNIQUE'),
    JSON_ARRAY('pre_accept_questions_fingerprints_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_questions_ids_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_questions_keys_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_questions_referrer_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_questions_reply_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_questions_reply_replay_uq', 'UNIQUE'),
    JSON_ARRAY('pre_accept_questions_request_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_questions_seeker_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_questions_text_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_questions_window_ck', 'CHECK'),
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('pre_accept_questions_fingerprints_ck', '(regexp_like(`questionFingerprint`,_utf8mb4\\''^[0-9a-f]{64}$\\'',_utf8mb4\\''c\\'') and ((`replyFingerprint` is null) or regexp_like(`replyFingerprint`,_utf8mb4\\''^[0-9a-f]{64}$\\'',_utf8mb4\\''c\\'')))'),
    JSON_ARRAY('pre_accept_questions_ids_ck', '((`referralRequestId` > 0) and (`claimEventId` > 0) and (`referrerCanonicalPersonId` > 0) and (`seekerCanonicalPersonId` > 0) and (`referrerCanonicalPersonId` <> `seekerCanonicalPersonId`))'),
    JSON_ARRAY('pre_accept_questions_keys_ck', '(regexp_like(`questionId`,_utf8mb4\\''^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$\\'',_utf8mb4\\''c\\'') and regexp_like(`questionIdempotencyKey`,_utf8mb4\\''^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$\\'',_utf8mb4\\''c\\'') and ((`replyIdempotencyKey` is null) or regexp_like(`replyIdempotencyKey`,_utf8mb4\\''^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$\\'',_utf8mb4\\''c\\'')))'),
    JSON_ARRAY('pre_accept_questions_reply_ck', '(((`replyText` is null) and (`repliedAt` is null) and (`replyIdempotencyKey` is null) and (`replyFingerprint` is null)) or ((`replyText` is not null) and (`repliedAt` is not null) and (`replyIdempotencyKey` is not null) and (`replyFingerprint` is not null) and (`repliedAt` >= `askedAt`) and (`repliedAt` < `replyDeadlineAt`)))'),
    JSON_ARRAY('pre_accept_questions_text_ck', '((char_length(`questionText`) between 1 and 280) and ((`replyText` is null) or (char_length(`replyText`) between 1 and 500)))'),
    JSON_ARRAY('pre_accept_questions_window_ck', '((`replyDeadlineAt` > `askedAt`) and (`replyDeadlineAt` <= (`askedAt` + interval 48 hour)))')
  )),
  JSON_OBJECT('name', 'preAcceptQuestionOutbox', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'int', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('questionId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('operation', 'enum(''ask'',''reply'')', 'NO', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('recipientCanonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('status', 'enum(''pending'',''leased'',''sent'',''failed'',''unknown'')', 'NO', 'pending', '', 'utf8mb4_bin'),
    JSON_ARRAY('attemptCount', 'int unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('leaseOwner', 'varchar(64)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('leaseExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('nextAttemptAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('sentAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('providerMessageId', 'varchar(255)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('failureCode', 'varchar(80)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('pre_accept_question_outbox_claim_idx', 1, JSON_ARRAY('status', 'nextAttemptAt', 'leaseExpiresAt')),
    JSON_ARRAY('pre_accept_question_outbox_operation_uq', 0, JSON_ARRAY('questionId', 'operation')),
    JSON_ARRAY('pre_accept_question_outbox_recipient_idx', 1, JSON_ARRAY('recipientCanonicalPersonId', 'createdAt')),
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('pre_accept_question_outbox_question_fk', 1, 'questionId', 'preAcceptQuestions', 'questionId', 'RESTRICT', 'CASCADE'),
    JSON_ARRAY('pre_accept_question_outbox_recipient_fk', 1, 'recipientCanonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('pre_accept_question_outbox_lease_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_question_outbox_operation_uq', 'UNIQUE'),
    JSON_ARRAY('pre_accept_question_outbox_question_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_question_outbox_recipient_ck', 'CHECK'),
    JSON_ARRAY('pre_accept_question_outbox_recipient_fk', 'FOREIGN KEY'),
    JSON_ARRAY('pre_accept_question_outbox_sent_ck', 'CHECK'),
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('pre_accept_question_outbox_lease_ck', '(((`status` = _utf8mb4\\''leased\\'') and (`leaseOwner` is not null) and (`leaseExpiresAt` is not null)) or ((`status` <> _utf8mb4\\''leased\\'') and (`leaseOwner` is null) and (`leaseExpiresAt` is null)))'),
    JSON_ARRAY('pre_accept_question_outbox_recipient_ck', '(`recipientCanonicalPersonId` > 0)'),
    JSON_ARRAY('pre_accept_question_outbox_sent_ck', '(((`status` = _utf8mb4\\''sent\\'') and (`sentAt` is not null)) or ((`status` <> _utf8mb4\\''sent\\'') and (`sentAt` is null)))')
  ))
);

-- Reinitialize on every invocation, including reruns on the same connection.
SET @paq_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);

-- Parent keys are the existing signed INT single-column primary keys of base
-- InnoDB tables, never UNSIGNED/BIGINT keys or a lookalike unique key.
SELECT COUNT(*) INTO @paq_parent_mismatch
FROM JSON_TABLE('["canonicalPeople","referralRequests","referralTransitionEvents"]', '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) AS e
LEFT JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
LEFT JOIN information_schema.COLUMNS AS c ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY 'id'
WHERE t.TABLE_NAME IS NULL OR t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR c.COLUMN_NAME IS NULL OR BINARY c.COLUMN_TYPE <> BINARY 'int' OR c.IS_NULLABLE <> 'NO' OR COALESCE(c.GENERATION_EXPRESSION, '') <> ''
  OR NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS s
    WHERE s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND s.INDEX_NAME = 'PRIMARY'
      AND s.SEQ_IN_INDEX = 1 AND BINARY s.COLUMN_NAME = BINARY 'id' AND s.NON_UNIQUE = 0
      AND s.INDEX_TYPE = 'BTREE' AND s.SUB_PART IS NULL AND s.IS_VISIBLE = 'YES' AND s.EXPRESSION IS NULL
      AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS AS x WHERE x.TABLE_SCHEMA = s.TABLE_SCHEMA AND x.TABLE_NAME = s.TABLE_NAME AND x.INDEX_NAME = s.INDEX_NAME AND x.SEQ_IN_INDEX > 1));

SELECT COUNT(*) INTO @paq_table_mismatch
FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_bin')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

-- Bidirectional comparisons reject missing AND unexpected members. Expected rows
-- are limited to tables already present, so an exact partial install resumes.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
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
INTO @paq_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @paq_index_mismatch;

-- Each foreign key carries its own ON UPDATE and ON DELETE rule. Every key
-- references a signed INT primary key on the referencing table's own id column.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (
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
  JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name
      OR NOT (IF(@@lower_case_table_names = 0, BINARY k.REFERENCED_TABLE_NAME = BINARY e.referenced_table, BINARY LOWER(k.REFERENCED_TABLE_NAME) = BINARY LOWER(e.referenced_table)))
      OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY e.referenced_column
      OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
      OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE()
      OR k.UNIQUE_CONSTRAINT_NAME <> 'PRIMARY'
      OR k.POSITION_IN_UNIQUE_CONSTRAINT <> e.ordinal_position
      OR BINARY k.UPDATE_RULE <> BINARY e.update_rule OR BINARY k.DELETE_RULE <> BINARY e.delete_rule
      OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name AND k.ORDINAL_POSITION = e.ordinal_position
    WHERE e.constraint_name IS NULL)
INTO @paq_fk_mismatch;

-- Every PRIMARY KEY, UNIQUE, FOREIGN KEY and CHECK constraint is listed here,
-- so any unexpected constraint counts as unexpected.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @paq_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text byte for byte. Literals, identifier
-- case, operators and grouping remain meaningful; never regex-normalize SQL.
-- A server-version representation difference refuses for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@paq_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @paq_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CHECK_CLAUSE <> BINARY e.expression_text;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @paq_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @paq_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@paq_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every parent or existing-target incompatibility before either CREATE.
SET @paq_ddl = IF(COALESCE(@paq_environment_mismatch + @paq_parent_mismatch + @paq_table_mismatch
  + @paq_column_mismatch + @paq_index_mismatch + @paq_fk_mismatch + @paq_constraint_mismatch
  + @paq_check_definition_mismatch + @paq_trigger_mismatch + @paq_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''preAcceptQuestions or preAcceptQuestionOutbox schema incompatible with CLARIFY-migration 0162'', ''$'')');
PREPARE paq_stmt FROM @paq_ddl;
EXECUTE paq_stmt;
DEALLOCATE PREPARE paq_stmt;

CREATE TABLE IF NOT EXISTS preAcceptQuestions (
  questionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  referralRequestId INT NOT NULL,
  claimEventId INT NOT NULL,
  referrerCanonicalPersonId INT NOT NULL,
  seekerCanonicalPersonId INT NOT NULL,
  questionText VARCHAR(280) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  askedAt DATETIME(3) NOT NULL,
  replyDeadlineAt DATETIME(3) NOT NULL,
  questionIdempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  questionFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  replyText VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  repliedAt DATETIME(3) NULL,
  replyIdempotencyKey CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  replyFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (questionId),
  UNIQUE KEY pre_accept_questions_claim_uq (referralRequestId, claimEventId),
  UNIQUE KEY pre_accept_questions_ask_replay_uq (referrerCanonicalPersonId, questionIdempotencyKey),
  UNIQUE KEY pre_accept_questions_reply_replay_uq (seekerCanonicalPersonId, replyIdempotencyKey),
  KEY pre_accept_questions_claim_event_idx (claimEventId),
  CONSTRAINT pre_accept_questions_request_fk FOREIGN KEY (referralRequestId)
    REFERENCES referralRequests (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_claim_event_fk FOREIGN KEY (claimEventId)
    REFERENCES referralTransitionEvents (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_referrer_fk FOREIGN KEY (referrerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_seeker_fk FOREIGN KEY (seekerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_questions_ids_ck CHECK (
    referralRequestId > 0 AND claimEventId > 0 AND referrerCanonicalPersonId > 0
    AND seekerCanonicalPersonId > 0 AND referrerCanonicalPersonId <> seekerCanonicalPersonId
  ),
  CONSTRAINT pre_accept_questions_keys_ck CHECK (
    REGEXP_LIKE(questionId, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c')
    AND REGEXP_LIKE(questionIdempotencyKey, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c')
    AND (replyIdempotencyKey IS NULL OR REGEXP_LIKE(replyIdempotencyKey, _utf8mb4'^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', _utf8mb4'c'))
  ),
  CONSTRAINT pre_accept_questions_fingerprints_ck CHECK (
    REGEXP_LIKE(questionFingerprint, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c')
    AND (replyFingerprint IS NULL OR REGEXP_LIKE(replyFingerprint, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c'))
  ),
  CONSTRAINT pre_accept_questions_text_ck CHECK (
    CHAR_LENGTH(questionText) BETWEEN 1 AND 280
    AND (replyText IS NULL OR CHAR_LENGTH(replyText) BETWEEN 1 AND 500)
  ),
  CONSTRAINT pre_accept_questions_window_ck CHECK (
    replyDeadlineAt > askedAt AND replyDeadlineAt <= DATE_ADD(askedAt, INTERVAL 48 HOUR)
  ),
  CONSTRAINT pre_accept_questions_reply_ck CHECK (
    (replyText IS NULL AND repliedAt IS NULL AND replyIdempotencyKey IS NULL AND replyFingerprint IS NULL)
    OR (replyText IS NOT NULL AND repliedAt IS NOT NULL AND replyIdempotencyKey IS NOT NULL AND replyFingerprint IS NOT NULL
      AND repliedAt >= askedAt AND repliedAt < replyDeadlineAt)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS preAcceptQuestionOutbox (
  id INT NOT NULL AUTO_INCREMENT,
  questionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation ENUM('ask','reply') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  recipientCanonicalPersonId INT NOT NULL,
  status ENUM('pending','leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL DEFAULT 'pending',
  attemptCount INT UNSIGNED NOT NULL DEFAULT 0,
  leaseOwner VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  nextAttemptAt DATETIME(3) NOT NULL,
  sentAt DATETIME(3) NULL,
  providerMessageId VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  failureCode VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY pre_accept_question_outbox_operation_uq (questionId, operation),
  KEY pre_accept_question_outbox_recipient_idx (recipientCanonicalPersonId, createdAt),
  KEY pre_accept_question_outbox_claim_idx (status, nextAttemptAt, leaseExpiresAt),
  CONSTRAINT pre_accept_question_outbox_question_fk FOREIGN KEY (questionId)
    REFERENCES preAcceptQuestions (questionId) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_question_outbox_recipient_fk FOREIGN KEY (recipientCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT pre_accept_question_outbox_recipient_ck CHECK (recipientCanonicalPersonId > 0),
  CONSTRAINT pre_accept_question_outbox_lease_ck CHECK (
    (status = _utf8mb4'leased' AND leaseOwner IS NOT NULL AND leaseExpiresAt IS NOT NULL)
    OR (status <> _utf8mb4'leased' AND leaseOwner IS NULL AND leaseExpiresAt IS NULL)
  ),
  CONSTRAINT pre_accept_question_outbox_sent_ck CHECK (
    (status = _utf8mb4'sent' AND sentAt IS NOT NULL)
    OR (status <> _utf8mb4'sent' AND sentAt IS NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
