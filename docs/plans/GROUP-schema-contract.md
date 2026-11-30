# Group Plan schema contract

This is the exact persistence blueprint for `GROUP-contracts`. It is a contract,
not a migration and does not allocate a migration number. `GROUP-migration` must
copy these columns, indexes, foreign keys and checks without inventing states.
The tables are additive; no existing identity, wallet, ledger or referral row is
changed or deleted. All timestamps are application timestamps supplied by the
service, not database `NOW()` values.

## Conventions

- MySQL 8.0. All identifiers use the repository's existing camelCase table and
  column convention.
- `char(36)` IDs are application-generated opaque UUIDs with an ASCII binary
  collation. They are not login, candidate or provider authority by themselves.
- `int` identity columns reference existing `users.id`, `canonicalPeople.id` or
  `verifiedLoginAliases.id`; foreign keys use `RESTRICT` for paid evidence.
- Amounts are unsigned safe minor units in `bigint`; currency is `INR` or `USD`.
  `quantity` is an unsigned 32-bit value. No provider body or resume bytes are
  stored in these tables.
- State strings are closed by the checks below and by the shared Zod state
  contracts. Legal transitions remain service operations under row locks.

## DDL blueprint

```sql
CREATE TABLE groupPlanGroups (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  buyerCanonicalPersonId int NOT NULL,
  buyerUserId int NOT NULL,
  site varchar(50) NOT NULL,
  environment enum('test','live') NOT NULL,
  createdAt timestamp(3) NOT NULL,
  updatedAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_groups_buyer_site_unique (buyerCanonicalPersonId, site, environment),
  KEY group_plan_groups_buyer_idx (buyerCanonicalPersonId, createdAt),
  CONSTRAINT group_plan_groups_buyer_person_fk FOREIGN KEY (buyerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_groups_buyer_user_fk FOREIGN KEY (buyerUserId)
    REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_groups_time_ck CHECK (updatedAt >= createdAt)
);

CREATE TABLE groupPlanOrders (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  groupId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  buyerCanonicalPersonId int NOT NULL,
  kind enum('initial','addition') NOT NULL,
  state enum('draft','quoted','creating_checkout','pending_payment','partially_paid','paid',
    'activating','complete','requires_review','cancelled') NOT NULL,
  site varchar(50) NOT NULL,
  environment enum('test','live') NOT NULL,
  currency enum('INR','USD') NOT NULL,
  billingRoute enum('chargebee_hosted') NOT NULL,
  policyVersion varchar(128) NOT NULL,
  catalogVersion varchar(128) NOT NULL,
  quoteFingerprint char(64) CHARACTER SET ascii COLLATE ascii_bin,
  idempotencyKey char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recipientCount int unsigned NOT NULL,
  subtotal bigint unsigned NOT NULL,
  discount bigint unsigned NOT NULL,
  total bigint unsigned NOT NULL,
  normalizedRecipients json NOT NULL,
  createdAt timestamp(3) NOT NULL,
  updatedAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_orders_idempotency_unique (buyerCanonicalPersonId, site, environment, idempotencyKey),
  KEY group_plan_orders_group_state_idx (groupId, state, createdAt),
  KEY group_plan_orders_recovery_idx (state, updatedAt),
  CONSTRAINT group_plan_orders_group_fk FOREIGN KEY (groupId) REFERENCES groupPlanGroups (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_orders_buyer_fk FOREIGN KEY (buyerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_orders_count_ck CHECK (recipientCount BETWEEN 1 AND 500),
  CONSTRAINT group_plan_orders_discount_ck CHECK (discount <= subtotal),
  CONSTRAINT group_plan_orders_total_ck CHECK (total = subtotal - discount),
  CONSTRAINT group_plan_orders_fingerprint_ck CHECK (quoteFingerprint IS NULL OR CHAR_LENGTH(quoteFingerprint) = 64),
  CONSTRAINT group_plan_orders_kind_group_ck CHECK (kind = 'initial' OR groupId IS NOT NULL),
  CONSTRAINT group_plan_orders_time_ck CHECK (updatedAt >= createdAt)
);

CREATE TABLE groupPlanAllocations (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  groupId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  orderId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  recipientIndex int unsigned NOT NULL,
  normalizedEmail varchar(320) NOT NULL,
  buyerCanonicalPersonId int NOT NULL,
  candidateCanonicalPersonId int,
  verifiedAliasId int,
  plan varchar(32) NOT NULL,
  extras json NOT NULL,
  currency enum('INR','USD') NOT NULL,
  subtotal bigint unsigned NOT NULL,
  discount bigint unsigned NOT NULL,
  total bigint unsigned NOT NULL,
  state enum('awaiting_payment','paid','claimed','activating','active','requires_review','refunded','cancelled') NOT NULL,
  paymentComponentId char(36) CHARACTER SET ascii COLLATE ascii_bin,
  paidAt timestamp(3),
  claimedAt timestamp(3),
  activatedAt timestamp(3),
  refundedAt timestamp(3),
  createdAt timestamp(3) NOT NULL,
  updatedAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_allocations_order_recipient_unique (orderId, recipientIndex),
  KEY group_plan_allocations_group_state_idx (groupId, state, createdAt),
  KEY group_plan_allocations_candidate_idx (candidateCanonicalPersonId, state),
  CONSTRAINT group_plan_allocations_group_fk FOREIGN KEY (groupId) REFERENCES groupPlanGroups (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_allocations_order_fk FOREIGN KEY (orderId) REFERENCES groupPlanOrders (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_allocations_buyer_fk FOREIGN KEY (buyerCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_allocations_candidate_fk FOREIGN KEY (candidateCanonicalPersonId)
    REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_allocations_alias_fk FOREIGN KEY (verifiedAliasId)
    REFERENCES verifiedLoginAliases (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_allocations_share_ck CHECK (discount <= subtotal AND total = subtotal - discount),
  CONSTRAINT group_plan_allocations_index_ck CHECK (recipientIndex BETWEEN 0 AND 499),
  CONSTRAINT group_plan_allocations_binding_ck CHECK ((candidateCanonicalPersonId IS NULL AND verifiedAliasId IS NULL AND claimedAt IS NULL)
    OR (candidateCanonicalPersonId IS NOT NULL AND verifiedAliasId IS NOT NULL AND claimedAt IS NOT NULL)),
  CONSTRAINT group_plan_allocations_claimed_ck CHECK (state NOT IN ('claimed','activating','active')
    OR (candidateCanonicalPersonId IS NOT NULL AND verifiedAliasId IS NOT NULL AND claimedAt IS NOT NULL)),
  CONSTRAINT group_plan_allocations_payment_ck CHECK (state NOT IN ('paid','claimed','activating','active')
    OR (paymentComponentId IS NOT NULL AND paidAt IS NOT NULL)),
  CONSTRAINT group_plan_allocations_active_ck CHECK (state <> 'active' OR activatedAt IS NOT NULL),
  CONSTRAINT group_plan_allocations_refund_ck CHECK (state <> 'refunded' OR refundedAt IS NOT NULL),
  CONSTRAINT group_plan_allocations_time_ck CHECK (updatedAt >= createdAt)
);

CREATE TABLE groupPlanPaymentComponents (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  orderId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  site varchar(50) NOT NULL,
  environment enum('test','live') NOT NULL,
  purpose enum('plan','referrals') NOT NULL,
  kind enum('recurring','one_time') NOT NULL,
  itemPriceId varchar(128) NOT NULL,
  quantity bigint unsigned NOT NULL,
  amount bigint unsigned NOT NULL,
  currency enum('INR','USD') NOT NULL,
  state enum('pending','creating_checkout','pending_payment','paid','requires_review','cancelled','refunded') NOT NULL,
  idempotencyKey char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  providerCustomerId varchar(255),
  providerPageId varchar(255),
  providerInvoiceId varchar(255),
  providerSubscriptionId varchar(255),
  termStart timestamp(3),
  termEnd timestamp(3),
  paidAt timestamp(3),
  createdAt timestamp(3) NOT NULL,
  updatedAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_components_order_key_unique (orderId, idempotencyKey),
  UNIQUE KEY group_plan_components_page_unique (site, environment, providerPageId),
  UNIQUE KEY group_plan_components_invoice_unique (site, environment, providerInvoiceId),
  KEY group_plan_components_recovery_idx (state, updatedAt),
  CONSTRAINT group_plan_components_order_fk FOREIGN KEY (orderId) REFERENCES groupPlanOrders (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_components_amount_ck CHECK (quantity > 0 AND amount > 0),
  CONSTRAINT group_plan_components_term_ck CHECK (termEnd IS NULL OR termStart IS NOT NULL AND termEnd > termStart),
  CONSTRAINT group_plan_components_time_ck CHECK (updatedAt >= createdAt)
);

ALTER TABLE groupPlanAllocations
  ADD CONSTRAINT group_plan_allocations_component_fk FOREIGN KEY (paymentComponentId)
    REFERENCES groupPlanPaymentComponents (id) ON DELETE RESTRICT;

CREATE TABLE groupPlanProviderEvents (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  site varchar(50) NOT NULL,
  environment enum('test','live') NOT NULL,
  eventId varchar(255) NOT NULL,
  refundId varchar(255),
  componentId char(36) CHARACTER SET ascii COLLATE ascii_bin,
  outcome enum('paid','partially_paid','refunded','cancelled','requires_review') NOT NULL,
  amount bigint unsigned NOT NULL,
  currency enum('INR','USD') NOT NULL,
  providerInvoiceId varchar(255),
  providerTermKey varchar(255),
  processedAt timestamp(3),
  createdAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_events_site_event_unique (site, environment, eventId),
  UNIQUE KEY group_plan_events_site_refund_unique (site, environment, refundId),
  KEY group_plan_events_component_idx (componentId, createdAt),
  CONSTRAINT group_plan_events_component_fk FOREIGN KEY (componentId)
    REFERENCES groupPlanPaymentComponents (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_events_amount_ck CHECK (amount >= 0)
);

CREATE TABLE groupPlanGrantReceipts (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  allocationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  componentId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  providerTermKey varchar(255) NOT NULL,
  level varchar(32) NOT NULL,
  grantKind enum('included','purchased') NOT NULL,
  ledgerTransactionId int,
  grantedUnits bigint unsigned NOT NULL,
  remainingUnits bigint unsigned NOT NULL,
  revokedUnits bigint unsigned NOT NULL DEFAULT 0,
  candidateProofAt timestamp(3) NOT NULL,
  createdAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_grants_allocation_term_level_kind_unique (allocationId, providerTermKey, level, grantKind),
  KEY group_plan_grants_component_idx (componentId, createdAt),
  CONSTRAINT group_plan_grants_allocation_fk FOREIGN KEY (allocationId) REFERENCES groupPlanAllocations (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_grants_component_fk FOREIGN KEY (componentId) REFERENCES groupPlanPaymentComponents (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_grants_ledger_fk FOREIGN KEY (ledgerTransactionId) REFERENCES tokenTransactions (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_grants_units_ck CHECK (remainingUnits + revokedUnits <= grantedUnits)
);

CREATE TABLE groupPlanEmailOutbox (
  id bigint unsigned NOT NULL AUTO_INCREMENT,
  allocationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose enum('activation') NOT NULL,
  destination varchar(320) NOT NULL,
  tokenHash char(64) CHARACTER SET ascii COLLATE ascii_bin,
  tokenExpiresAt timestamp(3),
  attempts int unsigned NOT NULL DEFAULT 0,
  leaseUntil timestamp(3),
  nextAttemptAt timestamp(3) NOT NULL,
  providerState enum('pending','accepted','failed','unknown','review') NOT NULL,
  providerMessageId varchar(255),
  failureCode varchar(80),
  acknowledgedAt timestamp(3),
  createdAt timestamp(3) NOT NULL,
  updatedAt timestamp(3) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_email_allocation_purpose_unique (allocationId, purpose),
  KEY group_plan_email_lease_idx (providerState, nextAttemptAt, leaseUntil),
  CONSTRAINT group_plan_email_allocation_fk FOREIGN KEY (allocationId) REFERENCES groupPlanAllocations (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_email_attempts_ck CHECK (attempts <= 5),
  CONSTRAINT group_plan_email_time_ck CHECK (updatedAt >= createdAt)
);

CREATE TABLE groupPlanDelegations (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  groupId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  allocationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  buyerCanonicalPersonId int NOT NULL,
  candidateCanonicalPersonId int NOT NULL,
  revision int unsigned NOT NULL,
  scope enum('draft_and_propose') NOT NULL,
  consentVersion varchar(128) NOT NULL,
  consentedAt timestamp(3) NOT NULL,
  expiresAt timestamp(3) NOT NULL,
  revokedAt timestamp(3),
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_delegations_allocation_revision_unique (allocationId, revision),
  KEY group_plan_delegations_candidate_idx (candidateCanonicalPersonId, expiresAt, revokedAt),
  CONSTRAINT group_plan_delegations_group_fk FOREIGN KEY (groupId) REFERENCES groupPlanGroups (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_delegations_allocation_fk FOREIGN KEY (allocationId) REFERENCES groupPlanAllocations (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_delegations_buyer_fk FOREIGN KEY (buyerCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_delegations_candidate_fk FOREIGN KEY (candidateCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_delegations_time_ck CHECK (expiresAt > consentedAt AND (revokedAt IS NULL OR revokedAt >= consentedAt))
);

CREATE TABLE groupPlanSendApprovals (
  id char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  groupId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  delegationId char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  delegationRevision int unsigned NOT NULL,
  buyerCanonicalPersonId int NOT NULL,
  candidateCanonicalPersonId int NOT NULL,
  jobUrl varchar(2048) NOT NULL,
  companySlug varchar(160) NOT NULL,
  candidateMessage text NOT NULL,
  documentIds json NOT NULL,
  acceptedCost json NOT NULL,
  quoteFingerprint char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotencyKey char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state enum('proposed','approved','executing','sent','denied','expired','requires_review') NOT NULL,
  createdAt timestamp(3) NOT NULL,
  expiresAt timestamp(3) NOT NULL,
  approvedAt timestamp(3),
  requestId int,
  PRIMARY KEY (id),
  UNIQUE KEY group_plan_send_approval_idempotency_unique (candidateCanonicalPersonId, idempotencyKey),
  KEY group_plan_send_approval_delegation_idx (delegationId, delegationRevision, state),
  CONSTRAINT group_plan_send_approval_group_fk FOREIGN KEY (groupId) REFERENCES groupPlanGroups (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_send_approval_delegation_fk FOREIGN KEY (delegationId) REFERENCES groupPlanDelegations (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_send_approval_buyer_fk FOREIGN KEY (buyerCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_send_approval_candidate_fk FOREIGN KEY (candidateCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_send_approval_request_fk FOREIGN KEY (requestId) REFERENCES referralRequests (id) ON DELETE RESTRICT,
  CONSTRAINT group_plan_send_approval_time_ck CHECK (expiresAt > createdAt AND (approvedAt IS NULL OR approvedAt >= createdAt)),
  CONSTRAINT group_plan_send_approval_request_ck CHECK ((state = 'sent') = (requestId IS NOT NULL))
);
```

`groupPlanAllocations.paymentComponentId` is intentionally constrained only
after the payment component table is created. The migration must use the same transaction/lock ordering as the shared
transaction contract: group, order, sorted allocations, then sorted candidate
wallet rows. No network call is allowed while those rows are locked.

## Verification required before the schema row

`GROUP-migration` must prove this blueprint on MySQL 8 with strict mode and an
isolated database: foreign-key orphan rejection, every unique key under a
concurrent same-key insert, invalid-state/check rejection, test/live separation,
immutable receipt binding, retained identity/wallet/ledger rows, and apply twice
with no changed rows or balances. The production checksum and apply receipt are
required before `GROUP-schema` adds Drizzle models. This document alone is not
schema or production acceptance.
