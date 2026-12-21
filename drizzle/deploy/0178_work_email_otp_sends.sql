-- 0178: P0-email-code-server (D-491 (6)). The send line written where it can be queried, not only
-- to a console a report cannot read back: one row per code email, carrying the event, plane,
-- latency, outcome, the provider's request id and the OTP tables' own one-way address fingerprint
-- (`h:<hmac>`, never the address). reportOtpSend writes it; readOtpSendRows reads it newest first.
-- No backfill, seed, route or switch change. Safe to apply twice.
-- Rollback: drop the table; the console line and the Sentry capture are unchanged.
CREATE TABLE IF NOT EXISTS `workEmailOtpSends` (
  `id` int AUTO_INCREMENT NOT NULL PRIMARY KEY,
  `event` varchar(32) NOT NULL,
  `plane` varchar(1) NOT NULL,
  `latencyMs` int NOT NULL,
  `outcome` varchar(32) NOT NULL,
  `requestId` varchar(128) NULL,
  `addressHash` varchar(96) NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `work_email_otp_sends_created_idx` (`createdAt`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
