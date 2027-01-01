-- 0176: ANALYTICS-funnel-visit (D-054 addition, D-937). Additive aggregate visit counter only:
-- one row per (UTC day, closed step label, closed source label, closed device label) with a count.
-- Counts only: no person, session, cookie, IP, raw user agent or raw referrer is stored.
-- The closed label sets live in shared/activationFunnel.ts and shared/journeyDimensions.ts; the
-- server validates every label before writing. Every day is an application-supplied UTC date,
-- never database NOW(). No backfill, seed, route or switch change. Safe to apply twice.
-- Rollback: drop the table and the counter call; the admin panel falls back to the not-measured
-- label rather than inventing zero.
CREATE TABLE IF NOT EXISTS `funnelDaily` (
  `day` date NOT NULL,
  `step` varchar(32) NOT NULL,
  `source` varchar(16) NOT NULL,
  `device` varchar(16) NOT NULL,
  `count` int unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`day`, `step`, `source`, `device`),
  CONSTRAINT `funnel_daily_step_ck` CHECK (`step` IN ('landing_link_valid', 'ask_link_valid')),
  CONSTRAINT `funnel_daily_source_ck` CHECK (`source` IN ('direct', 'internal', 'search', 'social', 'referral', 'unknown')),
  CONSTRAINT `funnel_daily_device_ck` CHECK (`device` IN ('desktop', 'mobile', 'tablet', 'unknown')),
  CONSTRAINT `funnel_daily_count_ck` CHECK (`count` >= 0)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
