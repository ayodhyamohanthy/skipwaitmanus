import { readFileSync } from "node:fs";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";

export const tables = ["openReferralConsents", "openReferralTargets", "openReferralWeekCounters", "openReferralCardGrants", "openReferralInterests", "openReferralOutbox"] as const;
export const parents = ["canonicalPeople", "users", "companies", "catalogJobs", "referralRequests"] as const;
export type OpenTable = typeof tables[number];
type StoredTable = OpenTable | typeof parents[number];
interface NameRow extends RowDataPacket { TABLE_NAME: string }
interface ColumnRow extends RowDataPacket { COLUMN_NAME: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface CountRow extends RowDataPacket { n: number }
interface ForeignKeyRow extends RowDataPacket { DELETE_RULE: string }

// The independently approved packet, NOT the migration under test, supplies the oracle.
// Materializing this fixture does not implement or exercise any future runtime function.
export function blueprint() {
  const packet = readFileSync(new URL("../docs/plans/OPEN-to-referrals.md", import.meta.url), "utf8");
  const definitions = [...packet.matchAll(/^CREATE TABLE IF NOT EXISTS (openReferral[A-Za-z]+) \([\s\S]*?^\);/gm)];
  expect(definitions.map(match => match[1]), "the locked handoff has exactly these six definitions").toEqual([...tables]);
  return new Map(definitions.map(match => [match[1], match[0]]));
}

export async function installBlueprint(db: Connection, selected: readonly OpenTable[] = tables) {
  const definitions = blueprint();
  for (const table of selected) {
    const sql = definitions.get(table);
    if (!sql) throw new Error(`Missing locked blueprint: ${table}`);
    await db.query(sql);
  }
}

export async function metadata(db: Connection) {
  const filter = `TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${tables.map(() => "?").join(",")})`;
  const [tableDefinitions] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE ${filter} ORDER BY TABLE_NAME`, [...tables]);
  const [columns] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME,COLUMN_NAME,ORDINAL_POSITION,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME,DATETIME_PRECISION,GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE ${filter} ORDER BY TABLE_NAME,ORDINAL_POSITION`, [...tables]);
  const [indexes] = await db.query<RowDataPacket[]>(`SELECT TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX,COLUMN_NAME,NON_UNIQUE,INDEX_TYPE,COLLATION,SUB_PART,IS_VISIBLE,EXPRESSION FROM information_schema.STATISTICS WHERE ${filter} ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX`, [...tables]);
  const [foreignKeys] = await db.query<ForeignKeyRow[]>(`SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.ORDINAL_POSITION,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.UPDATE_RULE,r.DELETE_RULE,r.MATCH_OPTION FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME IN (${tables.map(() => "?").join(",")}) ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION`, [...tables]);
  const [checks] = await db.query<RowDataPacket[]>(`SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,t.ENFORCED,c.CHECK_CLAUSE FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' AND t.TABLE_NAME IN (${tables.map(() => "?").join(",")}) ORDER BY t.TABLE_NAME,t.CONSTRAINT_NAME`, [...tables]);
  return { tables: tableDefinitions, columns, indexes, foreignKeys, checks };
}

export async function referenceMetadata(db: Connection) {
  await installBlueprint(db);
  const expected = await metadata(db);
  expect(expected.foreignKeys).toHaveLength(18);
  expect(expected.foreignKeys.every(key => key.DELETE_RULE === "RESTRICT")).toBe(true);
  expect(expected.checks).toHaveLength(5);
  for (const table of [...tables].reverse()) await db.query(`DROP TABLE \`${table}\``);
  return expected;
}

export async function tableNames(db: Connection) {
  const [rows] = await db.query<NameRow[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  return rows.map(row => row.TABLE_NAME);
}

export async function count(db: Connection, table: StoredTable) {
  const [rows] = await db.query<CountRow[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  if (!rows[0]) throw new Error(`Missing count for ${table}`);
  return rows[0].n;
}

export async function dataSnapshot(db: Connection, selected: readonly StoredTable[] = tables) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of selected) {
    const [columns] = await db.query<ColumnRow[]>("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [table]);
    if (!columns.length) throw new Error(`Missing snapshot table: ${table}`);
    const names = columns.map(column => `\`${column.COLUMN_NAME}\``);
    // Include actual text/binary bytes as well as decoded values and millisecond dates.
    const bytes = names.map((name, index) => `HEX(CAST(${name} AS BINARY)) AS bytes_${index}`);
    const [rows] = await db.query<RowDataPacket[]>(`SELECT *,${bytes.join(",")} FROM \`${table}\` ORDER BY ${names.join(",")}`);
    result[table] = rows;
  }
  return result;
}

export async function schemaSnapshot(db: Connection) {
  const definitions: Record<string, string> = {};
  for (const table of tables) {
    const [rows] = await db.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${table}\``);
    if (!rows[0]) throw new Error(`Missing definition for ${table}`);
    definitions[table] = rows[0]["Create Table"];
  }
  return { metadata: await metadata(db), definitions };
}
