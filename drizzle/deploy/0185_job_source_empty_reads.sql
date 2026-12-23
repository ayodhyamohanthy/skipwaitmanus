-- 0185: JOBS-empty-boards (owner, 23 Dec 2026). A source that returns no postings is a false claim on a company page:
-- measured at 06:36 IST, fourteen sources the jobs watchdog flagged as verified-but-empty each answered their public
-- feed 200 with zero postings, so none was a broken read. Twelve of them had nothing else behind their page.
--
-- The sync now counts consecutive reads that publish nothing and retires the row at three - the threshold the watchdog
-- already flags, so there is one number and not two - with the reason in words on the row. The first posting it yields
-- clears both, so a board that comes back to life is verified again by itself.
--
-- Additive and safe to apply twice: both ALTERs are guarded by information_schema, and the UPDATE only ever moves a row
-- from verified to unverified for a board that has no postings. No index, no constraint, no column type change.
SET NAMES utf8mb4;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'zeroPostingReads');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `companyJobSources` ADD COLUMN `zeroPostingReads` int NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyJobSources' AND COLUMN_NAME = 'statusReason');
SET @ddl = IF(@col_exists = 0, 'ALTER TABLE `companyJobSources` ADD COLUMN `statusReason` varchar(200) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- The twelve boards measured empty on 23 Dec 2026 06:36 IST: an empty board, not a broken read. Wiz and Freshworks are
-- left alone: both carry jobs from another source, so their empty duplicate row is redundant rather than dishonest.
UPDATE `companyJobSources` SET `status` = 'unverified',
  `statusReason` = 'no postings in 3 consecutive reads', `zeroPostingReads` = 3
WHERE (`provider`, `boardToken`) IN (
  ('lever', 'kpmg'), ('greenhouse', 'webflow'), ('lever', 'spotify'), ('ashby', 'confluent'),
  ('ashby', 'loom'), ('lever', 'highspot'), ('ashby', 'spendesk'), ('greenhouse', 'lightricks'),
  ('greenhouse', 'thinkific'), ('greenhouse', 'nubank'), ('ashby', 'loft'), ('greenhouse', 'mercari')
);
