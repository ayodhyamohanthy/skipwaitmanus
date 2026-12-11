import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// ALERTS-migration (D-426, D-475): the two additive tables in
// docs/plans/ALERTS-referrer-joins.md §3 "Additive storage" and its "Migration
// physical contract", proven on real MySQL 8. Every expectation below is written
// out by hand from that packet, not read from the SQL.
const ALERTS = "seekerJobAlerts";
const RECEIPTS = "seekerAlertDigestReceipts";
const TABLES = [ALERTS, RECEIPTS] as const;
type Table = (typeof TABLES)[number];
const PARENTS = ["canonicalPeople", "users"] as const;
const AT = "2026-12-10 01:02:03.456";
const DAY = "2026-12-10";
const LEASE = "0b6f7a3c-2d1e-4f5a-8b9c-0123456789ab";
const BIN = ["utf8mb4", "utf8mb4_bin"] as const;
const NONE = [null, null] as const;

// name, type, nullable, default, extra, [charset, collation]
type Column = readonly [string, string, "YES" | "NO", string | null, string, readonly [string | null, string | null]];
const COLUMNS: Readonly<Record<Table, readonly Column[]>> = {
  [ALERTS]: [
    ["id", "int", "NO", null, "auto_increment", NONE],
    ["canonicalPersonId", "int", "NO", null, "", NONE],
    ["userId", "int", "NO", null, "", NONE],
    ["query", "varchar(120)", "NO", null, "", BIN],
    ["location", "varchar(120)", "YES", null, "", BIN],
    ["workMode", "enum('remote','hybrid','onsite')", "YES", null, "", BIN],
    ["companySlug", "varchar(64)", "YES", null, "", BIN],
    ["paused", "tinyint(1)", "NO", "0", "", NONE],
    ["lastMatchedJobId", "int", "NO", "0", "", NONE],
    ["lastDigestAt", "datetime(3)", "YES", null, "", NONE],
    ["createdAt", "datetime(3)", "NO", null, "", NONE],
    ["updatedAt", "datetime(3)", "NO", null, "", NONE],
  ],
  [RECEIPTS]: [
    ["id", "int", "NO", null, "auto_increment", NONE],
    ["canonicalPersonId", "int", "NO", null, "", NONE],
    ["utcDay", "char(10)", "NO", null, "", BIN],
    ["itemCount", "int", "NO", null, "", NONE],
    ["status", "enum('leased','sent','failed')", "NO", null, "", BIN],
    ["leaseOwner", "char(36)", "YES", null, "", BIN],
    ["leaseExpiresAt", "datetime(3)", "YES", null, "", NONE],
    ["createdAt", "datetime(3)", "NO", null, "", NONE],
  ],
};
const INDEXES: Readonly<Record<Table, ReadonlyArray<readonly [string, 0 | 1, readonly string[]]>>> = {
  [ALERTS]: [
    ["PRIMARY", 0, ["id"]],
    ["seekerJobAlerts_person_paused_idx", 1, ["canonicalPersonId", "paused"]],
    ["seekerJobAlerts_user_idx", 1, ["userId"]],
  ],
  [RECEIPTS]: [
    ["PRIMARY", 0, ["id"]],
    ["seekerAlertDigestReceipts_person_day_uq", 0, ["canonicalPersonId", "utcDay"]],
  ],
};
// name, column, parent, ON DELETE, ON UPDATE. Receipts have no foreign key.
const FOREIGN_KEYS: Readonly<Record<Table, ReadonlyArray<readonly [string, string, (typeof PARENTS)[number], string, string]>>> = {
  [ALERTS]: [
    ["seekerJobAlerts_person_fk", "canonicalPersonId", "canonicalPeople", "RESTRICT", "RESTRICT"],
    ["seekerJobAlerts_user_fk", "userId", "users", "CASCADE", "RESTRICT"],
  ],
  [RECEIPTS]: [],
};
// No CHECK on either table: the packet adds no constraint beyond §3.
const CONSTRAINTS: Readonly<Record<Table, ReadonlyArray<readonly [string, string]>>> = {
  [ALERTS]: [["PRIMARY", "PRIMARY KEY"], ["seekerJobAlerts_person_fk", "FOREIGN KEY"], ["seekerJobAlerts_user_fk", "FOREIGN KEY"]],
  [RECEIPTS]: [["PRIMARY", "PRIMARY KEY"], ["seekerAlertDigestReceipts_person_day_uq", "UNIQUE"]],
};

