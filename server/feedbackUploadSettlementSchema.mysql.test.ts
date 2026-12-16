import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { createConnection, type Connection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedbackScreenshotOperations } from "../drizzle/schema";
import { FEEDBACK_SCHEMA, FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA, validateFeedbackSchema, validateFeedbackUploadSettlementSchema } from "./schemaReconcile";

const dialect = new MySqlDialect(), name = "feedbackScreenshotOperations";
const migration = () => readFileSync(new URL("../drizzle/deploy/0152_feedback_upload_settlement.sql", import.meta.url), "utf8");
const exportedTable = (statement: string) => /^(?:CREATE TABLE|ALTER TABLE) `([^`]+)`/.exec(statement)?.[1]
  ?? /^CREATE (?:UNIQUE )?INDEX `[^`]+` ON `([^`]+)`/.exec(statement)?.[1];
const printable = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).join("");
const provider = ` "${printable.padEnd(2044, "P")}" `, etag = ` "${printable.padEnd(252, "e")}" `;
type Values = Array<string | number | null>;

// Explicit task-owned loopback invocation only; never use DATABASE_URL or a shared singleton.
describe.skipIf(!process.env.E2E_DATABASE_URL).each(["deploy", "drizzle"])("feedback settlement on isolated MySQL 8 (%s; requires E2E_DATABASE_URL)", source => {
  const database = `feedback_settlement_${source}_${randomUUID().replaceAll("-", "")}`;
  const time = "2026-12-11 10:00:00.000", earlier = "2026-12-11 09:59:59.999", later = "2026-12-11 10:00:00.001";
  const actor = "a".repeat(64), payload = "b".repeat(64), legacy = randomUUID(), active = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const terminalIds = [randomUUID(), randomUUID(), randomUUID()];
  let testConnection: Connection | null = null;
  const connection = () => { if (!testConnection) throw new Error("Settlement MySQL unavailable: provide the task's loopback E2E_DATABASE_URL"); return testConnection; };
  const query = (statement: string, values: Values = []) => connection().query(statement, values);
  const rows = async (statement: string, values: Values = []) => (await connection().query<RowDataPacket[]>(statement, values))[0];
  const reader = (calls: string[] = []) => ({ execute: async (statement: SQL): Promise<readonly [object, object]> => {
    const compiled = dialect.sqlToQuery(statement); calls.push(compiled.sql); return connection().query(compiled.sql, compiled.params);
  } });
  const metadata = (enabled = false, calls: string[] = []) => validateFeedbackUploadSettlementSchema(reader(calls), enabled);
  const healthy = async () => {
    expect((await metadata(true)).filter(check => !check.ok)).toEqual([]);
    expect((await validateFeedbackSchema(reader(), true)).filter(check => !check.ok)).toEqual([]);
  };
  const key = (id: string) => `feedback-screenshots/2026-12/${id}_deadbeef.png`;
  const upload = (id: string) => query("INSERT INTO feedbackScreenshotUploads (uploadId,clientRequestId,actorDigest,userId,canonicalPersonId,intendedKey,mimeType,byteSize,expiresAt,createdAt,updatedAt) VALUES (?,?,?,42,99,?,'image/png',8,?,?,?)",
    [id, randomUUID(), actor, `feedback-screenshots/2026-12/${id}.png`, "2026-12-12 10:00:00.000", time, time]);
  const insert = (id: string, objectKey = key(id)) => query(`INSERT INTO ${name} (uploadId,objectKey,payloadHash) VALUES (?,?,?)`, [id, objectKey, payload]);
  const update = (assignments: string, values: Values = []) => query(`UPDATE ${name} SET ${assignments} WHERE uploadId=?`, [...values, active]);
  const snapshot = () => rows(`SELECT * FROM ${name} ORDER BY uploadId`);
  // Restore from immutable deploy SQL, never from the deliberately weakened live CHECK.
  const restoreCheck = (check: string) => {
    const clause = migration().split("\n  CONSTRAINT ").find(part => part.startsWith(`${check} CHECK (`))?.split("\n) ENGINE")[0]?.trim().replace(/,$/, "");
    if (!clause) throw new Error(`Missing canonical settlement CHECK ${check}`);
    return query(`ALTER TABLE ${name} ADD CONSTRAINT ${clause}`);
  };
  beforeAll(async () => {
    const rawUrl = process.env.E2E_DATABASE_URL;
    if (!rawUrl) throw new Error("Set E2E_DATABASE_URL to the task's disposable loopback MySQL 8 server");
    const url = new URL(rawUrl);
    if (url.protocol !== "mysql:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Settlement tests require a task-owned local disposable MySQL");
    testConnection = await createConnection({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 3306), user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), multipleStatements: true, charset: "utf8mb4", dateStrings: true, timezone: "+00:00" });
    expect(await rows("SELECT VERSION() AS version")).toEqual([{ version: expect.stringMatching(/^8\./) }]);
    await query("SET timestamp = ?", [Date.parse(`${time.replace(" ", "T")}Z`) / 1000]);
    await query("SET time_zone = '+00:00'");
    await query(`CREATE DATABASE \`${database}\``); // Inherit the server's real MySQL 8 default.
    await query(`USE \`${database}\``);
    await query("CREATE TABLE users (id int NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    let statements: string[] = [];
    if (source === "deploy") await query(readFileSync(new URL("../drizzle/deploy/0140_user_feedback.sql", import.meta.url), "utf8"));
    else {
      const exported = execFileSync("pnpm", ["exec", "drizzle-kit", "export", "--dialect", "mysql", "--schema", "drizzle/schema.ts"],
        { cwd: new URL("../", import.meta.url), encoding: "utf8", maxBuffer: 2_000_000, timeout: 60000 });
      if (/Error:|Cannot find module|Do not know how to serialize/.test(exported)) throw new Error("Actual Drizzle export failed");
      statements = exported.split(";").map(statement => statement.trim()).filter(statement => [...FEEDBACK_SCHEMA, ...FEEDBACK_UPLOAD_SETTLEMENT_SCHEMA].some(table => table.name === exportedTable(statement)));
      expect(statements.filter(statement => statement.startsWith("CREATE TABLE")).map(exportedTable).sort()).toEqual([...FEEDBACK_SCHEMA.map(table => table.name), name].sort());
      for (const statement of statements.filter(statement => exportedTable(statement) !== name)) await query(statement);
    }
    expect(await metadata(false)).toEqual([]);
    expect(await metadata(true)).toContainEqual({ key: `table:${name}`, ok: false });
    expect((await validateFeedbackSchema(reader(), false)).filter(check => !check.ok)).toEqual([]);
    await query("INSERT INTO users VALUES (42)");
    await query("INSERT INTO userFeedback (id,publicRef,clientRequestId,actorDigest,payloadHash,feedbackType,description,userId,canonicalPersonId,createdAt,updatedAt) VALUES (1,'FB-1',?,?,?,'bug_report','界🙂',42,99,?,?)", [randomUUID(), actor, payload, time, time]);
    await upload(legacy);
    await query("UPDATE feedbackScreenshotUploads SET actualKey=?,storedAt=?,state='stored' WHERE uploadId=?", [key(legacy), time, legacy]);
    const historical = await rows("SELECT * FROM feedbackScreenshotUploads WHERE uploadId=?", [legacy]);
    if (source === "deploy") await query(migration());
    else for (const statement of statements.filter(statement => exportedTable(statement) === name)) await query(statement); // Execute every exported CREATE/index/FK unchanged.
    expect(await rows("SELECT * FROM feedbackScreenshotUploads WHERE uploadId=?", [legacy])).toEqual(historical);
    expect(await snapshot()).toEqual([]); // No backfill or implicit never_admitted for historic Put receipts.
    await upload(active); await insert(active);
    for (const [index, evidence] of ["completed", "no_such_upload", "never_admitted"].entries()) {
      const id = terminalIds[index]; if (!id) throw new Error("Missing terminal fixture UUID");
      await upload(id); await insert(id);
      await query(`UPDATE ${name} SET providerUploadId=?,partETag=?,terminalEvidence=?,terminalAt=? WHERE uploadId=?`,
        [evidence === "never_admitted" ? null : provider, evidence === "completed" ? etag : null, evidence, time, id]);
      if (evidence === "completed") await query("UPDATE feedbackScreenshotUploads SET actualKey=?,storedAt=?,consumedAt=?,consumedFeedbackId=1,state='consumed' WHERE uploadId=?", [key(id), time, time, id]);
      else await query("UPDATE feedbackScreenshotUploads SET state='delete_pending',deletePendingAt=? WHERE uploadId=?", [time, id]);
    }
    await query("INSERT INTO feedbackStatusWrites VALUES (?,?,?,1,'triaged','Private note',42,?)", [randomUUID(), actor, payload, time]);
  }, 90000);
  afterAll(async () => {
    if (!testConnection) return;
    try { await testConnection.query(`DROP DATABASE IF EXISTS \`${database}\``); }
    finally { await testConnection.end(); testConnection = null; }
  });
  it("inherits normal defaults, validates all nine exact columns/keys/CHECKs and preserves every receipt on two replays", async () => {
    expect(await rows("SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?", [database])).toEqual([{ DEFAULT_COLLATION_NAME: "utf8mb4_0900_ai_ci" }]);
    expect(feedbackScreenshotOperations.terminalEvidence.getSQLType()).toBe("ENUM('completed','no_such_upload','never_admitted') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    expect(await rows("SELECT COLUMN_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name])).toEqual([
      ...["uploadId", "objectKey", "payloadHash", "providerUploadId", "partETag"].map(COLUMN_NAME => ({ COLUMN_NAME, COLLATION_NAME: "ascii_bin" })),
      { COLUMN_NAME: "terminalEvidence", COLLATION_NAME: "utf8mb4_unicode_ci" }, ...["terminalAt", "createdAt", "updatedAt"].map(COLUMN_NAME => ({ COLUMN_NAME, COLLATION_NAME: null })),
    ]);
    expect(await rows("SELECT k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=?", [name]))
      .toEqual([{ COLUMN_NAME: "uploadId", REFERENCED_TABLE_NAME: "feedbackScreenshotUploads", DELETE_RULE: "RESTRICT" }]);
    expect(await rows(`SELECT createdAt,updatedAt FROM ${name} WHERE uploadId=?`, [active])).toEqual([{ createdAt: time, updatedAt: time }]);
    const calls: string[] = []; expect((await metadata(true, calls)).filter(check => !check.ok)).toEqual([]);
    expect(calls).toHaveLength(5); expect(calls.every(statement => statement.startsWith("SELECT") && statement.includes("information_schema."))).toBe(true);
    const before = await snapshot(), uploads = await rows("SELECT * FROM feedbackScreenshotUploads ORDER BY uploadId"), feedback = await rows("SELECT * FROM userFeedback"), statuses = await rows("SELECT * FROM feedbackStatusWrites");
    await query(migration()); await query(migration()); await healthy();
    expect(await snapshot()).toEqual(before); expect(await rows("SELECT * FROM feedbackScreenshotUploads ORDER BY uploadId")).toEqual(uploads);
    expect(await rows("SELECT * FROM userFeedback")).toEqual(feedback); expect(await rows("SELECT * FROM feedbackStatusWrites")).toEqual(statuses);
    expect(await rows(`SELECT uploadId FROM ${name} WHERE uploadId=?`, [legacy])).toEqual([]);
  });
  it("round-trips every printable ASCII byte, edge spaces/quotes and exact 2048/256 bounds without truncation", async () => {
    await update("providerUploadId=?,partETag=?", [" ", " "]);
    expect(await rows(`SELECT providerUploadId,partETag FROM ${name} WHERE uploadId=?`, [active])).toEqual([{ providerUploadId: " ", partETag: " " }]);
    await update("providerUploadId=?,partETag=?", [provider, etag]);
    const expected = [{ providerUploadId: provider, partETag: etag, idBytes: 2048, tagBytes: 256 }];
    const read = () => rows(`SELECT providerUploadId,partETag,OCTET_LENGTH(providerUploadId) AS idBytes,OCTET_LENGTH(partETag) AS tagBytes FROM ${name} WHERE uploadId=?`, [active]);
    expect(await read()).toEqual(expected);
    for (const [column, value] of [["providerUploadId", `${provider}!`], ["partETag", `${etag}!`]]) await expect(update(`${column}=?`, [value])).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    for (const value of ["", ...Array.from({ length: 32 }, (_, index) => `x${String.fromCharCode(index)}y`), "x\u007fy"]) {
      for (const column of ["providerUploadId", "partETag"]) await expect(update(`${column}=?`, [value])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    for (const column of ["providerUploadId", "partETag"]) await expect(update(`${column}=?`, ["界🙂"])).rejects.toMatchObject({ code: "ER_TRUNCATED_WRONG_VALUE_FOR_FIELD" });
    expect(await read()).toEqual(expected);
  });
  it("rejects malformed lowercase UUID/hash and UUID-bound key suffixes", async () => {
    const before = await snapshot();
    for (const [column, value] of [["uploadId", active.toUpperCase()], ["payloadHash", "F".repeat(64)], ["payloadHash", "g".repeat(64)],
      ...[key(randomUUID()), key(active).replace(active, active.toUpperCase()), key(active).replace("deadbeef", "DEADBEEF"), key(active).replace("deadbeef", "abcdef0"), key(active).replace("deadbeef", "abcdef012"),
        key(active).replace("_deadbeef", ""), key(active).replace(".png", ".gif"), key(active).replace("2026-12", "2026-00"), key(active).replace("2026-12", "2026-13"), `${key(active)}\n`].map(value => ["objectKey", value])]) {
      await expect(update(`${column}=?`, [value])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    expect(await snapshot()).toEqual(before);
  });
  it("enforces nullable admission/terminal truth tables without CHECK UNKNOWN bypasses and orders terminal dates", async () => {
    for (const id of [null, "provider-id"]) for (const tag of [null, '"opaque-etag"']) for (const evidence of [null, "completed", "no_such_upload", "never_admitted"]) for (const terminal of [null, time]) {
      const allowed = (tag === null || id !== null) && (evidence === null) === (terminal === null)
        && (evidence === null || evidence === "completed" && id !== null && tag !== null || evidence === "no_such_upload" && id !== null || evidence === "never_admitted" && id === null && tag === null);
      const before = await snapshot(), write = update("providerUploadId=?,partETag=?,terminalEvidence=?,terminalAt=?", [id, tag, evidence, terminal]);
      if (allowed) {
        await write; expect(await rows(`SELECT providerUploadId,partETag,terminalEvidence,terminalAt FROM ${name} WHERE uploadId=?`, [active])).toEqual([{ providerUploadId: id, partETag: tag, terminalEvidence: evidence, terminalAt: terminal }]);
      } else { await expect(write).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" }); expect(await snapshot()).toEqual(before); }
    }
    await update("providerUploadId=?,partETag=?,terminalEvidence='completed',terminalAt=?", [provider, etag, time]);
    const before = await snapshot();
    for (const [assignments, value] of [["updatedAt=?", earlier], ["createdAt=?", later], ["terminalAt=?", earlier], ["terminalAt=?", later]]) {
      await expect(update(assignments, [value])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    expect(await snapshot()).toEqual(before);
  });
  it("enforces object-key uniqueness independently of binding, missing-parent FK and receipt-parent RESTRICT", async () => {
    const other = randomUUID(); await upload(other);
    // Different UUIDs cannot share a valid bound key; isolate the unique index from that stronger CHECK.
    await query(`ALTER TABLE ${name} DROP CHECK feedback_operation_key_ck`);
    try { await expect(insert(other, key(active))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); }
    finally { await restoreCheck("feedback_operation_key_ck"); }
    await expect(insert(active)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(randomUUID())).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    for (const id of terminalIds) await expect(query("DELETE FROM feedbackScreenshotUploads WHERE uploadId=?", [id])).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await healthy();
  });
  it("retains completed/no-such-upload/never-admitted receipts and consumption/deletion proof through account/feedback erasure and replay", async () => {
    const before = await snapshot(), consumed = terminalIds[0]; if (!consumed) throw new Error("Missing consumed fixture");
    await query("DELETE FROM users WHERE id=42");
    expect(await rows("SELECT userId FROM userFeedback WHERE id=1")).toEqual([{ userId: null }]);
    await query("DELETE FROM userFeedback WHERE id=1");
    expect(await rows("SELECT * FROM feedbackStatusWrites")).toEqual([]);
    for (const id of terminalIds) await query("UPDATE feedbackScreenshotUploads SET state='deleted',deletePendingAt=?,deletedAt=? WHERE uploadId=?", [time, time, id]);
    const expected = [{ userId: 42, canonicalPersonId: 99, consumedFeedbackId: null, consumedAt: time, state: "deleted", actualKey: key(consumed), deletePendingAt: time, deletedAt: time }];
    const read = () => rows("SELECT userId,canonicalPersonId,consumedFeedbackId,consumedAt,state,actualKey,deletePendingAt,deletedAt FROM feedbackScreenshotUploads WHERE uploadId=?", [consumed]);
    expect(await read()).toEqual(expected); expect(await snapshot()).toEqual(before);
    await query(migration()); await query(migration()); await healthy();
    expect(await read()).toEqual(expected); expect(await snapshot()).toEqual(before);
    expect(await rows(`SELECT uploadId FROM ${name} WHERE uploadId=?`, [legacy])).toEqual([]);
  });
  it("rejects same-name CHECK TRUE/looser definitions and restores the immutable source contract", async () => {
    for (const expression of ["TRUE", "providerUploadId IS NULL OR CHAR_LENGTH(providerUploadId) <= 4096"]) {
      await query(`ALTER TABLE ${name} DROP CHECK feedback_operation_opaque_ck`);
      await query(`ALTER TABLE ${name} ADD CONSTRAINT feedback_operation_opaque_ck CHECK (${expression})`);
      try { expect(await metadata()).toContainEqual({ key: `check:${name}.feedback_operation_opaque_ck`, ok: false }); }
      finally { await query(`ALTER TABLE ${name} DROP CHECK feedback_operation_opaque_ck`); await restoreCheck("feedback_operation_opaque_ck"); }
      await healthy();
    }
  });
  it("refuses real collation, FK-action, extra-column and partial-original-group drift", async () => {
    const collate = async (collation: string) => {
      await query(`ALTER TABLE ${name} DROP CHECK feedback_operation_key_ck`);
      await query(`ALTER TABLE ${name} MODIFY objectKey varchar(512) CHARACTER SET ascii COLLATE ${collation} NOT NULL`);
      await restoreCheck("feedback_operation_key_ck");
    };
    await collate("ascii_general_ci");
    try { expect(await metadata()).toContainEqual({ key: `definition:${name}.objectKey`, ok: false }); }
    finally { await collate("ascii_bin"); }
    await healthy();
    const changeFk = async (action: string) => {
      await query(`ALTER TABLE ${name} DROP FOREIGN KEY feedback_operation_upload_fk`);
      await query(`ALTER TABLE ${name} ADD CONSTRAINT feedback_operation_upload_fk FOREIGN KEY (uploadId) REFERENCES feedbackScreenshotUploads(uploadId) ON DELETE ${action}`);
    };
    await changeFk("CASCADE");
    try { expect(await metadata()).toContainEqual({ key: `definition:${name}.feedback_operation_upload_fk`, ok: false }); }
    finally { await changeFk("RESTRICT"); }
    await healthy();
    await query(`ALTER TABLE ${name} ADD receiptLeak int NULL`);
    try { expect(await metadata()).toContainEqual({ key: `definition:${name}.columns`, ok: false }); }
    finally { await query(`ALTER TABLE ${name} DROP COLUMN receiptLeak`); }
    await query("RENAME TABLE feedbackStatusWrites TO settlement_hidden_status");
    try { expect(await validateFeedbackSchema(reader(), false)).toContainEqual({ key: "table:feedbackStatusWrites", ok: false }); }
    finally { await query("RENAME TABLE settlement_hidden_status TO feedbackStatusWrites"); }
    await healthy();
  });
});
