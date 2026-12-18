-- FEEDBACK-upload-settlement-migration / packet section 7.2: additive receipts only.
-- Keep 0140, historic Put receipts and all existing data unchanged on every replay.
-- No backfill, row consumer, provider call or activation. Terminal/admission
-- immutability and parent-key equality require the downstream owner/parent locks.

CREATE TABLE IF NOT EXISTS feedbackScreenshotOperations (
  uploadId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  objectKey varchar(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payloadHash char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  providerUploadId varchar(2048) CHARACTER SET ascii COLLATE ascii_bin NULL,
  partETag varchar(256) CHARACTER SET ascii COLLATE ascii_bin NULL,
  terminalEvidence ENUM('completed','no_such_upload','never_admitted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
  terminalAt datetime(3) NULL,
  createdAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (uploadId),
  UNIQUE KEY feedback_operation_object_key_unique (objectKey),
  CONSTRAINT feedback_operation_upload_fk FOREIGN KEY (uploadId) REFERENCES feedbackScreenshotUploads (uploadId) ON DELETE RESTRICT,
  CONSTRAINT feedback_operation_uuid_ck CHECK (REGEXP_LIKE(uploadId, '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', 'c')),
  CONSTRAINT feedback_operation_hash_ck CHECK (REGEXP_LIKE(payloadHash, '^[0-9a-f]{64}$', 'c')),
  CONSTRAINT feedback_operation_key_ck CHECK (REGEXP_LIKE(objectKey, CONCAT(_ascii'^feedback-screenshots/[0-9]{4}-(0[1-9]|1[0-2])/', uploadId, _ascii'_[0-9a-f]{8}[.](png|jpg|webp)$'), 'c')
    AND REGEXP_LIKE(objectKey, _ascii'[^ -~]', 'c') = 0),
  CONSTRAINT feedback_operation_opaque_ck CHECK ((providerUploadId IS NULL OR (CHAR_LENGTH(providerUploadId) BETWEEN 1 AND 2048 AND REGEXP_LIKE(providerUploadId, _ascii'[^ -~]', 'c') = 0))
    AND (partETag IS NULL OR (CHAR_LENGTH(partETag) BETWEEN 1 AND 256 AND REGEXP_LIKE(partETag, _ascii'[^ -~]', 'c') = 0))
    AND (partETag IS NULL OR providerUploadId IS NOT NULL)),
  CONSTRAINT feedback_operation_terminal_ck CHECK ((terminalEvidence IS NULL) = (terminalAt IS NULL)
    AND (terminalEvidence IS NULL OR (terminalEvidence = 'completed' AND providerUploadId IS NOT NULL AND partETag IS NOT NULL)
      OR (terminalEvidence = 'no_such_upload' AND providerUploadId IS NOT NULL)
      OR (terminalEvidence = 'never_admitted' AND providerUploadId IS NULL AND partETag IS NULL))),
  CONSTRAINT feedback_operation_time_ck CHECK (updatedAt >= createdAt AND (terminalAt IS NULL OR terminalAt >= createdAt AND terminalAt <= updatedAt))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
