-- 0142: PRIVACY-erasure-recovery-migration, locked shared v2 receipt contract.
-- Empty additive storage only: no backfill, identity deletion, email, key or flag.
-- Exact metadata preflight precedes CREATE. Incompatibility refuses read-only;
-- rollback retains opaque receipts, fences, notice evidence and fixed expiries.
-- App-sampled UTC DATETIME(3), never NOW/default/automatic timestamp updates.
-- JSON validates shape/ranges, not canonical ownership or sorted account scope.
-- Strict reconstructed reads, immutable bindings, monotonic CAS/fences, actual
-- deletion and provider evidence remain the runtime child's obligations.
-- UUID/hex VARCHAR capacity includes one rejection character: MySQL truncates
-- overflowing whitespace even in strict mode. Exact CHECK lengths below keep
-- the wire limits unchanged and reject suffixes instead of normalizing them.

SET @er_columns = JSON_ARRAY(
  JSON_ARRAY('requestId','int','NO',NULL),
  JSON_ARRAY('v','tinyint unsigned','NO',NULL),
  JSON_ARRAY('subjectUserId','int','NO',NULL),
  JSON_ARRAY('subjectPersonId','int','YES',NULL),
  JSON_ARRAY('accountIdsJson','json','NO',NULL),
  JSON_ARRAY('revision','bigint unsigned','NO',NULL),
  JSON_ARRAY('fence','bigint unsigned','NO',NULL),
  JSON_ARRAY('leaseToken','varchar(37)','YES','ascii_bin'),
  JSON_ARRAY('leaseClaimedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('leaseExpiresAt','datetime(3)','YES',NULL),
  JSON_ARRAY('deletionStepsJson','json','NO',NULL),
  JSON_ARRAY('deletionConfirmedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('deletionReason','enum(''waiting_on_referrer'',''unreleasable_hold'',''storage_unconfirmed'',''storage_unsupported'',''provider_unavailable'',''provider_failed'',''step_error'')','YES','ascii_bin'),
  JSON_ARRAY('noticeKey','varchar(37)','NO','ascii_bin'),
  JSON_ARRAY('messageDigest','varchar(65)','NO','ascii_bin'),
  JSON_ARRAY('legacyNotice','enum(''none'',''uncertain'')','NO','ascii_bin'),
  JSON_ARRAY('noticeState','enum(''pending'',''sending'',''sent'',''uncertain'',''failed'',''not_needed'')','NO','ascii_bin'),
  JSON_ARRAY('noticeAttempts','tinyint unsigned','NO',NULL),
  JSON_ARRAY('noticeProvider','enum(''zeptomail'',''resend'')','YES','ascii_bin'),
  JSON_ARRAY('noticeAttemptedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('noticeRetryAt','datetime(3)','YES',NULL),
  JSON_ARRAY('noticeAcceptedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('noticeEvidenceDigest','varchar(65)','YES','ascii_bin'),
  JSON_ARRAY('recipientState','enum(''unresolved'',''unavailable'',''verified_absent'',''encrypted'',''purged'')','NO','ascii_bin'),
  JSON_ARRAY('recipientCheckedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('recipientCapturedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('recipientExpiresAt','datetime(3)','YES',NULL),
  JSON_ARRAY('recipientPurgedAt','datetime(3)','YES',NULL),
  JSON_ARRAY('recipientAlgorithm','enum(''A256GCM'')','YES','ascii_bin'),
  JSON_ARRAY('recipientKeyId','varchar(65)','YES','ascii_bin'),
  JSON_ARRAY('recipientIv','varchar(25)','YES','ascii_bin'),
  JSON_ARRAY('recipientTag','varchar(33)','YES','ascii_bin'),
  JSON_ARRAY('recipientCiphertext','varchar(2561)','YES','ascii_bin'),
  JSON_ARRAY('createdAt','datetime(3)','NO',NULL),
  JSON_ARRAY('updatedAt','datetime(3)','NO',NULL),
  JSON_ARRAY('completedAt','datetime(3)','YES',NULL)
);
SET @er_indexes = JSON_ARRAY(
  JSON_ARRAY('PRIMARY',0,JSON_ARRAY('requestId')),
  JSON_ARRAY('erasure_recovery_notice_unique',0,JSON_ARRAY('noticeKey')),
  JSON_ARRAY('erasure_recovery_due_idx',1,JSON_ARRAY('noticeState','noticeRetryAt','requestId')),
  JSON_ARRAY('erasure_recovery_lease_idx',1,JSON_ARRAY('leaseExpiresAt','requestId')),
  JSON_ARRAY('erasure_recovery_purge_idx',1,JSON_ARRAY('recipientState','recipientExpiresAt','requestId')),
  JSON_ARRAY('erasure_recovery_user_idx',1,JSON_ARRAY('subjectUserId')),
  JSON_ARRAY('erasure_recovery_person_idx',1,JSON_ARRAY('subjectPersonId'))
);
SET @er_fks = JSON_ARRAY(
  JSON_ARRAY('erasure_recovery_request_fk','requestId','privacyRequests'),
  JSON_ARRAY('erasure_recovery_user_fk','subjectUserId','users'),
  JSON_ARRAY('erasure_recovery_person_fk','subjectPersonId','canonicalPeople')
);

-- MySQL 8 canonical CHECK expressions are defined once, and used for both DDL
-- and byte-for-byte replay validation. CHECK_CLAUSE escapes literal quotes as
-- backslash+quote; encode that representation on the EXPECTED source only.
-- Actual metadata is never normalized. No SQL regex normalization, truncated
-- GROUP_CONCAT signature, or checksum derived from an existing target table.
SET @er_checks = JSON_ARRAY(
  JSON_ARRAY('erasure_recovery_identity_ck', '((`v` = 2) and (`requestId` > 0) and (`subjectUserId` > 0) and ((`subjectPersonId` is null) or (`subjectPersonId` > 0)))'),
  JSON_ARRAY('erasure_recovery_counter_ck', '((`revision` between 1 and 9007199254740991) and (`fence` between 1 and 9007199254740991))'),
  JSON_ARRAY('erasure_recovery_accounts_ck', '(json_schema_valid(_utf8mb4''{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"integer","minimum":1,"maximum":2147483647}}'',`accountIdsJson`) and json_contains(`accountIdsJson`,cast(`subjectUserId` as json)))'),
  JSON_ARRAY('erasure_recovery_keys_ck', '(regexp_like(`noticeKey`,_utf8mb4''^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'',_utf8mb4''c'') and (char_length(`noticeKey`) = 36) and regexp_like(`messageDigest`,_utf8mb4''^[a-f0-9]{64}$'',_utf8mb4''c'') and (char_length(`messageDigest`) = 64))'),
  JSON_ARRAY('erasure_recovery_lease_ck', '(((`leaseToken` is null) and (`leaseClaimedAt` is null) and (`leaseExpiresAt` is null)) or ((`leaseToken` is not null) and (`leaseClaimedAt` is not null) and (`leaseExpiresAt` is not null) and regexp_like(`leaseToken`,_utf8mb4''^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'',_utf8mb4''c'') and (char_length(`leaseToken`) = 36) and (`leaseExpiresAt` = (`leaseClaimedAt` + interval 30 second))))'),
  JSON_ARRAY('erasure_recovery_deletion_shape_ck', 'json_schema_valid(_utf8mb4''{"type":"object","additionalProperties":false,"required":["access_ended","open_work_closed","profile_removed","documents_deleted","messages_replaced","provider_account_deleted","identity_removed"],"properties":{"access_ended":{"enum":["pending","done","not_needed","failed"]},"open_work_closed":{"enum":["pending","done","not_needed","failed"]},"profile_removed":{"enum":["pending","done","not_needed","failed"]},"documents_deleted":{"enum":["pending","done","not_needed","failed"]},"messages_replaced":{"enum":["pending","done","not_needed","failed"]},"provider_account_deleted":{"enum":["pending","done","not_needed","failed"]},"identity_removed":{"enum":["pending","done","not_needed","failed"]}}}'',`deletionStepsJson`)'),
  JSON_ARRAY('erasure_recovery_deletion_order_ck', '(regexp_like(concat(left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.access_ended'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.open_work_closed'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.profile_removed'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.documents_deleted'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.messages_replaced'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.provider_account_deleted'')),1),left(json_unquote(json_extract(`deletionStepsJson`,_utf8mb4''$.identity_removed'')),1)),_utf8mb4''^[dn]*(fp*|p*)$'',_utf8mb4''c'') and (((json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''failed'') is null) and (`deletionReason` is null)) or ((json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''failed'') is not null) and (`deletionReason` is not null))) and (((json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''pending'') is null) and (json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''failed'') is null) and (`deletionConfirmedAt` is not null)) or (((json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''pending'') is not null) or (json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''failed'') is not null)) and (`deletionConfirmedAt` is null))))'),
  JSON_ARRAY('erasure_recovery_notice_attempt_ck', '((`noticeAttempts` <= 5) and (((`noticeState` in (_utf8mb4''pending'',_utf8mb4''not_needed'')) and (`noticeAttempts` = 0) and (`noticeAttemptedAt` is null) and ((`noticeState` <> _utf8mb4''not_needed'') or (`noticeProvider` is null))) or ((`noticeState` in (_utf8mb4''sending'',_utf8mb4''sent'',_utf8mb4''uncertain'',_utf8mb4''failed'')) and (`noticeAttempts` > 0) and (`noticeAttemptedAt` is not null) and (`noticeProvider` is not null))))'),
  JSON_ARRAY('erasure_recovery_notice_evidence_ck', '((((`noticeState` = _utf8mb4''sent'') and (`noticeAcceptedAt` is not null) and (`noticeEvidenceDigest` is not null) and regexp_like(`noticeEvidenceDigest`,_utf8mb4''^[a-f0-9]{64}$'',_utf8mb4''c'') and (char_length(`noticeEvidenceDigest`) = 64) and (`noticeAcceptedAt` >= `noticeAttemptedAt`)) or ((`noticeState` <> _utf8mb4''sent'') and (`noticeAcceptedAt` is null) and (`noticeEvidenceDigest` is null))) and (((`noticeState` = _utf8mb4''failed'') and (`noticeRetryAt` is not null) and (`noticeRetryAt` >= (`noticeAttemptedAt` + interval 60 second))) or ((`noticeState` <> _utf8mb4''failed'') and (`noticeRetryAt` is null))))'),
  JSON_ARRAY('erasure_recovery_recipient_fields_ck', '(((`recipientState` in (_utf8mb4''unresolved'',_utf8mb4''unavailable'')) and (`recipientCheckedAt` is null) and (`recipientCapturedAt` is null) and (`recipientExpiresAt` is null) and (`recipientPurgedAt` is null)) or ((`recipientState` = _utf8mb4''verified_absent'') and (`recipientCheckedAt` is not null) and (`recipientCapturedAt` is null) and (`recipientExpiresAt` is null) and (`recipientPurgedAt` is null)) or ((`recipientState` = _utf8mb4''encrypted'') and (`recipientCheckedAt` is null) and (`recipientCapturedAt` is not null) and (`recipientExpiresAt` is not null) and (`recipientPurgedAt` is null) and (`recipientExpiresAt` = (`recipientCapturedAt` + interval 24 hour))) or ((`recipientState` = _utf8mb4''purged'') and (`recipientCheckedAt` is null) and (`recipientCapturedAt` is not null) and (`recipientExpiresAt` is not null) and (`recipientPurgedAt` is not null) and (`recipientExpiresAt` = (`recipientCapturedAt` + interval 24 hour)) and (`recipientPurgedAt` >= `recipientCapturedAt`)))'),
  JSON_ARRAY('erasure_recovery_envelope_ck', '(((`recipientState` <> _utf8mb4''encrypted'') and (`recipientAlgorithm` is null) and (`recipientKeyId` is null) and (`recipientIv` is null) and (`recipientTag` is null) and (`recipientCiphertext` is null)) or ((`recipientState` = _utf8mb4''encrypted'') and (`recipientAlgorithm` is not null) and (`recipientAlgorithm` = _utf8mb4''A256GCM'') and (`recipientKeyId` is not null) and (`recipientIv` is not null) and (`recipientTag` is not null) and (`recipientCiphertext` is not null) and regexp_like(`recipientKeyId`,_utf8mb4''^[a-f0-9]{64}$'',_utf8mb4''c'') and (char_length(`recipientKeyId`) = 64) and regexp_like(`recipientIv`,_utf8mb4''^[a-f0-9]{24}$'',_utf8mb4''c'') and (char_length(`recipientIv`) = 24) and regexp_like(`recipientTag`,_utf8mb4''^[a-f0-9]{32}$'',_utf8mb4''c'') and (char_length(`recipientTag`) = 32) and regexp_like(`recipientCiphertext`,_utf8mb4''^([a-f0-9]{2})+$'',_utf8mb4''c'') and (char_length(`recipientCiphertext`) between 2 and 2560) and ((char_length(`recipientCiphertext`) % 2) = 0) and (ascii(right(`recipientCiphertext`,1)) in (48,49,50,51,52,53,54,55,56,57,97,98,99,100,101,102))))'),
  JSON_ARRAY('erasure_recovery_lifetime_ck', '((`updatedAt` >= `createdAt`) and ((`deletionConfirmedAt` is null) or (`deletionConfirmedAt` between `createdAt` and `updatedAt`)) and ((`noticeAttemptedAt` is null) or (`noticeAttemptedAt` between `createdAt` and `updatedAt`)) and ((`noticeAcceptedAt` is null) or (`noticeAcceptedAt` between `createdAt` and `updatedAt`)) and ((`leaseClaimedAt` is null) or (`leaseClaimedAt` between `createdAt` and `updatedAt`)) and ((`recipientCheckedAt` is null) or (`recipientCheckedAt` between `createdAt` and `updatedAt`)) and ((`recipientCapturedAt` is null) or (`recipientCapturedAt` between `createdAt` and `updatedAt`)) and ((`recipientPurgedAt` is null) or (`recipientPurgedAt` between `createdAt` and `updatedAt`)) and ((`completedAt` is null) or (`completedAt` between `createdAt` and `updatedAt`)))'),
  JSON_ARRAY('erasure_recovery_cross_state_ck', '(((`recipientState` <> _utf8mb4''unresolved'') or ((json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''done'') is null) and (json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''not_needed'') is null) and (json_search(`deletionStepsJson`,_utf8mb4''one'',_utf8mb4''failed'') is null))) and ((`recipientState` <> _utf8mb4''unavailable'') or (`legacyNotice` = _utf8mb4''uncertain'')) and ((`legacyNotice` <> _utf8mb4''uncertain'') or (`noticeState` = _utf8mb4''pending'')) and (((`noticeState` = _utf8mb4''not_needed'') and (`recipientState` = _utf8mb4''verified_absent'')) or ((`noticeState` <> _utf8mb4''not_needed'') and (`recipientState` <> _utf8mb4''verified_absent''))) and ((`noticeState` in (_utf8mb4''pending'',_utf8mb4''not_needed'')) or (`deletionConfirmedAt` is not null)) and ((`noticeAttemptedAt` is null) or ((`deletionConfirmedAt` is not null) and (`noticeAttemptedAt` >= `deletionConfirmedAt`) and (`recipientState` in (_utf8mb4''encrypted'',_utf8mb4''purged'')) and (`recipientCapturedAt` is not null) and (`recipientExpiresAt` is not null) and (`noticeAttemptedAt` >= `recipientCapturedAt`) and (`noticeAttemptedAt` < `recipientExpiresAt`) and ((`recipientState` <> _utf8mb4''purged'') or ((`recipientPurgedAt` is not null) and (`noticeAttemptedAt` <= `recipientPurgedAt`))))) and ((`noticeState` <> _utf8mb4''sending'') or (`leaseToken` is not null)) and ((`noticeState` <> _utf8mb4''sent'') or (`recipientState` in (_utf8mb4''encrypted'',_utf8mb4''purged''))) and ((`deletionConfirmedAt` is null) or (((`recipientState` not in (_utf8mb4''encrypted'',_utf8mb4''purged'')) or ((`recipientCapturedAt` is not null) and (`deletionConfirmedAt` >= `recipientCapturedAt`))) and ((`recipientState` <> _utf8mb4''verified_absent'') or ((`recipientCheckedAt` is not null) and (`deletionConfirmedAt` >= `recipientCheckedAt`))))))'),
  JSON_ARRAY('erasure_recovery_completion_ck', '((`completedAt` is null) or ((`legacyNotice` = _utf8mb4''none'') and (`deletionConfirmedAt` is not null) and (`completedAt` >= `deletionConfirmedAt`) and (`leaseToken` is null) and (((`noticeState` = _utf8mb4''sent'') and (`recipientState` = _utf8mb4''purged'') and (`noticeAcceptedAt` is not null) and (`recipientPurgedAt` is not null) and (`completedAt` >= `noticeAcceptedAt`) and (`completedAt` >= `recipientPurgedAt`)) or ((`noticeState` = _utf8mb4''not_needed'') and (`recipientState` = _utf8mb4''verified_absent'') and (`recipientCheckedAt` is not null) and (`completedAt` >= `recipientCheckedAt`)))))')
);

