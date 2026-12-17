-- 0167: FIRSTVISIT-packet-contact (§2.8, D-019(e)). Seeker-chosen contact details for the accepted
-- referrer's packet: three nullable columns, no backfill, no runtime change on its own. The source
-- switch REFERRAL_PACKET_ENABLED stays false; erasure clears these fields. Rollback retains the
-- columns and stored values; repair forward.

SET @rrc_email_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactEmail'
);
SET @rrc_email_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactEmail'
    AND COLUMN_TYPE = 'varchar(320)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @rrc_email_ddl = CASE
  WHEN @rrc_email_exists = 0 THEN 'ALTER TABLE `referralRequests` ADD COLUMN `contactEmail` VARCHAR(320) NULL'
  WHEN @rrc_email_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT referral_request_contact_email_definition_mismatch FROM information_schema.TABLES'
END;
PREPARE rrc_email_stmt FROM @rrc_email_ddl;
EXECUTE rrc_email_stmt;
DEALLOCATE PREPARE rrc_email_stmt;

SET @rrc_phone_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactPhone'
);
SET @rrc_phone_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactPhone'
    AND COLUMN_TYPE = 'varchar(40)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @rrc_phone_ddl = CASE
  WHEN @rrc_phone_exists = 0 THEN 'ALTER TABLE `referralRequests` ADD COLUMN `contactPhone` VARCHAR(40) NULL'
  WHEN @rrc_phone_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT referral_request_contact_phone_definition_mismatch FROM information_schema.TABLES'
END;
PREPARE rrc_phone_stmt FROM @rrc_phone_ddl;
EXECUTE rrc_phone_stmt;
DEALLOCATE PREPARE rrc_phone_stmt;

SET @rrc_linkedin_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactLinkedIn'
);
SET @rrc_linkedin_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'referralRequests' AND COLUMN_NAME = 'contactLinkedIn'
    AND COLUMN_TYPE = 'varchar(500)' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @rrc_linkedin_ddl = CASE
  WHEN @rrc_linkedin_exists = 0 THEN 'ALTER TABLE `referralRequests` ADD COLUMN `contactLinkedIn` VARCHAR(500) NULL'
  WHEN @rrc_linkedin_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT referral_request_contact_linkedin_definition_mismatch FROM information_schema.TABLES'
END;
PREPARE rrc_linkedin_stmt FROM @rrc_linkedin_ddl;
EXECUTE rrc_linkedin_stmt;
DEALLOCATE PREPARE rrc_linkedin_stmt;
