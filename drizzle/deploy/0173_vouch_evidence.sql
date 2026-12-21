-- 0173: VOUCH-storage (D-572). Additive four-table evidence storage only; VOUCH_EVIDENCE_ENABLED
-- stays false until VOUCH-evidence releases. No backfill, seed, route, UI, money, login, sign-in or
-- notification write happens here.
--
-- seekerVerifiedEmployers: a signed-in seeker's proven control of a work-email domain. Only the
-- company name, normalized email domain and application-supplied verified time are kept; no raw
-- email or employment claim exists. One row per (userId, emailDomain); the five-employer account
-- cap is enforced in the store under a user row lock.
--
-- seekerEmployerVerificationCodes: one pending 6-digit-code verification. The raw work email lives
-- here only until the code is consumed or expires, then the row is removed. `verificationId` is
-- the unique app-generated UUID the verify request presents, `codeHash` is the keyed HMAC-SHA256
-- (64 hex, workEmailOtp.hashCode) and never the code, attempts are bounded to five, and `expiresAt`
-- is exactly ten minutes after the app-clock `createdAt`.
--
-- askPastEmployers: the immutable send-time snapshot of the verified employers the seeker ticked
-- for one request (at most three, position 0..2, one row per domain). Later removal of the
-- employer never rewrites this snapshot. Cascades with its referral request.
--
-- askEvidenceBriefs: one optional AI-brief row per request when the seeker consented at send.
-- Only a strict validated brief JSON string is stored when state is ready; pending and unavailable
-- carry NULL. attempts is bounded to three; updatedAt is both the claim lease stamp and final
-- update time. Cascade with its request.
--
-- All timestamps are application-supplied UTC DATETIME(3) values, never database NOW(). The full
-- definition of every existing target is checked before any CREATE; a drifted install fails
-- through a read-only JSON error without repairing or rewriting anything. Compatible partial
-- installs resume by creating only the missing tables. Safe to apply twice. Rollback retains
-- these tables and their rows; repair is forward.

SET @vouch_employers_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerVerifiedEmployers');
SET @vouch_codes_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerEmployerVerificationCodes');
SET @vouch_past_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askPastEmployers');
SET @vouch_briefs_exists = (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askEvidenceBriefs');

SET @vouch_parent_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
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

SET @vouch_employers_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'seekerVerifiedEmployers' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerVerifiedEmployers')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;userId|int|NO|<null>||;companyName|varchar(160)|NO|<null>||utf8mb4_bin;emailDomain|varchar(255)|NO|<null>||utf8mb4_bin;verifiedAt|datetime(3)|NO|<null>||;createdAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerVerifiedEmployers')
    = BINARY 'PRIMARY:1:id:0;seekerVerifiedEmployers_user_created_idx:1:userId:1;seekerVerifiedEmployers_user_created_idx:2:createdAt:1;seekerVerifiedEmployers_user_created_idx:3:id:1;seekerVerifiedEmployers_user_domain_uq:1:userId:0;seekerVerifiedEmployers_user_domain_uq:2:emailDomain:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'seekerVerifiedEmployers' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'seekerVerifiedEmployers_user_fk:userId:users:id:CASCADE:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerVerifiedEmployers' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'seekerVerifiedEmployers_ids_ck;seekerVerifiedEmployers_text_ck;seekerVerifiedEmployers_time_ck'
);

SET @vouch_codes_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'seekerEmployerVerificationCodes' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerEmployerVerificationCodes')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;userId|int|NO|<null>||;verificationId|char(36)|NO|<null>||ascii_bin;email|varchar(320)|NO|<null>||utf8mb4_bin;emailDomain|varchar(255)|NO|<null>||utf8mb4_bin;companyName|varchar(160)|NO|<null>||utf8mb4_bin;codeHash|char(64)|NO|<null>||ascii_bin;attempts|int|NO|0||;expiresAt|datetime(3)|NO|<null>||;consumedAt|datetime(3)|YES|<null>||;createdAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerEmployerVerificationCodes')
    = BINARY 'PRIMARY:1:id:0;seekerEmployerVerificationCodes_email_created_idx:1:email:1;seekerEmployerVerificationCodes_email_created_idx:2:createdAt:1;seekerEmployerVerificationCodes_email_created_idx:3:id:1;seekerEmployerVerificationCodes_user_created_idx:1:userId:1;seekerEmployerVerificationCodes_user_created_idx:2:createdAt:1;seekerEmployerVerificationCodes_user_created_idx:3:id:1;seekerEmployerVerificationCodes_verificationId_uq:1:verificationId:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'seekerEmployerVerificationCodes' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'seekerEmployerVerificationCodes_user_fk:userId:users:id:CASCADE:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerEmployerVerificationCodes' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'seekerEmployerVerificationCodes_attempts_ck;seekerEmployerVerificationCodes_consumed_ck;seekerEmployerVerificationCodes_expiry_ck;seekerEmployerVerificationCodes_ids_ck;seekerEmployerVerificationCodes_text_ck'
);