SET @er_name = IF(@@lower_case_table_names = 0, 'privacyErasureRecovery', LOWER('privacyErasureRecovery'));
SET @er_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);
SELECT COUNT(*) INTO @er_exists FROM information_schema.TABLES AS t
WHERE t.TABLE_SCHEMA = DATABASE() AND BINARY IF(@@lower_case_table_names = 0,t.TABLE_NAME,LOWER(t.TABLE_NAME)) = BINARY @er_name;
SELECT COUNT(*) INTO @er_table_mismatch FROM information_schema.TABLES AS t
WHERE t.TABLE_SCHEMA = DATABASE() AND BINARY IF(@@lower_case_table_names = 0,t.TABLE_NAME,LOWER(t.TABLE_NAME)) = BINARY @er_name
  AND (t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB' OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'ascii_bin') OR COALESCE(t.CREATE_OPTIONS,'') <> '');

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@er_columns,'$[*]' COLUMNS (
    ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
    nullable VARCHAR(3) PATH '$[2]', collation_name VARCHAR(64) PATH '$[3]')) AS e WHERE @er_exists > 0
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c WHERE c.TABLE_SCHEMA = DATABASE()
    AND BINARY IF(@@lower_case_table_names = 0,c.TABLE_NAME,LOWER(c.TABLE_NAME)) = BINARY @er_name
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c ON BINARY c.COLUMN_NAME = BINARY e.column_name
  WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position OR BINARY c.COLUMN_TYPE <> BINARY e.column_type
    OR c.IS_NULLABLE <> e.nullable OR c.COLUMN_DEFAULT IS NOT NULL OR BINARY c.EXTRA <> BINARY ''
    OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
    OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY IF(e.collation_name = 'ascii_bin','ascii',NULL))
    OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)',3,NULL)) OR BINARY c.GENERATION_EXPRESSION <> BINARY '')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e ON BINARY c.COLUMN_NAME = BINARY e.column_name WHERE e.column_name IS NULL)
