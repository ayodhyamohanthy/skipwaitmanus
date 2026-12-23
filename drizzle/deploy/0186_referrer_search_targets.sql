-- 0186: PULL-standing-ask (owner, 23 Dec 2026). A seeker's position is the companies they chose, not the
-- companies they forgot to exclude. referrerSearchExclusions can only express "all listed companies except
-- these", so a company listed tomorrow would see an opted-in person without them ever choosing it, and the
-- published promise - verified employees at these companies can find you, nobody else can - would be false.
-- This table is the allowlist: a candidate card is only shown to a viewer whose verified work email is at one
-- of the companies in the latest consent's list.
--
-- Additive and idempotent: a new table, no data change, no constraint on existing rows. Rollback is
-- `DROP TABLE referrerSearchTargets`; the v1 contract never reads it, so dropping it restores the old rule.
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `referrerSearchTargets` (
  `consentId` int NOT NULL,
  `companyId` int NOT NULL,
  PRIMARY KEY (`consentId`,`companyId`),
  KEY `rsearch_target_company_idx` (`companyId`),
  CONSTRAINT `rsearch_target_consent_fk` FOREIGN KEY (`consentId`) REFERENCES `referrerSearchConsents` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `rsearch_target_company_fk` FOREIGN KEY (`companyId`) REFERENCES `companies` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
