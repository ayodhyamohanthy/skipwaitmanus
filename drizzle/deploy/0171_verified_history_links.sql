-- 0171: VERIFIED-history (D-553). Additive opt-in, revocable, expiring verified-work-history
-- share links only; no backfill. One row per account: `token` is a random 32-hex bearer used in
-- `/history/<token>`, `expiresAt` is the app-clock expiry chosen when the link is created and
-- `revokedAt` marks an immediate revocation (a later create replaces the row with a fresh token).
-- The public page reads employer names and verified date ranges from the person's D-057
-- continuity/work-email proofs; this table stores no email, domain, name, count, request or
-- outcome. Every timestamp is application-supplied. Privacy erasure deletes the row.
-- Safe to apply twice.
CREATE TABLE IF NOT EXISTS `verifiedHistoryLinks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `token` varchar(32) NOT NULL,
  `createdAt` datetime(3) NOT NULL,
  `expiresAt` datetime(3) NOT NULL,
  `revokedAt` datetime(3) NULL,
  CONSTRAINT `verifiedHistoryLinks_id` PRIMARY KEY (`id`),
  CONSTRAINT `verified_history_links_user_unique` UNIQUE (`userId`),
  CONSTRAINT `verified_history_links_token_unique` UNIQUE (`token`),
  KEY `verified_history_links_public_idx` (`token`,`revokedAt`,`expiresAt`),
  CONSTRAINT `verified_history_links_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `verified_history_links_token_ck` CHECK (REGEXP_LIKE(`token`, '^[a-f0-9]{32}$', 'c')),
  CONSTRAINT `verified_history_links_time_ck` CHECK (`expiresAt` > `createdAt` AND (`revokedAt` IS NULL OR `revokedAt` >= `createdAt`))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
