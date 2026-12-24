-- 0174: ATS-EMPLOYER-store (D-179, D-553). Additive employer ATS connection and submission
-- receipt storage only; ATS_EMPLOYER_SUBMIT_ENABLED stays false until ATS-EMPLOYER-release. No
-- backfill, seed, route, network call, agreement, money, login or notification write happens here.
--
-- atsEmployerConnections: one employer-authorized ATS workspace per (company, provider, workspace).
-- The employer's consent record (who connected, when, agreement version) is stored beside the
-- opaque credentialRef; the credential payload itself is only credentialCiphertext, AES-256-GCM
-- sealed by the server-only ATS_CREDENTIALS_KEY with a fresh nonce per record (`v1:<iv>:<data>`)
-- and never stored in plaintext. A revoked connection clears both credential columns. No candidate
-- data, token, email or money column exists.
--
-- atsEmployerSubmissions: the minimal receipt for one accepted referral submission (acceptance
-- checked by the store): one row per referralRequest, deterministic idempotencyKeyHash, field
-- digest, two-sided consent timestamps/fields/withdrawal, closed state and error code, bounded
-- attempt count, lease fields for one in-flight submission per connection, optional nextAttemptAt
-- for safe reconcile retry, and provider ids after acknowledgement. It never stores a resume, form
-- payload, candidate email, token or raw provider body. The composite connection FK guarantees the
-- submission's company and provider match its connection. All timestamps are application-supplied
-- UTC DATETIME(3) values, never database NOW().
--
-- The full definition of every existing target is checked before any CREATE; a drifted install
-- fails through a read-only JSON error without repairing or rewriting anything. Compatible partial
-- installs resume by creating only missing tables. Safe to apply twice. Rollback retains these
-- tables and their rows; repair is forward.

-- The exact column signature below exceeds MySQL's 1024-byte group_concat default.
SET SESSION group_concat_max_len = 1048576;

SET @ats_connections_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerConnections');
SET @ats_submissions_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerSubmissions');

SET @ats_parent_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'companies' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'companies' AND COLUMN_NAME = 'id' AND COLUMN_TYPE = 'int'
    AND IS_NULLABLE = 'NO' AND EXTRA IN ('', 'auto_increment') AND COALESCE(GENERATION_EXPRESSION, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companies' AND INDEX_NAME = 'PRIMARY')
    = BINARY 'PRIMARY:1:id:0'
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'users' AND COLUMN_NAME = 'id' AND COLUMN_TYPE = 'int'
    AND IS_NULLABLE = 'NO' AND EXTRA IN ('', 'auto_increment') AND COALESCE(GENERATION_EXPRESSION, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'PRIMARY')
    = BINARY 'PRIMARY:1:id:0'
  AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralRequests' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'id' AND COLUMN_TYPE = 'int'
    AND IS_NULLABLE = 'NO' AND EXTRA IN ('', 'auto_increment') AND COALESCE(GENERATION_EXPRESSION, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND INDEX_NAME = 'PRIMARY')
    = BINARY 'PRIMARY:1:id:0'
);

SET @ats_connections_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'atsEmployerConnections' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerConnections')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;companyId|int|NO|<null>||;provider|enum(''greenhouse'',''ashby'',''lever'',''workable'')|NO|<null>||ascii_bin;workspaceId|varchar(200)|NO|<null>||utf8mb4_bin;companyDomain|varchar(253)|NO|<null>||ascii_bin;scopesJson|text|NO|<null>||utf8mb4_bin;connectedByUserId|int|NO|<null>||;connectedByEmail|varchar(254)|NO|<null>||utf8mb4_bin;consentAgreedAt|datetime(3)|NO|<null>||;agreementVersion|varchar(80)|NO|<null>||utf8mb4_bin;status|enum(''active'',''needs_reauth'',''scope_missing'',''revoked'')|NO|<null>||ascii_bin;lastVerifiedAt|datetime(3)|NO|<null>||;credentialRef|varchar(200)|YES|<null>||utf8mb4_bin;credentialCiphertext|text|YES|<null>||utf8mb4_bin;createdAt|datetime(3)|NO|<null>||;updatedAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerConnections')
    = BINARY 'PRIMARY:1:id:0;atsEmployerConnections_company_status_idx:1:companyId:1;atsEmployerConnections_company_status_idx:2:provider:1;atsEmployerConnections_company_status_idx:3:status:1;atsEmployerConnections_company_status_idx:4:id:1;atsEmployerConnections_connected_by_idx:1:connectedByUserId:1;atsEmployerConnections_connected_by_idx:2:companyId:1;atsEmployerConnections_credentialRef_uq:1:credentialRef:0;atsEmployerConnections_identity_uq:1:id:0;atsEmployerConnections_identity_uq:2:companyId:0;atsEmployerConnections_identity_uq:3:provider:0;atsEmployerConnections_scope_uq:1:companyId:0;atsEmployerConnections_scope_uq:2:provider:0;atsEmployerConnections_scope_uq:3:workspaceId:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'atsEmployerConnections' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'atsEmployerConnections_company_fk:companyId:companies:id:RESTRICT:RESTRICT;atsEmployerConnections_connected_by_fk:connectedByUserId:users:id:RESTRICT:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerConnections' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'atsEmployerConnections_credential_ck;atsEmployerConnections_ids_ck;atsEmployerConnections_text_ck;atsEmployerConnections_time_ck'
);

