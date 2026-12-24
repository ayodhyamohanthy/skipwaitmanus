-- 0186: PAY-invoice-reconcile (owner, 24 Dec 2026). `billingReviewOutbox`.`lastError` was VARCHAR(80) and the
-- reconciler writes "<reason>: <sentence>" into it, so every verdict was cut mid-word. The row an operator read said
-- "no_subscription_on_invoice: the invoice names no subscription and the provider a", which turns a clear answer into
-- a mystery and hides real failures next to a known-harmless one. Widen the column so the composed line survives
-- whole; the reconciler now writes up to 255 characters to match.
--
-- Additive and idempotent: MODIFY to a wider length is a no-op when it already holds the wider type, so a re-run
-- changes nothing and no row is rewritten.
SET NAMES utf8mb4;

ALTER TABLE `billingReviewOutbox` MODIFY COLUMN `lastError` VARCHAR(255) NULL;
