-- 0134: SHARE-migration. Empty additive storage; REQUEST_SHARING_ENABLED stays off.
-- No token plaintext, backfill, identity, request, money or notification writes.
-- Inspect both complete definitions before any CREATE. Incompatible installs
-- fail via invalid JSON (a read-only error), never an ALTER or silent IF NOT EXISTS.
-- GROUP_CONCAT signatures compare each column, index, reference and enforced check before writes.

SET @share_quota_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareQuotas');
SET @share_links_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareLinks');

SET @share_quota_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'requestShareQuotas' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
      COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA,
      CASE WHEN COLUMN_NAME IN ('operationId','tokenHash','activeRequestKey')
        THEN COALESCE(COLLATION_NAME, '') ELSE '' END)
      ORDER BY ORDINAL_POSITION SEPARATOR ';') FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareQuotas')
    = BINARY 'canonicalPersonId|int|NO|<null>||;createdAt|datetime(3)|NO|<null>||'
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareQuotas') = 3
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';') FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareQuotas')
    = BINARY 'PRIMARY:1:canonicalPersonId:0'
  AND (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareQuotas'
      AND INDEX_TYPE = 'BTREE' AND SUB_PART IS NULL AND EXPRESSION IS NULL
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':',
      k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.UPDATE_RULE, ':', r.DELETE_RULE)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'requestShareQuotas'
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'requestShareQuotas_person_fk:canonicalPersonId:canonicalPeople:id:RESTRICT:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONCAT(t.CONSTRAINT_NAME, ':',
      REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, CHAR(92), ''), '`', ''), ' ', ''))
      ORDER BY t.CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'requestShareQuotas' AND t.ENFORCED = 'YES')
    = BINARY 'requestShareQuotas_person_ck:(canonicalPersonId>0)'
);

SET @share_links_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'requestShareLinks' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
      COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA,
      CASE WHEN COLUMN_NAME IN ('operationId','tokenHash','activeRequestKey')
        THEN COALESCE(COLLATION_NAME, '') ELSE '' END)
      ORDER BY ORDINAL_POSITION SEPARATOR ';') FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareLinks')
    = BINARY 'id|int unsigned|NO|<null>|auto_increment|;requestId|int|NO|<null>||;canonicalPersonId|int|NO|<null>||;operationId|char(36)|NO|<null>||ascii_bin;tokenHash|char(64)|NO|<null>||ascii_bin;activeRequestKey|varchar(64)|YES|<null>||ascii_bin;state|enum(''active'',''revoked'',''expired'')|NO|<null>||;createdAt|datetime(3)|NO|<null>||;expiresAt|datetime(3)|NO|<null>||;revokedAt|datetime(3)|YES|<null>||'
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareLinks') = 9
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';') FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareLinks')
    = BINARY 'PRIMARY:1:id:0;requestShareLinks_activeRequest_uq:1:activeRequestKey:0;requestShareLinks_expiry_idx:1:state:1;requestShareLinks_expiry_idx:2:expiresAt:1;requestShareLinks_expiry_idx:3:id:1;requestShareLinks_operation_uq:1:canonicalPersonId:0;requestShareLinks_operation_uq:2:operationId:0;requestShareLinks_person_created_idx:1:canonicalPersonId:1;requestShareLinks_person_created_idx:2:createdAt:1;requestShareLinks_person_created_idx:3:id:1;requestShareLinks_request_idx:1:requestId:1;requestShareLinks_request_idx:2:id:1;requestShareLinks_tokenHash_uq:1:tokenHash:0'
  AND (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'requestShareLinks'
      AND INDEX_TYPE = 'BTREE' AND SUB_PART IS NULL AND EXPRESSION IS NULL
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES') = 13
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':',
      k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.UPDATE_RULE, ':', r.DELETE_RULE)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'requestShareLinks'
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'requestShareLinks_person_fk:canonicalPersonId:canonicalPeople:id:RESTRICT:RESTRICT;requestShareLinks_request_fk:requestId:referralRequests:id:RESTRICT:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONCAT(t.CONSTRAINT_NAME, ':',
      REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, CHAR(92), ''), '`', ''), ' ', ''), '_utf8mb4', ''), '_ascii', ''))
      ORDER BY t.CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'requestShareLinks' AND t.ENFORCED = 'YES')
    = BINARY 'requestShareLinks_expiry_ck:(expiresAt=(createdAt+interval7day));requestShareLinks_ids_ck:((requestId>0)and(canonicalPersonId>0));requestShareLinks_lifecycle_ck:(((state=''active'')and(activeRequestKeyisnotnull)and(activeRequestKey=concat(''share:'',requestId))and(revokedAtisnull))or((state=''revoked'')and(activeRequestKeyisnull)and(revokedAtisnotnull)and(revokedAt>=createdAt))or((state=''expired'')and(activeRequestKeyisnull)and(revokedAtisnull)))'
);

-- COALESCE treats absent/partial metadata as incompatible, never as permission.
SET @share_ddl = IF(@share_quota_exists = 0 OR COALESCE(@share_quota_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''requestShareQuotas incompatible with SHARE-contracts'', ''$'')');
PREPARE share_stmt FROM @share_ddl; EXECUTE share_stmt; DEALLOCATE PREPARE share_stmt;
SET @share_ddl = IF(@share_links_exists = 0 OR COALESCE(@share_links_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''requestShareLinks incompatible with SHARE-contracts'', ''$'')');
PREPARE share_stmt FROM @share_ddl; EXECUTE share_stmt; DEALLOCATE PREPARE share_stmt;

CREATE TABLE IF NOT EXISTS requestShareQuotas (
  canonicalPersonId INT NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  PRIMARY KEY (canonicalPersonId),
  CONSTRAINT requestShareQuotas_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareQuotas_person_ck CHECK (canonicalPersonId > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS requestShareLinks (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  requestId INT NOT NULL,
  canonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tokenHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  activeRequestKey VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  state ENUM('active','revoked','expired') NOT NULL,
  createdAt DATETIME(3) NOT NULL,
  expiresAt DATETIME(3) NOT NULL,
  revokedAt DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY requestShareLinks_tokenHash_uq (tokenHash),
  UNIQUE KEY requestShareLinks_activeRequest_uq (activeRequestKey),
  UNIQUE KEY requestShareLinks_operation_uq (canonicalPersonId, operationId),
  KEY requestShareLinks_person_created_idx (canonicalPersonId, createdAt, id),
  KEY requestShareLinks_request_idx (requestId, id),
  KEY requestShareLinks_expiry_idx (state, expiresAt, id),
  CONSTRAINT requestShareLinks_request_fk FOREIGN KEY (requestId)
    REFERENCES referralRequests (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT requestShareLinks_ids_ck CHECK (requestId > 0 AND canonicalPersonId > 0),
  CONSTRAINT requestShareLinks_expiry_ck CHECK (expiresAt = DATE_ADD(createdAt, INTERVAL 7 DAY)),
  CONSTRAINT requestShareLinks_lifecycle_ck CHECK (
    (state = 'active' AND activeRequestKey IS NOT NULL
      AND activeRequestKey = CONCAT('share:', requestId) AND revokedAt IS NULL)
    OR (state = 'revoked' AND activeRequestKey IS NULL
      AND revokedAt IS NOT NULL AND revokedAt >= createdAt)
    OR (state = 'expired' AND activeRequestKey IS NULL AND revokedAt IS NULL)
  )
) ENGINE=InnoDB;
