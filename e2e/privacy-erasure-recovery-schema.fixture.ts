import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";
import { z } from "zod";
import { ERASURE_DELETION_STEPS, erasureRecoveryReceiptSchema, type ErasureRecoveryReceipt } from "../shared/privacyErasureRecovery";
import { erasureStepStateSchema } from "../shared/privacyErasure";

export const table = "privacyErasureRecovery";
export const at = (offset = 0) => new Date(Date.parse("2026-12-07T12:00:00.123Z") + offset).toISOString();
export const sqlTime = (value: string) => value.replace("T", " ").replace("Z", "");
export type Values = Record<string, string | number | null>;
interface NamedRow extends RowDataPacket { name: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface BytesRow extends RowDataPacket { bytes: string }
interface StoredRow extends RowDataPacket {
  requestId: number; v: number; subjectUserId: number; subjectPersonId: number | null; accountIdsJson: string;
  revision: string; fence: string; leaseToken: string | null; leaseClaimedAt: string | null; leaseExpiresAt: string | null;
  deletionStepsJson: string; deletionConfirmedAt: string | null; deletionReason: string | null;
  noticeKey: string; messageDigest: string; legacyNotice: string; noticeState: string; noticeAttempts: number;
  noticeProvider: string | null; noticeAttemptedAt: string | null; noticeRetryAt: string | null;
  noticeAcceptedAt: string | null; noticeEvidenceDigest: string | null; recipientState: string;
  recipientCheckedAt: string | null; recipientCapturedAt: string | null; recipientExpiresAt: string | null; recipientPurgedAt: string | null;
  recipientAlgorithm: string | null; recipientKeyId: string | null; recipientIv: string | null; recipientTag: string | null; recipientCiphertext: string | null;
  createdAt: string; updatedAt: string; completedAt: string | null;
}
export interface Fixture { db: Connection; apply: (connection?: Connection) => Promise<void>; connect: () => Promise<Connection> }
export const migration = () => readFileSync(new URL("../drizzle/deploy/0142_privacy_erasure_recovery.sql", import.meta.url), "utf8");

export function localOptions(value: string | undefined) {
  if (!value) throw new Error("An explicitly owned E2E_DATABASE_URL is required");
  const url = new URL(value);
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)
    || !/^\/(?:skipwait|sw_erasure_[a-z0-9_]+)$/.test(url.pathname) || url.search || url.hash) {
    throw new Error("Erasure schema proof requires loopback mysql and an approved scratch-schema prefix");
  }
  return { host: "127.0.0.1", port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    multipleStatements: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, timezone: "Z", connectTimeout: 5_000 };
}

export async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const sql = migration(); // Missing migration is a red test before any connection/effect.
  if (!sql.trim()) throw new Error("0142 must contain real migration SQL");
  const options = localOptions(process.env.E2E_DATABASE_URL);
  const database = `sw_erasure_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  const connections: Connection[] = [];
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    const connect = async () => {
      const db = await mysql.createConnection({ ...options, database });
      connections.push(db);
      await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'; SET SESSION innodb_lock_wait_timeout=5");
      return db;
    };
    const db = await connect();
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY,preserved VARBINARY(20) NOT NULL) ENGINE=InnoDB; CREATE TABLE users (id INT NOT NULL PRIMARY KEY,preserved VARBINARY(20) NOT NULL) ENGINE=InnoDB; CREATE TABLE privacyRequests (id INT NOT NULL PRIMARY KEY,resolution VARBINARY(80) NOT NULL,observedAt DATETIME(3) NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,0x00FF01),(2147483647,0xFF); INSERT INTO users VALUES (1,0x00FF10),(2,0x10),(2147483647,0xFE)");
    for (let id = 1; id <= 40; id++) await db.execute("INSERT INTO privacyRequests VALUES (?,0x657261737572652D76313A6464646464646470,?)", [id, sqlTime(at())]);
    const parents = await snapshot(db);
    const fixture = { db, apply: async (connection = db) => { await connection.query(sql); }, connect };
    await run(fixture);
    const after = await snapshot(fixture.db);
    for (const name of ["canonicalPeople", "users", "privacyRequests"]) expect(after[name], `preserve ${name}`).toEqual(parents[name]);
  } finally {
    try { await Promise.all(connections.map(connection => connection.end())); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

export async function snapshot(db: Connection) {
  const [names] = await db.query<NamedRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  const result: Record<string, { definitions: DefinitionRow[]; rows: BytesRow[] }> = {};
  for (const { name } of names) {
    const quoted = `\`${name.replaceAll("`", "``")}\``;
    const [columns] = await db.execute<NamedRow[]>("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name]);
    const [definitions] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE ${quoted}`);
    const bytes = columns.map(column => `HEX(CAST(\`${column.name}\` AS BINARY))`).join(",");
    const [rows] = await db.query<BytesRow[]>(`SELECT HEX(CAST(JSON_ARRAY(${bytes}) AS BINARY)) AS bytes FROM ${quoted} ORDER BY bytes`);
    result[name] = { definitions, rows };
  }
  return result;
}

