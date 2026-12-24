-- 0164: REACH-invite-migration (D-450 (5), D-532). Additive weekly invitation-arrival
-- storage only; REACH_TELEMETRY_ENABLED stays false. No backfill, emitter, runtime reader,
-- admin exposure, legal text or external call is added. Replay is a no-op because every
-- CREATE is IF NOT EXISTS and no existing table is altered.
--
-- reachInviteArrivals holds one private canonical-person arrival event. The primary key
-- (`canonicalPersonId`) is the unique canonical-person dedupe key: the first arrival wins,
-- and later invitation completions for the same canonical person do not add a second count.
-- `arrivedAt` is the application-supplied UTC timestamp, never database NOW(); indexes on
-- (`channel`, `arrivedAt`) serve weekly counts and on (`arrivedAt`, `canonicalPersonId`)
-- serve 90-day bounded retention. Invitation channel, role and role evidence use ASCII
-- binary values so case variants cannot split a count. The paired check keeps the channel
-- to its only valid role and evidence (contract shared/reachInvites.ts). No email, IP,
-- query, token, free text, metadata, per-person admin view or invitation reference exists.
-- Canonical-person deletion cascades; no historical rows are backfilled.
--
-- reachInviteChannelCoverage holds at most one row per invitation channel. A non-null
-- `coveredFrom` is the coverage marker: without a row (or with NULL) the channel is not
-- covered, so pre-collection and incomplete weeks stay unavailable with coverage stated,
-- never zero. Rollback retains both tables and their rows; repair is forward.

CREATE TABLE IF NOT EXISTS `reachInviteArrivals` (
  `canonicalPersonId` INT NOT NULL,
  `channel` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `role` VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `roleEvidence` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `arrivedAt` DATETIME(3) NOT NULL,
  CONSTRAINT `reach_invite_arrivals_pk` PRIMARY KEY (`canonicalPersonId`),
  KEY `reach_invite_arrivals_channel_arrived_idx` (`channel`, `arrivedAt`),
  KEY `reach_invite_arrivals_arrived_person_idx` (`arrivedAt`, `canonicalPersonId`),
  CONSTRAINT `reach_invite_arrivals_person_fk` FOREIGN KEY (`canonicalPersonId`)
    REFERENCES `canonicalPeople` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT `reach_invite_arrivals_person_ck` CHECK (`canonicalPersonId` > 0),
  CONSTRAINT `reach_invite_arrivals_channel_ck` CHECK (
    `channel` IN ('company_coverage_invite', 'personal_referral_invite')
  ),
  CONSTRAINT `reach_invite_arrivals_identity_ck` CHECK (
    (`channel` = 'company_coverage_invite' AND `role` = 'referrer' AND `roleEvidence` = 'verified_work_email')
    OR (`channel` = 'personal_referral_invite' AND `role` = 'seeker' AND `roleEvidence` = 'verified_primary_email')
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `reachInviteChannelCoverage` (
  `channel` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `coveredFrom` DATETIME(3) NULL,
  CONSTRAINT `reach_invite_channel_coverage_pk` PRIMARY KEY (`channel`),
  CONSTRAINT `reach_invite_channel_coverage_channel_ck` CHECK (
    `channel` IN ('company_coverage_invite', 'personal_referral_invite')
  )
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
