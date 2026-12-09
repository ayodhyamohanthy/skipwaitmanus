// Regenerate only before publication; applied deploy SQL is immutable.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { z } from "zod";
import { REFERRER_SEARCH_MIGRATION, REFERRER_SEARCH_TABLES } from "./referrerSearchMigration.mjs";

const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("SQL generation requires throwaway local MySQL");
const db = await mysql.createConnection({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true });
const name = `sw_rsearch_generate_${randomUUID().replaceAll("-", "")}`;
const names = REFERRER_SEARCH_TABLES.map(table => table.name);
const guard = readFileSync(new URL("./referrerSearchMigrationGuard.sql", import.meta.url), "utf8");
const start = guard.indexOf("actual AS (");
const end = guard.indexOf("), scoped AS (");
if (start < 0 || end <= start) throw new Error("Missing exact metadata query in migration guard");
const manifestRow = z.strictObject({
  table_name: z.enum(names), kind: z.enum(["table", "column", "index", "fk", "constraint", "check", "trigger", "partition"]),
  record_key: z.string(), payload: z.array(z.union([z.string(), z.number(), z.null()])),
});
try {
  await db.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin; USE \`${name}\``);
  for (const parent of ["canonicalPeople", "users", "companies", "referralRequests"]) await db.query(`CREATE TABLE ${parent} (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB`);
  for (const table of REFERRER_SEARCH_TABLES) await db.query(table.ddl);
  const [rows] = await db.query(`WITH ${guard.slice(start, end)}) SELECT * FROM actual WHERE table_name IN (${names.map(() => "?").join(",")}) ORDER BY table_name,kind,record_key`, names);
  const parsed = z.array(manifestRow).parse(rows);
  const metadata = parsed.map(row => ({ table: row.table_name, kind: row.kind, key: row.record_key, payload: row.payload }));
  if (new Set(metadata.map(row => row.table)).size !== names.length) throw new Error("Metadata missing a table");
  const quote = value => "'" + JSON.stringify(value).replaceAll("\\", "\\\\").replaceAll("'", "''") + "'";
  const records = metadata.map(record => `  CAST(${quote(record)} AS JSON)`).join(",\n");
  const output = `-- 0143: RSEARCH-migration, D-460/D-475. Five empty additive tables.\n-- Generated from scripts/referrerSearchMigration.mjs and its exact metadata guard.\n-- No seed/backfill, identity, business, money, notification or switch changes.\n-- Application-sampled UTC DATETIME(3). Rollback retains receipts; feature stays off.\n-- Regenerate with local MySQL before first publication; applied SQL is immutable.\n\nSET @rs_names = CAST(${quote(names)} AS JSON);\nSET @rs_schema = JSON_ARRAY(\n${records}\n);\n\n${guard}\n${REFERRER_SEARCH_TABLES.map(table => table.ddl).join("\n\n")}\n`;
  const path = new URL(`../drizzle/deploy/${REFERRER_SEARCH_MIGRATION}`, import.meta.url);
  writeFileSync(path, output);
  console.log(`Generated ${fileURLToPath(path)}: ${names.length} tables, ${metadata.length} exact metadata records`);
} finally {
  try { await db.query(`DROP DATABASE IF EXISTS \`${name}\``); }
  finally { await db.end(); }
}
