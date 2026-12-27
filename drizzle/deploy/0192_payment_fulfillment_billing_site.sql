-- 0192: MONEY-check-billing-site-stamp (D-1307, issue #5840). Storage only: no row changes, no backfill.
--
-- A pack (credit) checkout row in paymentFulfillments had no record of which Chargebee site created its
-- hosted page, so the daily money check could not tell live-site money from test-site money and pending
-- reconciliation could only ask the configured site. This adds a nullable billingSite stamp written at
-- page creation from the runtime that created the page.
--
-- Nullable with no default, deliberately. A row that predates this column has nothing that names its site:
-- an inferred value from amount, account or date would be a guess with a new name. Those rows stay NULL
-- and are reported as unknown.
--
-- Refuse an incompatible definition instead of silently accepting or repairing it (same shape as 0191).

SET @payment_fulfillment_billing_site_exists = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'paymentFulfillments' AND COLUMN_NAME = 'billingSite'
);
SET @payment_fulfillment_billing_site_valid = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'paymentFulfillments' AND COLUMN_NAME = 'billingSite'
    AND COLUMN_TYPE = 'enum(''test'',''live'')' AND IS_NULLABLE = 'YES' AND COLUMN_DEFAULT IS NULL
    AND EXTRA = '' AND GENERATION_EXPRESSION = ''
);
SET @payment_fulfillment_billing_site_ddl = CASE
  WHEN @payment_fulfillment_billing_site_exists = 0 THEN 'ALTER TABLE `paymentFulfillments` ADD COLUMN `billingSite` ENUM(''test'',''live'') NULL'
  WHEN @payment_fulfillment_billing_site_valid = 1 THEN 'SELECT 1'
  ELSE 'SELECT JSON_EXTRACT(''paymentFulfillments.billingSite incompatible with MONEY-check-billing-site-stamp'', ''$'')'
END;
PREPARE payment_fulfillment_billing_site_stmt FROM @payment_fulfillment_billing_site_ddl;
EXECUTE payment_fulfillment_billing_site_stmt;
DEALLOCATE PREPARE payment_fulfillment_billing_site_stmt;
