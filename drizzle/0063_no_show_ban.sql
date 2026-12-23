-- NO-SHOW-ban (D-1131, 23 Dec 2026): the call both sides agreed, what a permanent ban is
-- enforced on, and the two facts a no-show report carries.
-- Additive only: two new tables and two nullable columns. No existing column changes type,
-- no row is rewritten, and every existing reader keeps working with the columns absent.

CREATE TABLE IF NOT EXISTS `referralCalls` (
 `id` int AUTO_INCREMENT PRIMARY KEY,
 `referralRequestId` int NOT NULL,
 `proposedByUserId` int NOT NULL,
 `startsAt` timestamp NOT NULL,
 `minutes` int NOT NULL DEFAULT 15,
 `status` ENUM('proposed','confirmed','declined','cancelled') NOT NULL DEFAULT 'proposed',
 `confirmedAt` timestamp NULL,
 `seekerAttendance` ENUM('pending','attended','missed') NOT NULL DEFAULT 'pending',
 `referrerAttendance` ENUM('pending','attended','missed') NOT NULL DEFAULT 'pending',
 `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX `referral_calls_request_idx` (`referralRequestId`,`startsAt`),
 INDEX `referral_calls_status_idx` (`status`,`startsAt`),
 CONSTRAINT `referral_calls_request_fk` FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE,
 CONSTRAINT `referral_calls_proposer_fk` FOREIGN KEY (`proposedByUserId`) REFERENCES `users` (`id`) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS `bannedIdentities` (
 `id` int AUTO_INCREMENT PRIMARY KEY,
 `userId` int NULL,
 `reportId` int NULL,
 `emailHash` varchar(64) NULL,
 `phoneHash` varchar(64) NULL,
 `nameKey` varchar(120) NULL,
 `reason` varchar(600) NOT NULL,
 `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX `banned_identities_email_idx` (`emailHash`),
 INDEX `banned_identities_phone_idx` (`phoneHash`),
 INDEX `banned_identities_name_idx` (`nameKey`),
 INDEX `banned_identities_user_idx` (`userId`),
 CONSTRAINT `banned_identities_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE SET NULL,
 CONSTRAINT `banned_identities_report_fk` FOREIGN KEY (`reportId`) REFERENCES `safetyReports` (`id`) ON DELETE SET NULL
);

ALTER TABLE `safetyReports`
 ADD COLUMN `callId` int NULL,
 ADD COLUMN `holdLapsesAt` timestamp NULL,
 ADD INDEX `safety_reports_call_idx` (`callId`);
