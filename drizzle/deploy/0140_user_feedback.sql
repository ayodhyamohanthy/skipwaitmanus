-- D-472 / FEEDBACK-migration: additive private feedback contracts only.
-- Production migration proof precedes any row consumer. Runtime reconciliation
-- only reads information_schema; GIVE_FEEDBACK_ENABLED remains false.
-- No seed, backfill, provider write or activation. Safe to apply twice.

CREATE TABLE IF NOT EXISTS userFeedback (
  id int NOT NULL AUTO_INCREMENT,
  publicRef varchar(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clientRequestId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actorDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payloadHash char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  feedbackType ENUM('bug_report','feature_request','auth_and_billing','referral_or_company_issue','general_feedback') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  description text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  stepsToReproduce text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  userId int NULL,
  canonicalPersonId int NULL,
  contactEmail varchar(320) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  contactEmailVerified boolean NOT NULL DEFAULT false,
  screenshotKey varchar(512) CHARACTER SET ascii COLLATE ascii_bin NULL,
  screenshotMime varchar(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  screenshotBytes int NULL,
  diagnosticsJson json NULL,
  status ENUM('new','triaged','planned','resolved','archived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'new',
  adminNote varchar(1000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  reviewedByUserId int NULL,
  reviewedAt datetime(3) NULL,
  createdAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY feedback_public_ref_unique (publicRef),
  UNIQUE KEY feedback_request_unique (clientRequestId),
  KEY feedback_user_created_idx (userId, createdAt),
  KEY feedback_person_created_idx (canonicalPersonId, createdAt),
  KEY feedback_status_created_idx (status, createdAt),
  KEY feedback_type_created_idx (feedbackType, createdAt),
  CONSTRAINT feedback_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT feedback_ref_ck CHECK (REGEXP_LIKE(publicRef, '^FB-[1-9][0-9]{0,20}$', 'c')),
  CONSTRAINT feedback_request_ck CHECK (REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT feedback_digests_ck CHECK (REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c') AND REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')),
  CONSTRAINT feedback_text_ck CHECK (CHAR_LENGTH(description) BETWEEN 1 AND 4000 AND (stepsToReproduce IS NULL OR CHAR_LENGTH(stepsToReproduce) <= 4000)
    AND (feedbackType = 'bug_report' OR stepsToReproduce IS NULL OR stepsToReproduce = '')),
  CONSTRAINT feedback_contact_ck CHECK (contactEmailVerified IN (0, 1) AND (contactEmailVerified = 0 OR contactEmail IS NOT NULL)),
  CONSTRAINT feedback_screenshot_ck CHECK ((screenshotKey IS NULL AND screenshotMime IS NULL AND screenshotBytes IS NULL)
    OR (screenshotKey IS NOT NULL AND screenshotMime IS NOT NULL AND screenshotBytes IS NOT NULL
      AND CHAR_LENGTH(screenshotKey) > 0 AND screenshotMime IN ('image/png', 'image/jpeg', 'image/webp') AND screenshotBytes BETWEEN 1 AND 5242880)),
  CONSTRAINT feedback_diagnostics_ck CHECK (diagnosticsJson IS NULL OR (JSON_TYPE(diagnosticsJson) = 'OBJECT' AND OCTET_LENGTH(CAST(diagnosticsJson AS CHAR CHARACTER SET utf8mb4)) <= 2048)),
  CONSTRAINT feedback_time_ck CHECK (updatedAt >= createdAt AND (reviewedAt IS NULL OR reviewedAt >= createdAt AND reviewedAt <= updatedAt))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The intended UUID basename is durable before storagePut adds its _8hex suffix.
-- No account FK/cascade: cleanup must still enumerate owned objects after row
-- erasure. Anonymous receipts keep both consent-only owner columns NULL.
CREATE TABLE IF NOT EXISTS feedbackScreenshotUploads (
  uploadId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clientRequestId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actorDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  userId int NULL,
  canonicalPersonId int NULL,
  intendedKey varchar(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actualKey varchar(512) CHARACTER SET ascii COLLATE ascii_bin NULL,
  mimeType varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  byteSize int NOT NULL,
  state ENUM('pending','stored','consumed','delete_pending','deleted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  consumedFeedbackId int NULL,
  consumedAt datetime(3) NULL,
  storedAt datetime(3) NULL,
  deletePendingAt datetime(3) NULL,
  deletedAt datetime(3) NULL,
  expiresAt datetime(3) NOT NULL,
  createdAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (uploadId),
  UNIQUE KEY feedback_upload_intended_unique (intendedKey),
  UNIQUE KEY feedback_upload_actual_unique (actualKey),
  KEY feedback_upload_request_actor_idx (clientRequestId, actorDigest),
  KEY feedback_upload_user_idx (userId, state),
  KEY feedback_upload_person_idx (canonicalPersonId, state),
  KEY feedback_upload_consumed_idx (consumedFeedbackId),
  KEY feedback_upload_cleanup_idx (state, expiresAt),
  CONSTRAINT feedback_upload_consumed_fk FOREIGN KEY (consumedFeedbackId) REFERENCES userFeedback (id) ON DELETE SET NULL,
  CONSTRAINT feedback_upload_uuid_ck CHECK (REGEXP_LIKE(uploadId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')
    AND REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT feedback_upload_digest_ck CHECK (REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c')),
  CONSTRAINT feedback_upload_metadata_ck CHECK (mimeType IN ('image/png', 'image/jpeg', 'image/webp') AND byteSize BETWEEN 1 AND 5242880),
  CONSTRAINT feedback_upload_keys_ck CHECK (REGEXP_LIKE(intendedKey, CONCAT(_ascii'^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/', uploadId, _ascii'[.]', CASE mimeType WHEN _ascii'image/png' THEN _ascii'png' WHEN _ascii'image/jpeg' THEN _ascii'jpg' WHEN _ascii'image/webp' THEN _ascii'webp' END, _ascii'$'), 'c')
    AND (actualKey IS NULL OR REGEXP_LIKE(actualKey, CONCAT(_ascii'^', SUBSTRING_INDEX(intendedKey, _ascii'.', 1), _ascii'_[0-9a-f]{8}[.]', SUBSTRING_INDEX(intendedKey, _ascii'.', -1), _ascii'$'), 'c'))),
  CONSTRAINT feedback_upload_state_ck CHECK (((state = 'pending' AND actualKey IS NULL AND storedAt IS NULL AND consumedAt IS NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'stored' AND actualKey IS NOT NULL AND storedAt IS NOT NULL AND consumedAt IS NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'consumed' AND actualKey IS NOT NULL AND storedAt IS NOT NULL AND consumedAt IS NOT NULL AND deletePendingAt IS NULL AND deletedAt IS NULL)
    OR (state = 'delete_pending' AND deletePendingAt IS NOT NULL AND deletedAt IS NULL)
    OR (state = 'deleted' AND deletePendingAt IS NOT NULL AND deletedAt IS NOT NULL))
    AND (actualKey IS NULL) = (storedAt IS NULL) AND (consumedAt IS NULL OR storedAt IS NOT NULL)),
  CONSTRAINT feedback_upload_time_ck CHECK (expiresAt > createdAt AND updatedAt >= createdAt
    AND (storedAt IS NULL OR storedAt >= createdAt AND storedAt <= updatedAt)
    AND (consumedAt IS NULL OR consumedAt >= storedAt AND consumedAt <= updatedAt)
    AND (deletePendingAt IS NULL OR deletePendingAt >= createdAt AND deletePendingAt <= updatedAt)
    AND (deletedAt IS NULL OR deletedAt >= deletePendingAt AND deletedAt <= updatedAt))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- An old admin retry reads its own committed result, never the latest triage.
-- Erasing the target removes these private notes/replay receipts as well.
CREATE TABLE IF NOT EXISTS feedbackStatusWrites (
  clientRequestId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actorDigest char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payloadHash char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  feedbackId int NOT NULL,
  status ENUM('new','triaged','planned','resolved','archived') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  adminNote varchar(1000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  reviewedByUserId int NOT NULL,
  reviewedAt datetime(3) NOT NULL,
  PRIMARY KEY (clientRequestId),
  KEY feedback_status_write_target_idx (feedbackId, reviewedAt),
  CONSTRAINT feedback_status_write_target_fk FOREIGN KEY (feedbackId) REFERENCES userFeedback (id) ON DELETE CASCADE,
  CONSTRAINT feedback_status_write_uuid_ck CHECK (REGEXP_LIKE(clientRequestId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT feedback_status_write_digests_ck CHECK (REGEXP_LIKE(actorDigest, '^[0-9a-f]{64}$', 'c') AND REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')),
  CONSTRAINT feedback_status_write_reviewer_ck CHECK (reviewedByUserId > 0)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
