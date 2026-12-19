import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { groupPlanProviderEvents, groupPlanOrders } from "../drizzle/schema";
import { MYSQL_INTEGER_OPTIONS } from "../server/mysqlDriverOptions";
import { validateGroupPlanSchema, type GroupPlanSchemaReader } from "../server/groupPlanSchema";

const sql = readFileSync(new URL("../drizzle/deploy/0128_group_plan.sql", import.meta.url), "utf8");
const tables = ["groupPlanGroups", "groupPlanOrders", "groupPlanAllocations", "groupPlanPaymentComponents", "groupPlanProviderEvents", "groupPlanGrantReceipts", "groupPlanEmailOutbox", "groupPlanDelegations", "groupPlanSendApprovals"] as const;
type Table = typeof tables[number];
type Values = Readonly<Record<string, string | number | null>>;
interface CountRow extends RowDataPacket { n: number }
interface Fixture { db: Connection; connect: () => Promise<Connection>; original: RowDataPacket[][] }
const createdAt = "2026-11-30 00:00:00.000";
const expiresAt = "2026-12-30 00:00:00.000";
const digest = () => randomUUID().replaceAll("-", "").repeat(2);

async function insert(db: Connection, table: Table, values: Values) {
  const columns = Object.keys(values);
  await db.execute(`INSERT INTO \`${table}\` (${columns.map(column => `\`${column}\``).join(",")}) VALUES (${columns.map(() => "?").join(",")})`, Object.values(values));
}

async function legacySnapshot(db: Connection) {
  return Promise.all(["canonicalPeople", "users", "verifiedLoginAliases", "tokenBalances", "tokenTransactions", "referralRequests"].map(async table => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY id`);
    return rows;
  }));
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Group migration proof refuses a non-local database");
  const options = { ...MYSQL_INTEGER_OPTIONS, host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_group_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query(`CREATE TABLE canonicalPeople (id int NOT NULL PRIMARY KEY);
      CREATE TABLE users (id int NOT NULL PRIMARY KEY, canonicalPersonId int NOT NULL);
      CREATE TABLE verifiedLoginAliases (id int NOT NULL PRIMARY KEY, userId int NOT NULL, email varchar(320) NOT NULL);
      CREATE TABLE tokenBalances (id int NOT NULL PRIMARY KEY, userId int NOT NULL, balance int NOT NULL, monthlyCreditsRemaining int NOT NULL);
      CREATE TABLE tokenTransactions (id int NOT NULL PRIMARY KEY, userId int NOT NULL, amount int NOT NULL, referenceId varchar(128) NOT NULL);
      CREATE TABLE referralRequests (id int NOT NULL PRIMARY KEY, requesterId int NOT NULL, status varchar(32) NOT NULL);
      INSERT INTO canonicalPeople VALUES (1),(2),(3);
      INSERT INTO users VALUES (1,1),(2,2),(3,3);
      INSERT INTO verifiedLoginAliases VALUES (1,2,'candidate@example.test');
      INSERT INTO tokenBalances VALUES (1,1,7,3),(2,2,11,2),(3,3,19,1);
      INSERT INTO tokenTransactions VALUES (1,2,11,'existing-purchase');
      INSERT INTO referralRequests VALUES (1,2,'pending');`);
    const original = await legacySnapshot(db);
    await db.query(sql);
    await run({ db, original, connect: () => mysql.createConnection({ ...options, database }) });
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function graph(db: Connection) {
  const groupId = randomUUID(), orderId = randomUUID(), allocationId = randomUUID(), componentId = randomUUID(), delegationId = randomUUID();
  const time = { createdAt, updatedAt: createdAt };
  const group = { id: groupId, buyerCanonicalPersonId: 1, buyerUserId: 1, site: "group-proof", environment: "test", ...time };
  const order = { id: orderId, groupId, buyerCanonicalPersonId: 1, kind: "initial", state: "paid", site: "group-proof", environment: "test", currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "d413", catalogVersion: "fixture", quoteFingerprint: digest(), idempotencyKey: digest(), recipientCount: 1, subtotal: 100, discount: 10, total: 90, normalizedRecipients: '["candidate@example.test"]', ...time };
  const component = { id: componentId, orderId, site: "group-proof", environment: "test", purpose: "plan", kind: "recurring", itemPriceId: "fixture-plan", quantity: 1, amount: 90, currency: "INR", state: "paid", idempotencyKey: digest(), providerPageId: "page", providerInvoiceId: "invoice", providerSubscriptionId: "subscription", termStart: createdAt, termEnd: expiresAt, paidAt: createdAt, ...time };
  const allocation = { id: allocationId, groupId, orderId, recipientIndex: 0, normalizedEmail: "candidate@example.test", buyerCanonicalPersonId: 1, candidateCanonicalPersonId: 2, verifiedAliasId: 1, plan: "early_to_mid", extras: "[]", currency: "INR", subtotal: 100, discount: 10, total: 90, state: "active", paymentComponentId: componentId, paidAt: createdAt, claimedAt: createdAt, activatedAt: createdAt, ...time };
  const event = { site: "group-proof", environment: "test", eventId: "paid-event", componentId, outcome: "paid", amount: 90, currency: "INR", providerInvoiceId: "invoice", providerTermKey: "term", processedAt: createdAt, createdAt };
  const receipt = { allocationId, componentId, providerTermKey: "term", level: "early", grantKind: "included", ledgerTransactionId: 1, grantedUnits: 3, remainingUnits: 2, revokedUnits: 1, candidateProofAt: createdAt, createdAt };
  const email = { allocationId, purpose: "activation", destination: "candidate@example.test", tokenHash: digest(), tokenExpiresAt: expiresAt, attempts: 1, nextAttemptAt: createdAt, providerState: "accepted", providerMessageId: "message", acknowledgedAt: createdAt, ...time };
  const delegation = { id: delegationId, groupId, allocationId, buyerCanonicalPersonId: 1, candidateCanonicalPersonId: 2, revision: 1, scope: "draft_and_propose", consentVersion: "fixture", consentedAt: createdAt, expiresAt };
  const approval = { id: randomUUID(), groupId, delegationId, delegationRevision: 1, buyerCanonicalPersonId: 1, candidateCanonicalPersonId: 2, jobUrl: "https://employer.example.test/jobs/one", companySlug: "fixture", candidateMessage: "Candidate-approved fixture", documentIds: "[]", acceptedCost: "{}", quoteFingerprint: digest(), idempotencyKey: digest(), state: "sent", createdAt, expiresAt, approvedAt: createdAt, requestId: 1 };
  const rows = { groupPlanGroups: group, groupPlanOrders: order, groupPlanAllocations: allocation, groupPlanPaymentComponents: component, groupPlanProviderEvents: event, groupPlanGrantReceipts: receipt, groupPlanEmailOutbox: email, groupPlanDelegations: delegation, groupPlanSendApprovals: approval };
  for (const table of ["groupPlanGroups", "groupPlanOrders", "groupPlanPaymentComponents", "groupPlanAllocations", "groupPlanProviderEvents", "groupPlanGrantReceipts", "groupPlanEmailOutbox", "groupPlanDelegations", "groupPlanSendApprovals"] as const) await insert(db, table, rows[table]);
  return rows;
}

async function snapshot(db: Connection) {
  return Promise.all(tables.map(async table => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY id`);
    return rows;
  }));
}

const rejectUpdate = async (db: Connection, table: Table, values: Values, code: string) => {
  const columns = Object.keys(values);
  await expect(db.execute(`UPDATE \`${table}\` SET ${columns.map(column => `\`${column}\`=?`).join(",")}`, Object.values(values))).rejects.toMatchObject({ code });
};

test("Group DDL is additive, starts empty and applies twice without changing existing identities or balances", async () => {
  await withDatabase(async ({ db, original }) => {
    expect(await legacySnapshot(db)).toEqual(original);
    expect(await snapshot(db)).toEqual(tables.map(() => []));
    await graph(db);
    const before = await snapshot(db);
    await db.query(sql);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
    expect(await legacySnapshot(db)).toEqual(original);
  });
});

test("foreign keys reject orphaned bindings and retain the identities, aliases, ledger and requests behind paid evidence", async () => {
  await withDatabase(async ({ db }) => {
    await graph(db);
    const before = await snapshot(db);
    const missing = randomUUID();
    const cases: readonly [Table, Values][] = [
      ["groupPlanGroups", { buyerCanonicalPersonId: 999 }], ["groupPlanGroups", { buyerUserId: 999 }],
      ["groupPlanOrders", { groupId: missing }], ["groupPlanOrders", { buyerCanonicalPersonId: 999 }],
      ["groupPlanAllocations", { groupId: missing }], ["groupPlanAllocations", { orderId: missing }],
      ["groupPlanAllocations", { buyerCanonicalPersonId: 999 }], ["groupPlanAllocations", { candidateCanonicalPersonId: 999 }],
      ["groupPlanAllocations", { verifiedAliasId: 999 }], ["groupPlanAllocations", { paymentComponentId: missing }],
      ["groupPlanPaymentComponents", { orderId: missing }], ["groupPlanProviderEvents", { componentId: missing }],
      ["groupPlanGrantReceipts", { allocationId: missing }], ["groupPlanGrantReceipts", { componentId: missing }],
      ["groupPlanGrantReceipts", { ledgerTransactionId: 999 }], ["groupPlanEmailOutbox", { allocationId: missing }],
      ["groupPlanDelegations", { groupId: missing }], ["groupPlanDelegations", { allocationId: missing }],
      ["groupPlanDelegations", { buyerCanonicalPersonId: 999 }], ["groupPlanDelegations", { candidateCanonicalPersonId: 999 }],
      ["groupPlanSendApprovals", { groupId: missing }], ["groupPlanSendApprovals", { delegationId: missing }],
      ["groupPlanSendApprovals", { buyerCanonicalPersonId: 999 }], ["groupPlanSendApprovals", { candidateCanonicalPersonId: 999 }],
      ["groupPlanSendApprovals", { requestId: 999 }],
    ];
    for (const [table, values] of cases) await rejectUpdate(db, table, values, "ER_NO_REFERENCED_ROW_2");
    for (const table of ["canonicalPeople", "users", "verifiedLoginAliases", "tokenTransactions", "referralRequests"]) {
      await expect(db.execute(`DELETE FROM \`${table}\` WHERE id=?`, [table === "canonicalPeople" ? 2 : 1])).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    }
    expect(await snapshot(db)).toEqual(before);
  });
});

