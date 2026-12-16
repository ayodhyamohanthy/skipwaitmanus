-- 0157: AUDIT-appeal-path (D-490 B9). The Guidelines' 14-day appeal path.
-- Additive, empty tables only; no backfill, no existing row changed.
--
-- `moderationDecisions` holds one enforcement decision (warning, restriction,
-- suspension, ban) and the sha256 of the single-use notice token (the plaintext
-- token exists only in the notice). `moderationAppeals` holds one appeal per
-- decision (unique decisionId), written once inside the 14-day window counted
-- from the immutable issuedAt. `moderationAppealAnswers` holds one immutable
-- answer per appeal (unique appealId): upheld or overturned, the note emailed
-- to the person, and the email delivery state.
--
-- Deleting a user cascades their decisions, appeals and answers; deleting a
-- report keeps the decision and its appeal (reportId becomes NULL). Replay of a
-- compatible partial install is a no-op because every CREATE is IF NOT EXISTS.
-- Rollback retains the three tables.

CREATE TABLE IF NOT EXISTS `moderationDecisions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `reportId` INT NULL,
  `kind` ENUM('warning','restriction','suspension','ban') NOT NULL,
  `reason` VARCHAR(600) NOT NULL,
  `issuedByUserId` INT NULL,
  `issuedAt` TIMESTAMP NOT NULL,
  `appealDeadlineAt` TIMESTAMP NOT NULL,
  `noticeTokenHash` VARCHAR(64) NOT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `moderation_decisions_notice_token_unique` (`noticeTokenHash`),
  KEY `moderation_decisions_user_idx` (`userId`, `issuedAt`),
  KEY `moderation_decisions_report_idx` (`reportId`),
  KEY `moderation_decisions_issuer_idx` (`issuedByUserId`),
  CONSTRAINT `moderation_decisions_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `moderation_decisions_report_fk` FOREIGN KEY (`reportId`) REFERENCES `safetyReports` (`id`) ON DELETE SET NULL,
  CONSTRAINT `moderation_decisions_issuer_fk` FOREIGN KEY (`issuedByUserId`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `moderationAppeals` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `decisionId` INT NOT NULL,
  `userId` INT NOT NULL,
  `statement` TEXT NOT NULL,
  `submittedAt` TIMESTAMP NOT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `moderation_appeals_decision_unique` (`decisionId`),
  KEY `moderation_appeals_user_idx` (`userId`, `submittedAt`),
  CONSTRAINT `moderation_appeals_decision_fk` FOREIGN KEY (`decisionId`) REFERENCES `moderationDecisions` (`id`) ON DELETE CASCADE,
  CONSTRAINT `moderation_appeals_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `moderationAppealAnswers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `appealId` INT NOT NULL,
  `outcome` ENUM('upheld','overturned') NOT NULL,
  `note` VARCHAR(500) NOT NULL,
  `answeredByUserId` INT NULL,
  `answeredAt` TIMESTAMP NOT NULL,
  `emailStatus` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `emailedAt` TIMESTAMP NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `moderation_appeal_answers_appeal_unique` (`appealId`),
  KEY `moderation_appeal_answers_answered_idx` (`answeredAt`),
  KEY `moderation_appeal_answers_reviewer_idx` (`answeredByUserId`),
  CONSTRAINT `moderation_appeal_answers_appeal_fk` FOREIGN KEY (`appealId`) REFERENCES `moderationAppeals` (`id`) ON DELETE CASCADE,
  CONSTRAINT `moderation_appeal_answers_reviewer_fk` FOREIGN KEY (`answeredByUserId`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
