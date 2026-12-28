-- 0177: GROUP-qa gap 3 (D-413 (4)(a)). Admin institution-approval store behind the production
-- Group Plan quote witness: one row per (site, environment, buyer canonical person). An
-- administrator approves or revokes an institution through the admin review route; the quote
-- witness reads that decision and never infers it from buyer input or email domain. No backfill,
-- seed, route or switch change. Safe to apply twice.
-- Rollback: drop the table; the witness then reads institutionApproved false.
CREATE TABLE IF NOT EXISTS `groupInstitutionApprovals` (
  `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  `site` enum('test','live') NOT NULL,
  `environment` enum('test','live') NOT NULL,
  `buyerCanonicalPersonId` int NOT NULL,
  `status` enum('approved','revoked') NOT NULL DEFAULT 'approved',
  `approvedByUserId` int NOT NULL,
  `note` varchar(500) NULL,
  `approvedAt` timestamp NOT NULL,
  `updatedAt` timestamp NOT NULL,
  UNIQUE INDEX `group_institution_approval_buyer_unique` (`site`, `environment`, `buyerCanonicalPersonId`),
  CONSTRAINT `group_institution_approval_person_fk` FOREIGN KEY (`buyerCanonicalPersonId`) REFERENCES `canonicalPeople` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `group_institution_approval_actor_fk` FOREIGN KEY (`approvedByUserId`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
