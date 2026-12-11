import { readFileSync } from "node:fs";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";
import { PUSH_STORAGE_BLUEPRINT, type PushStorageTable } from "../shared/pushNotificationStorage";
import { PARENTS, TABLES } from "./push-migration.fixture";

// The oracle is the locked contract (shared/pushNotificationStorage.ts) plus the
// three supplemental ENUM guards written in the packet's §4.4 table, never the
// migration under test.
interface CheckRow extends RowDataPacket { name: string; clause: string; enforced: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }

export function supplementalChecks() {
  const packet = readFileSync(new URL("../docs/plans/PUSH-notifications.md", import.meta.url), "utf8");
  const rows = [...packet.matchAll(/^\| `(webPush[A-Za-z]+)` \| `(web_push_[a-z_]+_enum_ck)` \| `([^`]+)` \|$/gm)];
  expect(rows.map(row => row[1]), "§4.4 locks exactly three supplemental ENUM guards").toEqual(["webPushSubscriptions", "webPushEvents", "webPushDeliveries"]);
  return rows.map(([, table, name, expression]) => ({ table: table as string, name: name as string, expression: expression as string }));
}

const blueprint = (table: string): PushStorageTable => {
  const found = (PUSH_STORAGE_BLUEPRINT as Readonly<Record<string, PushStorageTable>>)[table];
  if (!found) throw new Error(`No blueprint for ${table}`);
  return found;
};

/** "CHAR(36) CHARACTER SET ascii COLLATE ascii_bin" -> information_schema's view of it. */
function columnShape(sqlType: string) {
  const [type, encoding] = sqlType.split(" CHARACTER SET ");
  const [charset, collation] = encoding ? encoding.split(" COLLATE ") : [null, null];
  return { type: (type ?? "").toLowerCase(), charset: charset ?? null, collation: collation ?? null };
}

/** The migration writes string literals with an explicit _ascii introducer (its header says why). */
const introduced = (expression: string) => expression.replace(/'([a-z_]+)'/g, "_ascii'$1'");

/** MySQL's canonical text for each blueprint CHECK, from a probe table built only from the contract. */
async function canonicalBlueprintChecks(db: Connection, table: string) {
  const spec = blueprint(table);
  const checks = [...spec.checks, ...supplementalChecks().filter(check => check.table === table)];
  const probe = `probe_${table}`;
  const columns = Object.entries(spec.columns).map(([name, column]) => `\`${name}\` ${column.sqlType} ${column.nullable ? "NULL" : "NOT NULL"}`);
  const constraints = checks.map((check, n) => `CONSTRAINT probe_${table}_${n} CHECK (${introduced(check.expression)}) ENFORCED`);
  await db.query(`CREATE TABLE \`${probe}\` (${[...columns, ...constraints].join(", ")}) ENGINE=InnoDB`);
  try {
    const [rows] = await db.query<CheckRow[]>("SELECT CONSTRAINT_NAME AS name, CHECK_CLAUSE AS clause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()");
    const byProbe = new Map(rows.filter(row => row.name.startsWith(`probe_${table}_`)).map(row => [row.name, row.clause]));
    return checks.map((check, n) => ({ name: check.name, clause: byProbe.get(`probe_${table}_${n}`), enforced: "YES" })).sort((a, b) => a.name.localeCompare(b.name));
  } finally {
    await db.query(`DROP TABLE \`${probe}\``);
  }
}

export async function assertMetadata(db: Connection, expectedParents: readonly string[] = PARENTS) {
  const [tables] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation,CREATE_OPTIONS AS options FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  expect(tables.map(table => table.name)).toEqual([...expectedParents, ...TABLES].sort());
  for (const table of TABLES) {
    const spec = blueprint(table);
    expect(tables.find(row => row.name === table), table).toEqual({ name: table, engine: spec.engine, collation: "utf8mb4_unicode_ci", options: "" });

    const [columns] = await db.execute<RowDataPacket[]>("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [table]);
    expect(columns, `${table} columns`).toEqual(Object.entries(spec.columns).map(([name, column]) => {
      const shape = columnShape(column.sqlType);
      return { name, type: shape.type, nullable: column.nullable ? "YES" : "NO", defaultValue: column.default ?? null, extra: "", charset: shape.charset, collation: shape.collation };
    }));

    // Exactly the contract's keys: MySQL added no implicit FK index anywhere.
    const [indexes] = await db.execute<RowDataPacket[]>("SELECT INDEX_NAME AS name,MAX(NON_UNIQUE) AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns,MAX(INDEX_TYPE) AS kind,MIN(IS_VISIBLE) AS visible FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? GROUP BY INDEX_NAME ORDER BY INDEX_NAME", [table]);
    const expectedIndexes = [{ name: "PRIMARY", columns: spec.primaryKey, unique: true }, ...spec.indexes];
    expect(indexes, `${table} indexes`).toEqual(expectedIndexes.map(index => ({ name: index.name, nonUnique: index.unique ? 0 : 1, columns: index.columns.join(","), kind: "BTREE", visible: "YES" })).sort((a, b) => a.name.localeCompare(b.name)));

    const [keys] = await db.execute<RowDataPacket[]>("SELECT k.CONSTRAINT_NAME AS name,GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION) AS columns,MAX(k.REFERENCED_TABLE_NAME) AS targetTable,GROUP_CONCAT(k.REFERENCED_COLUMN_NAME ORDER BY k.ORDINAL_POSITION) AS targetColumns,MAX(r.DELETE_RULE) AS deleteRule,MAX(r.UPDATE_RULE) AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? GROUP BY k.CONSTRAINT_NAME ORDER BY k.CONSTRAINT_NAME", [table]);
    expect(keys, `${table} foreign keys`).toEqual(spec.foreignKeys.map(key => ({ name: key.name, columns: key.columns.join(","), targetTable: key.targetTable, targetColumns: key.targetColumns.join(","), deleteRule: key.onDelete, updateRule: key.onUpdate })).sort((a, b) => a.name.localeCompare(b.name)));
    for (const key of spec.foreignKeys) {
      expect(key.columns.map(column => columnShape(spec.columns[column]?.sqlType ?? "").type), `${key.name} column type equals its target`).toEqual(key.targetSqlTypes.map(type => columnShape(type).type));
    }

    const [checks] = await db.execute<CheckRow[]>("SELECT t.CONSTRAINT_NAME AS name,c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME=? AND t.CONSTRAINT_TYPE='CHECK' ORDER BY t.CONSTRAINT_NAME", [table]);
    expect(checks, `${table} checks equal the contract's expressions`).toEqual(await canonicalBlueprintChecks(db, table));
  }
}
