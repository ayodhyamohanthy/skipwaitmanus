-- 0184: PERF-companies-list (owner, 22 Dec 2026). `profiles`.`workEmailDomain` carried no index, so the directory's
-- referrer read (server/companyDirectorySource.ts, loadReferrerCandidates) scanned the whole `profiles` table against
-- an IN list of every directory domain - 900+ values - and joined `users` and `canonicalPeople` for each matching row.
-- That read backs the single-company page (getCompanyDirectoryEntry) and the domain presence check
-- (presenceForDomain), and the public company list used to run it as well and throw the answer away (fixed in code on
-- the same branch).
--
-- Additive and idempotent: a plain index on a nullable column, no uniqueness, no constraint, no data change.
SET NAMES utf8mb4;

SET @idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profiles' AND INDEX_NAME = 'profiles_work_email_domain_idx');
SET @ddl = IF(@idx_exists = 0, 'CREATE INDEX `profiles_work_email_domain_idx` ON `profiles` (`workEmailDomain`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
