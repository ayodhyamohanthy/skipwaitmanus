-- 0135: SESSION-revocation-migration (D-437). Empty additive storage only.
-- ssid is an app-session chain UUID, never a jti, WorkOS sid, token or cookie.
-- No backfill, user/cutoff writes, retention cleanup or auth activation.
-- Preflight reads only information_schema; drift fails before CREATE, never
-- repairs or rewrites existing storage. Retry/rollback retains all revocations.

SET @session_revocations_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations');

SET @session_revocations_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'sessionRevocations' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE,
      COALESCE(COLUMN_DEFAULT, '<null>'), EXTRA,
      CASE WHEN COLUMN_NAME = 'sessionChainId' THEN COALESCE(COLLATION_NAME, '') ELSE '' END)
      ORDER BY ORDINAL_POSITION SEPARATOR ';') FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations')
    = BINARY 'sessionChainId|char(36)|NO|<null>||ascii_bin;userId|int|NO|<null>||;revokedAt|datetime(3)|NO|<null>||;reason|enum(''logout'')|NO|<null>||'
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations') = 5
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';') FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations')
    = BINARY 'PRIMARY:1:sessionChainId:0;session_revocations_user_idx:1:userId:1'
  AND (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessionRevocations'
      AND INDEX_TYPE = 'BTREE' AND SUB_PART IS NULL AND EXPRESSION IS NULL
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES') = 2
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':',
      k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.UPDATE_RULE, ':', r.DELETE_RULE)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'sessionRevocations'
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'session_revocations_user_fk:userId:users:id:RESTRICT:RESTRICT'
  AND (SELECT GROUP_CONCAT(CONCAT(t.CONSTRAINT_NAME, ':',
      REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(c.CHECK_CLAUSE, CHAR(92), ''), '`', ''), ' ', ''), '_utf8mb4', ''), '_ascii', ''))
      ORDER BY t.CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c
      ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'sessionRevocations' AND t.ENFORCED = 'YES')
    = BINARY 'session_revocations_reason_ck:(reason=''logout'');session_revocations_user_ck:(userId>0);session_revocations_uuid_ck:regexp_like(sessionChainId,''^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'',''c'')'
);

-- Missing/partial metadata is a refusal, not a repair permission. Invalid JSON
-- raises a read-only error naming the target, following migration 0134.
SET @session_revocations_ddl = IF(@session_revocations_exists = 0 OR COALESCE(@session_revocations_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''sessionRevocations incompatible with SESSION-per-device'', ''$'')');
PREPARE session_revocations_stmt FROM @session_revocations_ddl;
EXECUTE session_revocations_stmt;
DEALLOCATE PREPARE session_revocations_stmt;

CREATE TABLE IF NOT EXISTS sessionRevocations (
  sessionChainId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  userId INT NOT NULL,
  revokedAt DATETIME(3) NOT NULL,
  reason ENUM('logout') NOT NULL,
  PRIMARY KEY (sessionChainId),
  KEY session_revocations_user_idx (userId),
  CONSTRAINT session_revocations_user_fk FOREIGN KEY (userId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT session_revocations_user_ck CHECK (userId > 0),
  CONSTRAINT session_revocations_uuid_ck CHECK (
    REGEXP_LIKE(sessionChainId, '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', 'c')),
  CONSTRAINT session_revocations_reason_ck CHECK (reason = 'logout')
) ENGINE=InnoDB;
