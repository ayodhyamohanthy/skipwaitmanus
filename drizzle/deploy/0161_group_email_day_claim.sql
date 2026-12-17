-- 0161: GROUP-email-day-claim (D-522). One empty additive claim table so the Group Plan
-- activation-email sender can atomically claim at most one email per recipient per UTC day.
--
-- `groupPlanEmailDayClaims` holds one row per claimed (`recipientKey`, `utcDay`):
--   `recipientKey`  `person:<canonicalPersonId>` when the allocation is bound to a canonical
--                   person, else `email:<sha256 lowercase hex of the trimmed, lowercased
--                   normalized address>` so no address is copied into logs.
--   `utcDay`        application-supplied UTC calendar day `YYYY-MM-DD` from the sender's
--                   timestamp, never database NOW().
--   `claimedAt`     application-supplied timestamp of the claim.
-- The primary key (`recipientKey`, `utcDay`) settles the race: two concurrent workers cannot
-- both claim the same recipient and day. A row retains no token, token hash, email body,
-- marketing preference or foreign key, and no historical backfill runs. The nine 0128 Group
-- Plan tables are untouched. Replay of a compatible install is a no-op because the CREATE
-- is IF NOT EXISTS. Rollback retains the table and its claim rows.

CREATE TABLE IF NOT EXISTS `groupPlanEmailDayClaims` (
  `recipientKey` VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `utcDay` CHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `claimedAt` TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (`recipientKey`, `utcDay`),
  KEY `group_plan_email_day_claim_day_idx` (`utcDay`),
  CONSTRAINT `group_plan_email_day_claim_key_ck` CHECK (REGEXP_LIKE(`recipientKey`, '^(person:[1-9][0-9]{0,9}|email:[0-9a-f]{64})$', 'c')),
  CONSTRAINT `group_plan_email_day_claim_day_ck` CHECK (REGEXP_LIKE(`utcDay`, '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$', 'c'))
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
