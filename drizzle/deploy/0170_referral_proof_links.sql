-- 0170: REFERRAL-proof-link (D-556, D-558, D-569). Additive employer-checkable referral proof
-- storage only; no backfill, seed, route, identity, money or notification write happens here.
--
-- referralProofLinks holds one hash-only, two-sided-consent proof link for an accepted or
-- referred private referral. `requestId`, `companyId`, the two canonical people and the creator
-- are RESTRICT identity links; `companyName`, `roleTitle` and `referralAt` are the server-owned
-- snapshot both sides consented to show. `operationId` is the creator-bound create idempotency
-- UUID (UNIQUE createdByCanonicalPersonId + operationId). `tokenHash` is the SHA-256 lowercase
-- hex digest of the derived bearer token; the token itself is never stored. `liveRequestKey`
-- (`proof:<requestId>`) is unique while a link waits for consent or is active, and NULL once it
-- is revoked or expired, so one request has at most one live link. Consent timestamps are
-- application-supplied UTC DATETIME(3) values, never database NOW(), and every timestamp is the
-- app clock. No name, email, phone, resume, message, outcome, per-referrer count or money column
-- exists. Rollback retains the table and its revocable rows; repair is forward.

CREATE TABLE IF NOT EXISTS `referralProofLinks` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `requestId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `companyName` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `roleTitle` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `referralStage` ENUM('accepted','referred') CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `referralAt` DATETIME(3) NOT NULL,
  `seekerCanonicalPersonId` INT NOT NULL,
  `referrerCanonicalPersonId` INT NOT NULL,
  `createdByCanonicalPersonId` INT NOT NULL,
  `operationId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `tokenHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `liveRequestKey` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `state` ENUM('awaiting_consent','active','revoked','expired') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `seekerConsentAt` DATETIME(3) NULL,
  `referrerConsentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `revokedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `referralProofLinks_tokenHash_uq` (`tokenHash`),
  UNIQUE KEY `referralProofLinks_liveRequest_uq` (`liveRequestKey`),
  UNIQUE KEY `referralProofLinks_operation_uq` (`createdByCanonicalPersonId`, `operationId`),
  KEY `referralProofLinks_request_idx` (`requestId`, `id`),
  KEY `referralProofLinks_seeker_idx` (`seekerCanonicalPersonId`, `createdAt`, `id`),
  KEY `referralProofLinks_referrer_idx` (`referrerCanonicalPersonId`, `createdAt`, `id`),
  KEY `referralProofLinks_expiry_idx` (`state`, `expiresAt`, `id`),
  CONSTRAINT `referralProofLinks_request_fk` FOREIGN KEY (`requestId`) REFERENCES `referralRequests` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `referralProofLinks_company_fk` FOREIGN KEY (`companyId`) REFERENCES `companies` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `referralProofLinks_seeker_fk` FOREIGN KEY (`seekerCanonicalPersonId`) REFERENCES `canonicalPeople` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `referralProofLinks_referrer_fk` FOREIGN KEY (`referrerCanonicalPersonId`) REFERENCES `canonicalPeople` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `referralProofLinks_creator_fk` FOREIGN KEY (`createdByCanonicalPersonId`) REFERENCES `canonicalPeople` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `referralProofLinks_ids_ck` CHECK (`requestId` > 0 AND `companyId` > 0 AND `seekerCanonicalPersonId` > 0 AND `referrerCanonicalPersonId` > 0 AND `createdByCanonicalPersonId` > 0),
  CONSTRAINT `referralProofLinks_parties_ck` CHECK (`seekerCanonicalPersonId` <> `referrerCanonicalPersonId` AND (`createdByCanonicalPersonId` = `seekerCanonicalPersonId` OR `createdByCanonicalPersonId` = `referrerCanonicalPersonId`)),
  CONSTRAINT `referralProofLinks_hash_ck` CHECK (CHAR_LENGTH(`tokenHash`) = 64 AND CHAR_LENGTH(`operationId`) = 36),
  CONSTRAINT `referralProofLinks_text_ck` CHECK (CHAR_LENGTH(`companyName`) >= 1 AND CHAR_LENGTH(`roleTitle`) >= 1),
  CONSTRAINT `referralProofLinks_expiry_ck` CHECK (`expiresAt` = DATE_ADD(`createdAt`, INTERVAL 90 DAY)),
  CONSTRAINT `referralProofLinks_lifecycle_ck` CHECK (
    (`state` = 'awaiting_consent' AND `liveRequestKey` = CONCAT('proof:', `requestId`) AND `revokedAt` IS NULL
      AND ((`seekerConsentAt` IS NOT NULL AND `referrerConsentAt` IS NULL) OR (`seekerConsentAt` IS NULL AND `referrerConsentAt` IS NOT NULL)))
    OR (`state` = 'active' AND `liveRequestKey` = CONCAT('proof:', `requestId`) AND `revokedAt` IS NULL
      AND `seekerConsentAt` IS NOT NULL AND `referrerConsentAt` IS NOT NULL)
    OR (`state` = 'revoked' AND `liveRequestKey` IS NULL AND `revokedAt` IS NOT NULL AND `revokedAt` >= `createdAt`)
    OR (`state` = 'expired' AND `liveRequestKey` IS NULL AND `revokedAt` IS NULL)
  ),
  CONSTRAINT `referralProofLinks_time_ck` CHECK (
    `referralAt` <= `createdAt`
    AND (`seekerConsentAt` IS NULL OR `seekerConsentAt` >= `createdAt`)
    AND (`referrerConsentAt` IS NULL OR `referrerConsentAt` >= `createdAt`)
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