SET @ats_submissions_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'atsEmployerSubmissions' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerSubmissions')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;companyId|int|NO|<null>||;connectionId|int unsigned|NO|<null>||;referralRequestId|int|NO|<null>||;provider|enum(''greenhouse'',''ashby'',''lever'',''workable'')|NO|<null>||ascii_bin;atsJobId|varchar(200)|NO|<null>||utf8mb4_bin;atsCandidateId|varchar(200)|YES|<null>||utf8mb4_bin;atsApplicationId|varchar(200)|YES|<null>||utf8mb4_bin;atsReferralId|varchar(200)|YES|<null>||utf8mb4_bin;idempotencyKeyHash|char(64)|NO|<null>||ascii_bin;fieldsDigest|char(64)|NO|<null>||ascii_bin;state|enum(''queued'',''sending'',''sent'',''failed'',''needs_reauth'',''reconcile_pending'')|NO|<null>||ascii_bin;errorCode|enum(''auth_expired'',''connection_not_active'',''duplicate_application'',''form_field_missing'',''job_closed'',''job_company_mismatch'',''job_not_found'',''permission_denied'',''provider_unavailable'',''provider_unsupported'',''rate_limited'',''referrer_not_matched'',''request_not_accepted'',''scope_missing'',''seeker_consent_missing'',''validation_failed'')|YES|<null>||ascii_bin;attemptCount|int|NO|0||;referrerActionAt|datetime(3)|NO|<null>||;seekerApprovedAt|datetime(3)|NO|<null>||;approvedFieldsJson|text|NO|<null>||utf8mb4_bin;seekerWithdrawnAt|datetime(3)|YES|<null>||;leaseOwner|varchar(64)|YES|<null>||ascii_bin;leaseExpiresAt|datetime(3)|YES|<null>||;nextAttemptAt|datetime(3)|YES|<null>||;sentAt|datetime(3)|YES|<null>||;createdAt|datetime(3)|NO|<null>||;updatedAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerSubmissions')
    = BINARY 'PRIMARY:1:id:0;atsEmployerSubmissions_company_state_idx:1:companyId:1;atsEmployerSubmissions_company_state_idx:2:state:1;atsEmployerSubmissions_company_state_idx:3:updatedAt:1;atsEmployerSubmissions_company_state_idx:4:id:1;atsEmployerSubmissions_connection_company_idx:1:connectionId:1;atsEmployerSubmissions_connection_company_idx:2:companyId:1;atsEmployerSubmissions_connection_company_idx:3:provider:1;atsEmployerSubmissions_idempotency_uq:1:idempotencyKeyHash:0;atsEmployerSubmissions_request_uq:1:referralRequestId:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'atsEmployerSubmissions' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'atsEmployerSubmissions_connection_fk:connectionId:atsEmployerConnections:id:CASCADE:RESTRICT;atsEmployerSubmissions_connection_fk:companyId:atsEmployerConnections:companyId:CASCADE:RESTRICT;atsEmployerSubmissions_connection_fk:provider:atsEmployerConnections:provider:CASCADE:RESTRICT;atsEmployerSubmissions_request_fk:referralRequestId:referralRequests:id:CASCADE:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'atsEmployerSubmissions' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'atsEmployerSubmissions_attempts_ck;atsEmployerSubmissions_consent_ck;atsEmployerSubmissions_hash_ck;atsEmployerSubmissions_ids_ck;atsEmployerSubmissions_lease_ck;atsEmployerSubmissions_provider_ck;atsEmployerSubmissions_state_ck;atsEmployerSubmissions_text_ck;atsEmployerSubmissions_time_ck'
);

