-- 0166: SEEKER-wait-index-migration (D-438, packet §10.1). Additive reporting indexes for the
-- 90-day answer-time snapshot: no column, row, backfill or route change. The visibility-leading
-- request index (coverageVisibleAt, id) serves the matured-request window
--   SELECT id, coverageVisibleAt FROM referralRequests
--    WHERE coverageVisibleAt >= ? AND coverageVisibleAt <= ?;
-- and the action/time-leading event index (action, createdAt, referralRequestId) serves the recent
-- voluntary-answer window
--   SELECT referralRequestId FROM referralTransitionEvents
--    WHERE action IN ('approve','pass') AND createdAt >= ? AND createdAt <= ?;
-- while the whole-history earliest-answer check is preserved by reading every matching event in
-- time order rather than by limiting the scan. The next free deploy number was 0166 on main and
-- every open branch at claim. Every statement is information_schema-guarded, so re-running is a
-- no-op; the deploy pipeline applies this file once (scripts/apply-deploy-migrations.sh).

SET @idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND INDEX_NAME = 'referral_requests_coverage_visible_idx');
SET @ddl = IF(@idx_exists = 0, 'ALTER TABLE `referralRequests` ADD INDEX `referral_requests_coverage_visible_idx` (`coverageVisibleAt`, `id`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx_exists = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralTransitionEvents' AND INDEX_NAME = 'referral_transition_action_created_idx');
SET @ddl = IF(@idx_exists = 0, 'ALTER TABLE `referralTransitionEvents` ADD INDEX `referral_transition_action_created_idx` (`action`, `createdAt`, `referralRequestId`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