SET @vouch_past_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'askPastEmployers' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askPastEmployers')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;referralRequestId|int|NO|<null>||;companyName|varchar(160)|NO|<null>||utf8mb4_bin;emailDomain|varchar(255)|NO|<null>||utf8mb4_bin;verifiedAt|datetime(3)|NO|<null>||;position|int|NO|0||;createdAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askPastEmployers')
    = BINARY 'PRIMARY:1:id:0;askPastEmployers_request_domain_uq:1:referralRequestId:0;askPastEmployers_request_domain_uq:2:emailDomain:0;askPastEmployers_request_position_idx:1:referralRequestId:1;askPastEmployers_request_position_idx:2:position:1;askPastEmployers_request_position_idx:3:id:1'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'askPastEmployers' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'askPastEmployers_request_fk:referralRequestId:referralRequests:id:CASCADE:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askPastEmployers' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'askPastEmployers_ids_ck;askPastEmployers_position_ck;askPastEmployers_text_ck;askPastEmployers_time_ck'
);

SET @vouch_briefs_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'askEvidenceBriefs' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askEvidenceBriefs')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;referralRequestId|int|NO|<null>||;state|enum(''pending'',''ready'',''unavailable'')|NO|<null>||ascii_bin;briefJson|text|YES|<null>||utf8mb4_bin;attempts|int|NO|0||;createdAt|datetime(3)|NO|<null>||;updatedAt|datetime(3)|NO|<null>||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY BINARY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askEvidenceBriefs')
    = BINARY 'PRIMARY:1:id:0;askEvidenceBriefs_request_uq:1:referralRequestId:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.DELETE_RULE, ':', r.UPDATE_RULE)
      ORDER BY BINARY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'askEvidenceBriefs' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'askEvidenceBriefs_request_fk:referralRequestId:referralRequests:id:CASCADE:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY BINARY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'askEvidenceBriefs' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'askEvidenceBriefs_attempts_ck;askEvidenceBriefs_brief_ck;askEvidenceBriefs_ids_ck;askEvidenceBriefs_time_ck'
);

-- Refuse every parent or existing-target incompatibility before any CREATE.
SET @vouch_ddl = IF(COALESCE(@vouch_parent_valid, 0) = 1
  AND (@vouch_employers_exists = 0 OR COALESCE(@vouch_employers_valid, 0) = 1)
  AND (@vouch_codes_exists = 0 OR COALESCE(@vouch_codes_valid, 0) = 1)
  AND (@vouch_past_exists = 0 OR COALESCE(@vouch_past_valid, 0) = 1)
  AND (@vouch_briefs_exists = 0 OR COALESCE(@vouch_briefs_valid, 0) = 1),
  'SELECT 1', 'SELECT JSON_EXTRACT(''seekerVerifiedEmployers, seekerEmployerVerificationCodes, askPastEmployers or askEvidenceBriefs incompatible with VOUCH-storage 0173'', ''$'')');
PREPARE vouch_stmt FROM @vouch_ddl;
EXECUTE vouch_stmt;
DEALLOCATE PREPARE vouch_stmt;

