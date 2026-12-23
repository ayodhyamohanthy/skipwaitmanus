-- 0143: PUSH-migration (D-427/D-435, D-475). Four additive, empty InnoDB tables
-- for optional browser push, exactly the locked blueprint in
-- docs/plans/PUSH-notifications.md §4.4 and shared/pushNotificationStorage.ts:
-- webPushRecipients, webPushSubscriptions, webPushEvents, webPushDeliveries,
-- plus the three supplemental ENUM CHECK guards locked in §4.4 so a non-strict
-- session cannot coerce an invalid ENUM to ''. No seed, backfill or change to
-- any existing row; WEB_PUSH_ENABLED stays false and no runtime reads them yet.
-- Every parent must exist with a signed INT `id` primary key, and every table
-- that already exists must match byte for byte, or the file refuses through a
-- read-only JSON error before any DDL; it never ALTERs. Tables an interrupted
-- run left behind are kept only when they match exactly; the missing ones are
-- then created in FK order. Safe to apply twice.
-- String literals in CHECKs carry an explicit _ascii introducer (the compared
-- columns are ascii_bin), so MySQL stores the same CHECK text whatever the
-- client charset or protocol. The expected text below is written with plain
-- quotes and compared after unescaping MySQL's stored \' to ', so the guard is
-- also independent of NO_BACKSLASH_ESCAPES.

