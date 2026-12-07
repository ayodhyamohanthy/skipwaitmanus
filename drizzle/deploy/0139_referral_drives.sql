-- 0139: DRIVE-contracts-migration (D-177 / D-476). Empty additive storage only;
-- REFERRAL_DRIVES_ENABLED stays false. Zero money/bonus columns (D-177 §3.3).
-- Existing tables are validated via information_schema before any CREATE;
-- incompatible installs fail with a read-only JSON error, never ALTER or DROP.

SET @rd_drives_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDrives');
SET @rd_roles_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveRoles');
SET @rd_cohosts_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveCoHosts');

SET @rd_drives_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralDrives' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDrives')
    = BINARY 'id|int unsigned|NO|auto_increment|;slug|varchar(64)|NO||ascii_bin;canonicalPersonId|int|NO||;operationId|char(36)|NO||ascii_bin;companyDomain|varchar(255)|NO||ascii_bin;title|varchar(180)|NO||utf8mb4_bin;teamSummary|varchar(2000)|NO||utf8mb4_bin;state|enum(''active'',''closed'',''expired'')|NO||utf8mb4_bin;publishAttestation|tinyint unsigned|NO||;createdAt|datetime(3)|NO||;publishedAt|datetime(3)|NO||;expiresAt|datetime(3)|NO||;closedAt|datetime(3)|YES||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDrives')
    = BINARY 'PRIMARY:1:id:0;referralDrives_domain_state_idx:1:companyDomain:1;referralDrives_domain_state_idx:2:state:1;referralDrives_domain_state_idx:3:expiresAt:1;referralDrives_domain_state_idx:4:id:1;referralDrives_operation_uq:1:canonicalPersonId:0;referralDrives_operation_uq:2:operationId:0;referralDrives_person_idx:1:canonicalPersonId:1;referralDrives_person_idx:2:createdAt:1;referralDrives_person_idx:3:id:1;referralDrives_slug_uq:1:slug:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'referralDrives' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'referralDrives_person_fk:canonicalPersonId:canonicalPeople:id'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDrives' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'referralDrives_attestation_ck;referralDrives_person_ck;referralDrives_state_ck;referralDrives_ttl_ck'
);

SET @rd_roles_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralDriveRoles' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveRoles')
    = BINARY 'id|int unsigned|NO|auto_increment|;driveId|int unsigned|NO||;position|tinyint unsigned|NO||;title|varchar(180)|NO||utf8mb4_bin;provenance|enum(''career_portal_confirmed'',''employee_shared'')|NO||ascii_bin;roleUrl|varchar(2048)|YES||ascii_bin'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveRoles')
    = BINARY 'PRIMARY:1:id:0;referralDriveRoles_drive_pos_uq:1:driveId:0;referralDriveRoles_drive_pos_uq:2:position:0'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'referralDriveRoles' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'referralDriveRoles_drive_fk:driveId:referralDrives:id'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveRoles' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'referralDriveRoles_pos_ck;referralDriveRoles_url_ck'
);

SET @rd_cohosts_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralDriveCoHosts' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveCoHosts')
    = BINARY 'driveId|int unsigned|NO||;canonicalPersonId|int|NO||;verifiedDomain|varchar(255)|NO||ascii_bin;joinedAt|datetime(3)|NO||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveCoHosts')
    = BINARY 'PRIMARY:1:driveId:0;PRIMARY:2:canonicalPersonId:0;referralDriveCoHosts_person_idx:1:canonicalPersonId:1;referralDriveCoHosts_person_idx:2:joinedAt:1;referralDriveCoHosts_person_idx:3:driveId:1'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'referralDriveCoHosts' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'referralDriveCoHosts_drive_fk:driveId:referralDrives:id;referralDriveCoHosts_person_fk:canonicalPersonId:canonicalPeople:id'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralDriveCoHosts' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'referralDriveCoHosts_person_ck'
);

SET @rd_ddl = IF(@rd_drives_exists = 0 OR COALESCE(@rd_drives_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''referralDrives incompatible with DRIVE-contracts'', ''$'')');
PREPARE rd_stmt FROM @rd_ddl; EXECUTE rd_stmt; DEALLOCATE PREPARE rd_stmt;

SET @rd_ddl = IF(@rd_roles_exists = 0 OR COALESCE(@rd_roles_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''referralDriveRoles incompatible with DRIVE-contracts'', ''$'')');
PREPARE rd_stmt FROM @rd_ddl; EXECUTE rd_stmt; DEALLOCATE PREPARE rd_stmt;

SET @rd_ddl = IF(@rd_cohosts_exists = 0 OR COALESCE(@rd_cohosts_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''referralDriveCoHosts incompatible with DRIVE-contracts'', ''$'')');
PREPARE rd_stmt FROM @rd_ddl; EXECUTE rd_stmt; DEALLOCATE PREPARE rd_stmt;

CREATE TABLE IF NOT EXISTS referralDrives (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  canonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  companyDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  teamSummary VARCHAR(2000) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  state ENUM('active','closed','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  publishAttestation TINYINT UNSIGNED NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  publishedAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  closedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralDrives_slug_uq (slug),
  UNIQUE KEY referralDrives_operation_uq (canonicalPersonId, operationId),
  KEY referralDrives_domain_state_idx (companyDomain, state, expiresAt, id),
  KEY referralDrives_person_idx (canonicalPersonId, createdAt, id),
  CONSTRAINT referralDrives_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDrives_person_ck CHECK (canonicalPersonId > 0),
  CONSTRAINT referralDrives_attestation_ck CHECK (publishAttestation = 1),
  CONSTRAINT referralDrives_ttl_ck CHECK (publishedAt >= createdAt AND expiresAt = DATE_ADD(publishedAt, INTERVAL 30 DAY)),
  CONSTRAINT referralDrives_state_ck CHECK (
    (state = 'active' AND closedAt IS NULL)
    OR (state IN ('closed', 'expired') AND (closedAt IS NULL OR closedAt >= publishedAt))
  )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS referralDriveRoles (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  driveId INT UNSIGNED NOT NULL,
  position TINYINT UNSIGNED NOT NULL,
  title VARCHAR(180) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  provenance ENUM('career_portal_confirmed','employee_shared') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  roleUrl VARCHAR(2048) CHARACTER SET ascii COLLATE ascii_bin NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralDriveRoles_drive_pos_uq (driveId, position),
  CONSTRAINT referralDriveRoles_drive_fk FOREIGN KEY (driveId)
    REFERENCES referralDrives (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveRoles_pos_ck CHECK (position >= 1 AND position <= 10),
  CONSTRAINT referralDriveRoles_url_ck CHECK (
    (provenance = 'career_portal_confirmed' AND roleUrl IS NOT NULL AND roleUrl LIKE 'https://%')
    OR (provenance = 'employee_shared' AND (roleUrl IS NULL OR roleUrl LIKE 'https://%'))
  )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS referralDriveCoHosts (
  driveId INT UNSIGNED NOT NULL,
  canonicalPersonId INT NOT NULL,
  verifiedDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  joinedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (driveId, canonicalPersonId),
  KEY referralDriveCoHosts_person_idx (canonicalPersonId, joinedAt, driveId),
  CONSTRAINT referralDriveCoHosts_drive_fk FOREIGN KEY (driveId)
    REFERENCES referralDrives (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveCoHosts_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralDriveCoHosts_person_ck CHECK (canonicalPersonId > 0)
) ENGINE=InnoDB;