INTO @er_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@er_indexes,'$[*]' COLUMNS (index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
    NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$'))) AS e WHERE @er_exists > 0
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s WHERE s.TABLE_SCHEMA = DATABASE()
    AND BINARY IF(@@lower_case_table_names = 0,s.TABLE_NAME,LOWER(s.TABLE_NAME)) = BINARY @er_name
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s ON BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
  WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name) OR s.NON_UNIQUE <> e.non_unique
    OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A') OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e ON BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index WHERE e.index_name IS NULL)
INTO @er_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@er_fks,'$[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]', column_name VARCHAR(64) PATH '$[1]', referenced_table VARCHAR(64) PATH '$[2]')) AS e WHERE @er_exists > 0
), actual AS (
  SELECT k.*,r.UPDATE_RULE,r.DELETE_RULE,r.MATCH_OPTION,r.UNIQUE_CONSTRAINT_SCHEMA,r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r
    ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  WHERE k.TABLE_SCHEMA = DATABASE() AND BINARY IF(@@lower_case_table_names = 0,k.TABLE_NAME,LOWER(k.TABLE_NAME)) = BINARY @er_name
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS k ON BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name
  WHERE k.CONSTRAINT_NAME IS NULL OR BINARY k.COLUMN_NAME <> BINARY e.column_name OR k.ORDINAL_POSITION <> 1
    OR NOT (IF(@@lower_case_table_names = 0,BINARY k.REFERENCED_TABLE_NAME = BINARY e.referenced_table,BINARY LOWER(k.REFERENCED_TABLE_NAME) = BINARY LOWER(e.referenced_table)))
    OR BINARY k.REFERENCED_COLUMN_NAME <> BINARY 'id' OR BINARY k.REFERENCED_TABLE_SCHEMA <> BINARY DATABASE()
    OR BINARY k.UNIQUE_CONSTRAINT_SCHEMA <> BINARY DATABASE() OR BINARY k.UNIQUE_CONSTRAINT_NAME <> BINARY 'PRIMARY'
    OR k.POSITION_IN_UNIQUE_CONSTRAINT <> 1 OR k.UPDATE_RULE <> 'RESTRICT' OR k.DELETE_RULE <> 'RESTRICT' OR k.MATCH_OPTION <> 'NONE')
  + (SELECT COUNT(*) FROM actual AS k LEFT JOIN expected AS e ON BINARY k.CONSTRAINT_NAME = BINARY e.constraint_name WHERE e.constraint_name IS NULL)
