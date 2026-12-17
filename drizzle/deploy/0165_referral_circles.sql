-- 0165: CIRCLE-migration (D-476). Additive Trusted Referral Circles storage only;
-- REFERRAL_CIRCLES_ENABLED stays false until CIRCLE-release. Two empty tables, no backfill,
-- seed, route, membership, identity merge, money, credit or notification write.
--
-- referralCircles: one private invite-link circle. `operationId` is the creator-bound create
-- idempotency UUID (UNIQUE ownerCanonicalPersonId + operationId). `inviteCodeHash` is the
-- SHA-256 lowercase hex digest of the current bearer invite code; only the hash is stored.
-- An active invite has a non-null hash and no revocation; a disabled invite has a NULL hash,
-- an `inviteRevokedAt` timestamp and the owning `inviteOperationId` idempotency UUID. A
-- rotation replaces the hash and `inviteOperationId` with NULL `inviteRevokedAt`. All times
-- are application-supplied UTC DATETIME(3), never database NOW().
--
-- referralCircleMembers: one row per (circleId, canonicalPersonId); `leftAt` NULL means the
-- member is active. `joinOperationId` and `leaveOperationId` are actor-bound idempotency
-- UUIDs (UNIQUE canonicalPersonId + operation) so a replayed key cannot create a second
-- membership or leave another circle. Leaving records `leftAt` and `leaveOperationId`; a
-- rejoin clears `leftAt`, refreshes `joinedAt`/`joinOperationId` and keeps the prior leave
-- key for replay detection. No email, name, resume, message or per-person aggregate column
-- exists. Both canonical-person and circle foreign keys are RESTRICT; privacy erasure deletes
-- membership rows explicitly.
--
-- Inspect the complete definition before any CREATE. Incompatible installs fail through a
-- read-only JSON error before any DDL. A compatible partial install resumes by creating only
-- missing tables and preserves existing rows. Safe to apply twice.

SET @rc_circles_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircles');
SET @rc_members_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircleMembers');

SET @rc_parent_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'canonicalPeople' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB') = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'canonicalPeople' AND COLUMN_NAME = 'id' AND COLUMN_TYPE = 'int'
    AND IS_NULLABLE = 'NO' AND EXTRA IN ('', 'auto_increment') AND COALESCE(GENERATION_EXPRESSION, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'canonicalPeople' AND INDEX_NAME = 'PRIMARY')
    = BINARY 'PRIMARY:1:id:0'
);

SET @rc_circles_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralCircles' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircles')
    = BINARY 'id|int unsigned|NO|auto_increment|;name|varchar(80)|NO||utf8mb4_bin;kind|enum(''friends'',''alumni'',''cohort'',''community'',''layoff_pod'')|NO||ascii_bin;ownerCanonicalPersonId|int|NO||;operationId|char(36)|NO||ascii_bin;inviteCodeHash|char(64)|YES||ascii_bin;inviteRevokedAt|datetime(3)|YES||;inviteOperationId|char(36)|YES||ascii_bin;createdAt|datetime(3)|NO||;updatedAt|datetime(3)|NO||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircles')
    = BINARY 'PRIMARY:1:id:0;referralCircles_invite_uq:1:inviteCodeHash:0;referralCircles_operation_uq:1:ownerCanonicalPersonId:0;referralCircles_operation_uq:2:operationId:0;referralCircles_owner_idx:1:ownerCanonicalPersonId:1;referralCircles_owner_idx:2:createdAt:1;referralCircles_owner_idx:3:id:1'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'referralCircles' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'referralCircles_person_fk:ownerCanonicalPersonId:canonicalPeople:id'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircles' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'referralCircles_invite_ck;referralCircles_invite_hash_ck;referralCircles_name_ck;referralCircles_person_ck;referralCircles_time_ck'
);

