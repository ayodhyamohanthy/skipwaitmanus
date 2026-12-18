-- 0156: AUDIT-talent-own-employer (D-490 B6). A seeker's "hide me from" list for anonymous employer
-- talent discovery. Additive, empty table only.
--
-- One row per seeker per company key:
--   `c:<companyId>`   a company the directory knows
--   `d:<domain>`      a company outside the directory, hidden by its verified domain
--   `n:<normalised>`  a company with no directory entry or domain, hidden by its normalised name
-- `companyId` is NULL for a company the directory does not hold, so the same company always collapses to
-- one row per seeker (the unique key is (seekerUserId, companyKey)). Deleting a seeker's account cascades
-- their hide rows; a directory company referenced by a hide keeps its row (ON DELETE RESTRICT), like the
-- other consent-scoped employer tables.
--
-- No backfill: no seeker has hidden anything yet. Existing rows and tables are unchanged; a replay of a
-- compatible partial install is a no-op because the CREATE is IF NOT EXISTS. Rollback retains the table.

CREATE TABLE IF NOT EXISTS `seekerTalentHides` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `seekerUserId` INT NOT NULL,
  `companyId` INT NULL,
  `companyKey` VARCHAR(255) NOT NULL,
  `companyName` VARCHAR(160) NOT NULL,
  `companyDomain` VARCHAR(255) NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `seeker_talent_hides_seeker_company_unique` (`seekerUserId`, `companyKey`),
  KEY `seeker_talent_hides_company_idx` (`companyId`),
  CONSTRAINT `seeker_talent_hides_seeker_fk` FOREIGN KEY (`seekerUserId`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `seeker_talent_hides_company_fk` FOREIGN KEY (`companyId`) REFERENCES `companies` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