CREATE TABLE IF NOT EXISTS `seekerVerifiedEmployers` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `companyName` VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `emailDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `verifiedAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `seekerVerifiedEmployers_user_domain_uq` (`userId`, `emailDomain`),
  KEY `seekerVerifiedEmployers_user_created_idx` (`userId`, `createdAt`, `id`),
  CONSTRAINT `seekerVerifiedEmployers_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `seekerVerifiedEmployers_ids_ck` CHECK (`userId` > 0),
  CONSTRAINT `seekerVerifiedEmployers_text_ck` CHECK (CHAR_LENGTH(`companyName`) >= 1 AND CHAR_LENGTH(`companyName`) <= 160 AND CHAR_LENGTH(`emailDomain`) >= 1 AND CHAR_LENGTH(`emailDomain`) <= 255),
  CONSTRAINT `seekerVerifiedEmployers_time_ck` CHECK (`verifiedAt` >= `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `seekerEmployerVerificationCodes` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `verificationId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `email` VARCHAR(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `emailDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `companyName` VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `codeHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `expiresAt` DATETIME(3) NOT NULL,
  `consumedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `seekerEmployerVerificationCodes_verificationId_uq` (`verificationId`),
  KEY `seekerEmployerVerificationCodes_user_created_idx` (`userId`, `createdAt`, `id`),
  KEY `seekerEmployerVerificationCodes_email_created_idx` (`email`, `createdAt`, `id`),
  CONSTRAINT `seekerEmployerVerificationCodes_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `seekerEmployerVerificationCodes_ids_ck` CHECK (`userId` > 0),
  CONSTRAINT `seekerEmployerVerificationCodes_text_ck` CHECK (CHAR_LENGTH(`verificationId`) = 36 AND CHAR_LENGTH(`email`) >= 3 AND CHAR_LENGTH(`email`) <= 320 AND CHAR_LENGTH(`emailDomain`) >= 1 AND CHAR_LENGTH(`emailDomain`) <= 255 AND CHAR_LENGTH(`companyName`) >= 1 AND CHAR_LENGTH(`companyName`) <= 160 AND CHAR_LENGTH(`codeHash`) = 64),
  CONSTRAINT `seekerEmployerVerificationCodes_attempts_ck` CHECK (`attempts` >= 0 AND `attempts` <= 5),
  CONSTRAINT `seekerEmployerVerificationCodes_expiry_ck` CHECK (`expiresAt` = DATE_ADD(`createdAt`, INTERVAL 10 MINUTE)),
  CONSTRAINT `seekerEmployerVerificationCodes_consumed_ck` CHECK (`consumedAt` IS NULL OR `consumedAt` >= `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `askPastEmployers` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `referralRequestId` INT NOT NULL,
  `companyName` VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `emailDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `verifiedAt` DATETIME(3) NOT NULL,
  `position` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `askPastEmployers_request_domain_uq` (`referralRequestId`, `emailDomain`),
  KEY `askPastEmployers_request_position_idx` (`referralRequestId`, `position`, `id`),
  CONSTRAINT `askPastEmployers_request_fk` FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `askPastEmployers_ids_ck` CHECK (`referralRequestId` > 0),
  CONSTRAINT `askPastEmployers_text_ck` CHECK (CHAR_LENGTH(`companyName`) >= 1 AND CHAR_LENGTH(`companyName`) <= 160 AND CHAR_LENGTH(`emailDomain`) >= 1 AND CHAR_LENGTH(`emailDomain`) <= 255),
  CONSTRAINT `askPastEmployers_position_ck` CHECK (`position` >= 0 AND `position` <= 2),
  CONSTRAINT `askPastEmployers_time_ck` CHECK (`verifiedAt` <= `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `askEvidenceBriefs` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `referralRequestId` INT NOT NULL,
  `state` ENUM('pending','ready','unavailable') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `briefJson` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `askEvidenceBriefs_request_uq` (`referralRequestId`),
  CONSTRAINT `askEvidenceBriefs_request_fk` FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `askEvidenceBriefs_ids_ck` CHECK (`referralRequestId` > 0),
  CONSTRAINT `askEvidenceBriefs_attempts_ck` CHECK (`attempts` >= 0 AND `attempts` <= 3),
  CONSTRAINT `askEvidenceBriefs_brief_ck` CHECK ((`state` = 'ready' AND `briefJson` IS NOT NULL AND CHAR_LENGTH(`briefJson`) >= 1) OR (`state` IN ('pending','unavailable') AND `briefJson` IS NULL)),
  CONSTRAINT `askEvidenceBriefs_time_ck` CHECK (`updatedAt` >= `createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
