import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";

// PUSH-migration (D-427/D-435): isolated real-MySQL fixtures for 0143. Parents
// carry only a signed INT id and a preserved value, so any write to them shows.
export const TABLES = ["webPushRecipients", "webPushSubscriptions", "webPushEvents", "webPushDeliveries"] as const;
export const PARENTS = ["canonicalPeople", "companies", "notifications", "referralRequests", "users"] as const;
export type PushTable = (typeof TABLES)[number];
export type Row = Record<string, string | number | Buffer | null>;

export const AT = "2026-12-10 01:02:03.456";
export const LATER = "2026-12-11 01:02:03.456";
export const EARLIER = "2026-12-09 01:02:03.456";
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const hex64 = (n: number) => n.toString(16).padStart(64, "0");
export const refused = { errno: 3141 };
export const checkViolated = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };

interface NameRow extends RowDataPacket { name: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface SnapshotRow extends RowDataPacket { bytes: string }

export function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_browser_push\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_browser_push.sql before any MySQL connection").toEqual(["0143_browser_push.sql"]);
  return readFileSync(new URL("0143_browser_push.sql", directory), "utf8");
}

export function connectionOptions() {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Push migration proof requires local MySQL");
  return { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
}

/** A throwaway database; `parents: false` leaves the referenced tables to the test. */
export async function isolatedDatabase(run: (db: Connection) => Promise<void>, options: { parents?: boolean; charset?: string } = {}) {
  const base = connectionOptions();
  const database = `sw_push_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(base);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...base, database, ...(options.charset ? { charset: options.charset } : {}) });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    if (options.parents !== false) for (const parent of PARENTS) await createParent(db, parent);
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

export async function createParent(db: Connection, parent: string, idType = "INT NOT NULL AUTO_INCREMENT", key = "PRIMARY KEY (id)") {
  await db.query(`CREATE TABLE \`${parent}\` (id ${idType}, preserved INT NOT NULL, ${key}) ENGINE=InnoDB; INSERT INTO \`${parent}\` (id, preserved) VALUES (1,71),(2,72)`);
}

/** Every table's definition plus every row's exact bytes, so a no-op replay is provable. */
export async function snapshot(db: Connection) {
  const [names] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  const result: Record<string, { definition: DefinitionRow[]; rows: SnapshotRow[] }> = {};
  for (const { name } of names) {
    const [columns] = await db.execute<NameRow[]>("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name]);
    const [definition] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${name}\``);
    const bytes = columns.map(column => `HEX(CAST(\`${column.name}\` AS BINARY))`).join(",");
    const [rows] = await db.query<SnapshotRow[]>(`SELECT HEX(CAST(JSON_ARRAY(${bytes}) AS BINARY)) AS bytes FROM \`${name}\` ORDER BY bytes`);
    result[name] = { definition, rows };
  }
  const [triggers] = await db.query<NameRow[]>("SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME");
  return { tables: result, triggers };
}

export function insert(db: Connection, table: PushTable, row: Row) {
  const columns = Object.keys(row);
  return db.execute(`INSERT INTO \`${table}\` (${columns.map(column => `\`${column}\``).join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => row[column] ?? null));
}

export const recipient = (changes: Row = {}): Row => ({ canonicalPersonId: 1, generation: 1, lastAdmittedAt: null, createdAt: AT, updatedAt: AT, ...changes });

export const subscription = (n: number, changes: Row = {}): Row => ({
  id: uuid(n), canonicalPersonId: 1, recipientUserId: 1, sessionChainId: uuid(1000 + n), installationId: uuid(2000 + n),
  endpointDigest: hex64(n), encryptedEndpointEnvelope: Buffer.from("sealed-endpoint"), encryptionKeyFingerprint: "f".repeat(64),
  generation: 1, state: "active", consentVersion: 1, consentedAt: AT, confirmedAt: AT, expiresAt: LATER, timeZone: "Asia/Kolkata",
  quietStartMinute: 1320, quietEndMinute: 480, lastOperationId: null, lastOperationDigest: null, createdAt: AT, updatedAt: AT, ...changes,
});

export const event = (n: number, changes: Row = {}): Row => ({
  id: uuid(5000 + n), notificationId: 1, canonicalPersonId: 1, recipientUserId: 1, kind: "seeker_accepted", requestId: 1, requestRevision: 3,
  companyId: null, employmentEpoch: null, state: "pending", admittedAt: null, createdAt: AT, expiresAt: LATER, outcome: null, ...changes,
});

export const delivery = (n: number, changes: Row = {}): Row => ({
  id: uuid(9000 + n), eventId: uuid(5001), subscriptionId: uuid(1), bindingGeneration: 1, state: "pending", attemptCount: 0,
  nextAttemptAt: AT, leaseId: null, leaseExpiresAt: null, submissionAt: null, terminalAt: null, providerOutcome: null,
  createdAt: AT, updatedAt: AT, ...changes,
});

/** One row in each table, linked: the shape a later runtime would store. */
export async function seedOneOfEach(db: Connection) {
  await insert(db, "webPushRecipients", recipient({ lastAdmittedAt: AT }));
  await insert(db, "webPushSubscriptions", subscription(1, { lastOperationId: uuid(77), lastOperationDigest: hex64(77) }));
  await insert(db, "webPushSubscriptions", subscription(2, { state: "revoked", encryptedEndpointEnvelope: null, encryptionKeyFingerprint: null }));
  await insert(db, "webPushEvents", event(1));
  await insert(db, "webPushEvents", event(2, { notificationId: 2, kind: "referrer_request", companyId: 1, employmentEpoch: 0, state: "admitted", outcome: "admitted", admittedAt: AT }));
  await insert(db, "webPushDeliveries", delivery(1));
  await insert(db, "webPushDeliveries", delivery(2, { eventId: uuid(5002), state: "accepted", attemptCount: 1, submissionAt: AT, terminalAt: AT, providerOutcome: "accepted" }));
}