interface NameRow extends RowDataPacket { name: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; charset: string | null; collation: string | null }
interface IndexRow extends RowDataPacket { name: string; nonUnique: number; columns: string; kind: string; visible: string }
interface ForeignKeyRow extends RowDataPacket { name: string; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface ConstraintRow extends RowDataPacket { name: string; kind: string; enforced: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface SnapshotRow extends RowDataPacket { bytes: string }
interface CountRow extends RowDataPacket { n: number }
interface AlertRow extends RowDataPacket { id: number; userId: number; query: string; location: string | null; workMode: string | null; companySlug: string | null; paused: number; lastMatchedJobId: number; lastDigestAt: string | null }
interface StatusRow extends RowDataPacket { status: string }
interface Alert {
  canonicalPersonId: number; userId: number; query: string; location: string | null; workMode: string | null; companySlug: string | null;
  paused: number; lastMatchedJobId: number; lastDigestAt: string | null; createdAt: string; updatedAt: string;
}
interface Receipt { canonicalPersonId: number; utcDay: string; itemCount: number; status: string; leaseOwner: string | null; leaseExpiresAt: string | null; createdAt: string }

const byName = <T extends { name: string }>(rows: readonly T[]) => [...rows].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const refused = { errno: 3141 };
const PARENT_DDL: readonly string[] = PARENTS.map(parent => `CREATE TABLE \`${parent}\` (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO \`${parent}\` VALUES (1,71),(2,72)`);

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_seeker_job_alerts\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_seeker_job_alerts.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing seeker job alerts migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>, parentDdl: readonly string[] = PARENT_DDL) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Seeker job alerts migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
  const database = `sw_alerts_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    for (const ddl of parentDdl) await db.query(ddl);
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function snapshot(db: Connection) {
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

async function assertMetadata(db: Connection) {
  const [tables] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation,CREATE_OPTIONS AS options FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
  expect(byName(tables).map(table => table.name)).toEqual([...PARENTS, ...TABLES].sort());
  for (const table of TABLES) {
    expect(tables.find(row => row.name === table)).toEqual({ name: table, engine: "InnoDB", collation: "utf8mb4_bin", options: "" });
    const [columns] = await db.execute<ColumnRow[]>("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [table]);
    expect(columns, table).toEqual(COLUMNS[table].map(([name, type, nullable, defaultValue, extra, [charset, collation]]) => ({ name, type, nullable, defaultValue, extra, charset, collation })));
    const [indexes] = await db.execute<IndexRow[]>("SELECT INDEX_NAME AS name,MAX(NON_UNIQUE) AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns,MAX(INDEX_TYPE) AS kind,MIN(IS_VISIBLE) AS visible FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? GROUP BY INDEX_NAME", [table]);
    expect(byName(indexes), table).toEqual(byName(INDEXES[table].map(([name, nonUnique, keyColumns]) => ({ name, nonUnique, columns: keyColumns.join(","), kind: "BTREE", visible: "YES" }))));
    const [keys] = await db.execute<ForeignKeyRow[]>("SELECT k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS columnName,k.REFERENCED_TABLE_NAME AS targetTable,k.REFERENCED_COLUMN_NAME AS targetColumn,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=?", [table]);
    expect(byName(keys), table).toEqual(byName(FOREIGN_KEYS[table].map(([name, columnName, targetTable, deleteRule, updateRule]) => ({ name, columnName, targetTable, targetColumn: "id", deleteRule, updateRule }))));
    const [constraints] = await db.execute<ConstraintRow[]>("SELECT CONSTRAINT_NAME AS name,CONSTRAINT_TYPE AS kind,ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table]);
    expect(byName(constraints), table).toEqual(byName(CONSTRAINTS[table].map(([name, kind]) => ({ name, kind, enforced: "YES" }))));
  }
  const [triggers] = await db.query<NameRow[]>("SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()");
  expect(triggers).toEqual([]);
}

function alert(db: Connection, changes: Partial<Alert> = {}) {
  const row: Alert = { canonicalPersonId: 1, userId: 1, query: "Senior Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: null, paused: 0, lastMatchedJobId: 0, lastDigestAt: null, createdAt: AT, updatedAt: AT, ...changes };
  return db.execute(`INSERT INTO ${ALERTS} (canonicalPersonId,userId,\`query\`,location,workMode,companySlug,paused,lastMatchedJobId,lastDigestAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [row.canonicalPersonId, row.userId, row.query, row.location, row.workMode, row.companySlug, row.paused, row.lastMatchedJobId, row.lastDigestAt, row.createdAt, row.updatedAt]);
}

function receipt(db: Connection, changes: Partial<Receipt> = {}) {
  const row: Receipt = { canonicalPersonId: 1, utcDay: DAY, itemCount: 3, status: "leased", leaseOwner: LEASE, leaseExpiresAt: AT, createdAt: AT, ...changes };
  return db.execute(`INSERT INTO ${RECEIPTS} (canonicalPersonId,utcDay,itemCount,status,leaseOwner,leaseExpiresAt,createdAt) VALUES (?,?,?,?,?,?,?)`,
    [row.canonicalPersonId, row.utcDay, row.itemCount, row.status, row.leaseOwner, row.leaseExpiresAt, row.createdAt]);
}

async function count(db: Connection, table: Table, where = "1=1", values: Array<string | number> = []) {
  const [rows] = await db.execute<CountRow[]>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, values);
  return rows[0]?.n;
}

async function populate(db: Connection) {
  await alert(db, { query: "Søren · Staff Engineer 🚀", location: null, workMode: null, companySlug: "acme", paused: 1, lastMatchedJobId: 41, lastDigestAt: "2026-12-09 23:59:59.999" });
  await alert(db, { canonicalPersonId: 2, userId: 2, workMode: "remote" });
  await receipt(db, { status: "sent", itemCount: 10 });
  await receipt(db, { canonicalPersonId: 2, utcDay: "2026-12-11", status: "failed", leaseOwner: null, leaseExpiresAt: null });
}

test("discovery finds exactly one nonempty seeker job alerts migration", () => {
  expect(migration().trim()).not.toBe("");
});

test("creates exactly both locked tables on a fresh schema, touches no parent, and replays unchanged", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    const parents = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const before = await snapshot(db);
    for (const table of TABLES) expect(before.tables[table]?.rows, table).toEqual([]);
    for (const parent of PARENTS) expect(before.tables[parent]).toEqual(parents.tables[parent]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
    await assertMetadata(db);
  });
});

test("replays twice over stored alerts and receipts without changing a byte, in another session time zone", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await populate(db);
    const before = await snapshot(db);
    expect(before.tables[ALERTS]?.rows).toHaveLength(2);
    expect(before.tables[RECEIPTS]?.rows).toHaveLength(2);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("paused defaults to false and the cursor to zero; no database default supplies a person, account, query, day, count or time", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await db.execute(`INSERT INTO ${ALERTS} (canonicalPersonId,userId,\`query\`,createdAt,updatedAt) VALUES (1,1,'Designer',?,?)`, [AT, AT]);
    const [alerts] = await db.query<AlertRow[]>(`SELECT id,userId,\`query\`,location,workMode,companySlug,paused,lastMatchedJobId,lastDigestAt FROM ${ALERTS}`);
    expect(alerts).toEqual([{ id: 1, userId: 1, query: "Designer", location: null, workMode: null, companySlug: null, paused: 0, lastMatchedJobId: 0, lastDigestAt: null }]);
    const alertColumns = ["canonicalPersonId", "userId", "`query`", "createdAt", "updatedAt"];
    const alertValues: Record<string, string | number> = { canonicalPersonId: 1, userId: 1, "`query`": "Designer", createdAt: AT, updatedAt: AT };
    for (const omitted of alertColumns) {
      const columns = alertColumns.filter(column => column !== omitted);
      await expect(db.execute(`INSERT INTO ${ALERTS} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => alertValues[column] ?? null)), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    const receiptColumns = ["canonicalPersonId", "utcDay", "itemCount", "status", "createdAt"];
    const receiptValues: Record<string, string | number> = { canonicalPersonId: 2, utcDay: DAY, itemCount: 1, status: "sent", createdAt: AT };
    for (const omitted of receiptColumns.filter(column => column !== "status")) {
      const columns = receiptColumns.filter(column => column !== omitted);
      await expect(db.execute(`INSERT INTO ${RECEIPTS} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => receiptValues[column] ?? null)), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    // MySQL gives a NOT NULL ENUM its first member when the column is omitted, so the
    // packet's status would silently read 'leased'. ALERTS-backend must always bind
    // status explicitly; this pin makes the behaviour visible.
    await db.execute(`INSERT INTO ${RECEIPTS} (canonicalPersonId,utcDay,itemCount,createdAt) VALUES (3,?,1,?)`, [DAY, AT]);
    const [statuses] = await db.query<StatusRow[]>(`SELECT status FROM ${RECEIPTS}`);
    expect(statuses).toEqual([{ status: "leased" }]);
  });
});