test("closed states and payment, claim, consent, amount and timestamp checks reject invalid rows atomically", async () => {
  await withDatabase(async ({ db }) => {
    await graph(db);
    const before = await snapshot(db);
    const states: readonly [Table, string][] = [["groupPlanGroups", "environment"], ["groupPlanOrders", "state"], ["groupPlanAllocations", "state"], ["groupPlanPaymentComponents", "state"], ["groupPlanProviderEvents", "outcome"], ["groupPlanGrantReceipts", "grantKind"], ["groupPlanEmailOutbox", "providerState"], ["groupPlanDelegations", "scope"], ["groupPlanSendApprovals", "state"]];
    for (const [table, column] of states) await rejectUpdate(db, table, { [column]: "invented" }, "WARN_DATA_TRUNCATED");
    const checks: readonly [Table, Values][] = [
      ["groupPlanGroups", { updatedAt: "2026-11-29 00:00:00" }],
      ["groupPlanOrders", { recipientCount: 0 }], ["groupPlanOrders", { recipientCount: 501 }],
      ["groupPlanOrders", { discount: 101 }], ["groupPlanOrders", { total: 91 }], ["groupPlanOrders", { updatedAt: "2026-11-29 00:00:00" }],
      ["groupPlanAllocations", { recipientIndex: 500 }], ["groupPlanAllocations", { verifiedAliasId: null }],
      ["groupPlanAllocations", { paidAt: null }], ["groupPlanAllocations", { paymentComponentId: null }],
      ["groupPlanAllocations", { activatedAt: null }], ["groupPlanAllocations", { state: "refunded" }], ["groupPlanAllocations", { total: 91 }],
      ["groupPlanPaymentComponents", { quantity: 0 }], ["groupPlanPaymentComponents", { amount: 0 }],
      ["groupPlanPaymentComponents", { termEnd: createdAt }], ["groupPlanPaymentComponents", { termStart: null }],
      ["groupPlanGrantReceipts", { remainingUnits: 3 }], ["groupPlanEmailOutbox", { attempts: 6 }],
      ["groupPlanDelegations", { expiresAt: createdAt }], ["groupPlanDelegations", { revokedAt: "2026-11-29 00:00:00" }],
      ["groupPlanSendApprovals", { expiresAt: createdAt }], ["groupPlanSendApprovals", { requestId: null }], ["groupPlanSendApprovals", { state: "proposed" }],
    ];
    for (const [table, values] of checks) await rejectUpdate(db, table, values, "ER_CHECK_CONSTRAINT_VIOLATED");
    await rejectUpdate(db, "groupPlanOrders", { subtotal: -1 }, "ER_WARN_DATA_OUT_OF_RANGE");
    expect(await snapshot(db)).toEqual(before);
  });
});

