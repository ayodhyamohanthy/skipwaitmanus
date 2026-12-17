-- 0163: ATS-CONFIRM-backend-ui (D-179, D-475 feature 5). Additive proof-receipt storage only.
-- ATS_RECEIPT_PROOF_ENABLED stays false until ATS-CONFIRM-release; no raw email, header, body,
-- address, job URL, signature or parsed identity is stored here. One row per verified referral
-- request, with a globally unique SHA-256 digest of the signed Message-ID for replay refusal.
-- No backfill, request, identity, money, credit, timer or notification writes.
-- Replay of a compatible install is a no-op because the CREATE is IF NOT EXISTS. Rollback retains
-- the table and its verified rows; runtime reads stay behind the off switch.

CREATE TABLE IF NOT EXISTS `atsReferralProofs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `referralRequestId` INT NOT NULL,
  `verified` BOOLEAN NOT NULL DEFAULT true,
  `provider` ENUM('greenhouse','lever','ashby','workday','smartrecruiters') NOT NULL,
  `headerTimestamp` DATETIME(3) NOT NULL,
  `messageIdDigest` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `createdAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `ats_referral_proofs_request_unique` (`referralRequestId`),
  UNIQUE KEY `ats_referral_proofs_digest_unique` (`messageIdDigest`),
  CONSTRAINT `ats_referral_proofs_request_fk` FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ats_referral_proofs_digest_ck` CHECK (CHAR_LENGTH(`messageIdDigest`) = 64)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