SET @rc_members_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referralCircleMembers' AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB'
    AND TABLE_COLLATION = 'utf8mb4_bin' AND COALESCE(CREATE_OPTIONS, '') = '') = 1
  AND (SELECT GROUP_CONCAT(CONCAT_WS('|', COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, EXTRA, COALESCE(COLLATION_NAME, ''))
      ORDER BY ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircleMembers')
    = BINARY 'circleId|int unsigned|NO||;canonicalPersonId|int|NO||;role|enum(''owner'',''member'')|NO||ascii_bin;joinOperationId|char(36)|NO||ascii_bin;leaveOperationId|char(36)|YES||ascii_bin;joinedAt|datetime(3)|NO||;leftAt|datetime(3)|YES||'
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircleMembers')
    = BINARY 'PRIMARY:1:circleId:0;PRIMARY:2:canonicalPersonId:0;referralCircleMembers_circle_idx:1:circleId:1;referralCircleMembers_circle_idx:2:leftAt:1;referralCircleMembers_circle_idx:3:joinedAt:1;referralCircleMembers_circle_idx:4:canonicalPersonId:1;referralCircleMembers_join_uq:1:canonicalPersonId:0;referralCircleMembers_join_uq:2:joinOperationId:0;referralCircleMembers_leave_uq:1:canonicalPersonId:0;referralCircleMembers_leave_uq:2:leaveOperationId:0;referralCircleMembers_person_idx:1:canonicalPersonId:1;referralCircleMembers_person_idx:2:leftAt:1;referralCircleMembers_person_idx:3:circleId:1'
  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':', k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'referralCircleMembers' AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'referralCircleMembers_circle_fk:circleId:referralCircles:id;referralCircleMembers_person_fk:canonicalPersonId:canonicalPeople:id'
  AND (SELECT GROUP_CONCAT(CONSTRAINT_NAME ORDER BY CONSTRAINT_NAME SEPARATOR ';')
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralCircleMembers' AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES')
    = BINARY 'referralCircleMembers_ids_ck;referralCircleMembers_lifecycle_ck;referralCircleMembers_ops_ck'
);

-- Refuse every parent or existing-target incompatibility before either CREATE.
SET @rc_ddl = IF(COALESCE(@rc_parent_valid, 0) = 1
  AND (@rc_circles_exists = 0 OR COALESCE(@rc_circles_valid, 0) = 1)
  AND (@rc_members_exists = 0 OR COALESCE(@rc_members_valid, 0) = 1),
  'SELECT 1', 'SELECT JSON_EXTRACT(''referralCircles or referralCircleMembers incompatible with CIRCLE-migration 0165'', ''$'')');
PREPARE rc_stmt FROM @rc_ddl;
EXECUTE rc_stmt;
DEALLOCATE PREPARE rc_stmt;

CREATE TABLE IF NOT EXISTS referralCircles (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  kind ENUM('friends','alumni','cohort','community','layoff_pod') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  ownerCanonicalPersonId INT NOT NULL,
  operationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  inviteCodeHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  inviteRevokedAt DATETIME(3) NULL,
  inviteOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  createdAt DATETIME(3) NOT NULL,
  updatedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY referralCircles_operation_uq (ownerCanonicalPersonId, operationId),
  UNIQUE KEY referralCircles_invite_uq (inviteCodeHash),
  KEY referralCircles_owner_idx (ownerCanonicalPersonId, createdAt, id),
  CONSTRAINT referralCircles_person_fk FOREIGN KEY (ownerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircles_person_ck CHECK (ownerCanonicalPersonId > 0),
  CONSTRAINT referralCircles_name_ck CHECK (CHAR_LENGTH(name) >= 1),
  CONSTRAINT referralCircles_invite_hash_ck CHECK (
    inviteCodeHash IS NULL OR REGEXP_LIKE(inviteCodeHash, _utf8mb4'^[0-9a-f]{64}$', _utf8mb4'c')
  ),
  CONSTRAINT referralCircles_invite_ck CHECK (
    (inviteCodeHash IS NOT NULL AND inviteRevokedAt IS NULL)
    OR (inviteCodeHash IS NULL AND inviteRevokedAt IS NOT NULL AND inviteOperationId IS NOT NULL)
  ),
  CONSTRAINT referralCircles_time_ck CHECK (
    updatedAt >= createdAt AND (inviteRevokedAt IS NULL OR inviteRevokedAt >= createdAt)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS referralCircleMembers (
  circleId INT UNSIGNED NOT NULL,
  canonicalPersonId INT NOT NULL,
  role ENUM('owner','member') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  joinOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  leaveOperationId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  joinedAt DATETIME(3) NOT NULL,
  leftAt DATETIME(3) NULL,
  PRIMARY KEY (circleId, canonicalPersonId),
  UNIQUE KEY referralCircleMembers_join_uq (canonicalPersonId, joinOperationId),
  UNIQUE KEY referralCircleMembers_leave_uq (canonicalPersonId, leaveOperationId),
  KEY referralCircleMembers_circle_idx (circleId, leftAt, joinedAt, canonicalPersonId),
  KEY referralCircleMembers_person_idx (canonicalPersonId, leftAt, circleId),
  CONSTRAINT referralCircleMembers_circle_fk FOREIGN KEY (circleId)
    REFERENCES referralCircles (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircleMembers_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT referralCircleMembers_ids_ck CHECK (circleId > 0 AND canonicalPersonId > 0),
  CONSTRAINT referralCircleMembers_ops_ck CHECK (
    CHAR_LENGTH(joinOperationId) = 36 AND (leaveOperationId IS NULL OR CHAR_LENGTH(leaveOperationId) = 36)
  ),
  CONSTRAINT referralCircleMembers_lifecycle_ck CHECK (
    leftAt IS NULL OR (leftAt >= joinedAt AND leaveOperationId IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
