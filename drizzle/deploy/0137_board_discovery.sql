-- 0137: SEARCH-board-discovery-migration. Empty additive storage only.
-- All four existing definitions are checked before any CREATE; partial installs
-- resume without resetting budgets, leases, proof state or source-wide backoff.
-- Incompatible storage raises a read-only JSON error, never a repair or ALTER.
-- Application UTC supplies every DATETIME(3). No activation or data writes.
-- JSON_TABLE comparisons avoid GROUP_CONCAT truncation and session tuning.

-- MySQL forbids CHECK references to AUTO_INCREMENT columns. Candidate id keeps
-- the exact BIGINT UNSIGNED AUTO_INCREMENT PK contract; safe positive generated
-- IDs must be validated fail-closed by the runtime store on every read/operation.
-- This DDL alone cannot prove that runtime guard. Other BIGINTs are bounded here.

SET @bd_schema = JSON_ARRAY(
  JSON_OBJECT('name', 'boardDiscoveryCandidates', 'columns', JSON_ARRAY(
    JSON_ARRAY('id', 'bigint unsigned', 'NO', NULL, 'auto_increment', NULL),
    JSON_ARRAY('source', 'enum(''common_crawl'',''wikidata'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('provider', 'varchar(20)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('token', 'varchar(63)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('boardUrl', 'varchar(2000)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('domain', 'varchar(255)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('name', 'varchar(160)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('entityId', 'varchar(21)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('employeeCount', 'bigint unsigned', 'YES', NULL, '', NULL),
    JSON_ARRAY('conflictBoardUrl', 'varchar(2000)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('conflictEntityId', 'varchar(21)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('firstSeen', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('lastSeen', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('lastTriedMonth', 'char(7)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('nextEligibleAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('outcome', 'enum(''pending'',''proving'',''proven'',''no_proof'',''source_unavailable'',''identity_conflict'')', 'NO', 'pending', '', 'ascii_bin'),
    JSON_ARRAY('liveJobCount', 'int unsigned', 'YES', NULL, '', NULL),
    JSON_ARRAY('liveJobObservedAt', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('resolvedDomain', 'varchar(255)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('resolvedName', 'varchar(160)', 'YES', NULL, '', 'utf8mb4_bin'),
    JSON_ARRAY('proofProvider', 'varchar(20)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('proofToken', 'varchar(63)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('proofBoardUrl', 'varchar(2000)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('leaseOwner', 'binary(16)', 'YES', NULL, '', NULL),
    JSON_ARRAY('leaseUntil', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('fence', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('lastError', 'enum(''policy_disallowed'',''http_403'',''http_429'',''http_503'',''network'',''invalid_schema'',''over_cap'',''storage'',''identity_conflict'',''no_proof'')', 'YES', NULL, '', 'ascii_bin')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('id')),
    JSON_ARRAY('bd_candidates_board_uq', 0, JSON_ARRAY('provider', 'token')),
    JSON_ARRAY('bd_candidates_domain_uq', 0, JSON_ARRAY('domain')),
    JSON_ARRAY('bd_candidates_due_idx', 1, JSON_ARRAY('outcome', 'nextEligibleAt', 'id'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('bd_candidates_board_uq', 'UNIQUE'),
    JSON_ARRAY('bd_candidates_domain_uq', 'UNIQUE'),
    JSON_ARRAY('bd_candidates_fence_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_employeeCount_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_branch_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_provider_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proofProvider_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_token_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proofToken_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_domain_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_resolvedDomain_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_entityId_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_conflictEntityId_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_boardUrl_length_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_conflictBoardUrl_length_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_name_length_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_resolvedName_length_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proofBoardUrl_length_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_month_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_seen_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_live_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_lease_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proving_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proof_pair_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_proven_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_board_proof_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_company_proof_ck', 'CHECK'),
    JSON_ARRAY('bd_candidates_conflict_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('bd_candidates_fence_ck', '(`fence` <= 9007199254740991)'),
    JSON_ARRAY('bd_candidates_employeeCount_ck', '((`employeeCount` is null) or (`employeeCount` <= 9007199254740991))'),
    JSON_ARRAY('bd_candidates_branch_ck', '(((`source` = _utf8mb4\\''common_crawl\\'') and (`provider` is not null) and (`token` is not null) and (`boardUrl` is not null) and (`domain` is null) and (`name` is null) and (`entityId` is null) and (`employeeCount` is null) and (`conflictEntityId` is null)) or ((`source` = _utf8mb4\\''wikidata\\'') and (`domain` is not null) and (`name` is not null) and (`entityId` is not null) and (`provider` is null) and (`token` is null) and (`boardUrl` is null) and (`conflictBoardUrl` is null)))'),
    JSON_ARRAY('bd_candidates_provider_ck', '((`provider` is null) or (`provider` in (_utf8mb4\\''greenhouse\\'',_utf8mb4\\''lever\\'',_utf8mb4\\''ashby\\'',_utf8mb4\\''workable\\'',_utf8mb4\\''personio\\'',_utf8mb4\\''teamtailor\\'',_utf8mb4\\''recruitee\\'')))'),
    JSON_ARRAY('bd_candidates_proofProvider_ck', '((`proofProvider` is null) or (`proofProvider` in (_utf8mb4\\''greenhouse\\'',_utf8mb4\\''lever\\'',_utf8mb4\\''ashby\\'',_utf8mb4\\''workable\\'',_utf8mb4\\''personio\\'',_utf8mb4\\''teamtailor\\'',_utf8mb4\\''recruitee\\'')))'),
    JSON_ARRAY('bd_candidates_token_ck', '((`token` is null) or (regexp_like(`token`,_utf8mb4\\''^[a-z0-9][a-z0-9-]{0,62}$\\'',_utf8mb4\\''c\\'') and (regexp_like(`token`,_utf8mb4\\''^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$\\'',_utf8mb4\\''c\\'') = 0)))'),
    JSON_ARRAY('bd_candidates_proofToken_ck', '((`proofToken` is null) or (regexp_like(`proofToken`,_utf8mb4\\''^[a-z0-9][a-z0-9-]{0,62}$\\'',_utf8mb4\\''c\\'') and (regexp_like(`proofToken`,_utf8mb4\\''^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$\\'',_utf8mb4\\''c\\'') = 0)))'),
    JSON_ARRAY('bd_candidates_domain_ck', '((`domain` is null) or (regexp_like(`domain`,_utf8mb4\\''^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$\\'',_utf8mb4\\''c\\'') and ((substring_index(`domain`,_utf8mb4\\''.\\'',-(1)) in (_utf8mb4\\''test\\'',_utf8mb4\\''example\\'',_utf8mb4\\''invalid\\'',_utf8mb4\\''localhost\\'',_utf8mb4\\''local\\'',_utf8mb4\\''internal\\'',_utf8mb4\\''onion\\'',_utf8mb4\\''arpa\\'')) = 0) and (regexp_like(`domain`,_utf8mb4\\''(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$\\'',_utf8mb4\\''c\\'') = 0)))'),
    JSON_ARRAY('bd_candidates_resolvedDomain_ck', '((`resolvedDomain` is null) or (regexp_like(`resolvedDomain`,_utf8mb4\\''^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$\\'',_utf8mb4\\''c\\'') and ((substring_index(`resolvedDomain`,_utf8mb4\\''.\\'',-(1)) in (_utf8mb4\\''test\\'',_utf8mb4\\''example\\'',_utf8mb4\\''invalid\\'',_utf8mb4\\''localhost\\'',_utf8mb4\\''local\\'',_utf8mb4\\''internal\\'',_utf8mb4\\''onion\\'',_utf8mb4\\''arpa\\'')) = 0) and (regexp_like(`resolvedDomain`,_utf8mb4\\''(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$\\'',_utf8mb4\\''c\\'') = 0)))'),
    JSON_ARRAY('bd_candidates_entityId_ck', '((`entityId` is null) or regexp_like(`entityId`,_utf8mb4\\''^Q[1-9][0-9]*$\\'',_utf8mb4\\''c\\''))'),
    JSON_ARRAY('bd_candidates_conflictEntityId_ck', '((`conflictEntityId` is null) or regexp_like(`conflictEntityId`,_utf8mb4\\''^Q[1-9][0-9]*$\\'',_utf8mb4\\''c\\''))'),
    JSON_ARRAY('bd_candidates_boardUrl_length_ck', '((`boardUrl` is null) or (char_length(trim(`boardUrl`)) > 0))'),
    JSON_ARRAY('bd_candidates_conflictBoardUrl_length_ck', '((`conflictBoardUrl` is null) or (char_length(trim(`conflictBoardUrl`)) > 0))'),
    JSON_ARRAY('bd_candidates_name_length_ck', '((`name` is null) or (char_length(trim(`name`)) > 0))'),
    JSON_ARRAY('bd_candidates_resolvedName_length_ck', '((`resolvedName` is null) or (char_length(trim(`resolvedName`)) > 0))'),
    JSON_ARRAY('bd_candidates_proofBoardUrl_length_ck', '((`proofBoardUrl` is null) or (char_length(trim(`proofBoardUrl`)) > 0))'),
    JSON_ARRAY('bd_candidates_month_ck', '((`lastTriedMonth` is null) or regexp_like(`lastTriedMonth`,_utf8mb4\\''^[0-9]{4}-(0[1-9]|1[0-2])$\\'',_utf8mb4\\''c\\''))'),
    JSON_ARRAY('bd_candidates_seen_ck', '(`firstSeen` <= `lastSeen`)'),
    JSON_ARRAY('bd_candidates_live_ck', '((`liveJobCount` is null) = (`liveJobObservedAt` is null))'),
    JSON_ARRAY('bd_candidates_lease_ck', '((`leaseOwner` is null) = (`leaseUntil` is null))'),
    JSON_ARRAY('bd_candidates_proving_ck', '(((`outcome` = _utf8mb4\\''proving\\'') = 0) or (`leaseOwner` is not null))'),
    JSON_ARRAY('bd_candidates_proof_pair_ck', '(((`resolvedDomain` is null) and (`resolvedName` is null) and (`proofProvider` is null) and (`proofToken` is null) and (`proofBoardUrl` is null)) or ((`resolvedDomain` is not null) and (`resolvedName` is not null) and (`proofProvider` is not null) and (`proofToken` is not null) and (`proofBoardUrl` is not null)))'),
    JSON_ARRAY('bd_candidates_proven_ck', '(((`outcome` = _utf8mb4\\''proven\\'') = 0) or (`resolvedDomain` is not null))'),
    JSON_ARRAY('bd_candidates_board_proof_ck', '((`proofProvider` is null) or (`source` = _utf8mb4\\''wikidata\\'') or ((`provider` = `proofProvider`) and (`token` = `proofToken`) and (`boardUrl` = `proofBoardUrl`)))'),
    JSON_ARRAY('bd_candidates_company_proof_ck', '((`resolvedDomain` is null) or (`source` = _utf8mb4\\''common_crawl\\'') or (`domain` = `resolvedDomain`))'),
    JSON_ARRAY('bd_candidates_conflict_ck', '((((`outcome` = _utf8mb4\\''identity_conflict\\'') = 0) and (`conflictBoardUrl` is null) and (`conflictEntityId` is null)) or ((`outcome` = _utf8mb4\\''identity_conflict\\'') and (`leaseOwner` is null) and (`resolvedDomain` is null) and (((`source` = _utf8mb4\\''common_crawl\\'') and (`conflictBoardUrl` is not null) and (`boardUrl` <> `conflictBoardUrl`)) or ((`source` = _utf8mb4\\''wikidata\\'') and (`conflictEntityId` is not null) and (`entityId` <> `conflictEntityId`)))))')
  )),
  JSON_OBJECT('name', 'boardDiscoveryMonths', 'columns', JSON_ARRAY(
    JSON_ARRAY('source', 'enum(''common_crawl'',''wikidata'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('month', 'char(7)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('requestsUsed', 'smallint unsigned', 'NO', '0', '', NULL)
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('source', 'month'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('bd_months_month_ck', 'CHECK'),
    JSON_ARRAY('bd_months_requests_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('bd_months_month_ck', 'regexp_like(`month`,_utf8mb4\\''^[0-9]{4}-(0[1-9]|1[0-2])$\\'',_utf8mb4\\''c\\'')'),
    JSON_ARRAY('bd_months_requests_ck', '(`requestsUsed` <= 100)')
  )),
  JSON_OBJECT('name', 'boardDiscoveryCursors', 'columns', JSON_ARRAY(
    JSON_ARRAY('source', 'enum(''common_crawl'',''wikidata'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('month', 'char(7)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('scope', 'varchar(80)', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('collectionId', 'char(15)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('collectionEndpoint', 'varchar(100)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('totalPages', 'bigint unsigned', 'YES', NULL, '', NULL),
    JSON_ARRAY('nextPage', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('dataDispatches', 'tinyint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('retryCount', 'tinyint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('version', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('state', 'enum(''pending'',''reading'',''complete'',''capped'',''source_unavailable'')', 'NO', 'pending', '', 'ascii_bin')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('source', 'month', 'scope'))
  ), 'fks', JSON_ARRAY(JSON_ARRAY('bd_cursors_month_fk', 1, 'source', 'boardDiscoveryMonths', 'source'), JSON_ARRAY('bd_cursors_month_fk', 2, 'month', 'boardDiscoveryMonths', 'month')), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('bd_cursors_month_fk', 'FOREIGN KEY'),
    JSON_ARRAY('bd_cursors_month_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_scope_length_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_collectionId_length_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_collectionEndpoint_length_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_collection_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_totalPages_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_nextPage_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_version_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_page_bound_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_dispatches_ck', 'CHECK'),
    JSON_ARRAY('bd_cursors_retries_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('bd_cursors_month_ck', 'regexp_like(`month`,_utf8mb4\\''^[0-9]{4}-(0[1-9]|1[0-2])$\\'',_utf8mb4\\''c\\'')'),
    JSON_ARRAY('bd_cursors_scope_length_ck', '((`scope` is null) or (char_length(trim(`scope`)) > 0))'),
    JSON_ARRAY('bd_cursors_collectionId_length_ck', '((`collectionId` is null) or (char_length(trim(`collectionId`)) > 0))'),
    JSON_ARRAY('bd_cursors_collectionEndpoint_length_ck', '((`collectionEndpoint` is null) or (char_length(trim(`collectionEndpoint`)) > 0))'),
    JSON_ARRAY('bd_cursors_collection_ck', '((`collectionId` is null) = (`collectionEndpoint` is null))'),
    JSON_ARRAY('bd_cursors_totalPages_ck', '((`totalPages` is null) or (`totalPages` <= 9007199254740991))'),
    JSON_ARRAY('bd_cursors_nextPage_ck', '(`nextPage` <= 9007199254740991)'),
    JSON_ARRAY('bd_cursors_version_ck', '(`version` <= 9007199254740991)'),
    JSON_ARRAY('bd_cursors_page_bound_ck', '((`totalPages` is null) or (`nextPage` <= `totalPages`))'),
    JSON_ARRAY('bd_cursors_dispatches_ck', '(`dataDispatches` <= 10)'),
    JSON_ARRAY('bd_cursors_retries_ck', '(`retryCount` <= 3)')
  )),
  JSON_OBJECT('name', 'boardDiscoverySources', 'columns', JSON_ARRAY(
    JSON_ARRAY('source', 'enum(''common_crawl'',''wikidata'')', 'NO', NULL, '', 'ascii_bin'),
    JSON_ARRAY('leaseOwner', 'binary(16)', 'YES', NULL, '', NULL),
    JSON_ARRAY('leaseUntil', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('fence', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('nextDispatchAt', 'datetime(3)', 'NO', NULL, '', NULL),
    JSON_ARRAY('backoffUntil', 'datetime(3)', 'YES', NULL, '', NULL),
    JSON_ARRAY('requestSequence', 'bigint unsigned', 'NO', '0', '', NULL),
    JSON_ARRAY('inflightMonth', 'char(7)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('inflightScope', 'varchar(80)', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('inflightPage', 'bigint unsigned', 'YES', NULL, '', NULL),
    JSON_ARRAY('inflightKind', 'enum(''metadata'',''count'',''page'')', 'YES', NULL, '', 'ascii_bin'),
    JSON_ARRAY('lastError', 'enum(''policy_disallowed'',''http_403'',''http_429'',''http_503'',''network'',''invalid_schema'',''over_cap'',''storage'',''identity_conflict'',''no_proof'')', 'YES', NULL, '', 'ascii_bin')
  ), 'indexes', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 0, JSON_ARRAY('source'))
  ), 'fks', JSON_ARRAY(), 'constraints', JSON_ARRAY(
    JSON_ARRAY('PRIMARY', 'PRIMARY KEY'),
    JSON_ARRAY('bd_sources_lease_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_fence_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_requestSequence_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_inflightPage_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_month_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_inflightScope_length_ck', 'CHECK'),
    JSON_ARRAY('bd_sources_inflight_ck', 'CHECK')
  ), 'checks', JSON_ARRAY(
    JSON_ARRAY('bd_sources_lease_ck', '((`leaseOwner` is null) = (`leaseUntil` is null))'),
    JSON_ARRAY('bd_sources_fence_ck', '(`fence` <= 9007199254740991)'),
    JSON_ARRAY('bd_sources_requestSequence_ck', '(`requestSequence` <= 9007199254740991)'),
    JSON_ARRAY('bd_sources_inflightPage_ck', '((`inflightPage` is null) or (`inflightPage` <= 9007199254740991))'),
    JSON_ARRAY('bd_sources_month_ck', '((`inflightMonth` is null) or regexp_like(`inflightMonth`,_utf8mb4\\''^[0-9]{4}-(0[1-9]|1[0-2])$\\'',_utf8mb4\\''c\\''))'),
    JSON_ARRAY('bd_sources_inflightScope_length_ck', '((`inflightScope` is null) or (char_length(trim(`inflightScope`)) > 0))'),
    JSON_ARRAY('bd_sources_inflight_ck', '(((`inflightKind` is null) and (`inflightMonth` is null) and (`inflightScope` is null) and (`inflightPage` is null)) or ((`inflightKind` is not null) and (`inflightMonth` is not null) and (`inflightScope` is not null) and (((`inflightKind` = _utf8mb4\\''page\\'') and (`inflightPage` is not null)) or ((`inflightKind` in (_utf8mb4\\''metadata\\'',_utf8mb4\\''count\\'')) and (`inflightPage` is null)))))')
  ))
);

SET @bd_environment_mismatch = IF(DATABASE() IS NULL, 1, 0);
SELECT COUNT(*) INTO @bd_table_mismatch
FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e
JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
WHERE t.TABLE_TYPE <> 'BASE TABLE' OR t.ENGINE <> 'InnoDB'
  OR NOT (BINARY t.TABLE_COLLATION <=> BINARY 'utf8mb4_bin');

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.columns[*]' COLUMNS (
      ordinal_position FOR ORDINALITY, column_name VARCHAR(64) PATH '$[0]', column_type VARCHAR(512) PATH '$[1]',
      nullable VARCHAR(3) PATH '$[2]', default_value VARCHAR(190) PATH '$[3]', extra VARCHAR(64) PATH '$[4]',
      collation_name VARCHAR(64) PATH '$[5]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.COLUMNS AS c
  JOIN JSON_TABLE(@bd_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE c.COLUMN_NAME IS NULL OR c.ORDINAL_POSITION <> e.ordinal_position
      OR BINARY c.COLUMN_TYPE <> BINARY e.column_type OR c.IS_NULLABLE <> e.nullable
      OR NOT (BINARY c.COLUMN_DEFAULT <=> BINARY e.default_value) OR BINARY c.EXTRA <> BINARY e.extra
      OR NOT (BINARY c.COLLATION_NAME <=> BINARY e.collation_name)
      OR NOT (BINARY c.CHARACTER_SET_NAME <=> BINARY CASE e.collation_name
        WHEN 'ascii_bin' THEN 'ascii' WHEN 'utf8mb4_bin' THEN 'utf8mb4' ELSE NULL END)
      OR NOT (c.DATETIME_PRECISION <=> IF(e.column_type = 'datetime(3)', 3, NULL))
      OR NOT (BINARY c.GENERATION_EXPRESSION <=> BINARY ''))
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.COLUMN_NAME = BINARY e.column_name
    WHERE e.column_name IS NULL)
INTO @bd_column_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.indexes[*]' COLUMNS (
      index_name VARCHAR(64) PATH '$[0]', non_unique INT PATH '$[1]',
      NESTED PATH '$[2][*]' COLUMNS (seq_in_index FOR ORDINALITY, column_name VARCHAR(64) PATH '$')
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT s.* FROM information_schema.STATISTICS AS s
  JOIN JSON_TABLE(@bd_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON s.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS s
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE s.INDEX_NAME IS NULL OR NOT (BINARY s.COLUMN_NAME <=> BINARY e.column_name)
      OR s.NON_UNIQUE <> e.non_unique OR s.INDEX_TYPE <> 'BTREE' OR NOT (s.COLLATION <=> 'A')
      OR s.SUB_PART IS NOT NULL OR s.IS_VISIBLE <> 'YES' OR s.EXPRESSION IS NOT NULL)
  + (SELECT COUNT(*) FROM actual AS s LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY s.TABLE_NAME = BINARY e.table_name, BINARY LOWER(s.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY s.INDEX_NAME = BINARY e.index_name AND s.SEQ_IN_INDEX = e.seq_in_index
    WHERE e.index_name IS NULL)
INTO @bd_index_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (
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
  JOIN JSON_TABLE(@bd_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON k.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY k.TABLE_NAME = BINARY e.table_name, BINARY LOWER(k.TABLE_NAME) = BINARY LOWER(e.table_name))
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
INTO @bd_fk_mismatch;

WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.constraints[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', constraint_type VARCHAR(64) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
), actual AS (
  SELECT c.* FROM information_schema.TABLE_CONSTRAINTS AS c
  JOIN JSON_TABLE(@bd_schema, '$[*]' COLUMNS (table_name VARCHAR(64) PATH '$.name')) AS e ON c.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT (SELECT COUNT(*) FROM expected AS e LEFT JOIN actual AS c
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CONSTRAINT_TYPE <> BINARY e.constraint_type OR c.ENFORCED <> 'YES')
  + (SELECT COUNT(*) FROM actual AS c LEFT JOIN expected AS e
    ON IF(@@lower_case_table_names = 0, BINARY c.TABLE_NAME = BINARY e.table_name, BINARY LOWER(c.TABLE_NAME) = BINARY LOWER(e.table_name)) AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
    WHERE e.constraint_name IS NULL)
INTO @bd_constraint_mismatch;

-- Compare MySQL 8 canonical CHECK text exactly. Preserve literals, identifier
-- case, operators and grouping; no SQL expression parser in the migration.
-- A server-version representation change refuses safely for explicit review.
WITH expected AS (
  SELECT e.* FROM JSON_TABLE(@bd_schema, '$[*]' COLUMNS (
    table_name VARCHAR(64) PATH '$.name', NESTED PATH '$.checks[*]' COLUMNS (
      constraint_name VARCHAR(64) PATH '$[0]', expression_text VARCHAR(8192) PATH '$[1]'
    ))) AS e JOIN information_schema.TABLES AS t ON t.TABLE_SCHEMA = DATABASE() AND IF(@@lower_case_table_names = 0, BINARY t.TABLE_NAME = BINARY e.table_name, BINARY LOWER(t.TABLE_NAME) = BINARY LOWER(e.table_name))
)
SELECT COUNT(*) INTO @bd_check_definition_mismatch
FROM expected AS e LEFT JOIN information_schema.CHECK_CONSTRAINTS AS c
  ON c.CONSTRAINT_SCHEMA = DATABASE() AND BINARY c.CONSTRAINT_NAME = BINARY e.constraint_name
WHERE c.CONSTRAINT_NAME IS NULL OR BINARY c.CHECK_CLAUSE <> BINARY e.expression_text;

-- Fail before all DDL if any existing target differs from the frozen contract.
SET @bd_ddl = IF(COALESCE(@bd_environment_mismatch + @bd_table_mismatch + @bd_column_mismatch
  + @bd_index_mismatch + @bd_fk_mismatch + @bd_constraint_mismatch + @bd_check_definition_mismatch, 1) = 0,
  'SELECT 1', 'SELECT JSON_EXTRACT(''boardDiscovery schema incompatible with SEARCH-board-discovery-migration 0137'', ''$'')');
PREPARE bd_stmt FROM @bd_ddl;
EXECUTE bd_stmt;
DEALLOCATE PREPARE bd_stmt;

CREATE TABLE IF NOT EXISTS boardDiscoveryCandidates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  source ENUM('common_crawl','wikidata') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  token VARCHAR(63) CHARACTER SET ascii COLLATE ascii_bin NULL,
  boardUrl VARCHAR(2000) CHARACTER SET ascii COLLATE ascii_bin NULL,
  domain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  name VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  entityId VARCHAR(21) CHARACTER SET ascii COLLATE ascii_bin NULL,
  employeeCount BIGINT UNSIGNED NULL,
  conflictBoardUrl VARCHAR(2000) CHARACTER SET ascii COLLATE ascii_bin NULL,
  conflictEntityId VARCHAR(21) CHARACTER SET ascii COLLATE ascii_bin NULL,
  firstSeen DATETIME(3) NOT NULL,
  lastSeen DATETIME(3) NOT NULL,
  lastTriedMonth CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL,
  nextEligibleAt DATETIME(3) NOT NULL,
  outcome ENUM('pending','proving','proven','no_proof','source_unavailable','identity_conflict') CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'pending',
  liveJobCount INT UNSIGNED NULL,
  liveJobObservedAt DATETIME(3) NULL,
  resolvedDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  resolvedName VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  proofProvider VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  proofToken VARCHAR(63) CHARACTER SET ascii COLLATE ascii_bin NULL,
  proofBoardUrl VARCHAR(2000) CHARACTER SET ascii COLLATE ascii_bin NULL,
  leaseOwner BINARY(16) NULL,
  leaseUntil DATETIME(3) NULL,
  fence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  lastError ENUM('policy_disallowed','http_403','http_429','http_503','network','invalid_schema','over_cap','storage','identity_conflict','no_proof') CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  UNIQUE KEY bd_candidates_board_uq (provider, token),
  UNIQUE KEY bd_candidates_domain_uq (domain),
  KEY bd_candidates_due_idx (outcome, nextEligibleAt, id),
  CONSTRAINT bd_candidates_fence_ck CHECK ((fence <= 9007199254740991)),
  CONSTRAINT bd_candidates_employeeCount_ck CHECK (((employeeCount IS NULL) OR (employeeCount <= 9007199254740991))),
  CONSTRAINT bd_candidates_branch_ck CHECK ((((source = 'common_crawl') AND (provider IS NOT NULL) AND (token IS NOT NULL) AND (boardUrl IS NOT NULL) AND (domain IS NULL) AND (name IS NULL) AND (entityId IS NULL) AND (employeeCount IS NULL) AND (conflictEntityId IS NULL)) OR ((source = 'wikidata') AND (domain IS NOT NULL) AND (name IS NOT NULL) AND (entityId IS NOT NULL) AND (provider IS NULL) AND (token IS NULL) AND (boardUrl IS NULL) AND (conflictBoardUrl IS NULL)))),
  CONSTRAINT bd_candidates_provider_ck CHECK (((provider IS NULL) OR (provider IN ('greenhouse', 'lever', 'ashby', 'workable', 'personio', 'teamtailor', 'recruitee')))),
  CONSTRAINT bd_candidates_proofProvider_ck CHECK (((proofProvider IS NULL) OR (proofProvider IN ('greenhouse', 'lever', 'ashby', 'workable', 'personio', 'teamtailor', 'recruitee')))),
  CONSTRAINT bd_candidates_token_ck CHECK (((token IS NULL) OR (REGEXP_LIKE(token, '^[a-z0-9][a-z0-9-]{0,62}$', 'c') AND (REGEXP_LIKE(token, '^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$', 'c') = 0)))),
  CONSTRAINT bd_candidates_proofToken_ck CHECK (((proofToken IS NULL) OR (REGEXP_LIKE(proofToken, '^[a-z0-9][a-z0-9-]{0,62}$', 'c') AND (REGEXP_LIKE(proofToken, '^(www|api|app|apply|jobs|careers|help|support|status|blog|static|cdn|assets|login|embed|j|v0|v1|posting-api|postings)$', 'c') = 0)))),
  CONSTRAINT bd_candidates_domain_ck CHECK (((domain IS NULL) OR (REGEXP_LIKE(domain, '^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$', 'c') AND ((SUBSTRING_INDEX(domain, '.', -1) IN ('test', 'example', 'invalid', 'localhost', 'local', 'internal', 'onion', 'arpa')) = 0) AND (REGEXP_LIKE(domain, '(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$', 'c') = 0)))),
  CONSTRAINT bd_candidates_resolvedDomain_ck CHECK (((resolvedDomain IS NULL) OR (REGEXP_LIKE(resolvedDomain, '^(?=.{4,255}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$', 'c') AND ((SUBSTRING_INDEX(resolvedDomain, '.', -1) IN ('test', 'example', 'invalid', 'localhost', 'local', 'internal', 'onion', 'arpa')) = 0) AND (REGEXP_LIKE(resolvedDomain, '(^|[.])(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|aol|protonmail|gmx|zohomail|yandex|rediffmail|rediff|tutanota|fastmail|qq|163|126|naver|daum|seznam|mailinator|guerrillamail|yopmail)([.][a-z]{2,3}){1,2}$', 'c') = 0)))),
  CONSTRAINT bd_candidates_entityId_ck CHECK (((entityId IS NULL) OR REGEXP_LIKE(entityId, '^Q[1-9][0-9]*$', 'c'))),
  CONSTRAINT bd_candidates_conflictEntityId_ck CHECK (((conflictEntityId IS NULL) OR REGEXP_LIKE(conflictEntityId, '^Q[1-9][0-9]*$', 'c'))),
  CONSTRAINT bd_candidates_boardUrl_length_ck CHECK (((boardUrl IS NULL) OR (CHAR_LENGTH(TRIM(boardUrl)) > 0))),
  CONSTRAINT bd_candidates_conflictBoardUrl_length_ck CHECK (((conflictBoardUrl IS NULL) OR (CHAR_LENGTH(TRIM(conflictBoardUrl)) > 0))),
  CONSTRAINT bd_candidates_name_length_ck CHECK (((name IS NULL) OR (CHAR_LENGTH(TRIM(name)) > 0))),
  CONSTRAINT bd_candidates_resolvedName_length_ck CHECK (((resolvedName IS NULL) OR (CHAR_LENGTH(TRIM(resolvedName)) > 0))),
  CONSTRAINT bd_candidates_proofBoardUrl_length_ck CHECK (((proofBoardUrl IS NULL) OR (CHAR_LENGTH(TRIM(proofBoardUrl)) > 0))),
  CONSTRAINT bd_candidates_month_ck CHECK (((lastTriedMonth IS NULL) OR REGEXP_LIKE(lastTriedMonth, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c'))),
  CONSTRAINT bd_candidates_seen_ck CHECK ((firstSeen <= lastSeen)),
  CONSTRAINT bd_candidates_live_ck CHECK (((liveJobCount IS NULL) = (liveJobObservedAt IS NULL))),
  CONSTRAINT bd_candidates_lease_ck CHECK (((leaseOwner IS NULL) = (leaseUntil IS NULL))),
  CONSTRAINT bd_candidates_proving_ck CHECK ((((outcome = 'proving') = 0) OR (leaseOwner IS NOT NULL))),
  CONSTRAINT bd_candidates_proof_pair_ck CHECK ((((resolvedDomain IS NULL) AND (resolvedName IS NULL) AND (proofProvider IS NULL) AND (proofToken IS NULL) AND (proofBoardUrl IS NULL)) OR ((resolvedDomain IS NOT NULL) AND (resolvedName IS NOT NULL) AND (proofProvider IS NOT NULL) AND (proofToken IS NOT NULL) AND (proofBoardUrl IS NOT NULL)))),
  CONSTRAINT bd_candidates_proven_ck CHECK ((((outcome = 'proven') = 0) OR (resolvedDomain IS NOT NULL))),
  CONSTRAINT bd_candidates_board_proof_ck CHECK (((proofProvider IS NULL) OR (source = 'wikidata') OR ((provider = proofProvider) AND (token = proofToken) AND (boardUrl = proofBoardUrl)))),
  CONSTRAINT bd_candidates_company_proof_ck CHECK (((resolvedDomain IS NULL) OR (source = 'common_crawl') OR (domain = resolvedDomain))),
  CONSTRAINT bd_candidates_conflict_ck CHECK (((((outcome = 'identity_conflict') = 0) AND (conflictBoardUrl IS NULL) AND (conflictEntityId IS NULL)) OR ((outcome = 'identity_conflict') AND (leaseOwner IS NULL) AND (resolvedDomain IS NULL) AND (((source = 'common_crawl') AND (conflictBoardUrl IS NOT NULL) AND (boardUrl <> conflictBoardUrl)) OR ((source = 'wikidata') AND (conflictEntityId IS NOT NULL) AND (entityId <> conflictEntityId))))))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS boardDiscoveryMonths (
  source ENUM('common_crawl','wikidata') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  month CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  requestsUsed SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (source, month),
  CONSTRAINT bd_months_month_ck CHECK (REGEXP_LIKE(month, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c')),
  CONSTRAINT bd_months_requests_ck CHECK ((requestsUsed <= 100))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS boardDiscoveryCursors (
  source ENUM('common_crawl','wikidata') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  month CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  scope VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  collectionId CHAR(15) CHARACTER SET ascii COLLATE ascii_bin NULL,
  collectionEndpoint VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
  totalPages BIGINT UNSIGNED NULL,
  nextPage BIGINT UNSIGNED NOT NULL DEFAULT 0,
  dataDispatches TINYINT UNSIGNED NOT NULL DEFAULT 0,
  retryCount TINYINT UNSIGNED NOT NULL DEFAULT 0,
  version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  state ENUM('pending','reading','complete','capped','source_unavailable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'pending',
  PRIMARY KEY (source, month, scope),
  CONSTRAINT bd_cursors_month_fk FOREIGN KEY (source, month)
    REFERENCES boardDiscoveryMonths (source, month) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT bd_cursors_month_ck CHECK (REGEXP_LIKE(month, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c')),
  CONSTRAINT bd_cursors_scope_length_ck CHECK (((scope IS NULL) OR (CHAR_LENGTH(TRIM(scope)) > 0))),
  CONSTRAINT bd_cursors_collectionId_length_ck CHECK (((collectionId IS NULL) OR (CHAR_LENGTH(TRIM(collectionId)) > 0))),
  CONSTRAINT bd_cursors_collectionEndpoint_length_ck CHECK (((collectionEndpoint IS NULL) OR (CHAR_LENGTH(TRIM(collectionEndpoint)) > 0))),
  CONSTRAINT bd_cursors_collection_ck CHECK (((collectionId IS NULL) = (collectionEndpoint IS NULL))),
  CONSTRAINT bd_cursors_totalPages_ck CHECK (((totalPages IS NULL) OR (totalPages <= 9007199254740991))),
  CONSTRAINT bd_cursors_nextPage_ck CHECK ((nextPage <= 9007199254740991)),
  CONSTRAINT bd_cursors_version_ck CHECK ((version <= 9007199254740991)),
  CONSTRAINT bd_cursors_page_bound_ck CHECK (((totalPages IS NULL) OR (nextPage <= totalPages))),
  CONSTRAINT bd_cursors_dispatches_ck CHECK ((dataDispatches <= 10)),
  CONSTRAINT bd_cursors_retries_ck CHECK ((retryCount <= 3))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS boardDiscoverySources (
  source ENUM('common_crawl','wikidata') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  leaseOwner BINARY(16) NULL,
  leaseUntil DATETIME(3) NULL,
  fence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  nextDispatchAt DATETIME(3) NOT NULL,
  backoffUntil DATETIME(3) NULL,
  requestSequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  inflightMonth CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL,
  inflightScope VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NULL,
  inflightPage BIGINT UNSIGNED NULL,
  inflightKind ENUM('metadata','count','page') CHARACTER SET ascii COLLATE ascii_bin NULL,
  lastError ENUM('policy_disallowed','http_403','http_429','http_503','network','invalid_schema','over_cap','storage','identity_conflict','no_proof') CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (source),
  CONSTRAINT bd_sources_lease_ck CHECK (((leaseOwner IS NULL) = (leaseUntil IS NULL))),
  CONSTRAINT bd_sources_fence_ck CHECK ((fence <= 9007199254740991)),
  CONSTRAINT bd_sources_requestSequence_ck CHECK ((requestSequence <= 9007199254740991)),
  CONSTRAINT bd_sources_inflightPage_ck CHECK (((inflightPage IS NULL) OR (inflightPage <= 9007199254740991))),
  CONSTRAINT bd_sources_month_ck CHECK (((inflightMonth IS NULL) OR REGEXP_LIKE(inflightMonth, '^[0-9]{4}-(0[1-9]|1[0-2])$', 'c'))),
  CONSTRAINT bd_sources_inflightScope_length_ck CHECK (((inflightScope IS NULL) OR (CHAR_LENGTH(TRIM(inflightScope)) > 0))),
  CONSTRAINT bd_sources_inflight_ck CHECK ((((inflightKind IS NULL) AND (inflightMonth IS NULL) AND (inflightScope IS NULL) AND (inflightPage IS NULL)) OR ((inflightKind IS NOT NULL) AND (inflightMonth IS NOT NULL) AND (inflightScope IS NOT NULL) AND (((inflightKind = 'page') AND (inflightPage IS NOT NULL)) OR ((inflightKind IN ('metadata', 'count')) AND (inflightPage IS NULL))))))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