-- Refuse every parent or existing-target incompatibility before any CREATE.
SET @ats_ddl = IF(COALESCE(@ats_parent_valid, 0) = 1
  AND (@ats_connections_exists = 0 OR COALESCE(@ats_connections_valid, 0) = 1)
  AND (@ats_submissions_exists = 0 OR COALESCE(@ats_submissions_valid, 0) = 1),
  'SELECT 1', 'SELECT JSON_EXTRACT(''atsEmployerConnections or atsEmployerSubmissions incompatible with ATS-EMPLOYER-store 0174'', ''$'')');
PREPARE ats_stmt FROM @ats_ddl;
EXECUTE ats_stmt;
DEALLOCATE PREPARE ats_stmt;

CREATE TABLE IF NOT EXISTS `atsEmployerConnections` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `companyId` INT NOT NULL,
  `provider` ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `workspaceId` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `companyDomain` VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `scopesJson` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `connectedByUserId` INT NOT NULL,
  `connectedByEmail` VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `consentAgreedAt` DATETIME(3) NOT NULL,
  `agreementVersion` VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `status` ENUM('active','needs_reauth','scope_missing','revoked') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `lastVerifiedAt` DATETIME(3) NOT NULL,
  `credentialRef` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `credentialCiphertext` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `atsEmployerConnections_scope_uq` (`companyId`, `provider`, `workspaceId`),
  UNIQUE KEY `atsEmployerConnections_credentialRef_uq` (`credentialRef`),
  UNIQUE KEY `atsEmployerConnections_identity_uq` (`id`, `companyId`, `provider`),
  KEY `atsEmployerConnections_company_status_idx` (`companyId`, `provider`, `status`, `id`),
  KEY `atsEmployerConnections_connected_by_idx` (`connectedByUserId`, `companyId`),
  CONSTRAINT `atsEmployerConnections_company_fk` FOREIGN KEY (`companyId`) REFERENCES `companies` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `atsEmployerConnections_connected_by_fk` FOREIGN KEY (`connectedByUserId`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `atsEmployerConnections_ids_ck` CHECK (`companyId` > 0 AND `connectedByUserId` > 0),
  CONSTRAINT `atsEmployerConnections_text_ck` CHECK (CHAR_LENGTH(`workspaceId`) >= 1 AND CHAR_LENGTH(`workspaceId`) <= 200 AND CHAR_LENGTH(`companyDomain`) >= 1 AND CHAR_LENGTH(`companyDomain`) <= 253 AND CHAR_LENGTH(`scopesJson`) >= 2 AND CHAR_LENGTH(`connectedByEmail`) >= 3 AND CHAR_LENGTH(`connectedByEmail`) <= 254 AND CHAR_LENGTH(`agreementVersion`) >= 1 AND CHAR_LENGTH(`agreementVersion`) <= 80 AND (`credentialRef` IS NULL OR (CHAR_LENGTH(`credentialRef`) >= 1 AND CHAR_LENGTH(`credentialRef`) <= 200))),
  CONSTRAINT `atsEmployerConnections_credential_ck` CHECK ((`status` = 'revoked' AND `credentialRef` IS NULL AND `credentialCiphertext` IS NULL) OR (`status` <> 'revoked' AND `credentialRef` IS NOT NULL AND `credentialCiphertext` IS NOT NULL)),
  CONSTRAINT `atsEmployerConnections_time_ck` CHECK (`updatedAt` >= `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `atsEmployerSubmissions` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `companyId` INT NOT NULL,
  `connectionId` INT UNSIGNED NOT NULL,
  `referralRequestId` INT NOT NULL,
  `provider` ENUM('greenhouse','ashby','lever','workable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `atsJobId` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `atsCandidateId` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `atsApplicationId` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `atsReferralId` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `idempotencyKeyHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `fieldsDigest` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `state` ENUM('queued','sending','sent','failed','needs_reauth','reconcile_pending') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `errorCode` ENUM('auth_expired','connection_not_active','duplicate_application','form_field_missing','job_closed','job_company_mismatch','job_not_found','permission_denied','provider_unavailable','provider_unsupported','rate_limited','referrer_not_matched','request_not_accepted','scope_missing','seeker_consent_missing','validation_failed') CHARACTER SET ascii COLLATE ascii_bin NULL,
  `attemptCount` INT NOT NULL DEFAULT 0,
  `referrerActionAt` DATETIME(3) NOT NULL,
  `seekerApprovedAt` DATETIME(3) NOT NULL,
  `approvedFieldsJson` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `seekerWithdrawnAt` DATETIME(3) NULL,
  `leaseOwner` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `leaseExpiresAt` DATETIME(3) NULL,
  `nextAttemptAt` DATETIME(3) NULL,
  `sentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `atsEmployerSubmissions_request_uq` (`referralRequestId`),
  UNIQUE KEY `atsEmployerSubmissions_idempotency_uq` (`idempotencyKeyHash`),
  KEY `atsEmployerSubmissions_connection_company_idx` (`connectionId`, `companyId`, `provider`),
  KEY `atsEmployerSubmissions_company_state_idx` (`companyId`, `state`, `updatedAt`, `id`),
  CONSTRAINT `atsEmployerSubmissions_request_fk` FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `atsEmployerSubmissions_connection_fk` FOREIGN KEY (`connectionId`, `companyId`, `provider`) REFERENCES `atsEmployerConnections` (`id`, `companyId`, `provider`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `atsEmployerSubmissions_ids_ck` CHECK (`companyId` > 0 AND `connectionId` > 0 AND `referralRequestId` > 0),
  CONSTRAINT `atsEmployerSubmissions_provider_ck` CHECK (`provider` IN ('greenhouse','ashby')),
  CONSTRAINT `atsEmployerSubmissions_hash_ck` CHECK (CHAR_LENGTH(`idempotencyKeyHash`) = 64 AND CHAR_LENGTH(`fieldsDigest`) = 64),
  CONSTRAINT `atsEmployerSubmissions_text_ck` CHECK (CHAR_LENGTH(`atsJobId`) >= 1 AND CHAR_LENGTH(`atsJobId`) <= 200 AND CHAR_LENGTH(`approvedFieldsJson`) >= 2 AND (`atsCandidateId` IS NULL OR (CHAR_LENGTH(`atsCandidateId`) >= 1 AND CHAR_LENGTH(`atsCandidateId`) <= 200)) AND (`atsApplicationId` IS NULL OR (CHAR_LENGTH(`atsApplicationId`) >= 1 AND CHAR_LENGTH(`atsApplicationId`) <= 200)) AND (`atsReferralId` IS NULL OR (CHAR_LENGTH(`atsReferralId`) >= 1 AND CHAR_LENGTH(`atsReferralId`) <= 200)) AND (`leaseOwner` IS NULL OR (CHAR_LENGTH(`leaseOwner`) >= 1 AND CHAR_LENGTH(`leaseOwner`) <= 64))),
  CONSTRAINT `atsEmployerSubmissions_attempts_ck` CHECK (`attemptCount` >= 0),
  CONSTRAINT `atsEmployerSubmissions_lease_ck` CHECK ((`leaseOwner` IS NULL AND `leaseExpiresAt` IS NULL) OR (`leaseOwner` IS NOT NULL AND `leaseExpiresAt` IS NOT NULL)),
  CONSTRAINT `atsEmployerSubmissions_consent_ck` CHECK (`seekerWithdrawnAt` IS NULL OR `seekerWithdrawnAt` >= `seekerApprovedAt`),
  CONSTRAINT `atsEmployerSubmissions_state_ck` CHECK (
    (`state` = 'sent' AND `errorCode` IS NULL AND `sentAt` IS NOT NULL AND (`atsApplicationId` IS NOT NULL OR `atsReferralId` IS NOT NULL))
    OR (`state` = 'failed' AND `errorCode` IS NOT NULL AND `sentAt` IS NULL)
    OR (`state` = 'queued' AND `errorCode` IS NULL AND `sentAt` IS NULL)
    OR (`state` = 'sending' AND `errorCode` IS NULL AND `sentAt` IS NULL)
    OR (`state` IN ('reconcile_pending','needs_reauth') AND `sentAt` IS NULL)
  ),
  CONSTRAINT `atsEmployerSubmissions_time_ck` CHECK (`updatedAt` >= `createdAt` AND (`sentAt` IS NULL OR (`sentAt` >= `createdAt` AND `sentAt` <= `updatedAt`)))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