test("every replay key permits exactly one concurrent insert, with no duplicate paid receipts", async () => {
  await withDatabase(async ({ db, connect }) => {
    const rows = await graph(db);
    const allocationId = randomUUID();
    await insert(db, "groupPlanAllocations", { ...rows.groupPlanAllocations, id: allocationId, recipientIndex: 1 });
    const cases: readonly [Table, Values, readonly string[]][] = [
      ["groupPlanGroups", { ...rows.groupPlanGroups, site: randomUUID() }, []],
      ["groupPlanOrders", { ...rows.groupPlanOrders, idempotencyKey: digest() }, []],
      ["groupPlanAllocations", { ...rows.groupPlanAllocations, recipientIndex: 2 }, []],
      ["groupPlanPaymentComponents", { ...rows.groupPlanPaymentComponents, idempotencyKey: digest(), providerPageId: null, providerInvoiceId: null }, []],
      ["groupPlanPaymentComponents", { ...rows.groupPlanPaymentComponents, providerPageId: randomUUID(), providerInvoiceId: null }, ["idempotencyKey"]],
      ["groupPlanPaymentComponents", { ...rows.groupPlanPaymentComponents, providerInvoiceId: randomUUID(), providerPageId: null }, ["idempotencyKey"]],
      ["groupPlanProviderEvents", { ...rows.groupPlanProviderEvents, eventId: randomUUID() }, []],
      ["groupPlanProviderEvents", { ...rows.groupPlanProviderEvents, refundId: randomUUID() }, ["eventId"]],
      ["groupPlanGrantReceipts", { ...rows.groupPlanGrantReceipts, providerTermKey: randomUUID() }, []],
      ["groupPlanEmailOutbox", { ...rows.groupPlanEmailOutbox, allocationId }, []],
      ["groupPlanDelegations", { ...rows.groupPlanDelegations, revision: 2 }, []],
      ["groupPlanSendApprovals", { ...rows.groupPlanSendApprovals, idempotencyKey: digest() }, []],
    ];
    for (const [table, values, distinct] of cases) {
      const outcomes = await Promise.all([0, 1].map(async () => {
        const connection = await connect();
        try {
          const row: Record<string, string | number | null> = { ...values };
          if ("id" in row) row.id = randomUUID();
          for (const column of distinct) row[column] = digest();
          await insert(connection, table, row);
          return "inserted";
        } catch (error) {
          expect(error).toMatchObject({ code: "ER_DUP_ENTRY" });
          return "duplicate";
        } finally { await connection.end(); }
      }));
      expect(outcomes.sort(), table).toEqual(["duplicate", "inserted"]);
    }
    const [receipts] = await db.query<CountRow[]>("SELECT COUNT(*) AS n FROM groupPlanGrantReceipts");
    expect(receipts[0]?.n).toBe(2);
    const before = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

test("TEST and LIVE provider and buyer replay keys remain independent, and renewal/refund events coexist", async () => {
  await withDatabase(async ({ db, original }) => {
    const rows = await graph(db);
    const groupId = randomUUID(), orderId = randomUUID(), componentId = randomUUID();
    await insert(db, "groupPlanGroups", { ...rows.groupPlanGroups, id: groupId, environment: "live" });
    await insert(db, "groupPlanOrders", { ...rows.groupPlanOrders, id: orderId, groupId, environment: "live" });
    await insert(db, "groupPlanPaymentComponents", { ...rows.groupPlanPaymentComponents, id: componentId, orderId, environment: "live" });
    await insert(db, "groupPlanProviderEvents", { ...rows.groupPlanProviderEvents, componentId, environment: "live" });
    await insert(db, "groupPlanProviderEvents", { ...rows.groupPlanProviderEvents, eventId: "renewal", providerTermKey: "next-term" });
    await insert(db, "groupPlanProviderEvents", { ...rows.groupPlanProviderEvents, eventId: "refund", refundId: "refund-one", outcome: "refunded" });
    const before = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
    expect(await legacySnapshot(db)).toEqual(original);
    const [events] = await db.query<CountRow[]>("SELECT COUNT(*) AS n FROM groupPlanProviderEvents WHERE providerInvoiceId='invoice'");
    expect(events[0]?.n).toBe(4);
  });
});

test("Group readiness accepts real MySQL 0128 and refuses isolated drift until restored, using only SELECTs", async () => {
  await withDatabase(async ({ db, original }) => {
    const dialect = new MySqlDialect(), calls: string[] = [];
    const reader: GroupPlanSchemaReader = { execute: async statement => {
      const query = dialect.sqlToQuery(statement); calls.push(query.sql);
      return db.execute<RowDataPacket[]>(query.sql, z.array(z.string()).parse(query.params));
    } };
    const healthy = async () => {
      const checks = await validateGroupPlanSchema(reader);
      expect(checks.filter(check => !check.ok)).toEqual([]);
    };
    await healthy();
    const changes = [
      ["ALTER TABLE groupPlanGroups MODIFY site varchar(49) NOT NULL", "ALTER TABLE groupPlanGroups MODIFY site varchar(50) NOT NULL", "definition:groupPlanGroups.site"],
      ["ALTER TABLE groupPlanOrders DROP INDEX group_plan_orders_recovery_idx", "ALTER TABLE groupPlanOrders ADD KEY group_plan_orders_recovery_idx (state, updatedAt)", "definition:groupPlanOrders.group_plan_orders_recovery_idx"],
      ["ALTER TABLE groupPlanEmailOutbox ALTER CHECK group_plan_email_attempts_ck NOT ENFORCED", "ALTER TABLE groupPlanEmailOutbox ALTER CHECK group_plan_email_attempts_ck ENFORCED", "check:groupPlanEmailOutbox.group_plan_email_attempts_ck"],
      ["ALTER TABLE groupPlanGrantReceipts DROP CHECK group_plan_grants_units_ck, ADD CONSTRAINT group_plan_grants_units_ck CHECK (remainingUnits + revokedUnits <= grantedUnits + 1)", "ALTER TABLE groupPlanGrantReceipts DROP CHECK group_plan_grants_units_ck, ADD CONSTRAINT group_plan_grants_units_ck CHECK (remainingUnits + revokedUnits <= grantedUnits)", "check:groupPlanGrantReceipts.group_plan_grants_units_ck"],
      ["ALTER TABLE groupPlanAllocations DROP FOREIGN KEY group_plan_allocations_component_fk; ALTER TABLE groupPlanAllocations ADD CONSTRAINT group_plan_allocations_component_fk FOREIGN KEY (paymentComponentId) REFERENCES groupPlanPaymentComponents (id) ON DELETE CASCADE", "ALTER TABLE groupPlanAllocations DROP FOREIGN KEY group_plan_allocations_component_fk; ALTER TABLE groupPlanAllocations ADD CONSTRAINT group_plan_allocations_component_fk FOREIGN KEY (paymentComponentId) REFERENCES groupPlanPaymentComponents (id) ON DELETE RESTRICT", "definition:groupPlanAllocations.group_plan_allocations_component_fk"],
    ] as const;
    for (const [change, restore, key] of changes) {
      await db.query(change);
      try { expect(await validateGroupPlanSchema(reader)).toContainEqual({ key, ok: false }); }
      finally { await db.query(restore); }
      await healthy();
    }
    expect(calls.every(query => query.startsWith("SELECT"))).toBe(true);
    expect(await legacySnapshot(db)).toEqual(original);
    expect(await snapshot(db)).toEqual(tables.map(() => []));
  });
});

test("production MySQL transport and Drizzle preserve unsafe Group ids, safe numbers and UTC milliseconds", async () => {
  await withDatabase(async ({ db, original }) => {
    const rows = await graph(db), id = "9007199254740993";
    await db.execute("UPDATE groupPlanProviderEvents SET id=?,createdAt=?", [id, "2026-12-06 03:04:05.123"]);
    const orm = drizzle(db);
    const [event] = await orm.select().from(groupPlanProviderEvents).where(eq(groupPlanProviderEvents.id, BigInt(id)));
    expect(event?.id).toBe(BigInt(id));
    expect(event?.amount).toBe(BigInt(90));
    expect(event?.createdAt).toEqual(new Date("2026-12-06T03:04:05.123Z"));
    const [order] = await orm.select().from(groupPlanOrders).where(eq(groupPlanOrders.id, rows.groupPlanOrders.id));
    expect(order?.recipientCount).toBe(1);
    for (const query of [db.query<RowDataPacket[]>("SELECT id,amount FROM groupPlanProviderEvents"), db.execute<RowDataPacket[]>("SELECT id,amount FROM groupPlanProviderEvents")]) {
      const [values] = await query;
      expect(values[0]?.id).toBe(id);
      expect(values[0]?.amount).toBe(90);
    }
    expect(await legacySnapshot(db)).toEqual(original);
  });
});
