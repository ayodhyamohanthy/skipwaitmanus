-- CHECKOUT-anchored-identity (28 Dec 2026): two paths describe one checkout with different ids - the webhook with the
-- provider's event id, recovery with `hosted_page:<id>` - and the duplicate check selects on providerEventId, so the
-- pair never collided and both could credit. Anchor identity on the hosted page, which both paths agree on.
--
-- THIS MIGRATION IS ALSO THE DETECTOR, and it fails loudly on purpose. MySQL rejects a unique index over existing
-- duplicates with "Duplicate entry '<value>' for key '<index>'", naming the hosted page ids that were credited twice.
-- If that happens the migration stops, no index is created, and the deploy does not proceed: a named list of affected
-- buyers is the thing to look at then, not a code change. A migration that skipped its own constraint would hide
-- exactly the case this exists to find.
--
-- NULL is fine and expected: MySQL allows many NULLs in a unique index, and rows with no known hosted page (older
-- subscription events, paid-evidence rows) must stay insertable. Do not add NOT NULL to either column.
ALTER TABLE `paymentFulfillments`
  ADD UNIQUE INDEX `payment_fulfillments_hosted_page_unique` (`provider`, `providerHostedPageId`);

ALTER TABLE `subscriptionEvents`
  ADD COLUMN `providerHostedPageId` varchar(255) NULL,
  ADD UNIQUE INDEX `subscription_events_hosted_page_unique` (`provider`, `providerHostedPageId`);
