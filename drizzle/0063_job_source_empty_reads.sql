-- JOBS-empty-boards (owner, 23 Dec 2026): a source that returns no postings is a false claim on a company page.
-- The sync counts consecutive empty reads, retires the row at three with a reason in words, and restores it the moment
-- the board yields a posting again. Additive only: two nullable/defaulted columns, no backfill of other data.
ALTER TABLE `companyJobSources`
  ADD COLUMN `zeroPostingReads` int NOT NULL DEFAULT 0,
  ADD COLUMN `statusReason` varchar(200);

-- The twelve boards measured empty on 23 Dec 2026 06:36 IST: every one answered its public feed 200 with zero
-- postings, which is an empty board rather than a broken read. Wiz and Freshworks are left alone: both carry jobs from
-- another source, so their empty duplicate row is redundant, not dishonest.
UPDATE `companyJobSources` SET `status` = 'unverified',
  `statusReason` = 'no postings in 3 consecutive reads', `zeroPostingReads` = 3
WHERE (`provider`, `boardToken`) IN (
  ('lever', 'kpmg'), ('greenhouse', 'webflow'), ('lever', 'spotify'), ('ashby', 'confluent'),
  ('ashby', 'loom'), ('lever', 'highspot'), ('ashby', 'spendesk'), ('greenhouse', 'lightricks'),
  ('greenhouse', 'thinkific'), ('greenhouse', 'nubank'), ('ashby', 'loft'), ('greenhouse', 'mercari')
);