test("text is byte-exact utf8mb4: case-sensitive matches and enum members, four-byte characters, and exact lengths", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await alert(db, { query: "Senior Backend Engineer" });
    await alert(db, { query: "senior backend engineer" });
    expect(await count(db, ALERTS, "`query` = ?", ["Senior Backend Engineer"])).toBe(1);
    await alert(db, { query: "x".repeat(120), location: "São Paulo 🚀".padEnd(120, "·"), companySlug: "c".repeat(64) });
    const [stored] = await db.query<AlertRow[]>(`SELECT location FROM ${ALERTS} WHERE CHAR_LENGTH(\`query\`) = 120`);
    expect(stored.map(row => row.location)).toEqual(["São Paulo 🚀".padEnd(120, "·")]);
    await expect(alert(db, { query: "x".repeat(121) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(alert(db, { location: "x".repeat(121) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(alert(db, { companySlug: "c".repeat(65) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(alert(db, { workMode: "Remote" })).rejects.toMatchObject({ errno: 1265 });
    await expect(alert(db, { workMode: "anywhere" })).rejects.toMatchObject({ errno: 1265 });
    await expect(receipt(db, { status: "SENT" })).rejects.toMatchObject({ errno: 1265 });
    await expect(receipt(db, { utcDay: "2026-12-10Z" })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(receipt(db, { leaseOwner: `${LEASE}0` })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    expect(await count(db, ALERTS)).toBe(3);
    expect(await count(db, RECEIPTS)).toBe(0);
  });
});

test("one receipt per canonical person per UTC day, whatever its status or lease", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await receipt(db);
    await expect(receipt(db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(receipt(db, { status: "sent", leaseOwner: null, leaseExpiresAt: null, itemCount: 0 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await receipt(db, { utcDay: "2026-12-11" });
    await receipt(db, { canonicalPersonId: 2 });
    expect(await count(db, RECEIPTS)).toBe(3);
  });
});

test("alert keys refuse unknown parents, a person cannot be deleted or renumbered under an alert, and an account's deletion removes only its alerts", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await expect(alert(db, { canonicalPersonId: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(alert(db, { userId: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await alert(db, { canonicalPersonId: 2, userId: 2 });
    await alert(db, { canonicalPersonId: 2, userId: 2, query: "Product Manager" });
    await alert(db);
    await expect(db.query("DELETE FROM canonicalPeople WHERE id=2")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("UPDATE canonicalPeople SET id=20 WHERE id=2")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("UPDATE users SET id=20 WHERE id=2")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    expect(await count(db, ALERTS, "userId = 2")).toBe(2);
    await db.query("DELETE FROM users WHERE id=2");
    expect(await count(db, ALERTS, "userId = 2")).toBe(0);
    expect(await count(db, ALERTS, "userId = 1")).toBe(1);
    await db.query("DELETE FROM canonicalPeople WHERE id=2");
  });
});

test("receipts carry no foreign key: any signed person id is stored and survives that person's deletion", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await receipt(db, { canonicalPersonId: 999 });
    await receipt(db, { canonicalPersonId: -1 });
    await receipt(db, { canonicalPersonId: 2 });
    await db.query("DELETE FROM canonicalPeople WHERE id=2");
    expect(await count(db, RECEIPTS)).toBe(3);
  });
});

for (const kept of TABLES) {
  const missing = kept === ALERTS ? RECEIPTS : ALERTS;
  test(`an exact ${kept} left without ${missing} keeps its rows and only the missing table is created`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await populate(db);
      await db.query(`DROP TABLE ${missing}`);
      const before = await snapshot(db);
      await db.query(sql);
      await assertMetadata(db);
      const after = await snapshot(db);
      expect(after.tables[kept]).toEqual(before.tables[kept]);
      for (const parent of PARENTS) expect(after.tables[parent]).toEqual(before.tables[parent]);
      expect(after.tables[missing]?.rows).toEqual([]);
      await db.query(sql);
      expect(await snapshot(db)).toEqual(after);
    });
  });
}

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ["an extra alerts column", `ALTER TABLE ${ALERTS} ADD COLUMN note VARCHAR(10) NULL`],
  ["a missing receipts column", `ALTER TABLE ${RECEIPTS} DROP COLUMN leaseOwner`],
  ["a longer query", `ALTER TABLE ${ALERTS} MODIFY \`query\` VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`],
  ["a case-insensitive query collation", `ALTER TABLE ${ALERTS} MODIFY \`query\` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL`],
  ["a different receipts table collation", `ALTER TABLE ${RECEIPTS} DEFAULT COLLATE utf8mb4_unicode_ci`],
  ["a widened work mode", `ALTER TABLE ${ALERTS} MODIFY workMode ENUM('remote','hybrid','onsite','any') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL`],
  ["a receipt status that is nullable", `ALTER TABLE ${RECEIPTS} MODIFY status ENUM('leased','sent','failed') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL`],
  ["paused defaulting to true", `ALTER TABLE ${ALERTS} ALTER paused SET DEFAULT 1`],
  ["a database clock default", `ALTER TABLE ${ALERTS} MODIFY createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`],
  ["an ON UPDATE clock", `ALTER TABLE ${ALERTS} MODIFY updatedAt DATETIME(3) NOT NULL ON UPDATE CURRENT_TIMESTAMP(3)`],
  ["a second-precision lease expiry", `ALTER TABLE ${RECEIPTS} MODIFY leaseExpiresAt DATETIME NULL`],
  ["an unsigned receipt person", `ALTER TABLE ${RECEIPTS} MODIFY canonicalPersonId INT UNSIGNED NOT NULL`],
  ["a cascading person key", `ALTER TABLE ${ALERTS} DROP FOREIGN KEY seekerJobAlerts_person_fk; ALTER TABLE ${ALERTS} ADD CONSTRAINT seekerJobAlerts_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT`],
  ["an account key without ON UPDATE RESTRICT", `ALTER TABLE ${ALERTS} DROP FOREIGN KEY seekerJobAlerts_user_fk; ALTER TABLE ${ALERTS} ADD CONSTRAINT seekerJobAlerts_user_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE`],
  ["a renamed account key", `ALTER TABLE ${ALERTS} DROP FOREIGN KEY seekerJobAlerts_user_fk; ALTER TABLE ${ALERTS} ADD CONSTRAINT seekerJobAlerts_account_fk FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT`],
  ["a receipts foreign key", `ALTER TABLE ${RECEIPTS} ADD CONSTRAINT seekerAlertDigestReceipts_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople (id)`],
  ["a non-unique daily receipt key", `ALTER TABLE ${RECEIPTS} DROP INDEX seekerAlertDigestReceipts_person_day_uq, ADD KEY seekerAlertDigestReceipts_person_day_uq (canonicalPersonId, utcDay)`],
  ["a reordered daily receipt key", `ALTER TABLE ${RECEIPTS} DROP INDEX seekerAlertDigestReceipts_person_day_uq, ADD UNIQUE KEY seekerAlertDigestReceipts_person_day_uq (utcDay, canonicalPersonId)`],
  ["a person index without paused", `ALTER TABLE ${ALERTS} DROP INDEX seekerJobAlerts_person_paused_idx, ADD KEY seekerJobAlerts_person_paused_idx (canonicalPersonId)`],
  ["an extra alerts index", `ALTER TABLE ${ALERTS} ADD KEY seekerJobAlerts_created_idx (createdAt)`],
  ["an invisible receipt key", `ALTER TABLE ${RECEIPTS} ALTER INDEX seekerAlertDigestReceipts_person_day_uq INVISIBLE`],
  ["an extra check", `ALTER TABLE ${RECEIPTS} ADD CONSTRAINT seekerAlertDigestReceipts_items_ck CHECK (itemCount >= 0)`],
  ["a MyISAM receipts table", `ALTER TABLE ${RECEIPTS} ENGINE=MyISAM`],
  ["a table option", `ALTER TABLE ${ALERTS} STATS_PERSISTENT=0`],
  ["a trigger", `CREATE TRIGGER seekerAlertDigestReceipts_extra_tr BEFORE INSERT ON ${RECEIPTS} FOR EACH ROW SET NEW.itemCount = NEW.itemCount`],
];

for (const [drift, statement] of DRIFTS) {
  test(`refuses an existing install with ${drift} and leaves it unchanged`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await populate(db);
      await db.query(statement);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("refuses a drifted receipts table before creating the missing alerts table", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await populate(db);
    await db.query(`DROP TABLE ${ALERTS}`);
    await db.query(`ALTER TABLE ${RECEIPTS} MODIFY itemCount BIGINT NOT NULL`);
    const before = await snapshot(db);
    await expect(db.query(sql)).rejects.toMatchObject(refused);
    expect(await snapshot(db)).toEqual(before);
    expect(Object.keys(before.tables)).not.toContain(ALERTS);
  });
});

test("refuses a partial alerts table left by an interrupted install and never completes it or adds receipts", async () => {
  await isolatedDatabase(async db => {
    await db.query(`CREATE TABLE ${ALERTS} (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, canonicalPersonId INT NOT NULL, userId INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    const before = await snapshot(db);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(db.query(migration())).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("refuses to run with foreign key or unique checks switched off and creates nothing", async () => {
  for (const setting of ["foreign_key_checks", "unique_checks"]) {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await db.query(`SET SESSION ${setting}=0`);
      await expect(db.query(migration()), setting).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  }
});

const parentRows = (table: string) => `INSERT INTO \`${table}\` (id, preserved) VALUES (1,71),(2,72)`;
const PARENT_DRIFTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["a missing users table", [PARENT_DDL[0] ?? ""]],
  ["an unsigned canonicalPeople key", [`CREATE TABLE canonicalPeople (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; ${parentRows("canonicalPeople")}`, PARENT_DDL[1] ?? ""]],
  ["a BIGINT users key", [PARENT_DDL[0] ?? "", `CREATE TABLE users (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; ${parentRows("users")}`]],
  ["a users id that is only a unique key", [PARENT_DDL[0] ?? "", `CREATE TABLE users (rowId INT NOT NULL AUTO_INCREMENT PRIMARY KEY, id INT NOT NULL, preserved INT NOT NULL, UNIQUE KEY users_id_uq (id)) ENGINE=InnoDB; ${parentRows("users")}`]],
  ["a MyISAM users table", [PARENT_DDL[0] ?? "", `CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=MyISAM; ${parentRows("users")}`]],
];

for (const [drift, parentDdl] of PARENT_DRIFTS) {
  test(`refuses ${drift} and creates neither table`, async () => {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }, parentDdl);
  });
}
