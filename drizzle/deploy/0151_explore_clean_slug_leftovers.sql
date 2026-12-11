-- 0151: EXPLORE-clean-slugs leftovers. Twenty companies were admitted between 0149's rename and the
-- deploy that switched new admissions to readable slugs (the old code was still running), so they carry
-- the same sha256 tail 0149 removed from the other 102. This migration renames those twenty and records
-- each retired address in `companySlugAliases`, which the Pages Function answers with a 301.
--
-- Same guard as 0149: a rename runs only when the clean slug is free, and the alias insert joins on the
-- current slug, so a skipped row simply keeps the address it already had. Additive and re-runnable;
-- nothing is deleted.

SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'appsflyer');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''appsflyer'' WHERE `slug` = ''appsflyer-com-b4d196de0eaa2691''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'attentive');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''attentive'' WHERE `slug` = ''attentive-com-23e51bb8f4a23119''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'checkr');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''checkr'' WHERE `slug` = ''checkr-com-1fbb26373b837edb''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'docker');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''docker'' WHERE `slug` = ''docker-com-26b9cccfe247fdba''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'ebanx');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''ebanx'' WHERE `slug` = ''ebanx-com-2e7208d6d935e89d''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'hevo-data');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''hevo-data'' WHERE `slug` = ''hevodata-com-edfce79b6f36fca6''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'hopper');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''hopper'' WHERE `slug` = ''hopper-com-616a832b184607a9''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'jobber');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''jobber'' WHERE `slug` = ''getjobber-com-f4262b389d7d65ec''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'launchdarkly');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''launchdarkly'' WHERE `slug` = ''launchdarkly-com-4d65c261b63d474e''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'nium');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''nium'' WHERE `slug` = ''nium-com-dee8560a7f8f0510''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'replit');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''replit'' WHERE `slug` = ''replit-com-d6a66c85ff9352ec''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'sanity');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''sanity'' WHERE `slug` = ''sanity-io-5ec4f32e33783777''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'sentry');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''sentry'' WHERE `slug` = ''sentry-io-b2cec97c4ab23097''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'snyk');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''snyk'' WHERE `slug` = ''snyk-io-0e8bc5e0ab2ff0f7''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'tamara');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''tamara'' WHERE `slug` = ''tamara-co-cb385c251ef2b84e''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'thunes');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''thunes'' WHERE `slug` = ''thunes-com-9d94425c411463f8''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'tines');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''tines'' WHERE `slug` = ''tines-com-9d8d84280dbfcc3a''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'truecaller');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''truecaller'' WHERE `slug` = ''truecaller-com-66012e72acbd4f81''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'trustly');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''trustly'' WHERE `slug` = ''trustly-com-40c6fae6c10f3f29''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @taken = (SELECT COUNT(*) FROM `companies` WHERE `slug` = 'zeta');
SET @sql = IF(@taken = 0, 'UPDATE `companies` SET `slug` = ''zeta'' WHERE `slug` = ''zeta-tech-71f3935ed0159990''', 'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
INSERT INTO `companySlugAliases` (`retiredSlug`, `companyId`, `createdAt`)
SELECT v.`old_slug`, c.`id`, CURRENT_TIMESTAMP(3)
FROM (
  SELECT 'appsflyer-com-b4d196de0eaa2691' AS `old_slug`, 'appsflyer' AS `new_slug` UNION ALL SELECT 'attentive-com-23e51bb8f4a23119' AS `old_slug`, 'attentive' AS `new_slug` UNION ALL SELECT 'checkr-com-1fbb26373b837edb' AS `old_slug`, 'checkr' AS `new_slug` UNION ALL SELECT 'docker-com-26b9cccfe247fdba' AS `old_slug`, 'docker' AS `new_slug` UNION ALL SELECT 'ebanx-com-2e7208d6d935e89d' AS `old_slug`, 'ebanx' AS `new_slug` UNION ALL SELECT 'hevodata-com-edfce79b6f36fca6' AS `old_slug`, 'hevo-data' AS `new_slug` UNION ALL SELECT 'hopper-com-616a832b184607a9' AS `old_slug`, 'hopper' AS `new_slug` UNION ALL SELECT 'getjobber-com-f4262b389d7d65ec' AS `old_slug`, 'jobber' AS `new_slug` UNION ALL SELECT 'launchdarkly-com-4d65c261b63d474e' AS `old_slug`, 'launchdarkly' AS `new_slug` UNION ALL SELECT 'nium-com-dee8560a7f8f0510' AS `old_slug`, 'nium' AS `new_slug` UNION ALL SELECT 'replit-com-d6a66c85ff9352ec' AS `old_slug`, 'replit' AS `new_slug` UNION ALL SELECT 'sanity-io-5ec4f32e33783777' AS `old_slug`, 'sanity' AS `new_slug` UNION ALL SELECT 'sentry-io-b2cec97c4ab23097' AS `old_slug`, 'sentry' AS `new_slug` UNION ALL SELECT 'snyk-io-0e8bc5e0ab2ff0f7' AS `old_slug`, 'snyk' AS `new_slug` UNION ALL SELECT 'tamara-co-cb385c251ef2b84e' AS `old_slug`, 'tamara' AS `new_slug` UNION ALL SELECT 'thunes-com-9d94425c411463f8' AS `old_slug`, 'thunes' AS `new_slug` UNION ALL SELECT 'tines-com-9d8d84280dbfcc3a' AS `old_slug`, 'tines' AS `new_slug` UNION ALL SELECT 'truecaller-com-66012e72acbd4f81' AS `old_slug`, 'truecaller' AS `new_slug` UNION ALL SELECT 'trustly-com-40c6fae6c10f3f29' AS `old_slug`, 'trustly' AS `new_slug` UNION ALL SELECT 'zeta-tech-71f3935ed0159990' AS `old_slug`, 'zeta' AS `new_slug`
) v
JOIN `companies` c ON c.`slug` = v.`new_slug`
ON DUPLICATE KEY UPDATE `companyId` = `companyId`;
