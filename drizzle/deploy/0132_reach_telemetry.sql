-- 0132: REACH-migration. Additive, empty telemetry storage only; collection remains
-- off and this migration performs no backfill or runtime work. These tables keep
-- aggregate evidence without preserving any actor, person, account or identity.

CREATE TABLE IF NOT EXISTS `reachCompanyDays` (
  `dayUtc` DATE NOT NULL,
  `companyKey` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `resolvedSearches` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `reachableSearches` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `presentUnavailableSearches` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `noReferrerSearches` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `unknownSearches` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT `reach_company_days_pk` PRIMARY KEY (`dayUtc`, `companyKey`),
  KEY `reach_company_days_company_day_idx` (`companyKey`, `dayUtc`),
  CONSTRAINT `reach_company_days_counts_safe_ck` CHECK (
    `resolvedSearches` <= 9007199254740991
    AND `reachableSearches` <= 9007199254740991
    AND `presentUnavailableSearches` <= 9007199254740991
    AND `noReferrerSearches` <= 9007199254740991
    AND `unknownSearches` <= 9007199254740991
  ),
  CONSTRAINT `reach_company_days_category_sum_ck` CHECK (
    CAST(`reachableSearches` AS DECIMAL(20, 0))
      + CAST(`presentUnavailableSearches` AS DECIMAL(20, 0))
      + CAST(`noReferrerSearches` AS DECIMAL(20, 0))
      + CAST(`unknownSearches` AS DECIMAL(20, 0))
      = CAST(`resolvedSearches` AS DECIMAL(20, 0))
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reachResolutionReceipts` (
  `actionId` CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `dayUtc` DATE NOT NULL,
  `companyKey` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `evidence` ENUM('reachable', 'present_unavailable', 'none', 'unknown') NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  CONSTRAINT `reach_resolution_receipts_pk` PRIMARY KEY (`actionId`),
  KEY `reach_resolution_receipts_expiry_action_idx` (`expiresAt`, `actionId`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reachDailySearchers` (
  `dayUtc` DATE NOT NULL,
  `companyKey` VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `searcherHash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `hashKeyEpoch` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  CONSTRAINT `reach_daily_searchers_pk` PRIMARY KEY (`dayUtc`, `companyKey`, `searcherHash`),
  KEY `reach_daily_searchers_day_hash_idx` (`dayUtc`, `searcherHash`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reachCollectionDays` (
  `dayUtc` DATE NOT NULL,
  `hashKeyEpoch` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  `distinctState` ENUM('ok', 'unavailable') NOT NULL,
  `startedAt` DATETIME(3) NOT NULL,
  CONSTRAINT `reach_collection_days_pk` PRIMARY KEY (`dayUtc`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
