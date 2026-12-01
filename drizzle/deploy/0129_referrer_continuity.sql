-- 0129: D-057 continuity, EMPTY ADDITIVE STORAGE ONLY (parent packet §§3.1–3.5).
-- No ownership import, alias retirement, identity/business mutation or allocator
-- activation occurs here. Backfill still needs application NFKC normalization,
-- complete conflict preflight and a proven shared writer fence/cutover.
-- SQL checks cover local scalar/tuple/column-time invariants, not attestation.
-- Strict shared receipt parsing and ordered transactional locks must validate
-- nested proof/result identity, provider facts, proof/setter/consume chronology,
-- exact user/person pairs, event/intent/result agreement, retirement reason/time,
-- corporate-domain eligibility, founder protection and latest/profile version.
-- LOWER/TRIM syntax guards below are NOT the application's NFKC normalizer.
-- All times are explicit app-clock UTC DATETIME(3); no generated business values.
-- Replay is safe after any completed statement. Rollback retains this evidence;
-- recovery is additive/forward-only, never erasing ownership or consumed proofs.

CREATE TABLE IF NOT EXISTS identityEmailOwners (
  normalizedVerifiedEmail varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  canonicalPersonId int NOT NULL,
  canonicalUserId int NOT NULL,
  createdAt datetime(3) NOT NULL,
  PRIMARY KEY (normalizedVerifiedEmail),
  KEY identity_email_owners_person_idx (canonicalPersonId),
  KEY identity_email_owners_user_idx (canonicalUserId),
  CONSTRAINT identity_email_owners_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT identity_email_owners_user_fk FOREIGN KEY (canonicalUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT identity_email_owners_ids_ck CHECK (canonicalPersonId > 0 AND canonicalUserId > 0),
  CONSTRAINT identity_email_owners_email_ck CHECK (
    normalizedVerifiedEmail = LOWER(normalizedVerifiedEmail)
    AND CHAR_LENGTH(normalizedVerifiedEmail) = CHAR_LENGTH(TRIM(normalizedVerifiedEmail))
    AND REGEXP_LIKE(normalizedVerifiedEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c')),
  CONSTRAINT identity_email_owners_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000')
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS referrerContinuityIntents (
  intentId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version tinyint unsigned NOT NULL,
  sourcePersonId int NOT NULL,
  sourceUserId int NOT NULL,
  sessionKeyDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sourceRevocationEpoch bigint unsigned NOT NULL,
  expectedEmploymentVersion int unsigned NOT NULL,
  purpose enum('personal_login','employment_change','employment_gap') NOT NULL,
  targetKind enum('google','password','work_email_otp','gap') NOT NULL,
  targetEmail varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  expectedWorkosUserId varchar(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  resetTokenDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  workEmailDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  workEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
  receiptDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  stateDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state enum('pending','proven','committed','cancelled','expired') NOT NULL,
  attempts smallint unsigned NOT NULL,
  proof json NULL,
  result json NULL,
  createdAt datetime(3) NOT NULL,
  expiresAt datetime(3) NOT NULL,
  consumedAt datetime(3) NULL,
  cancelledAt datetime(3) NULL,
  expiredAt datetime(3) NULL,
  PRIMARY KEY (intentId),
  UNIQUE KEY continuity_intents_state_unique (stateDigest),
  UNIQUE KEY continuity_intents_operation_unique (sourceUserId, operationId),
  UNIQUE KEY continuity_intents_reset_unique (resetTokenDigest),
  UNIQUE KEY continuity_intents_receipt_unique (receiptDigest),
  KEY continuity_intents_owner_idx (sourcePersonId, sourceUserId, createdAt),
  KEY continuity_intents_due_idx (state, expiresAt),
  CONSTRAINT continuity_intents_person_fk FOREIGN KEY (sourcePersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT continuity_intents_user_fk FOREIGN KEY (sourceUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT continuity_intents_scalars_ck CHECK (version = 1 AND sourcePersonId > 0 AND sourceUserId > 0
    AND sourceRevocationEpoch <= 9007199254740991),
  CONSTRAINT continuity_intents_uuid_ck CHECK (
    REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT continuity_intents_digest_ck CHECK (
    REGEXP_LIKE(sessionKeyDigest, '^[a-f0-9]{64}$', 'c') AND REGEXP_LIKE(stateDigest, '^[a-f0-9]{64}$', 'c')
    AND (resetTokenDigest IS NULL OR REGEXP_LIKE(resetTokenDigest, '^[a-f0-9]{64}$', 'c'))
    AND (receiptDigest IS NULL OR REGEXP_LIKE(receiptDigest, '^[a-f0-9]{64}$', 'c'))
    AND (workEmailFingerprint IS NULL OR REGEXP_LIKE(workEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))),
  CONSTRAINT continuity_intents_email_ck CHECK (targetEmail IS NULL OR (
    targetEmail = LOWER(targetEmail) AND CHAR_LENGTH(targetEmail) = CHAR_LENGTH(TRIM(targetEmail))
    AND REGEXP_LIKE(targetEmail, '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$', 'c'))),
  CONSTRAINT continuity_intents_subject_ck CHECK (expectedWorkosUserId IS NULL
    OR REGEXP_LIKE(expectedWorkosUserId, '^[A-Za-z0-9_-]{1,255}$', 'c')),
  CONSTRAINT continuity_intents_domain_ck CHECK (workEmailDomain IS NULL
    OR REGEXP_LIKE(workEmailDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c')),
  CONSTRAINT continuity_intents_target_ck CHECK (
    (purpose = 'personal_login' AND targetKind = 'google' AND targetEmail IS NOT NULL
      AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
    OR (purpose = 'personal_login' AND targetKind = 'password' AND targetEmail IS NOT NULL
      AND (expectedWorkosUserId IS NULL) = (resetTokenDigest IS NULL)
      AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)
    OR (purpose = 'employment_change' AND targetKind = 'work_email_otp' AND workEmailDomain IS NOT NULL
      AND workEmailFingerprint IS NOT NULL AND targetEmail IS NULL AND expectedWorkosUserId IS NULL AND resetTokenDigest IS NULL)
    OR (purpose = 'employment_gap' AND targetKind = 'gap' AND targetEmail IS NULL AND expectedWorkosUserId IS NULL
      AND resetTokenDigest IS NULL AND workEmailDomain IS NULL AND workEmailFingerprint IS NULL AND receiptDigest IS NULL)),
  CONSTRAINT continuity_intents_json_ck CHECK ((proof IS NULL OR JSON_TYPE(proof) = 'OBJECT')
    AND (result IS NULL OR JSON_TYPE(result) = 'OBJECT')),
  CONSTRAINT continuity_intents_state_ck CHECK (
    state IN ('pending','proven','committed','cancelled','expired')
    AND (state <> 'pending' OR proof IS NULL)
    AND (state NOT IN ('proven','committed') OR proof IS NOT NULL)
    AND (state = 'committed') = (result IS NOT NULL)
    AND (state = 'committed') = (consumedAt IS NOT NULL)
    AND (state = 'cancelled') = (cancelledAt IS NOT NULL)
    AND (state = 'expired') = (expiredAt IS NOT NULL)),
  CONSTRAINT continuity_intents_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000'
    AND COALESCE(TIMESTAMPDIFF(MICROSECOND, createdAt, expiresAt) = 600000000, FALSE)
    AND sourceRevocationEpoch <= TIMESTAMPDIFF(MICROSECOND, '1970-01-01 00:00:00.000', createdAt) / 1000
    AND (consumedAt IS NULL OR consumedAt >= createdAt AND consumedAt < expiresAt)
    AND (cancelledAt IS NULL OR cancelledAt >= createdAt AND cancelledAt < expiresAt)
    AND (expiredAt IS NULL OR expiredAt >= expiresAt))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS referrerEmploymentEvents (
  canonicalPersonId int NOT NULL,
  canonicalUserId int NOT NULL,
  employmentVersion int unsigned NOT NULL,
  operationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  intentId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version tinyint unsigned NOT NULL,
  kind enum('verified','moved','gap') NOT NULL,
  previousCompanyDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  nextCompanyDomain varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  previousWorkEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
  nextWorkEmailFingerprint char(66) CHARACTER SET ascii COLLATE ascii_bin NULL,
  previousVerifiedAt datetime(3) NULL,
  verifiedAt datetime(3) NULL,
  endedAt datetime(3) NULL,
  createdAt datetime(3) NOT NULL,
  PRIMARY KEY (canonicalPersonId, employmentVersion),
  UNIQUE KEY employment_events_operation_unique (canonicalPersonId, operationId),
  UNIQUE KEY employment_events_intent_unique (intentId),
  KEY employment_events_user_idx (canonicalUserId, employmentVersion),
  CONSTRAINT employment_events_person_fk FOREIGN KEY (canonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT employment_events_user_fk FOREIGN KEY (canonicalUserId)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT employment_events_intent_fk FOREIGN KEY (intentId)
    REFERENCES referrerContinuityIntents (intentId) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT employment_events_scalars_ck CHECK (version = 1 AND employmentVersion >= 1
    AND canonicalPersonId > 0 AND canonicalUserId > 0),
  CONSTRAINT employment_events_uuid_ck CHECK (
    REGEXP_LIKE(intentId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(operationId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT employment_events_fingerprints_ck CHECK (
    (previousWorkEmailFingerprint IS NULL OR REGEXP_LIKE(previousWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))
    AND (nextWorkEmailFingerprint IS NULL OR REGEXP_LIKE(nextWorkEmailFingerprint, '^h:[a-f0-9]{64}$', 'c'))),
  CONSTRAINT employment_events_domains_ck CHECK (
    (previousCompanyDomain IS NULL OR REGEXP_LIKE(previousCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))
    AND (nextCompanyDomain IS NULL OR REGEXP_LIKE(nextCompanyDomain, '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$', 'c'))),
  CONSTRAINT employment_events_previous_ck CHECK (
    (previousCompanyDomain IS NULL AND previousWorkEmailFingerprint IS NULL AND previousVerifiedAt IS NULL)
    OR (previousCompanyDomain IS NOT NULL AND previousWorkEmailFingerprint IS NOT NULL AND previousVerifiedAt IS NOT NULL)),
  CONSTRAINT employment_events_next_ck CHECK (
    (nextCompanyDomain IS NULL AND nextWorkEmailFingerprint IS NULL AND verifiedAt IS NULL)
    OR (nextCompanyDomain IS NOT NULL AND nextWorkEmailFingerprint IS NOT NULL AND verifiedAt IS NOT NULL)),
  CONSTRAINT employment_events_kind_ck CHECK (
    (kind = 'verified' AND previousCompanyDomain IS NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NULL)
    OR (kind = 'moved' AND previousCompanyDomain IS NOT NULL AND nextCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)
    OR (kind = 'gap' AND nextCompanyDomain IS NULL
      AND ((previousCompanyDomain IS NULL AND endedAt IS NULL)
        OR (previousCompanyDomain IS NOT NULL AND endedAt IS NOT NULL AND endedAt = createdAt)))),
  CONSTRAINT employment_events_time_ck CHECK (createdAt >= '1000-01-01 00:00:00.000'
    AND (previousVerifiedAt IS NULL OR previousVerifiedAt >= '1000-01-01 00:00:00.000' AND previousVerifiedAt <= createdAt)
    AND (verifiedAt IS NULL OR verifiedAt >= '1000-01-01 00:00:00.000' AND verifiedAt <= createdAt))
) ENGINE=InnoDB;

-- Each additive alias object has its own guard: interrupted ALTERs replay without
-- touching existing keys, ownership, verification evidence or CASCADE behavior.
SET @c = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND COLUMN_NAME = 'retiredAt');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD COLUMN retiredAt datetime(3) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND COLUMN_NAME = 'retiredEmploymentVersion');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD COLUMN retiredEmploymentVersion int unsigned NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND COLUMN_NAME = 'retirementReason');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD COLUMN retirementReason enum(''moved'',''gap'') NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND INDEX_NAME = 'verified_login_alias_retired_event_idx');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD INDEX verified_login_alias_retired_event_idx (canonicalPersonId, retiredEmploymentVersion)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND CONSTRAINT_NAME = 'verified_login_alias_retirement_ck');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD CONSTRAINT verified_login_alias_retirement_ck CHECK ((retiredAt IS NULL AND retiredEmploymentVersion IS NULL AND retirementReason IS NULL) OR (retiredAt IS NOT NULL AND retiredAt >= ''1000-01-01 00:00:00.000'' AND retiredEmploymentVersion IS NOT NULL AND retiredEmploymentVersion >= 1 AND retirementReason IS NOT NULL AND retirementReason IN (''moved'',''gap'')))', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @c = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'verifiedLoginAliases' AND CONSTRAINT_NAME = 'verified_login_alias_retired_event_fk');
SET @ddl = IF(@c = 0, 'ALTER TABLE verifiedLoginAliases ADD CONSTRAINT verified_login_alias_retired_event_fk FOREIGN KEY (canonicalPersonId, retiredEmploymentVersion) REFERENCES referrerEmploymentEvents (canonicalPersonId, employmentVersion) ON DELETE RESTRICT ON UPDATE RESTRICT', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
