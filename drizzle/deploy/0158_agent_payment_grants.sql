-- 0158: AGENT-PAY-migration (D-443, D-475). Additive storage for bounded
-- user-scoped agent payment and spend grants. Nothing here mounts a route,
-- turns a switch on or changes any existing row's behaviour.
--
-- seekerAgentGrants gains six nullable/default-off payment columns:
--   paymentScopes         JSON array of enabled payment scopes
--                         (subset of ["spend:referrals","checkout:prepare"]);
--                         NULL means none
--   allowPaidBalanceSpend explicit paid-balance spend consent (default false)
--   maxReferralsPerGrant  lifetime paid-referral cap, 0..10 (default 0)
--   paidReferralsSpent    lifetime counter, never reset by settings/pause/revoke
--   allowedBands          JSON array of permitted referral levels; NULL = none
--   allowedPlanIds        JSON array of permitted plan-family ids; NULL = none
-- Existing grants read as disabled: no backfill and no existing column changes.
--
-- assistantApprovals.kind gains 'checkout_prepare' at the end of the ENUM
-- (existing ordinals unchanged), so a prepared hosted-checkout proposal can
-- surface on the seeker's approval card.
--
-- Two initially empty tables own durable idempotency before any runtime reads them:
--   agentCheckoutProposals  one row per user/grant/idempotency key and one per
--                           approval, binding the hosted page to the proposal
--   agentReferralSpends     one row per user/grant/idempotency key, retaining
--                           the exact accepted allocation evidence
--
-- Every ALTER is information_schema-guarded and every CREATE uses IF NOT
-- EXISTS, so a replay or a compatible partial apply changes nothing. An
-- existing target column or ENUM in another shape is refused by name before
-- any DDL. Rollback retains the columns and tables; repair forward.

