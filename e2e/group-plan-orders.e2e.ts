import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { bandedPlanCatalogPrice, bandedReferralCatalogPrice } from "../shared/bandedCatalog";
import {
  groupPlanPolicySchema, groupPlanQuoteRequestSchema, groupPlanQuoteSchema, serializeGroupPlanQuoteFingerprintInput,
  type GroupPlanQuoteRequest, type GroupPlanQuote,
} from "../shared/groupPlan";
import { createGroupPlanStore, type GroupPlanStore, type GroupPlanBuyerScope } from "../server/groupPlanStore";
import { createGroupPlanOrders, type GroupPlanOrderService, type GroupPlanBuyerOrder } from "../server/groupPlanOrders";
import { MYSQL_INTEGER_OPTIONS } from "../server/mysqlDriverOptions";

const migration = readFileSync(new URL("../drizzle/deploy/0128_group_plan.sql", import.meta.url), "utf8");
const instant = "2026-12-06T10:00:00.000Z";
const buyer: GroupPlanBuyerScope = { userId: 1, site: "group-proof", environment: "test" };
const otherBuyer = { ...buyer, userId: 2 };
const policy = groupPlanPolicySchema.parse({
  version: 1, policyVersion: "group-d413-v1", decision: "D-413",
  institutionDiscount: { eligibility: "admin_approved_institution_only", percent: 10,
    combination: "larger_applicable_no_stacking", additions: "same_rule" },
  payer: "buyer", renewer: "buyer", minimumCandidates: 1,
  term: { interval: "monthly", startsAt: "candidate_claim", duration: "full", evidence: "provider_confirmed",
    proration: "none", additions: "independent_existing_seats_unchanged" },
  unclaimed: "claimable_for_paid_term_existing_refund_policy_only",
  activePaidPlan: "exclude_before_payment_without_buyer_account_disclosure",
  founding: { count: "each_issued_membership_once", recycle: false, priceLock: "continuously_active" },
});
interface Fixture { sql: Connection; pool: Pool; store: GroupPlanStore; orders: GroupPlanOrderService }

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Group order proof refuses a non-local database");
  const options = { ...MYSQL_INTEGER_OPTIONS, host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
  const database = `sw_group_orders_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let connection: Connection | undefined, pool: Pool | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    connection = await mysql.createConnection({ ...options, database });
    await connection.query(`CREATE TABLE canonicalPeople (id int NOT NULL PRIMARY KEY, suspended boolean NOT NULL DEFAULT FALSE);
      CREATE TABLE users (id int NOT NULL PRIMARY KEY, canonicalPersonId int NOT NULL, suspended boolean NOT NULL DEFAULT FALSE);
      CREATE TABLE verifiedLoginAliases (id int NOT NULL PRIMARY KEY, userId int NOT NULL, email varchar(320) NOT NULL);
      CREATE TABLE tokenBalances (id int NOT NULL PRIMARY KEY, userId int NOT NULL, balance int NOT NULL);
      CREATE TABLE tokenTransactions (id int NOT NULL PRIMARY KEY, userId int NOT NULL, amount int NOT NULL);
      CREATE TABLE referralRequests (id int NOT NULL PRIMARY KEY, requesterId int NOT NULL);
      INSERT INTO canonicalPeople VALUES (1,FALSE),(2,FALSE),(3,FALSE),(4,FALSE);
      INSERT INTO users VALUES (1,1,FALSE),(2,2,FALSE),(3,3,FALSE),(4,4,FALSE),(5,1,FALSE);
      INSERT INTO verifiedLoginAliases VALUES (1,3,'candidate-a@example.test'),(2,4,'candidate-b@example.test');
      INSERT INTO tokenBalances VALUES (1,3,19),(2,4,23);
      INSERT INTO tokenTransactions VALUES (1,3,19);`);
    await connection.query(migration);
    pool = mysql.createPool({ ...options, database, connectionLimit: 8 });
    const store = createGroupPlanStore(drizzle(pool));
    await run({ sql: connection, pool, store, orders: createGroupPlanOrders(store, { enabled: () => true, now: () => instant }) });
    const [balances] = await connection.query<RowDataPacket[]>("SELECT balance FROM tokenBalances ORDER BY id");
    expect(balances.map(row => row.balance)).toEqual([19, 23]);
    const [aliases] = await connection.query<RowDataPacket[]>("SELECT id FROM verifiedLoginAliases ORDER BY id");
    expect(aliases.map(row => row.id)).toEqual([1, 2]);
    const [ledger] = await connection.query<RowDataPacket[]>("SELECT * FROM tokenTransactions");
    expect(ledger).toEqual([{ id: 1, userId: 3, amount: 19 }]);
  } finally {
    try { await pool?.end(); await connection?.end(); }
    finally { try { await admin.query(`DROP DATABASE IF EXISTS \`${database}\``); } finally { await admin.end(); } }
  }
}
function request(emails = ["candidate-a@example.test", "candidate-b@example.test"], groupId?: string): GroupPlanQuoteRequest {
  return groupPlanQuoteRequestSchema.parse({ kind: groupId ? "addition" : "initial", ...(groupId ? { groupId } : {}),
    recipientInput: emails.join("\n"), diagnosticsReviewed: false,
    recipients: emails.map(email => ({ email, plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] })), currency: "INR" });
}
function quoteFor(order: GroupPlanBuyerOrder): GroupPlanQuote {
  const lines = order.recipients.flatMap(recipient => {
    const planPrice = bandedPlanCatalogPrice(recipient.plan, order.currency);
    return [{ email: recipient.email, price: planPrice, quantity: 1, subtotal: planPrice.amount, discount: 0, total: planPrice.amount },
      ...recipient.extras.map(extra => {
        const price = bandedReferralCatalogPrice(extra.level, order.currency), subtotal = price.amount * extra.quantity;
        return { email: recipient.email, price, quantity: extra.quantity, subtotal, discount: 0, total: subtotal };
      })];
  });
  const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0);
  const fingerprintInput = { version: 1, quoteId: randomUUID(), intent: { ...order.kind, orderId: order.id },
    site: order.site, environment: order.environment, catalog: { version: "banded-d219-v1", fingerprint: "b".repeat(64) },
    policy, recipients: order.recipients, currency: order.currency, billingRoute: "chargebee_hosted", lines,
    subtotal, discount: 0, total: subtotal, issuedAt: instant, expiresAt: "2026-12-06T10:10:00.000Z" } as const;
  const fingerprint = createHash("sha256").update(serializeGroupPlanQuoteFingerprintInput(fingerprintInput)).digest("hex");
  return groupPlanQuoteSchema.parse({ version: 1, fingerprintInput, fingerprint });
}
async function confirm(orders: GroupPlanOrderService, draft: GroupPlanBuyerOrder, quote = quoteFor(draft), scope = buyer) {
  return orders.confirmDraft(scope, draft.groupId, draft.id, { expectedDraftFingerprint: draft.draftFingerprint,
    confirmation: { quoteId: quote.fingerprintInput.quoteId, fingerprint: quote.fingerprint } }, quote);
}
/** Synthetic provider receipts only; the production settlement authority belongs to GROUP-payments. */
async function markPaid(sql: Connection, order: GroupPlanBuyerOrder) {
  const componentId = randomUUID();
  await sql.execute(`INSERT INTO groupPlanPaymentComponents
    (id,orderId,site,environment,purpose,kind,itemPriceId,quantity,amount,currency,state,idempotencyKey,paidAt,createdAt,updatedAt)
    VALUES (?,?,?,'test','plan','recurring','fixture-only',1,?,'INR','paid',?,'2026-12-06 10:00:00.000','2026-12-06 10:00:00.000','2026-12-06 10:00:00.000')`,
  [componentId, order.id, order.site, order.total, "c".repeat(64)]);
  await sql.execute("UPDATE groupPlanAllocations SET state='paid',paymentComponentId=?,paidAt='2026-12-06 10:00:00.000' WHERE orderId=?", [componentId, order.id]);
  await sql.execute("UPDATE groupPlanOrders SET state='paid' WHERE id=?", [order.id]);
}
async function paidInitial(fixture: Fixture) {
  const draft = await fixture.orders.createDraft(buyer, randomUUID(), request());
  const quoted = await confirm(fixture.orders, draft);
  await markPaid(fixture.sql, quoted);
  return fixture.orders.readOrder(buyer, draft.groupId, draft.id);
}