SET @wp_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'webPushRecipients', 'columns', JSON_ARRAY(
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('generation', 'bigint unsigned', 'NO', '1', '', NULL),
    JSON_ARRAY('lastAdmittedAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('canonicalPersonId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('web_push_recipients_person_fk', 1, 'canonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('web_push_recipients_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_recipients_generation_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('web_push_recipients_generation_ck', '(`generation` between 1 and 9007199254740991)')
  )),
  JSON_OBJECT('name', 'webPushSubscriptions', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('recipientUserId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('sessionChainId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('installationId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('endpointDigest', 'char(64)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('encryptedEndpointEnvelope', 'varbinary(4096)', 'YES', NULL, '', NULL),
    JSON_ARRAY('encryptionKeyFingerprint', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('generation', 'bigint unsigned', 'NO', '1', '', NULL),
    JSON_ARRAY('state', 'enum(''active'',''revoked'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('consentVersion', 'smallint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('consentedAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('confirmedAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('expiresAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('timeZone', 'varchar(100)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('quietStartMinute', 'smallint unsigned', 'NO', '1320', '', NULL),
    JSON_ARRAY('quietEndMinute', 'smallint unsigned', 'NO', '480', '', NULL),
    JSON_ARRAY('lastOperationId', 'char(36)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('lastOperationDigest', 'char(64)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('web_push_subscriptions_endpoint_digest_unique', 0, JSON_ARRAY('endpointDigest')),
    JSON_ARRAY('web_push_subscriptions_expiry_idx', 1, JSON_ARRAY('expiresAt', 'id')),
    JSON_ARRAY('web_push_subscriptions_person_chain_install_unique', 0, JSON_ARRAY('canonicalPersonId', 'sessionChainId', 'installationId')),
    JSON_ARRAY('web_push_subscriptions_person_state_idx', 1, JSON_ARRAY('canonicalPersonId', 'state')),
    JSON_ARRAY('web_push_subscriptions_user_idx', 1, JSON_ARRAY('recipientUserId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('web_push_subscriptions_person_fk', 1, 'canonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('web_push_subscriptions_user_fk', 1, 'recipientUserId', 'users', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('web_push_subscriptions_endpoint_digest_unique', 'UNIQUE'),
    JSON_ARRAY('web_push_subscriptions_person_chain_install_unique', 'UNIQUE'),
    JSON_ARRAY('web_push_subscriptions_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_subscriptions_user_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_subscriptions_active_consent_ck', 'CHECK'),
    JSON_ARRAY('web_push_subscriptions_enum_ck', 'CHECK'),
    JSON_ARRAY('web_push_subscriptions_generation_ck', 'CHECK'),
    JSON_ARRAY('web_push_subscriptions_operation_pair_ck', 'CHECK'),
    JSON_ARRAY('web_push_subscriptions_quiet_hours_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('web_push_subscriptions_active_consent_ck', '((`consentVersion` > 0) and (`consentedAt` is not null) and (((`encryptedEndpointEnvelope` is null) and (`encryptionKeyFingerprint` is null) and (`state` = _ascii''revoked'')) or ((`encryptedEndpointEnvelope` is not null) and (`encryptionKeyFingerprint` is not null) and (`state` = _ascii''active'') and (`confirmedAt` is not null))))'),
    JSON_ARRAY('web_push_subscriptions_enum_ck', '(`state` in (_ascii''active'',_ascii''revoked''))'),
    JSON_ARRAY('web_push_subscriptions_generation_ck', '(`generation` between 1 and 9007199254740991)'),
    JSON_ARRAY('web_push_subscriptions_operation_pair_ck', '((`lastOperationId` is null) = (`lastOperationDigest` is null))'),
    JSON_ARRAY('web_push_subscriptions_quiet_hours_ck', '((`quietStartMinute` between 0 and 1439) and (`quietEndMinute` between 0 and 1439) and (`quietStartMinute` <> `quietEndMinute`))')
  )),
  JSON_OBJECT('name', 'webPushEvents', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('notificationId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('canonicalPersonId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('recipientUserId', 'int', 'NO', NULL, '', NULL),
    JSON_ARRAY('kind', 'enum(''referrer_request'',''referrer_released'',''seeker_accepted'',''seeker_referred'',''seeker_reopened'',''seeker_held'',''seeker_delivered'',''seeker_reconfirm'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('requestId', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('requestRevision', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('companyId', 'int', 'YES', NULL, '', NULL),
    JSON_ARRAY('employmentEpoch', 'int unsigned', 'YES', NULL, '', NULL),
    JSON_ARRAY('state', 'enum(''pending'',''admitted'',''suppressed'',''expired'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('admittedAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('expiresAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('outcome', 'enum(''admitted'',''suppressed'',''expired'')', 'YES', NULL, '', 'ascii_bin')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('web_push_events_company_idx', 1, JSON_ARRAY('companyId')),
    JSON_ARRAY('web_push_events_notification_person_unique', 0, JSON_ARRAY('notificationId', 'canonicalPersonId')),
    JSON_ARRAY('web_push_events_person_admitted_idx', 1, JSON_ARRAY('canonicalPersonId', 'admittedAt', 'id')),
    JSON_ARRAY('web_push_events_request_idx', 1, JSON_ARRAY('requestId')),
    JSON_ARRAY('web_push_events_state_created_idx', 1, JSON_ARRAY('state', 'createdAt', 'id')),
    JSON_ARRAY('web_push_events_user_idx', 1, JSON_ARRAY('recipientUserId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('web_push_events_company_fk', 1, 'companyId', 'companies', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('web_push_events_notification_fk', 1, 'notificationId', 'notifications', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('web_push_events_person_fk', 1, 'canonicalPersonId', 'canonicalPeople', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('web_push_events_request_fk', 1, 'requestId', 'referralRequests', 'id', 'RESTRICT', 'RESTRICT'),
    JSON_ARRAY('web_push_events_user_fk', 1, 'recipientUserId', 'users', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('web_push_events_notification_person_unique', 'UNIQUE'),
    JSON_ARRAY('web_push_events_company_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_events_notification_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_events_person_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_events_request_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_events_user_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_events_admission_ck', 'CHECK'),
    JSON_ARRAY('web_push_events_employment_ck', 'CHECK'),
    JSON_ARRAY('web_push_events_enum_ck', 'CHECK'),
    JSON_ARRAY('web_push_events_ids_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('web_push_events_admission_ck', '((`expiresAt` > `createdAt`) and (((`state` = _ascii''pending'') and (`outcome` is null) and (`admittedAt` is null)) or ((`state` = _ascii''admitted'') and (`outcome` is not null) and (`outcome` = _ascii''admitted'') and (`admittedAt` is not null)) or ((`state` in (_ascii''suppressed'',_ascii''expired'')) and (`outcome` is not null) and (`outcome` = `state`) and (`admittedAt` is null))))'),
    JSON_ARRAY('web_push_events_employment_ck', '(((`kind` in (_ascii''referrer_request'',_ascii''referrer_released'')) and (`companyId` is not null) and (`employmentEpoch` is not null) and (`employmentEpoch` between 0 and 4294967295)) or ((`kind` not in (_ascii''referrer_request'',_ascii''referrer_released'')) and (`employmentEpoch` is null)))'),
    JSON_ARRAY('web_push_events_enum_ck', '((`kind` in (_ascii''referrer_request'',_ascii''referrer_released'',_ascii''seeker_accepted'',_ascii''seeker_referred'',_ascii''seeker_reopened'',_ascii''seeker_held'',_ascii''seeker_delivered'',_ascii''seeker_reconfirm'')) and (`state` in (_ascii''pending'',_ascii''admitted'',_ascii''suppressed'',_ascii''expired'')) and ((`outcome` is null) or (`outcome` in (_ascii''admitted'',_ascii''suppressed'',_ascii''expired''))))'),
    JSON_ARRAY('web_push_events_ids_ck', '((`notificationId` > 0) and (`canonicalPersonId` > 0) and (`recipientUserId` > 0) and ((`requestId` is null) or (`requestId` > 0)) and ((`companyId` is null) or (`companyId` > 0)))')
  )),
  JSON_OBJECT('name', 'webPushDeliveries', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('eventId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('subscriptionId', 'char(36)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('bindingGeneration', 'bigint unsigned', 'NO', NULL, '', NULL),
    JSON_ARRAY('state', 'enum(''pending'',''leased'',''submitting'',''accepted'',''unknown'',''rejected'',''suppressed'',''expired'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('attemptCount', 'tinyint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('nextAttemptAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('leaseId', 'char(36)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('leaseExpiresAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('submissionAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('terminalAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('providerOutcome', 'enum(''accepted'',''unknown'',''rejected'',''endpoint_gone'',''retryable_rejection'')', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('createdAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('updatedAt', 'datetime(3)', 'NO', NULL, '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('web_push_deliveries_claim_idx', 1, JSON_ARRAY('state', 'nextAttemptAt', 'id')),
    JSON_ARRAY('web_push_deliveries_event_binding_unique', 0, JSON_ARRAY('eventId', 'subscriptionId', 'bindingGeneration')),
    JSON_ARRAY('web_push_deliveries_subscription_idx', 1, JSON_ARRAY('subscriptionId'))
  ), 'fks', JSON_ARRAY(
    JSON_ARRAY('web_push_deliveries_event_fk', 1, 'eventId', 'webPushEvents', 'id', 'CASCADE', 'RESTRICT'),
    JSON_ARRAY('web_push_deliveries_subscription_fk', 1, 'subscriptionId', 'webPushSubscriptions', 'id', 'RESTRICT', 'RESTRICT')
  ), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('web_push_deliveries_event_binding_unique', 'UNIQUE'),
    JSON_ARRAY('web_push_deliveries_event_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_deliveries_subscription_fk', 'FOREIGN KEY'),
    JSON_ARRAY('web_push_deliveries_attempts_ck', 'CHECK'),
    JSON_ARRAY('web_push_deliveries_enum_ck', 'CHECK'),
    JSON_ARRAY('web_push_deliveries_lease_ck', 'CHECK'),
    JSON_ARRAY('web_push_deliveries_outcome_ck', 'CHECK'),
    JSON_ARRAY('web_push_deliveries_terminal_ck', 'CHECK'),
    JSON_ARRAY('web_push_deliveries_time_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('web_push_deliveries_attempts_ck', '((`bindingGeneration` between 1 and 9007199254740991) and (`attemptCount` between 0 and 3) and (((`state` = _ascii''pending'') and (`attemptCount` = 0)) or ((`state` in (_ascii''leased'',_ascii''submitting'',_ascii''accepted'',_ascii''unknown'',_ascii''rejected'')) and (`attemptCount` >= 1)) or (`state` in (_ascii''suppressed'',_ascii''expired''))))'),
    JSON_ARRAY('web_push_deliveries_enum_ck', '((`state` in (_ascii''pending'',_ascii''leased'',_ascii''submitting'',_ascii''accepted'',_ascii''unknown'',_ascii''rejected'',_ascii''suppressed'',_ascii''expired'')) and ((`providerOutcome` is null) or (`providerOutcome` in (_ascii''accepted'',_ascii''unknown'',_ascii''rejected'',_ascii''endpoint_gone'',_ascii''retryable_rejection''))))'),
    JSON_ARRAY('web_push_deliveries_lease_ck', '(((`state` in (_ascii''leased'',_ascii''submitting'')) and (`leaseId` is not null) and (`leaseExpiresAt` is not null)) or ((`state` not in (_ascii''leased'',_ascii''submitting'')) and (`leaseId` is null) and (`leaseExpiresAt` is null)))'),
    JSON_ARRAY('web_push_deliveries_outcome_ck', '(((`state` in (_ascii''pending'',_ascii''submitting'',_ascii''suppressed'',_ascii''expired'')) and (`providerOutcome` is null)) or ((`state` = _ascii''leased'') and (((`attemptCount` = 1) and (`providerOutcome` is null)) or ((`attemptCount` > 1) and (`providerOutcome` is not null) and (`providerOutcome` = _ascii''retryable_rejection'')))) or ((`state` in (_ascii''accepted'',_ascii''unknown'')) and (`providerOutcome` is not null) and (`providerOutcome` = `state`)) or ((`state` = _ascii''rejected'') and (`providerOutcome` is not null) and (`providerOutcome` in (_ascii''rejected'',_ascii''endpoint_gone'',_ascii''retryable_rejection''))))'),
    JSON_ARRAY('web_push_deliveries_terminal_ck', '((((`state` in (_ascii''pending'',_ascii''leased'',_ascii''submitting'')) and (`terminalAt` is null)) or ((`state` in (_ascii''accepted'',_ascii''unknown'',_ascii''suppressed'',_ascii''expired'')) and (`terminalAt` is not null)) or ((`state` = _ascii''rejected'') and ((`terminalAt` is not null) or ((`providerOutcome` is not null) and (`providerOutcome` = _ascii''retryable_rejection'') and (`attemptCount` < 3) and (`terminalAt` is null))))) and ((`state` in (_ascii''submitting'',_ascii''accepted'',_ascii''unknown'',_ascii''rejected'')) = (`submissionAt` is not null)))'),
    JSON_ARRAY('web_push_deliveries_time_ck', '((`updatedAt` >= `createdAt`) and (`nextAttemptAt` >= `createdAt`) and ((`leaseExpiresAt` is null) or (`leaseExpiresAt` > `createdAt`)) and ((`submissionAt` is null) or (`submissionAt` >= `createdAt`)) and ((`terminalAt` is null) or ((`terminalAt` >= `createdAt`) and ((`submissionAt` is null) or (`terminalAt` >= `submissionAt`)))))')
  ))
);

SET @wp_parents = JSON_ARRAY('canonicalPeople', 'users', 'notifications', 'referralRequests', 'companies');

-- Reinitialize on every invocation, including reruns on the same connection.
SET @wp_environment_mismatch = IF(DATABASE() IS NULL OR @@foreign_key_checks <> 1 OR @@unique_checks <> 1, 1, 0);

-- Every referenced parent is an InnoDB base table keyed by exactly a signed INT id.
SELECT COUNT(*) INTO @wp_parent_mismatch
FROM JSON_TABLE(@wp_parents, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$')) AS p
WHERE NOT EXISTS (SELECT 1 FROM information_schema.TABLES AS t WHERE t.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY p.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(p.table_name))
    AND t.TABLE_TYPE = 'BASE TABLE' AND t.ENGINE = 'InnoDB')
  OR NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS AS c WHERE c.TABLE_SCHEMA = DATABASE()
    AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY p.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(p.table_name))
    AND BINARY c.COLUMN_NAME = BINARY 'id' AND BINARY c.COLUMN_TYPE = BINARY 'int')
  OR NOT (BINARY (SELECT GROUP_CONCAT(s.COLUMN_NAME ORDER BY s.SEQ_IN_INDEX) FROM information_schema.STATISTICS AS s
    WHERE s.TABLE_SCHEMA = DATABASE() AND s.INDEX_NAME = 'PRIMARY'
      AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY p.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(p.table_name))) <=> BINARY 'id');

SELECT COUNT(*) INTO @wp_table_mismatch
FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_unicode_ci')
  OR COALESCE(t.CREATE_OPTIONS, '') <> '';

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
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
INTO @wp_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @wp_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.fks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', ordinal_position INT PATH '$[1]', column_name VARCHAR(64) PATH '$[2]',
      referenced_table VARCHAR(64) PATH '$[3]', referenced_column VARCHAR(64) PATH '$[4]',
      delete_rule VARCHAR(64) PATH '$[5]', update_rule VARCHAR(64) PATH '$[6]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
  WHERE e.constraint_name IS NOT NULL
), actual AS (
  SELECT k.*, r.UPDATE_RULE, r.DELETE_RULE, r.MATCH_OPTION, r.UNIQUE_CONSTRAINT_SCHEMA, r.UNIQUE_CONSTRAINT_NAME
  FROM information_schema.KEY_COLUMN_USAGE AS k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS AS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
    AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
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
INTO @wp_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @wp_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text byte for byte after unescaping its
-- stored \' to '. Literals, identifier case, operators and grouping remain
-- meaningful; never regex-normalize SQL. A server-version representation
-- difference refuses for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@wp_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @wp_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL
  OR BINARY REPLACE(c.CHECK_CLAUSE, CHAR(92, 39 USING utf8mb4), CHAR(39 USING utf8mb4)) <> BINARY e.expression_text;

-- Additional table-level behavior is not part of the frozen storage contract.
SELECT COUNT(*) INTO @wp_trigger_mismatch
FROM information_schema.TRIGGERS AS t
JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON t.EVENT_OBJECT_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY t.EVENT_OBJECT_TABLE = BINARY e.table_name,
    BINARY LOWER(t.EVENT_OBJECT_TABLE) = BINARY LOWER(e.table_name));

SELECT COUNT(*) INTO @wp_partition_mismatch
FROM information_schema.PARTITIONS AS p
JOIN JSON_TABLE(@wp_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
  ON p.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0,
    BINARY p.TABLE_NAME = BINARY e.table_name, BINARY LOWER(p.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE p.PARTITION_NAME IS NOT NULL OR p.SUBPARTITION_NAME IS NOT NULL;

-- Refuse every incompatibility before the first CREATE.
SET @wp_ddl = IF(COALESCE(@wp_environment_mismatch + @wp_parent_mismatch + @wp_table_mismatch
  + @wp_column_mismatch + @wp_index_mismatch + @wp_fk_mismatch + @wp_constraint_mismatch
  + @wp_check_definition_mismatch + @wp_trigger_mismatch + @wp_partition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''webPush schema incompatible with PUSH-migration 0143'', ''$'')');
PREPARE wp_stmt FROM @wp_ddl;
EXECUTE wp_stmt;
DEALLOCATE PREPARE wp_stmt;

-- FK order: recipients and subscriptions, then events, then deliveries.
CREATE TABLE IF NOT EXISTS webPushRecipients (
  canonicalPersonId INT NOT NULL,
  generation BIGINT UNSIGNED NOT NULL DEFAULT 1,
  lastAdmittedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (canonicalPersonId),
  CONSTRAINT web_push_recipients_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_recipients_generation_ck CHECK (generation BETWEEN 1 AND 9007199254740991) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webPushSubscriptions (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  canonicalPersonId INT NOT NULL,
  recipientUserId INT NOT NULL,
  sessionChainId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  installationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  endpointDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  encryptedEndpointEnvelope VARBINARY(4096) NULL,
  encryptionKeyFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  generation BIGINT UNSIGNED NOT NULL DEFAULT 1,
  state ENUM('active','revoked') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  consentVersion SMALLINT UNSIGNED NOT NULL,
  consentedAt DATETIME(3) NOT NULL,
  confirmedAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  timeZone VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quietStartMinute SMALLINT UNSIGNED NOT NULL DEFAULT 1320,
  quietEndMinute SMALLINT UNSIGNED NOT NULL DEFAULT 480,
  lastOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lastOperationDigest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY web_push_subscriptions_endpoint_digest_unique (endpointDigest),
  UNIQUE KEY web_push_subscriptions_person_chain_install_unique (canonicalPersonId, sessionChainId, installationId),
  KEY web_push_subscriptions_person_state_idx (canonicalPersonId, state),
  KEY web_push_subscriptions_expiry_idx (expiresAt, id),
  KEY web_push_subscriptions_user_idx (recipientUserId),
  CONSTRAINT web_push_subscriptions_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_subscriptions_user_fk FOREIGN KEY (recipientUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_subscriptions_generation_ck CHECK (generation BETWEEN 1 AND 9007199254740991) ENFORCED,
  CONSTRAINT web_push_subscriptions_quiet_hours_ck CHECK (
    quietStartMinute BETWEEN 0 AND 1439 AND quietEndMinute BETWEEN 0 AND 1439 AND quietStartMinute <> quietEndMinute
  ) ENFORCED,
  CONSTRAINT web_push_subscriptions_active_consent_ck CHECK (
    consentVersion > 0 AND consentedAt IS NOT NULL AND (
      (encryptedEndpointEnvelope IS NULL AND encryptionKeyFingerprint IS NULL AND state = _ascii'revoked')
      OR (encryptedEndpointEnvelope IS NOT NULL AND encryptionKeyFingerprint IS NOT NULL AND state = _ascii'active' AND confirmedAt IS NOT NULL)
    )
  ) ENFORCED,
  CONSTRAINT web_push_subscriptions_operation_pair_ck CHECK ((lastOperationId IS NULL) = (lastOperationDigest IS NULL)) ENFORCED,
  CONSTRAINT web_push_subscriptions_enum_ck CHECK (state IN (_ascii'active',_ascii'revoked')) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webPushEvents (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  notificationId INT NOT NULL,
  canonicalPersonId INT NOT NULL,
  recipientUserId INT NOT NULL,
  kind ENUM('referrer_request','referrer_released','seeker_accepted','seeker_referred','seeker_reopened','seeker_held','seeker_delivered','seeker_reconfirm') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  requestId INT NULL,
  requestRevision INT NULL,
  companyId INT NULL,
  employmentEpoch INT UNSIGNED NULL,
  state ENUM('pending','admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  admittedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  outcome ENUM('admitted','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  UNIQUE KEY web_push_events_notification_person_unique (notificationId, canonicalPersonId),
  KEY web_push_events_person_admitted_idx (canonicalPersonId, admittedAt, id),
  KEY web_push_events_state_created_idx (state, createdAt, id),
  KEY web_push_events_user_idx (recipientUserId),
  KEY web_push_events_request_idx (requestId),
  KEY web_push_events_company_idx (companyId),
  CONSTRAINT web_push_events_notification_fk FOREIGN KEY (notificationId)
    REFERENCES notifications (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_events_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_events_user_fk FOREIGN KEY (recipientUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_events_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_events_company_fk FOREIGN KEY (companyId)
    REFERENCES companies (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_events_ids_ck CHECK (
    notificationId > 0 AND canonicalPersonId > 0 AND recipientUserId > 0
    AND (requestId IS NULL OR requestId > 0) AND (companyId IS NULL OR companyId > 0)
  ) ENFORCED,
  CONSTRAINT web_push_events_employment_ck CHECK (
    (kind IN (_ascii'referrer_request',_ascii'referrer_released') AND companyId IS NOT NULL AND employmentEpoch IS NOT NULL AND employmentEpoch BETWEEN 0 AND 4294967295)
    OR (kind NOT IN (_ascii'referrer_request',_ascii'referrer_released') AND employmentEpoch IS NULL)
  ) ENFORCED,
  CONSTRAINT web_push_events_admission_ck CHECK (
    expiresAt > createdAt AND (
      (state = _ascii'pending' AND outcome IS NULL AND admittedAt IS NULL)
      OR (state = _ascii'admitted' AND outcome IS NOT NULL AND outcome = _ascii'admitted' AND admittedAt IS NOT NULL)
      OR (state IN (_ascii'suppressed',_ascii'expired') AND outcome IS NOT NULL AND outcome = state AND admittedAt IS NULL)
    )
  ) ENFORCED,
  CONSTRAINT web_push_events_enum_ck CHECK (
    kind IN (_ascii'referrer_request',_ascii'referrer_released',_ascii'seeker_accepted',_ascii'seeker_referred',_ascii'seeker_reopened',_ascii'seeker_held',_ascii'seeker_delivered',_ascii'seeker_reconfirm')
    AND state IN (_ascii'pending',_ascii'admitted',_ascii'suppressed',_ascii'expired')
    AND (outcome IS NULL OR outcome IN (_ascii'admitted',_ascii'suppressed',_ascii'expired'))
  ) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webPushDeliveries (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  eventId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subscriptionId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  bindingGeneration BIGINT UNSIGNED NOT NULL,
  state ENUM('pending','leased','submitting','accepted','unknown','rejected','suppressed','expired') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attemptCount TINYINT UNSIGNED NOT NULL DEFAULT 0,
  nextAttemptAt DATETIME(3) NOT NULL,
  leaseId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  leaseExpiresAt DATETIME(3) NULL,
  submissionAt DATETIME(3) NULL,
  terminalAt DATETIME(3) NULL,
  providerOutcome ENUM('accepted','unknown','rejected','endpoint_gone','retryable_rejection') CHARACTER SET ascii COLLATE ascii_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY web_push_deliveries_event_binding_unique (eventId, subscriptionId, bindingGeneration),
  KEY web_push_deliveries_claim_idx (state, nextAttemptAt, id),
  KEY web_push_deliveries_subscription_idx (subscriptionId),
  CONSTRAINT web_push_deliveries_event_fk FOREIGN KEY (eventId)
    REFERENCES webPushEvents (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT web_push_deliveries_subscription_fk FOREIGN KEY (subscriptionId)
    REFERENCES webPushSubscriptions (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT web_push_deliveries_attempts_ck CHECK (
    bindingGeneration BETWEEN 1 AND 9007199254740991 AND attemptCount BETWEEN 0 AND 3 AND (
      (state = _ascii'pending' AND attemptCount = 0)
      OR (state IN (_ascii'leased',_ascii'submitting',_ascii'accepted',_ascii'unknown',_ascii'rejected') AND attemptCount >= 1)
      OR state IN (_ascii'suppressed',_ascii'expired')
    )
  ) ENFORCED,
  CONSTRAINT web_push_deliveries_lease_ck CHECK (
    ((state IN (_ascii'leased',_ascii'submitting')) AND leaseId IS NOT NULL AND leaseExpiresAt IS NOT NULL)
    OR ((state NOT IN (_ascii'leased',_ascii'submitting')) AND leaseId IS NULL AND leaseExpiresAt IS NULL)
  ) ENFORCED,
  CONSTRAINT web_push_deliveries_terminal_ck CHECK (
    ((state IN (_ascii'pending',_ascii'leased',_ascii'submitting') AND terminalAt IS NULL)
      OR (state IN (_ascii'accepted',_ascii'unknown',_ascii'suppressed',_ascii'expired') AND terminalAt IS NOT NULL)
      OR (state = _ascii'rejected' AND (terminalAt IS NOT NULL OR (providerOutcome IS NOT NULL AND providerOutcome = _ascii'retryable_rejection' AND attemptCount < 3 AND terminalAt IS NULL))))
    AND ((state IN (_ascii'submitting',_ascii'accepted',_ascii'unknown',_ascii'rejected')) = (submissionAt IS NOT NULL))
  ) ENFORCED,
  CONSTRAINT web_push_deliveries_outcome_ck CHECK (
    (state IN (_ascii'pending',_ascii'submitting',_ascii'suppressed',_ascii'expired') AND providerOutcome IS NULL)
    OR (state = _ascii'leased' AND ((attemptCount = 1 AND providerOutcome IS NULL) OR (attemptCount > 1 AND providerOutcome IS NOT NULL AND providerOutcome = _ascii'retryable_rejection')))
    OR (state IN (_ascii'accepted',_ascii'unknown') AND providerOutcome IS NOT NULL AND providerOutcome = state)
    OR (state = _ascii'rejected' AND providerOutcome IS NOT NULL AND providerOutcome IN (_ascii'rejected',_ascii'endpoint_gone',_ascii'retryable_rejection'))
  ) ENFORCED,
  CONSTRAINT web_push_deliveries_time_ck CHECK (
    updatedAt >= createdAt AND nextAttemptAt >= createdAt AND (leaseExpiresAt IS NULL OR leaseExpiresAt > createdAt)
    AND (submissionAt IS NULL OR submissionAt >= createdAt)
    AND (terminalAt IS NULL OR (terminalAt >= createdAt AND (submissionAt IS NULL OR terminalAt >= submissionAt)))
  ) ENFORCED,
  CONSTRAINT web_push_deliveries_enum_ck CHECK (
    state IN (_ascii'pending',_ascii'leased',_ascii'submitting',_ascii'accepted',_ascii'unknown',_ascii'rejected',_ascii'suppressed',_ascii'expired')
    AND (providerOutcome IS NULL OR providerOutcome IN (_ascii'accepted',_ascii'unknown',_ascii'rejected',_ascii'endpoint_gone',_ascii'retryable_rejection'))
  ) ENFORCED
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
