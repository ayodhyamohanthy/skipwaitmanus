-- 0154: RULES-migration (D-517). Store a post's rules, the seeker's answers and
-- the decline reason that names a rule, and enforce one request per seeker per
-- post, before any runtime reads or writes any of them.
--
-- Additive only, exactly the locked blueprint in shared/opportunityAskRules.ts
-- (OPPORTUNITY_ASK_RULES_DDL_BLUEPRINT) and docs/plans/RULES-referrer-posts.md:
--   companyOpportunities.askRules          the poster's ordered rules, as JSON
--   companyOpportunities.askRulesVersion   digest of those ordered rules
--   referralRequests.askRulesVersion       the version the seeker answered
--   referralRequests.askRuleAnswers        one answer per rule, in rule order
--   referralRequests.declineRuleIndex      0-4 names the rule not followed;
--                                          NULL means "Not a fit for this role"
--   referral_requests_opportunity_seeker_unique
--                                          one request per seeker per post
--
-- No backfill: existing rules and answers are NULL. No runtime or price change.
-- Rollback retains the columns and stored rows; repair forward.
-- The key covers every request tied to a post, including requests without rules,
-- regardless of status. MySQL permits repeated NULL opportunityId values, so
-- requests that do not name a post are unchanged. jobSeekerId is the canonical
-- seeker account used by the request writer.
--
-- If legacy requests share a post/seeker pair, refuse before any DDL without
-- emitting IDs or picking a winner. Closing or withdrawing does not resolve a
-- collision: the key applies to all states. Do not delete or rebind history to
-- pass this check; any legacy collisions need a separate reviewed resolution.
-- All existing column and key definitions are checked before DDL. A compatible
-- partial apply keeps its values and only the missing objects are added.
-- Each deliberate refusal reports a named ER_BAD_FIELD_ERROR.


-- Refuse before any DDL when two requests already share a post and a seeker.
SET @rar_conflicting_pairs = EXISTS (
  SELECT 1 FROM `referralRequests`
  WHERE `opportunityId` IS NOT NULL
  GROUP BY `opportunityId`, `jobSeekerId`
  HAVING COUNT(*) > 1
);
SET @ddl = IF(@rar_conflicting_pairs = 0, 'SELECT 1',
  'SELECT opportunity_request_legacy_duplicate_pairs FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Refuse before any DDL when a key already carries this name in another shape.
SET @rar_key_rows = (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND INDEX_NAME = 'referral_requests_opportunity_seeker_unique');
SET @rar_key_valid = (
  SELECT COUNT(*) = 2 AND COALESCE(SUM(
    ((COLUMN_NAME = 'opportunityId' AND SEQ_IN_INDEX = 1) OR (COLUMN_NAME = 'jobSeekerId' AND SEQ_IN_INDEX = 2))
    AND NON_UNIQUE = 0 AND SUB_PART IS NULL AND COLLATION = 'A'
    AND INDEX_TYPE = 'BTREE' AND IS_VISIBLE = 'YES'), 0) = 2
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND INDEX_NAME = 'referral_requests_opportunity_seeker_unique'
);
SET @ddl = IF(@rar_key_rows = 0 OR @rar_key_valid = 1, 'SELECT 1',
  'SELECT referral_requests_opportunity_seeker_key_definition_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The poster's rules and their version. Both stay NULL for every post written
-- before this decision, which is what keeps its flow unchanged.
SET @rar_opp_rules_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyOpportunities' AND COLUMN_NAME = 'askRules');
SET @rar_opp_rules_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyOpportunities' AND COLUMN_NAME = 'askRules' AND COLUMN_TYPE = 'json' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @rar_opp_version_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyOpportunities' AND COLUMN_NAME = 'askRulesVersion');
SET @rar_opp_version_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companyOpportunities' AND COLUMN_NAME = 'askRulesVersion' AND COLUMN_TYPE = 'varchar(64)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @ddl = IF((@rar_opp_rules_exists = 0 OR @rar_opp_rules_valid = 1) AND (@rar_opp_version_exists = 0 OR @rar_opp_version_valid = 1), 'SELECT 1',
  'SELECT company_opportunities_ask_rules_column_definition_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The request side: the version the seeker answered, the answers themselves and
-- the optional index of the rule a decline names.
SET @rar_req_version_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'askRulesVersion');
SET @rar_req_version_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'askRulesVersion' AND COLUMN_TYPE = 'varchar(64)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @rar_req_answers_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'askRuleAnswers');
SET @rar_req_answers_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'askRuleAnswers' AND COLUMN_TYPE = 'json' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @rar_req_decline_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'declineRuleIndex');
SET @rar_req_decline_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'declineRuleIndex' AND COLUMN_TYPE IN ('tinyint', 'tinyint(4)') AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @ddl = IF((@rar_req_version_exists = 0 OR @rar_req_version_valid = 1) AND (@rar_req_answers_exists = 0 OR @rar_req_answers_valid = 1) AND (@rar_req_decline_exists = 0 OR @rar_req_decline_valid = 1), 'SELECT 1',
  'SELECT referral_requests_ask_rules_column_definition_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Install the key first. The ALTER also catches duplicates inserted after
-- the preflight, before any of the nullable columns are added.
SET @ddl = IF(@rar_key_rows = 0, 'ALTER TABLE `referralRequests` ADD UNIQUE KEY `referral_requests_opportunity_seeker_unique` (`opportunityId`, `jobSeekerId`)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@rar_opp_rules_exists = 0, 'ALTER TABLE `companyOpportunities` ADD COLUMN `askRules` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@rar_opp_version_exists = 0, 'ALTER TABLE `companyOpportunities` ADD COLUMN `askRulesVersion` VARCHAR(64) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@rar_req_version_exists = 0, 'ALTER TABLE `referralRequests` ADD COLUMN `askRulesVersion` VARCHAR(64) NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@rar_req_answers_exists = 0, 'ALTER TABLE `referralRequests` ADD COLUMN `askRuleAnswers` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@rar_req_decline_exists = 0, 'ALTER TABLE `referralRequests` ADD COLUMN `declineRuleIndex` TINYINT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