test("owned drafts replay once, reject changed bodies and protect optimistic edits", async () => withDatabase(async ({ orders, sql }) => {
  const key = randomUUID(), input = request();
  const drafts = await Promise.all(Array.from({ length: 6 }, () => orders.createDraft(buyer, key, input)));
  const first = drafts[0];
  if (!first) throw new Error("Missing draft");
  expect(drafts.map(draft => draft.id)).toEqual(drafts.map(() => first.id));
  await expect(orders.createDraft(buyer, key, request(["changed@example.test"]))).rejects.toMatchObject({ code: "idempotency_conflict" });
  await expect(orders.updateDraft(buyer, first.groupId, first.id, "f".repeat(64), input)).rejects.toMatchObject({ code: "quote_changed" });
  const updated = await orders.updateDraft(buyer, first.groupId, first.id, first.draftFingerprint, request(["changed@example.test"]));
  expect(updated.recipients.map(recipient => recipient.email)).toEqual(["changed@example.test"]);
  expect(updated.total).toBe(0);
  await expect(orders.updateDraft(buyer, first.groupId, first.id, first.draftFingerprint, input)).rejects.toMatchObject({ code: "quote_changed" });
  const [counts] = await sql.query<RowDataPacket[]>("SELECT (SELECT COUNT(*) FROM groupPlanGroups) AS groupsCount, (SELECT COUNT(*) FROM groupPlanOrders) AS ordersCount");
  expect(counts).toEqual([{ groupsCount: 1, ordersCount: 1 }]);
}));

