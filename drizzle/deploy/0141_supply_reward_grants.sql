-- 0141: D-473 supply reward storage, SQL-first stage. Rewards remain disabled.
-- No seed, backfill, wallet, ledger, identity or notification writes.
-- Existing definitions must match before CREATE; drift fails without repair.
-- Runtime models and mandatory readiness follow verified production application.

SET @supply_reward_exists = (SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplyRewardGrants');
SET @supply_reward_valid = (
  (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'supplyRewardGrants' AND TABLE_TYPE = 'BASE TABLE'
    AND ENGINE = 'InnoDB' AND TABLE_COLLATION = 'utf8mb4_unicode_ci') = 1
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'supplyRewardGrants') = 17
  AND (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'supplyRewardGrants'
    AND ORDINAL_POSITION = FIELD(COLUMN_NAME, 'id','inviterCanonicalPersonId','inviterUserId',
      'joinerCanonicalPersonId','joinerUserId','companyKey','companyDomain','invitationId',
      'status','grantedMonthKey','unitsGranted','unitsRemaining','unlockedAt','expiresAt',
      'unlockTransitionEventId','createdAt','updatedAt')
    AND GENERATION_EXPRESSION = ''
    AND CASE
      WHEN COLUMN_NAME = 'id' THEN COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO'
        AND COLUMN_DEFAULT IS NULL AND EXTRA = 'auto_increment'
      WHEN COLUMN_NAME IN ('inviterCanonicalPersonId','inviterUserId','joinerCanonicalPersonId','joinerUserId','invitationId')
        THEN COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      WHEN COLUMN_NAME IN ('companyKey','companyDomain') THEN COLUMN_TYPE = 'varchar(255)'
        AND CHARACTER_SET_NAME = 'ascii' AND COLLATION_NAME = 'ascii_bin'
        AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      WHEN COLUMN_NAME = 'status' THEN COLUMN_TYPE = 'enum(''pending_first_decision'',''unlocked'',''capped'',''expired'')'
        AND CHARACTER_SET_NAME = 'utf8mb4' AND COLLATION_NAME = 'utf8mb4_unicode_ci'
        AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = 'pending_first_decision' AND EXTRA = ''
      WHEN COLUMN_NAME = 'grantedMonthKey' THEN COLUMN_TYPE = 'varchar(7)'
        AND CHARACTER_SET_NAME = 'ascii' AND COLLATION_NAME = 'ascii_bin'
        AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      WHEN COLUMN_NAME IN ('unitsGranted','unitsRemaining') THEN COLUMN_TYPE = 'int'
        AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = IF(COLUMN_NAME = 'unitsGranted', '3', '0') AND EXTRA = ''
      WHEN COLUMN_NAME IN ('unlockedAt','expiresAt') THEN COLUMN_TYPE = 'datetime(3)'
        AND DATETIME_PRECISION = 3 AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      WHEN COLUMN_NAME = 'unlockTransitionEventId' THEN COLUMN_TYPE = 'int'
        AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = ''
      WHEN COLUMN_NAME IN ('createdAt','updatedAt') THEN COLUMN_TYPE = 'datetime(3)'
        AND DATETIME_PRECISION = 3 AND IS_NULLABLE = 'NO' AND LOWER(COLUMN_DEFAULT) = 'current_timestamp(3)'
        AND LOWER(EXTRA) = IF(COLUMN_NAME = 'createdAt', 'default_generated', 'default_generated on update current_timestamp(3)')
      ELSE FALSE END) = 17
  AND (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplyRewardGrants') = 9
  AND (SELECT GROUP_CONCAT(CONCAT(INDEX_NAME, ':', SEQ_IN_INDEX, ':', COLUMN_NAME, ':', NON_UNIQUE)
      ORDER BY INDEX_NAME, SEQ_IN_INDEX SEPARATOR ';') FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplyRewardGrants')
    = BINARY 'PRIMARY:1:id:0;supply_reward_available_idx:1:inviterCanonicalPersonId:1;supply_reward_available_idx:2:status:1;supply_reward_available_idx:3:expiresAt:1;supply_reward_company_uq:1:inviterCanonicalPersonId:0;supply_reward_company_uq:2:companyKey:0;supply_reward_invitation_uq:1:invitationId:0;supply_reward_inviter_user_idx:1:inviterUserId:1;supply_reward_joiner_uq:1:joinerCanonicalPersonId:0;supply_reward_joiner_user_idx:1:joinerUserId:1;supply_reward_month_idx:1:inviterCanonicalPersonId:1;supply_reward_month_idx:2:grantedMonthKey:1'
  AND (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'supplyRewardGrants'
      AND INDEX_TYPE = 'BTREE' AND SUB_PART IS NULL AND EXPRESSION IS NULL
      AND COLLATION = 'A' AND IS_VISIBLE = 'YES') = 12

  AND (SELECT GROUP_CONCAT(CONCAT(k.CONSTRAINT_NAME, ':', k.COLUMN_NAME, ':',
      k.REFERENCED_TABLE_NAME, ':', k.REFERENCED_COLUMN_NAME, ':', r.UPDATE_RULE, ':', r.DELETE_RULE)
      ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION SEPARATOR ';')
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = 'supplyRewardGrants'
      AND k.REFERENCED_TABLE_SCHEMA = DATABASE())
    = BINARY 'supply_reward_invitation_fk:invitationId:companyCoverageInvitations:id:RESTRICT:CASCADE;supply_reward_inviter_person_fk:inviterCanonicalPersonId:canonicalPeople:id:RESTRICT:CASCADE;supply_reward_inviter_user_fk:inviterUserId:users:id:RESTRICT:CASCADE;supply_reward_joiner_person_fk:joinerCanonicalPersonId:canonicalPeople:id:RESTRICT:CASCADE;supply_reward_joiner_user_fk:joinerUserId:users:id:RESTRICT:CASCADE'
);
SET @supply_reward_ddl = IF(@supply_reward_exists = 0 OR COALESCE(@supply_reward_valid, 0) = 1,
  'SELECT 1', 'SELECT JSON_EXTRACT(''supplyRewardGrants incompatible with D-473'', ''$'')');
PREPARE supply_reward_stmt FROM @supply_reward_ddl;
EXECUTE supply_reward_stmt;
DEALLOCATE PREPARE supply_reward_stmt;

CREATE TABLE IF NOT EXISTS supplyRewardGrants (
  id INT NOT NULL AUTO_INCREMENT,
  inviterCanonicalPersonId INT NOT NULL,
  inviterUserId INT NOT NULL,
  joinerCanonicalPersonId INT NOT NULL,
  joinerUserId INT NOT NULL,
  companyKey VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  companyDomain VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invitationId INT NOT NULL,
  status ENUM('pending_first_decision','unlocked','capped','expired') NOT NULL DEFAULT 'pending_first_decision',
  grantedMonthKey VARCHAR(7) CHARACTER SET ascii COLLATE ascii_bin NULL,
  unitsGranted INT NOT NULL DEFAULT 3,
  unitsRemaining INT NOT NULL DEFAULT 0,
  unlockedAt DATETIME(3) NULL,
  expiresAt DATETIME(3) NULL,
  unlockTransitionEventId INT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY supply_reward_company_uq (inviterCanonicalPersonId, companyKey),
  UNIQUE KEY supply_reward_joiner_uq (joinerCanonicalPersonId),
  UNIQUE KEY supply_reward_invitation_uq (invitationId),
  KEY supply_reward_available_idx (inviterCanonicalPersonId, status, expiresAt),
  KEY supply_reward_month_idx (inviterCanonicalPersonId, grantedMonthKey),
  KEY supply_reward_inviter_user_idx (inviterUserId),
  KEY supply_reward_joiner_user_idx (joinerUserId),
  CONSTRAINT supply_reward_inviter_person_fk FOREIGN KEY (inviterCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_inviter_user_fk FOREIGN KEY (inviterUserId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_joiner_person_fk FOREIGN KEY (joinerCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_joiner_user_fk FOREIGN KEY (joinerUserId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT supply_reward_invitation_fk FOREIGN KEY (invitationId) REFERENCES companyCoverageInvitations (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