INTO @er_fk_mismatch;

WITH expected AS (
  SELECT 'PRIMARY' AS constraint_name,'PRIMARY KEY' AS constraint_type WHERE @er_exists > 0
  UNION ALL SELECT 'erasure_recovery_notice_unique','UNIQUE' WHERE @er_exists > 0
  UNION ALL SELECT e.constraint_name,'FOREIGN KEY' FROM JSON_TABLE(@er_fks,'$[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]')) AS e WHERE @er_exists > 0
  UNION ALL SELECT e.constraint_name,'CHECK' FROM JSON_TABLE(@er_checks,'$[*]' COLUMNS (constraint_name VARCHAR(64) PATH '$[0]')) AS e WHERE @er_exists > 0
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c WHERE c.TABLE_SCHEMA = DATABASE()
    AND BINARY IF(@@lower_case_table_names = 0,c.TABLE_NAME,LOWER(c.TABLE_NAME)) = BINARY @er_name
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c ON BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
  WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e ON BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name WHERE e.constraint_name IS NULL)
INTO @er_constraint_mismatch;

SELECT COUNT(*) INTO @er_check_mismatch FROM JSON_TABLE(@er_checks,'$[*]' COLUMNS (
  constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]')) AS e
LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE @er_exists > 0 AND (c.CONSTRAINT_NAME IS NULL
  OR BINARY c.CHECK_CLAUSE <> BINARY REPLACE(e.expression_text,CHAR(39),CONCAT(CHAR(92),CHAR(39))));
SELECT COUNT(*) INTO @er_trigger_mismatch FROM information_schema.TRIGGERS AS t
WHERE t.EVENT_OBJECT_SCHEMA = DATABASE() AND BINARY IF(@@lower_case_table_names = 0,t.EVENT_OBJECT_TABLE,LOWER(t.EVENT_OBJECT_TABLE)) = BINARY @er_name;
SELECT COUNT(*) INTO @er_partition_mismatch FROM information_schema.PARTITIONS AS p
WHERE p.TABLE_SCHEMA = DATABASE() AND BINARY IF(@@lower_case_table_names = 0,p.TABLE_NAME,LOWER(p.TABLE_NAME)) = BINARY @er_name
  AND (p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL);

-- All comparisons reinitialize on each invocation, including same-connection replay.
SET @er_ddl = IF(COALESCE(@er_environment_mismatch + @er_table_mismatch + @er_column_mismatch + @er_index_mismatch
  + @er_fk_mismatch + @er_constraint_mismatch + @er_check_mismatch + @er_trigger_mismatch + @er_partition_mismatch,1) = 0,
  'SELECT 1','SELECT JSON_EXTRACT(''privacyErasureRecovery schema incompatible with migration 0142'',''$'')');
PREPARE er_stmt FROM @er_ddl;
EXECUTE er_stmt;
DEALLOCATE PREPARE er_stmt;

-- Build the constraint list from the single exact expression source above.
-- JSON_TABLE/recursive concatenation preserves every byte without GROUP_CONCAT.
WITH RECURSIVE clauses AS (
  SELECT 0 AS position,CAST('' AS CHAR(32768) CHARACTER SET utf8mb4) AS ddl
  UNION ALL
  SELECT position + 1,CONCAT(ddl,', CONSTRAINT `',JSON_UNQUOTE(JSON_EXTRACT(@er_checks,CONCAT('$[',position,'][0]'))),
    '` CHECK (',JSON_UNQUOTE(JSON_EXTRACT(@er_checks,CONCAT('$[',position,'][1]'))),') ENFORCED')
  FROM clauses WHERE position < JSON_LENGTH(@er_checks)
)
SELECT ddl INTO @er_check_ddl FROM clauses WHERE position = JSON_LENGTH(@er_checks);
SET @er_ddl = CONCAT('CREATE TABLE IF NOT EXISTS privacyErasureRecovery (
  requestId INT NOT NULL,
  v TINYINT UNSIGNED NOT NULL,
  subjectUserId INT NOT NULL,
  subjectPersonId INT NULL DEFAULT NULL,
  accountIdsJson JSON NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  fence BIGINT UNSIGNED NOT NULL,
  leaseToken VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  leaseClaimedAt DATETIME(3) NULL DEFAULT NULL,
  leaseExpiresAt DATETIME(3) NULL DEFAULT NULL,
  deletionStepsJson JSON NOT NULL,
  deletionConfirmedAt DATETIME(3) NULL DEFAULT NULL,
  deletionReason ENUM(''waiting_on_referrer'',''unreleasable_hold'',''storage_unconfirmed'',''storage_unsupported'',''provider_unavailable'',''provider_failed'',''step_error'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  noticeKey VARCHAR(37) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  messageDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  legacyNotice ENUM(''none'',''uncertain'') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  noticeState ENUM(''pending'',''sending'',''sent'',''uncertain'',''failed'',''not_needed'') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  noticeAttempts TINYINT UNSIGNED NOT NULL,
  noticeProvider ENUM(''zeptomail'',''resend'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  noticeAttemptedAt DATETIME(3) NULL DEFAULT NULL,
  noticeRetryAt DATETIME(3) NULL DEFAULT NULL,
  noticeAcceptedAt DATETIME(3) NULL DEFAULT NULL,
  noticeEvidenceDigest VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  recipientState ENUM(''unresolved'',''unavailable'',''verified_absent'',''encrypted'',''purged'') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recipientCheckedAt DATETIME(3) NULL DEFAULT NULL,
  recipientCapturedAt DATETIME(3) NULL DEFAULT NULL,
  recipientExpiresAt DATETIME(3) NULL DEFAULT NULL,
  recipientPurgedAt DATETIME(3) NULL DEFAULT NULL,
  recipientAlgorithm ENUM(''A256GCM'') CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  recipientKeyId VARCHAR(65) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  recipientIv VARCHAR(25) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  recipientTag VARCHAR(33) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  recipientCiphertext VARCHAR(2561) CHARACTER SET ascii COLLATE ascii_bin NULL DEFAULT NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  completedAt DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (requestId),
  UNIQUE KEY erasure_recovery_notice_unique (noticeKey),
  KEY erasure_recovery_due_idx (noticeState,noticeRetryAt,requestId),
  KEY erasure_recovery_lease_idx (leaseExpiresAt,requestId),
  KEY erasure_recovery_purge_idx (recipientState,recipientExpiresAt,requestId),
  KEY erasure_recovery_user_idx (subjectUserId),
  KEY erasure_recovery_person_idx (subjectPersonId),
  CONSTRAINT erasure_recovery_request_fk FOREIGN KEY (requestId) REFERENCES privacyRequests(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT erasure_recovery_user_fk FOREIGN KEY (subjectUserId) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT erasure_recovery_person_fk FOREIGN KEY (subjectPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT ON UPDATE RESTRICT',
  @er_check_ddl,') ENGINE=InnoDB DEFAULT CHARACTER SET ascii COLLATE ascii_bin');
PREPARE er_stmt FROM @er_ddl;
EXECUTE er_stmt;
DEALLOCATE PREPARE er_stmt;
