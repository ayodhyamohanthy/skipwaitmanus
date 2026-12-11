-- 0148: REFER-honest-vouch (D-511). Store the referrer's honest answer to the
-- employer form's "How do you know this person?" with the genuine acceptance
-- event it belongs to, before any runtime reads or writes it.
--
-- One nullable column on the existing transition events. The application admits
-- exactly 'known_work' ("I know their work") or 'profile_match' ("Profile match:
-- I haven't worked with them") on a new pending -> approved acceptance. NULL
-- means unanswered: every legacy event stays NULL, nothing is backfilled or
-- guessed, and no other column, row or table changes. Values are checked by the
-- shared contract, not an ENUM or CHECK, so a later answer adds no schema change.
-- Rollback retains the column and every recorded answer; repair forward.
--
-- Check the existing definition before changing schema. A compatible column (an
-- earlier apply) is kept with its answers; a mismatched one deliberately
-- attempts the same ADD and fails ER_DUP_FIELDNAME, so the guarded runner stops
-- rather than accepting drift or rewriting it with MODIFY.
SET @vouch_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralTransitionEvents' AND COLUMN_NAME = 'vouchBasis');
SET @vouch_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralTransitionEvents' AND COLUMN_NAME = 'vouchBasis' AND COLUMN_TYPE = 'varchar(32)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @ddl = IF(@vouch_exists = 1 AND @vouch_valid = 1, 'SELECT 1', 'ALTER TABLE `referralTransitionEvents` ADD COLUMN `vouchBasis` VARCHAR(32) NULL DEFAULT NULL');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
