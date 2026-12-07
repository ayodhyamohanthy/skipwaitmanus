import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createConnection, type Connection } from "mysql2/promise";
import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FEEDBACK_SCHEMA, validateFeedbackSchema } from "./schemaReconcile";

const dialect = new MySqlDialect();
const migration = () => readFileSync(new URL("../drizzle/deploy/0140_user_feedback.sql", import.meta.url), "utf8");
// Explicit local invocation only; unit CI has no database URL.
describe.skipIf(!process.env.E2E_DATABASE_URL).each(["drizzle", "deploy"])("feedback contracts on isolated MySQL 8 (%s)", source => {
  const databaseName = `feedback_migration_${randomUUID().replaceAll("-", "")}`;
  const initialRequest = randomUUID(), actor = "a".repeat(64), payload = "b".repeat(64), description = "界🙂".repeat(2000);
  const time = "2026-12-07 10:00:00.000";
  let testConnection: Connection | null = null;
  const connection = () => { if (!testConnection) throw new Error("Feedback test database is unavailable"); return testConnection; };
  const config = () => {
    const url = new URL(process.env.E2E_DATABASE_URL ?? "mysql://invalid");
    if (url.protocol !== "mysql:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Feedback migration tests require a local disposable MySQL");
    return { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
      multipleStatements: true, charset: "utf8mb4", dateStrings: true, timezone: "+00:00" };
  };
  const insert = "INSERT INTO userFeedback (id,publicRef,clientRequestId,actorDigest,payloadHash,feedbackType,description,createdAt,updatedAt) VALUES (?, ?, ?, ?, ?, 'bug_report', ?, ?, ?)";
  const metadata = (calls: string[] = []) => validateFeedbackSchema({ execute: async (query: SQL): Promise<readonly [object, object]> => {
    const statement = dialect.sqlToQuery(query); calls.push(statement.sql); return connection().query(statement.sql, statement.params);
  } });
  beforeAll(async () => {
    testConnection = await createConnection(config());
    await connection().query("SET timestamp = ?", [Date.parse(`${time.replace(" ", "T")}Z`) / 1000]);
    // Match e2e prepare: inherit the server's normal default, never preset unicode_ci.
    await connection().query(`CREATE DATABASE \`${databaseName}\``);
    await connection().query(`USE \`${databaseName}\``);
    await connection().query("CREATE TABLE users (id int NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    if (source === "deploy") await connection().query(migration());
    else {
      const exported = execFileSync("pnpm", ["exec", "drizzle-kit", "export", "--dialect", "mysql", "--schema", "drizzle/schema.ts"], { encoding: "utf8", maxBuffer: 2_000_000, timeout: 60000 });
      if (/Error:|Cannot find module|Do not know how to serialize/.test(exported)) throw new Error("Drizzle export failed");
      let created = 0;
      for (const statement of exported.split(";").map(value => value.trim()).filter(Boolean)) {
        const table = /^(?:CREATE TABLE|ALTER TABLE) `([A-Za-z]+)`/.exec(statement)?.[1] ?? /^CREATE (?:UNIQUE )?INDEX `[^`]+` ON `([A-Za-z]+)`/.exec(statement)?.[1];
        if (!FEEDBACK_SCHEMA.some(expected => expected.name === table)) continue;
        if (statement.startsWith("CREATE TABLE")) created += 1;
        await connection().query(statement);
      }
      expect(created).toBe(3);
    }
    await connection().query(insert, [1, "FB-1", initialRequest, actor, payload, description, time, time]);
  }, 90000);
  afterAll(async () => {
    if (!testConnection) return;
    try { await testConnection.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); } finally { await testConnection.end(); testConnection = null; }
  });
  it("validates normal-default storage before and after two DDL replays", async () => {
    expect((await connection().query("SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?", [databaseName]))[0])
      .toEqual([{ DEFAULT_COLLATION_NAME: "utf8mb4_0900_ai_ci" }]);
    const calls: string[] = [], before = await metadata(calls);
    await connection().query(migration());
    await connection().query(migration());
    const after = await metadata();
    expect(before.filter(check => !check.ok)).toEqual([]);
    expect(after.filter(check => !check.ok)).toEqual([]);
    expect((await connection().query("SELECT description,userId,canonicalPersonId,contactEmail,contactEmailVerified FROM userFeedback WHERE id=1"))[0])
      .toEqual([{ description, userId: null, canonicalPersonId: null, contactEmail: null, contactEmailVerified: 0 }]);
    expect(calls).toHaveLength(5);
    expect(calls.every(text => text.startsWith("SELECT") && text.includes("information_schema."))).toBe(true);
  });
  it("enforces replay/reference uniqueness, normalized bindings and plain-text/JSON/screenshot bounds", async () => {
    await expect(connection().query(insert, [2, "FB-2", initialRequest, "c".repeat(64), payload, "changed", time, time])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(connection().query(insert, [2, "FB-1", randomUUID(), actor, payload, "changed", time, time])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    for (const statement of ["UPDATE userFeedback SET description=REPEAT('界',4001) WHERE id=1", "UPDATE userFeedback SET actorDigest=REPEAT('G',64) WHERE id=1",
      "UPDATE userFeedback SET clientRequestId='AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' WHERE id=1", "UPDATE userFeedback SET contactEmailVerified=1 WHERE id=1",
      "UPDATE userFeedback SET diagnosticsJson=JSON_ARRAY(1) WHERE id=1", "UPDATE userFeedback SET diagnosticsJson=JSON_OBJECT('pathname',REPEAT('x',2048)) WHERE id=1",
      "UPDATE userFeedback SET screenshotMime='image/png',screenshotBytes=1 WHERE id=1",
      "UPDATE userFeedback SET screenshotKey='private',screenshotMime='image/png',screenshotBytes=5242881 WHERE id=1"]) {
      await expect(connection().query(statement)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    await connection().query("UPDATE userFeedback SET screenshotKey='private',screenshotMime='image/png',screenshotBytes=5242880,diagnosticsJson=JSON_OBJECT('pathname','/ask') WHERE id=1");
    expect((await connection().query("SELECT publicRef,actorDigest,payloadHash FROM userFeedback WHERE clientRequestId=?", [initialRequest]))[0])
      .toEqual([{ publicRef: "FB-1", actorDigest: actor, payloadHash: payload }]);
  });
  it("admits exactly one concurrent request and retains each old triage result", async () => {
    const second = await createConnection({ ...config(), database: databaseName }), key = randomUUID();
    try {
      const outcomes = await Promise.allSettled([connection().query(insert, [10, "FB-10", key, actor, payload, "one", time, time]),
        second.query(insert, [11, "FB-11", key, actor, payload, "two", time, time])]);
      expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter(outcome => outcome.status === "rejected")).toHaveLength(1);
    } finally { await second.end(); }
    const oldKey = randomUUID();
    for (const [writeKey, status, note] of [[oldKey, "triaged", "最初"], [randomUUID(), "resolved", "Fixed"]]) {
      await connection().query("INSERT INTO feedbackStatusWrites VALUES (?,?,?,?,?,?,?,?)", [writeKey, actor, payload, 1, status, note, 42, time]);
      await connection().query("UPDATE userFeedback SET status=?,adminNote=?,reviewedByUserId=42,reviewedAt=? WHERE id=1", [status, note, time]);
    }
    expect((await connection().query("SELECT status,adminNote,reviewedByUserId FROM feedbackStatusWrites WHERE clientRequestId=?", [oldKey]))[0])
      .toEqual([{ status: "triaged", adminNote: "最初", reviewedByUserId: 42 }]);
    await expect(connection().query("INSERT INTO feedbackStatusWrites VALUES (?,?,?,?,?,?,?,?)", [oldKey, actor, payload, 1, "archived", null, 42, time])).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
  });
  it("retains consumed upload ownership/deletion obligations after account and feedback deletion", async () => {
    await connection().query("INSERT INTO users VALUES (42)");
    await connection().query(insert, [2, "FB-2", randomUUID(), actor, payload, "Owned", time, time]);
    await connection().query("UPDATE userFeedback SET userId=42,canonicalPersonId=99 WHERE id=2");
    const upload = randomUUID(), intended = `feedback-screenshots/2026-12/${upload}.png`, actual = `feedback-screenshots/2026-12/${upload}_deadbeef.png`;
    await connection().query("INSERT INTO feedbackScreenshotUploads (uploadId,clientRequestId,actorDigest,userId,canonicalPersonId,intendedKey,mimeType,byteSize,expiresAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,'image/png',8,?,?,?)",
      [upload, randomUUID(), actor, 42, 99, intended, "2026-12-08 10:00:00.000", time, time]);
    await expect(connection().query("UPDATE feedbackScreenshotUploads SET actualKey='other',storedAt=?,state='stored' WHERE uploadId=?", [time, upload])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await connection().query("UPDATE feedbackScreenshotUploads SET actualKey=?,storedAt=?,consumedAt=?,consumedFeedbackId=2,state='consumed' WHERE uploadId=?", [actual, time, time, upload]);
    await connection().query("INSERT INTO feedbackStatusWrites VALUES (?,?,?,?,?,?,?,?)", [randomUUID(), actor, payload, 2, "triaged", "Private note", 42, time]);
    await connection().query("DELETE FROM users WHERE id=42");
    expect((await connection().query("SELECT userId FROM userFeedback WHERE id=2"))[0]).toEqual([{ userId: null }]);
    await connection().query("UPDATE feedbackScreenshotUploads SET state='delete_pending',deletePendingAt=? WHERE uploadId=?", [time, upload]);
    await connection().query("DELETE FROM userFeedback WHERE id=2");
    expect((await connection().query("SELECT userId,canonicalPersonId,consumedFeedbackId,consumedAt,state,actualKey FROM feedbackScreenshotUploads WHERE uploadId=?", [upload]))[0])
      .toEqual([{ userId: 42, canonicalPersonId: 99, consumedFeedbackId: null, consumedAt: time, state: "delete_pending", actualKey: actual }]);
    expect((await connection().query("SELECT clientRequestId FROM feedbackStatusWrites WHERE feedbackId=2"))[0]).toEqual([]);
    await expect(connection().query("UPDATE feedbackScreenshotUploads SET state='stored' WHERE uploadId=?", [upload])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await connection().query("UPDATE feedbackScreenshotUploads SET state='deleted',deletedAt=? WHERE uploadId=?", [time, upload]);
  });
  it("refuses weakened CHECK expressions with unchanged names and enforcement", async () => {
    const original = FEEDBACK_SCHEMA.find(table => table.name === "userFeedback")?.checks.find(check => check.name === "feedback_text_ck");
    if (!original) throw new Error("Missing feedback text contract");
    for (const expression of ["TRUE", "CHAR_LENGTH(description) <= 5000"]) {
      await connection().query("ALTER TABLE userFeedback DROP CHECK feedback_text_ck");
      await connection().query(`ALTER TABLE userFeedback ADD CONSTRAINT feedback_text_ck CHECK (${expression})`);
      try { expect(await metadata()).toContainEqual({ key: "check:userFeedback.feedback_text_ck", ok: false }); }
      finally {
        await connection().query("ALTER TABLE userFeedback DROP CHECK feedback_text_ck");
        await connection().query(`ALTER TABLE userFeedback ADD CONSTRAINT feedback_text_ck CHECK (${original.expression})`);
      }
    }
    expect((await metadata()).filter(check => !check.ok)).toEqual([]);
  });
});