export const deletion = (letters = "ppppppp"): ErasureRecoveryReceipt["deletion"] => ({
  steps: z.record(z.enum(ERASURE_DELETION_STEPS), erasureStepStateSchema).parse(Object.fromEntries(ERASURE_DELETION_STEPS.map((key, index) => [key, { p: "pending", d: "done", n: "not_needed", f: "failed" }[letters.charAt(index)]]))),
  confirmedAt: /^[dn]{7}$/.test(letters) ? at(200) : null, reason: letters.includes("f") ? "step_error" : null,
});
export const encrypted = (): ErasureRecoveryReceipt["recipient"] => ({ state: "encrypted", capturedAt: at(100), expiresAt: at(86_400_100), algorithm: "A256GCM", keyId: "a".repeat(64), iv: "b".repeat(24), tag: "c".repeat(32), ciphertext: "de".repeat(1280) });
export const purged = (): ErasureRecoveryReceipt["recipient"] => ({ state: "purged", capturedAt: at(100), expiresAt: at(86_400_100), purgedAt: at(500) });
export function receipt(changes: Partial<ErasureRecoveryReceipt> = {}) {
  return erasureRecoveryReceiptSchema.parse({ v: 2, requestId: 1, subject: { userId: 1, personId: 1, accountIds: [1, 2] }, revision: 1, fence: 1, lease: null,
    deletion: deletion(), notice: { key: randomUUID(), messageDigest: "d".repeat(64), state: "pending", attempts: 0, provider: null, attemptedAt: null, retryAt: null, acceptedAt: null, evidenceDigest: null },
    recipient: { state: "unresolved" }, legacyNotice: "none", createdAt: at(), updatedAt: at(900), completedAt: null, ...changes });
}
export function storageRow(value: ErasureRecoveryReceipt): Values {
  const { recipient: r, notice: n, lease: l } = value;
  const captured = r.state === "encrypted" || r.state === "purged";
  const row: Values = { requestId: value.requestId, v: value.v, subjectUserId: value.subject.userId, subjectPersonId: value.subject.personId,
    accountIdsJson: JSON.stringify(value.subject.accountIds), revision: value.revision, fence: value.fence, leaseToken: l?.token ?? null, leaseClaimedAt: l?.claimedAt ?? null, leaseExpiresAt: l?.expiresAt ?? null,
    deletionStepsJson: JSON.stringify(value.deletion.steps), deletionConfirmedAt: value.deletion.confirmedAt, deletionReason: value.deletion.reason,
    noticeKey: n.key, messageDigest: n.messageDigest, legacyNotice: value.legacyNotice, noticeState: n.state, noticeAttempts: n.attempts, noticeProvider: n.provider,
    noticeAttemptedAt: n.attemptedAt, noticeRetryAt: n.retryAt, noticeAcceptedAt: n.acceptedAt, noticeEvidenceDigest: n.evidenceDigest,
    recipientState: r.state, recipientCheckedAt: r.state === "verified_absent" ? r.checkedAt : null, recipientCapturedAt: captured ? r.capturedAt : null,
    recipientExpiresAt: captured ? r.expiresAt : null, recipientPurgedAt: r.state === "purged" ? r.purgedAt : null,
    recipientAlgorithm: r.state === "encrypted" ? r.algorithm : null, recipientKeyId: r.state === "encrypted" ? r.keyId : null,
    recipientIv: r.state === "encrypted" ? r.iv : null, recipientTag: r.state === "encrypted" ? r.tag : null, recipientCiphertext: r.state === "encrypted" ? r.ciphertext : null,
    createdAt: value.createdAt, updatedAt: value.updatedAt, completedAt: value.completedAt };
  return Object.fromEntries(Object.entries(row).map(([key, item]) => [key, key.endsWith("At") && typeof item === "string" ? sqlTime(item) : item]));
}
export async function insert(db: Connection, value: ErasureRecoveryReceipt, changes: Values = {}) {
  const row = { ...storageRow(value), ...changes };
  await db.execute(`INSERT INTO ${table} (${Object.keys(row).map(key => `\`${key}\``).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row));
}
export async function update(db: Connection, changes: Values, requestId = 1) {
  await db.execute(`UPDATE ${table} SET ${Object.keys(changes).map(key => `\`${key}\`=?`).join(",")} WHERE requestId=?`, [...Object.values(changes), requestId]);
}
export async function readReceipt(db: Connection, requestId = 1) {
  const [rows] = await db.execute<StoredRow[]>(`SELECT *,CAST(accountIdsJson AS CHAR) AS accountIdsJson,CAST(deletionStepsJson AS CHAR) AS deletionStepsJson FROM ${table} WHERE requestId=?`, [requestId]);
  const r = rows[0];
  if (!r) throw new Error("Missing recovery receipt");
  const time = (value: string | null) => value === null ? null : `${value.replace(" ", "T")}Z`;
  const recipient = { state: r.recipientState, ...(r.recipientState === "verified_absent" ? { checkedAt: time(r.recipientCheckedAt) } : {}),
    ...(["encrypted", "purged"].includes(r.recipientState) ? { capturedAt: time(r.recipientCapturedAt), expiresAt: time(r.recipientExpiresAt) } : {}),
    ...(r.recipientState === "purged" ? { purgedAt: time(r.recipientPurgedAt) } : {}),
    ...(r.recipientState === "encrypted" ? { algorithm: r.recipientAlgorithm, keyId: r.recipientKeyId, iv: r.recipientIv, tag: r.recipientTag, ciphertext: r.recipientCiphertext } : {}) };
  return erasureRecoveryReceiptSchema.parse({ v: r.v, requestId: r.requestId, subject: { userId: r.subjectUserId, personId: r.subjectPersonId, accountIds: JSON.parse(r.accountIdsJson) }, revision: Number(r.revision), fence: Number(r.fence),
    lease: r.leaseToken === null ? null : { token: r.leaseToken, claimedAt: time(r.leaseClaimedAt), expiresAt: time(r.leaseExpiresAt) },
    deletion: { steps: JSON.parse(r.deletionStepsJson), confirmedAt: time(r.deletionConfirmedAt), reason: r.deletionReason },
    notice: { key: r.noticeKey, messageDigest: r.messageDigest, state: r.noticeState, attempts: r.noticeAttempts, provider: r.noticeProvider, attemptedAt: time(r.noticeAttemptedAt), retryAt: time(r.noticeRetryAt), acceptedAt: time(r.noticeAcceptedAt), evidenceDigest: r.noticeEvidenceDigest },
    recipient, legacyNotice: r.legacyNotice, createdAt: time(r.createdAt), updatedAt: time(r.updatedAt), completedAt: time(r.completedAt) });
}

// Test-only storage seam. Runtime must also re-resolve identity, validate immutable
// bindings/monotonic versions, enforce lock order and reconcile external effects.
export async function claim(db: Connection, token: string, revision: number, fence: number, offset = 600) {
  await db.beginTransaction();
  try {
    await db.query("SELECT id FROM privacyRequests WHERE id=1 FOR UPDATE");
    const [result] = await db.execute<ResultSetHeader>(`UPDATE ${table} SET revision=revision+1,fence=fence+1,leaseToken=?,leaseClaimedAt=?,leaseExpiresAt=?,updatedAt=? WHERE requestId=1 AND revision=? AND fence=? AND (leaseToken IS NULL OR leaseExpiresAt<=?)`, [token, sqlTime(at(offset)), sqlTime(at(offset + 30_000)), sqlTime(at(offset)), revision, fence, sqlTime(at(offset))]);
    await db.commit();
    return result.affectedRows;
  } catch (error) { await db.rollback(); throw error; }
}

interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; collation: string | null; generation: string }
interface IndexRow extends RowDataPacket { name: string; position: number; columnName: string; nonUnique: number; kind: string; visible: string; prefix: number | null; expression: string | null }
interface FkRow extends RowDataPacket { columnName: string; target: string; deleteRule: string; updateRule: string }
export async function assertMetadata(db: Connection) {
  const required = new Set(["requestId", "v", "subjectUserId", "accountIdsJson", "revision", "fence", "deletionStepsJson", "noticeKey", "messageDigest", "legacyNotice", "noticeState", "noticeAttempts", "recipientState", "createdAt", "updatedAt"]);
  const [columns] = await db.query<ColumnRow[]>(`SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,COLLATION_NAME AS collation,GENERATION_EXPRESSION AS generation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' ORDER BY ORDINAL_POSITION`);
  const expected: Record<string, string> = {
    requestId: "int", v: "tinyint unsigned", subjectUserId: "int", subjectPersonId: "int", accountIdsJson: "json", revision: "bigint unsigned", fence: "bigint unsigned", leaseToken: "varchar(37)", leaseClaimedAt: "datetime(3)", leaseExpiresAt: "datetime(3)", deletionStepsJson: "json", deletionConfirmedAt: "datetime(3)",
    deletionReason: "enum('waiting_on_referrer','unreleasable_hold','storage_unconfirmed','storage_unsupported','provider_unavailable','provider_failed','step_error')", noticeKey: "varchar(37)", messageDigest: "varchar(65)", legacyNotice: "enum('none','uncertain')", noticeState: "enum('pending','sending','sent','uncertain','failed','not_needed')", noticeAttempts: "tinyint unsigned", noticeProvider: "enum('zeptomail','resend')", noticeAttemptedAt: "datetime(3)", noticeRetryAt: "datetime(3)", noticeAcceptedAt: "datetime(3)", noticeEvidenceDigest: "varchar(65)",
    recipientState: "enum('unresolved','unavailable','verified_absent','encrypted','purged')", recipientCheckedAt: "datetime(3)", recipientCapturedAt: "datetime(3)", recipientExpiresAt: "datetime(3)", recipientPurgedAt: "datetime(3)", recipientAlgorithm: "enum('A256GCM')", recipientKeyId: "varchar(65)", recipientIv: "varchar(25)", recipientTag: "varchar(33)", recipientCiphertext: "varchar(2561)", createdAt: "datetime(3)", updatedAt: "datetime(3)", completedAt: "datetime(3)",
  };
  expect(columns).toEqual(Object.entries(expected).map(([name, type]) => ({ name, type, nullable: required.has(name) ? "NO" : "YES", defaultValue: null, extra: "", collation: /^(?:char|varchar|enum)/.test(type) ? "ascii_bin" : null, generation: "" })));
  const [indexes] = await db.query<IndexRow[]>(`SELECT INDEX_NAME AS name,SEQ_IN_INDEX AS position,COLUMN_NAME AS columnName,NON_UNIQUE AS nonUnique,INDEX_TYPE AS kind,IS_VISIBLE AS visible,SUB_PART AS prefix,EXPRESSION AS expression FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' ORDER BY INDEX_NAME,SEQ_IN_INDEX`);
  const shapes: readonly (readonly [string, number, readonly string[]])[] = [["PRIMARY", 0, ["requestId"]], ["erasure_recovery_notice_unique", 0, ["noticeKey"]], ["erasure_recovery_due_idx", 1, ["noticeState", "noticeRetryAt", "requestId"]], ["erasure_recovery_lease_idx", 1, ["leaseExpiresAt", "requestId"]], ["erasure_recovery_purge_idx", 1, ["recipientState", "recipientExpiresAt", "requestId"]], ["erasure_recovery_user_idx", 1, ["subjectUserId"]], ["erasure_recovery_person_idx", 1, ["subjectPersonId"]]];
  expect(indexes).toEqual(shapes.flatMap(([name, nonUnique, names]) => names.map((columnName, index) => ({ name, nonUnique, columnName, position: index + 1, kind: "BTREE", visible: "YES", prefix: null, expression: null }))).sort((a, b) => a.name.localeCompare(b.name) || a.position - b.position));
  const [keys] = await db.query<FkRow[]>(`SELECT k.COLUMN_NAME AS columnName,k.REFERENCED_TABLE_NAME AS target,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='${table}' ORDER BY k.COLUMN_NAME`);
  expect(keys).toEqual([["requestId", "privacyRequests"], ["subjectPersonId", "canonicalPeople"], ["subjectUserId", "users"]].map(([columnName, target]) => ({ columnName, target, deleteRule: "RESTRICT", updateRule: "RESTRICT" })));
}
