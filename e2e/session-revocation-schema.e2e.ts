import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection } from "mysql2/promise";
import { test, expect } from "playwright/test";
import { drizzle } from "drizzle-orm/mysql2";
import { validateSessionRevocationsSchema } from "../server/schemaReconcile";

// P0-2509-readiness: the incident's own validator, run against a real MySQL 8 schema
// instead of a stubbed reader. Red first: the schema is broken on purpose in each
// case and the exact check that should notice is the one that must fail.
const migration = readFileSync(new URL("../drizzle/deploy/0135_session_revocations.sql", import.meta.url), "utf8");

const CHECKS = [
  "sessionRevocations:table-engine",
  "sessionRevocations:columns",
  "sessionRevocations:indexes",
  "sessionRevocations:constraints",
  "sessionRevocations:checks",
  "sessionRevocations:user-fk",
];

type Fixture = { db: Connection; reader: ReturnType<typeof drizzle> };

async function withDatabase(run: (fixture: Fixture) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Session-revocation schema proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_session_revocation_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${database}\``);
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE IF NOT EXISTS `users` (`id` int NOT NULL AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB");
    // The immutable deploy migration is the schema under test, never the Drizzle model.
    await db.query(migration);
    await run({ db, reader: drizzle(db as unknown as Parameters<typeof drizzle>[0]) });
  } finally {
    if (db) await db.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``).catch(() => undefined);
    await admin.end().catch(() => undefined);
  }
}

const failing = (checks: Array<{ key: string; ok: boolean }>) => checks.filter(check => !check.ok).map(check => check.key);

test("the applied 0135 schema is ready: every session-revocation check passes", async () => {
  await withDatabase(async ({ reader }) => {
    const checks = await validateSessionRevocationsSchema(reader as never);
    expect(checks.map(check => check.key).sort()).toEqual([...CHECKS].sort());
    expect(failing(checks)).toEqual([]);
  });
});

test("an extra index is caught by the index check alone", async () => {
  // An extra index, not a dropped one: MySQL refuses to drop session_revocations_user_idx while the
  // user foreign key needs it (run 50816131242: "Cannot drop index ... needed in a foreign key
  // constraint"), so an addition is the case that changes only what the index check reads.
  await withDatabase(async ({ db, reader }) => {
    await db.query("ALTER TABLE `sessionRevocations` ADD INDEX `extra_probe_idx` (`revokedAt`)");
    const checks = await validateSessionRevocationsSchema(reader as never);
    expect(failing(checks)).toEqual(["sessionRevocations:indexes"]);
  });
});

test("a widened column is caught by the column check", async () => {
  await withDatabase(async ({ db, reader }) => {
    await db.query("ALTER TABLE `sessionRevocations` MODIFY `sessionChainId` varchar(36) NOT NULL");
    const checks = await validateSessionRevocationsSchema(reader as never);
    expect(failing(checks)).toEqual(["sessionRevocations:columns"]);
  });
});

test("the missing table reports every check as failed instead of claiming ready", async () => {
  await withDatabase(async ({ db, reader }) => {
    await db.query("DROP TABLE `sessionRevocations`");
    const checks = await validateSessionRevocationsSchema(reader as never);
    expect(failing(checks).length).toBe(CHECKS.length);
  });
});