-- Refuse before any DDL when any payment column already exists in another shape.
SET @apg_scopes_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'paymentScopes');
SET @apg_scopes_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'paymentScopes' AND COLUMN_TYPE = 'json' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @apg_spend_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowPaidBalanceSpend');
SET @apg_spend_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowPaidBalanceSpend' AND COLUMN_TYPE IN ('tinyint(1)', 'tinyint') AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0' AND EXTRA = '');
SET @apg_max_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'maxReferralsPerGrant');
SET @apg_max_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'maxReferralsPerGrant' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0' AND EXTRA = '');
SET @apg_spent_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'paidReferralsSpent');
SET @apg_spent_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'paidReferralsSpent' AND COLUMN_TYPE = 'int' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0' AND EXTRA = '');
SET @apg_bands_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowedBands');
SET @apg_bands_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowedBands' AND COLUMN_TYPE = 'json' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @apg_plans_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowedPlanIds');
SET @apg_plans_valid = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND COLUMN_NAME = 'allowedPlanIds' AND COLUMN_TYPE = 'json' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL AND EXTRA = '');
SET @apg_grant_columns_invalid = (@apg_scopes_exists = 1 AND @apg_scopes_valid = 0) + (@apg_spend_exists = 1 AND @apg_spend_valid = 0) + (@apg_max_exists = 1 AND @apg_max_valid = 0) + (@apg_spent_exists = 1 AND @apg_spent_valid = 0) + (@apg_bands_exists = 1 AND @apg_bands_valid = 0) + (@apg_plans_exists = 1 AND @apg_plans_valid = 0);
SET @ddl = IF(COALESCE(@apg_grant_columns_invalid, 1) = 0, 'SELECT 1', 'SELECT seeker_agent_grants_payment_columns_definition_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Refuse before any DDL when assistantApprovals.kind is neither the legacy
-- two-value ENUM nor the extended three-value ENUM.
SET @apg_kind_old = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assistantApprovals' AND COLUMN_NAME = 'kind' AND COLUMN_TYPE = 'enum(''ask_send'',''credit_spend'')' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL);
SET @apg_kind_new = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assistantApprovals' AND COLUMN_NAME = 'kind' AND COLUMN_TYPE = 'enum(''ask_send'',''credit_spend'',''checkout_prepare'')' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL);
SET @ddl = IF(@apg_kind_old = 1 OR @apg_kind_new = 1, 'SELECT 1', 'SELECT assistant_approvals_kind_enum_definition_mismatch FROM information_schema.TABLES');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Payment columns, default off, added only when absent.
SET @ddl = IF(@apg_scopes_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `paymentScopes` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@apg_spend_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `allowPaidBalanceSpend` boolean NOT NULL DEFAULT FALSE', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@apg_max_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `maxReferralsPerGrant` int NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@apg_spent_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `paidReferralsSpent` int NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@apg_bands_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `allowedBands` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(@apg_plans_exists = 0, 'ALTER TABLE `seekerAgentGrants` ADD COLUMN `allowedPlanIds` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Stable invariants for the new grant columns.
SET @apg_flags_ck = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND CONSTRAINT_NAME = 'seeker_agent_grants_payment_flags_ck');
SET @ddl = IF(@apg_flags_ck = 0, 'ALTER TABLE `seekerAgentGrants` ADD CONSTRAINT `seeker_agent_grants_payment_flags_ck` CHECK (`allowPaidBalanceSpend` IN (0, 1))', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @apg_limits_ck = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND CONSTRAINT_NAME = 'seeker_agent_grants_payment_limits_ck');
SET @ddl = IF(@apg_limits_ck = 0, 'ALTER TABLE `seekerAgentGrants` ADD CONSTRAINT `seeker_agent_grants_payment_limits_ck` CHECK (`maxReferralsPerGrant` BETWEEN 0 AND 10 AND `paidReferralsSpent` >= 0)', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @apg_json_ck = (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seekerAgentGrants' AND CONSTRAINT_NAME = 'seeker_agent_grants_payment_json_ck');
SET @ddl = IF(@apg_json_ck = 0, 'ALTER TABLE `seekerAgentGrants` ADD CONSTRAINT `seeker_agent_grants_payment_json_ck` CHECK ((`paymentScopes` IS NULL OR JSON_TYPE(`paymentScopes`) = ''ARRAY'') AND (`allowedBands` IS NULL OR JSON_TYPE(`allowedBands`) = ''ARRAY'') AND (`allowedPlanIds` IS NULL OR JSON_TYPE(`allowedPlanIds`) = ''ARRAY''))', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Extend the approval kind at the end of the ENUM, preserving existing ordinals.
SET @ddl = IF(@apg_kind_old = 1, 'ALTER TABLE `assistantApprovals` MODIFY `kind` ENUM(''ask_send'',''credit_spend'',''checkout_prepare'') NOT NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- One recoverable hosted-checkout proposal per user/grant/idempotency key.
CREATE TABLE IF NOT EXISTS `agentCheckoutProposals` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `grantId` INT NOT NULL,
  `idempotencyKey` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `bodyHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `approvalId` INT NOT NULL,
  `site` ENUM('test','live') NOT NULL,
  `kind` ENUM('plan','referral') NOT NULL,
  `planId` ENUM('early_to_mid','mid_to_senior','senior_to_executive') NULL,
  `billingRoute` ENUM('IN','INTL') NOT NULL,
  `currency` ENUM('INR','USD') NOT NULL,
  `expectedTotal` INT UNSIGNED NOT NULL,
  `checkoutIntentId` VARCHAR(96) NOT NULL,
  `hostedPageId` VARCHAR(128) NULL,
  `checkoutUrl` VARCHAR(2048) NULL,
  `status` ENUM('creating','awaiting_human_checkout','failed') NOT NULL DEFAULT 'creating',
  `failureReason` VARCHAR(255) NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `agent_checkout_proposals_user_grant_key_unique` (`userId`,`grantId`,`idempotencyKey`),
  UNIQUE KEY `agent_checkout_proposals_approval_unique` (`approvalId`),
  UNIQUE KEY `agent_checkout_proposals_intent_unique` (`site`,`checkoutIntentId`),
  KEY `agent_checkout_proposals_user_idx` (`userId`,`createdAt`),
  KEY `agent_checkout_proposals_grant_idx` (`grantId`),
  CONSTRAINT `agent_checkout_proposals_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `agent_checkout_proposals_grant_fk` FOREIGN KEY (`grantId`) REFERENCES `seekerAgentGrants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `agent_checkout_proposals_approval_fk` FOREIGN KEY (`approvalId`) REFERENCES `assistantApprovals` (`id`) ON DELETE CASCADE,
  CONSTRAINT `agent_checkout_proposals_total_ck` CHECK (`expectedTotal` > 0),
  CONSTRAINT `agent_checkout_proposals_page_ck` CHECK ((`hostedPageId` IS NULL) = (`checkoutUrl` IS NULL)),
  CONSTRAINT `agent_checkout_proposals_plan_ck` CHECK ((`kind` <> 'plan') OR (`planId` IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One durable paid-referral spend admission per user/grant/idempotency key.
CREATE TABLE IF NOT EXISTS `agentReferralSpends` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `userId` INT NOT NULL,
  `grantId` INT NOT NULL,
  `draftId` INT NOT NULL,
  `idempotencyKey` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `bodyHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `acceptedCost` JSON NOT NULL,
  `band` ENUM('early','mid','senior','executive') NOT NULL,
  `units` TINYINT UNSIGNED NOT NULL,
  `status` ENUM('admitted','executed','failed') NOT NULL DEFAULT 'admitted',
  `approvalId` INT NULL,
  `requestId` INT NULL,
  `failureReason` VARCHAR(255) NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `agent_referral_spends_user_grant_key_unique` (`userId`,`grantId`,`idempotencyKey`),
  KEY `agent_referral_spends_grant_idx` (`grantId`,`createdAt`),
  KEY `agent_referral_spends_user_idx` (`userId`,`createdAt`),
  KEY `agent_referral_spends_approval_idx` (`approvalId`),
  CONSTRAINT `agent_referral_spends_user_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `agent_referral_spends_grant_fk` FOREIGN KEY (`grantId`) REFERENCES `seekerAgentGrants` (`id`) ON DELETE CASCADE,
  CONSTRAINT `agent_referral_spends_approval_fk` FOREIGN KEY (`approvalId`) REFERENCES `assistantApprovals` (`id`) ON DELETE SET NULL,
  CONSTRAINT `agent_referral_spends_units_ck` CHECK (`units` IN (0, 1)),
  CONSTRAINT `agent_referral_spends_json_ck` CHECK (JSON_TYPE(`acceptedCost`) = 'OBJECT')
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
