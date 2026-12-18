-- 0168: WALL-referrer-link (D-568 (3)(c), (4)). Additive opt-in public links only; no backfill.
-- One row per referrer: `token` is a random 32-hex bearer used in `/w/<token>`, `isActive` is the
-- opt-in and revocable state (off by default), `showFirstName` is the chosen public face and
-- `shareLine` the referrer's own editable LinkedIn line (never auto-posted). Revoking sets
-- `isActive=0` and `revokedAt`; a later opt-in mints a fresh token, so an old URL never comes back.
-- No email, name, count, seeker or outcome is stored. Every timestamp is application-supplied.
-- Privacy erasure deletes the row. Safe to apply twice.
CREATE TABLE IF NOT EXISTS `wallReferrerLinks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `referrerId` int NOT NULL,
  `token` varchar(64) NOT NULL,
  `isActive` boolean NOT NULL DEFAULT false,
  `showFirstName` boolean NOT NULL DEFAULT false,
  `shareLine` varchar(200),
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `revokedAt` timestamp NULL,
  CONSTRAINT `wallReferrerLinks_id` PRIMARY KEY (`id`),
  CONSTRAINT `wall_referrer_links_referrer_unique` UNIQUE (`referrerId`),
  CONSTRAINT `wall_referrer_links_token_unique` UNIQUE (`token`),
  KEY `wall_referrer_links_public_idx` (`token`, `isActive`),
  CONSTRAINT `wall_referrer_links_referrer_fk` FOREIGN KEY (`referrerId`) REFERENCES `users` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