test("cancelling an owned draft persists only once without allocating seats or starting payment", async () => withDatabase(async ({ orders, store, sql }) => {
  const draft = await orders.createDraft(buyer, randomUUID(), request());
  let now = "2026-12-06T10:01:00.123Z";
  const service = createGroupPlanOrders(store, { enabled: () => true, now: () => now });
  const cancelled = await service.cancelDraft(buyer, draft.groupId, draft.id);
  expect(cancelled).toEqual({ ...draft, state: "cancelled", updatedAt: now });
  expect(await orders.readOrder(buyer, draft.groupId, draft.id)).toEqual(cancelled);
  now = "2026-12-06T10:02:00.000Z";
  expect(await service.cancelDraft(buyer, draft.groupId, draft.id)).toEqual(cancelled);
  expect(await orders.readOrder(buyer, draft.groupId, draft.id)).toEqual(cancelled);
  const [counts] = await sql.query<RowDataPacket[]>(`SELECT (SELECT COUNT(*) FROM groupPlanAllocations) AS allocations,
    (SELECT COUNT(*) FROM groupPlanPaymentComponents) AS payments`);
  expect(counts).toEqual([{ allocations: 0, payments: 0 }]);
}));

test("buyer, candidate, site and environment isolation hold for every nested identifier", async () => withDatabase(async ({ orders }) => {
  const first = await confirm(orders, await orders.createDraft(buyer, randomUUID(), request()));
  const second = await orders.createDraft(otherBuyer, randomUUID(), request(["other@example.test"]));
  const allocation = first.allocations[0];
  if (!allocation) throw new Error("Missing allocation");
  for (const scope of [otherBuyer, { ...buyer, userId: 3 }, { ...buyer, site: "other-site" }, { ...buyer, environment: "live" as const }]) {
    await expect(orders.readOrder(scope, first.groupId, first.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(orders.readAllocation(scope, first.groupId, first.id, allocation.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(orders.updateDraft(scope, first.groupId, first.id, first.draftFingerprint, request())).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(orders.cancelDraft(scope, first.groupId, first.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    await expect(confirm(orders, first, quoteFor(first), scope)).rejects.toMatchObject({ code: "not_found", status: 404 });
  }
  await expect(orders.cancelDraft(buyer, second.groupId, second.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
  await expect(orders.cancelDraft(buyer, first.groupId, second.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
  await expect(orders.cancelDraft(otherBuyer, second.groupId, first.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
  expect(await orders.readOrder(otherBuyer, second.groupId, second.id)).toEqual(second);
  await expect(orders.readOrder(buyer, first.groupId, second.id)).rejects.toMatchObject({ code: "not_found" });
  await expect(orders.readAllocation(buyer, first.groupId, second.id, allocation.id)).rejects.toMatchObject({ code: "not_found" });
  expect((await orders.readOrder({ ...buyer, userId: 5 }, first.groupId, first.id)).id).toBe(first.id);
}));

test("confirmation is atomic and immutable; replay, expiry, tampering and payment counts stay honest", async () => withDatabase(async fixture => {
  const draft = await fixture.orders.createDraft(buyer, randomUUID(), request()), quote = quoteFor(draft);
  const expired = createGroupPlanOrders(fixture.store, { enabled: () => true, now: () => "2026-12-06T10:10:00.000Z" });
  await expect(confirm(expired, draft, quote)).rejects.toMatchObject({ code: "quote_changed" });
  await expect(confirm(fixture.orders, draft, { ...quote, fingerprint: "f".repeat(64) })).rejects.toMatchObject({ code: "quote_changed" });
  const snapshots = await Promise.all(Array.from({ length: 6 }, () => confirm(fixture.orders, draft, quote)));
  const first = snapshots[0];
  if (!first) throw new Error("Missing snapshot");
  expect(snapshots).toEqual(snapshots.map(() => first));
  expect(first.allocations.map(allocation => allocation.amountShare.total)).toEqual([62700, 62700]);
  expect(first.paidSeatCount).toBe(0);
  expect(await confirm(expired, draft, quote)).toEqual(first);
  await expect(confirm(fixture.orders, draft)).rejects.toMatchObject({ code: "idempotency_conflict" });
  await expect(fixture.orders.updateDraft(buyer, draft.groupId, draft.id, draft.draftFingerprint, request())).rejects.toMatchObject({ code: "invalid_transition" });
  await expect(fixture.orders.cancelDraft(buyer, first.groupId, first.id)).rejects.toMatchObject({ code: "invalid_transition", status: 409 });
  expect(await fixture.orders.readOrder(buyer, first.groupId, first.id)).toEqual(first);
  await markPaid(fixture.sql, first);
  const paid = await fixture.orders.readOrder(buyer, first.groupId, first.id);
  expect(paid.paidSeatCount).toBe(2);
  await expect(fixture.orders.cancelDraft(buyer, paid.groupId, paid.id)).rejects.toMatchObject({ code: "invalid_transition", status: 409 });
  expect((await confirm(expired, draft, quote)).allocations).toEqual(paid.allocations);
  const recovery = createGroupPlanOrders(fixture.store, { enabled: () => false });
  expect(await recovery.readOrder(buyer, paid.groupId, paid.id)).toEqual(paid);
}));

test("concurrent one-seat additions replay once and leave the paid original untouched", async () => withDatabase(async fixture => {
  const original = await paidInitial(fixture), key = randomUUID();
  const input = request(["added-one@example.test"], original.groupId);
  const attempts = await Promise.all(Array.from({ length: 6 }, () => fixture.orders.createDraft(buyer, key, input)));
  const first = attempts[0];
  if (!first) throw new Error("Missing addition");
  expect(attempts.map(order => order.id)).toEqual(attempts.map(() => first.id));
  const second = await fixture.orders.createDraft(buyer, randomUUID(), request(["added-two@example.test"], original.groupId));
  const added = await Promise.all([confirm(fixture.orders, first), confirm(fixture.orders, second)]);
  for (const order of added) { expect(order.allocations).toHaveLength(1); await markPaid(fixture.sql, order); }
  expect(await fixture.orders.readOrder(buyer, original.groupId, original.id)).toEqual(original);
  const [counts] = await fixture.sql.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM groupPlanAllocations WHERE state='paid'");
  expect(counts).toEqual([{ n: 4 }]);
}));

test("allocation insert failure rolls back the whole addition, not the paid original", async () => withDatabase(async fixture => {
  const original = await paidInitial(fixture);
  const draft = await fixture.orders.createDraft(buyer, randomUUID(), request(["new-a@example.test", "new-b@example.test"], original.groupId));
  const duplicateId = randomUUID();
  const failing = createGroupPlanOrders(fixture.store, { enabled: () => true, now: () => instant, newId: () => duplicateId });
  await expect(confirm(failing, draft)).rejects.toThrow();
  expect(await fixture.orders.readOrder(buyer, draft.groupId, draft.id)).toEqual(draft);
  expect(await fixture.orders.readOrder(buyer, original.groupId, original.id)).toEqual(original);
  const [counts] = await fixture.sql.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM groupPlanAllocations");
  expect(counts).toEqual([{ n: 2 }]);
}));

test("distinct-key simultaneous additions cannot reserve the same recipient twice", async () => withDatabase(async fixture => {
  const original = await paidInitial(fixture), input = request(["same-addition@example.test"], original.groupId);
  const left = await fixture.orders.createDraft(buyer, randomUUID(), input), right = await fixture.orders.createDraft(buyer, randomUUID(), input);
  const results = await Promise.allSettled([confirm(fixture.orders, left), confirm(fixture.orders, right)]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  const rejection = results.find(result => result.status === "rejected");
  expect(rejection).toMatchObject({ status: "rejected", reason: { code: "invalid_transition" } });
  expect(await fixture.orders.readOrder(buyer, original.groupId, original.id)).toEqual(original);
  const [counts] = await fixture.sql.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM groupPlanAllocations");
  expect(counts).toEqual([{ n: 3 }]);
}));
