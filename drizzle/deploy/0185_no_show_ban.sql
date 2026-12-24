-- 0185: NO-SHOW-ban (D-1141, owner 23 Dec 2026). Two additive tables and two nullable columns.
--
-- `referralCalls` is the call both sides agreed, which is what a no-show is measured against: either
-- side proposes, the other confirms, and only a confirmed call whose start time has passed can carry
-- a report. `bannedIdentities` is what a permanent ban is enforced on: the banned person's email and
-- mobile, normalised and hashed, never stored in the clear, plus their name for the reviewer only.
-- `safetyReports.callId` ties a report to the call, and `holdLapsesAt` is when a provisional
-- suspension nobody reviewed is lifted.
--
-- Additive and idempotent: two CREATE TABLE IF NOT EXISTS, two guarded ADD COLUMNs, one guarded index.
-- No existing column changes type, no row is rewritten, no data is moved.
SET NAMES utf8mb4;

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

SET @has_call_id = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'safetyReports' AND COLUMN_NAME = 'callId');
SET @ddl = IF(@has_call_id = 0, 'ALTER TABLE `safetyReports` ADD COLUMN `callId` int NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_lapse = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'safetyReports' AND COLUMN_NAME = 'holdLapsesAt');
SET @ddl = IF(@has_lapse = 0, 'ALTER TABLE `safetyReports` ADD COLUMN `holdLapsesAt` timestamp NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_idx = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'safetyReports' AND INDEX_NAME = 'safety_reports_call_idx');
SET @ddl = IF(@has_idx = 0, 'CREATE INDEX `safety_reports_call_idx` ON `safetyReports` (`callId`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
