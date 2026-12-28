-- RECOVERY-site-from-intent (28 Dec 2026): a checkout intent records the billing site that issued its hosted page,
-- so recovery asks that site instead of re-resolving BILLING_ENV. On 28 Dec a TEST page could not be recovered
-- because the route looked it up on the live site. Every row that predates this column was created against the live
-- pair (the demo path writes bandedCheckoutIntents, which carries its own `site`), so `live` is the honest default.
ALTER TABLE `subscriptionCheckoutIntents`
  ADD COLUMN `site` ENUM('test','live') NOT NULL DEFAULT 'live';
