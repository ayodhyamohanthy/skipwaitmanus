import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// ALERTS-channels-migration (D-571): 0172_alert_channels.sql on real MySQL 8.
// Two additive tables only; exact physical contract from docs/plans/ALERTS-channels.md §3.6.
// Applies twice on fresh and populated schemas, refuses parent/drift mismatches before DDL,
// keeps rows on rollback, uses caller timestamps (no NOW()), utf8mb4_bin and no CHECK.
const DESTINATIONS = "alertChannelDestinations";
const DELIVERIES = "alertChannelDeliveries";
const TABLES = [DESTINATIONS, DELIVERIES] as const;
type Table = (typeof TABLES)[number];
const PARENTS = ["canonicalPeople", "users"] as const;
const AT = "2026-12-18 10:00:00.000";
const LATER = "2026-12-18 10:05:00.000";
const BIN = ["utf8mb4", "utf8mb4_bin"] as const;
const ASCII = ["ascii", "ascii_bin"] as const;
const NONE = [null, null] as const;

type Column = readonly [string, string, "YES" | "NO", string | null, string, readonly [string | null, string | null]];
const COLUMNS: Readonly<Record<Table, readonly Column[]>> = {
  [DESTINATIONS]: [
    ["id", "int", "NO", null, "auto_increment", NONE],
    ["canonicalPersonId", "int", "NO", null, "", NONE],
    ["userId", "int", "NO", null, "", NONE],
    ["channel", "enum('slack','teams','whatsapp')", "NO", null, "", BIN],
    ["destinationCiphertext", "text", "NO", null, "", BIN],
    ["destinationLookup", "char(64)", "NO", null, "", ASCII],
    ["destinationHint", "varchar(120)", "NO", null, "", BIN],
    ["isActive", "tinyint(1)", "NO", "1", "", NONE],
    ["verifiedAt", "datetime(3)", "YES", null, "", NONE],
    ["verificationCodeHash", "char(64)", "YES", null, "", ASCII],
    ["verificationExpiresAt", "datetime(3)", "YES", null, "", NONE],
    ["verificationAttempts", "int", "NO", "0", "", NONE],
    ["verificationSentAt", "datetime(3)", "YES", null, "", NONE],
    ["createdAt", "datetime(3)", "NO", null, "", NONE],
    ["updatedAt", "datetime(3)", "NO", null, "", NONE],
  ],
  [DELIVERIES]: [
    ["id", "int", "NO", null, "auto_increment", NONE],
    ["canonicalPersonId", "int", "NO", null, "", NONE],
    ["destinationId", "int", "NO", null, "", NONE],
    ["channel", "enum('slack','teams','whatsapp')", "NO", null, "", BIN],
    ["utcDay", "char(10)", "NO", null, "", ASCII],
    ["status", "enum('leased','sent','failed','unknown')", "NO", null, "", BIN],
    ["leaseOwner", "char(36)", "YES", null, "", ASCII],
    ["leaseExpiresAt", "datetime(3)", "YES", null, "", NONE],
    ["attemptCount", "int", "NO", "0", "", NONE],
    ["sentAt", "datetime(3)", "YES", null, "", NONE],
    ["createdAt", "datetime(3)", "NO", null, "", NONE],
    ["updatedAt", "datetime(3)", "NO", null, "", NONE],
  ],
};
const INDEXES: Readonly<Record<Table, ReadonlyArray<readonly [string, 0 | 1, readonly string[]]>>> = {
  [DESTINATIONS]: [
    ["PRIMARY", 0, ["id"]],
    ["alertChannelDestinations_person_uq", 0, ["canonicalPersonId"]],
    ["alertChannelDestinations_channel_lookup_uq", 0, ["channel", "destinationLookup"]],
    ["alertChannelDestinations_user_idx", 1, ["userId"]],
  ],
  [DELIVERIES]: [
    ["PRIMARY", 0, ["id"]],
    ["alertChannelDeliveries_person_day_uq", 0, ["canonicalPersonId", "utcDay"]],
    ["alertChannelDeliveries_destination_idx", 1, ["destinationId"]],
    ["alertChannelDeliveries_channel_sent_idx", 1, ["channel", "sentAt"]],
  ],
};
// name, column, parent, parent column, ON DELETE, ON UPDATE
const FOREIGN_KEYS: Readonly<Record<Table, ReadonlyArray<readonly [string, string, string, string, string, string]>>> = {
  [DESTINATIONS]: [
    ["alertChannelDestinations_person_fk", "canonicalPersonId", "canonicalPeople", "id", "RESTRICT", "RESTRICT"],
    ["alertChannelDestinations_user_fk", "userId", "users", "id", "CASCADE", "RESTRICT"],
  ],
  [DELIVERIES]: [
    ["alertChannelDeliveries_destination_fk", "destinationId", "alertChannelDestinations", "id", "CASCADE", "RESTRICT"],
  ],
};
const CONSTRAINTS: Readonly<Record<Table, ReadonlyArray<readonly [string, string]>>> = {
  [DESTINATIONS]: [
    ["PRIMARY", "PRIMARY KEY"],
    ["alertChannelDestinations_person_uq", "UNIQUE"],
    ["alertChannelDestinations_channel_lookup_uq", "UNIQUE"],
    ["alertChannelDestinations_person_fk", "FOREIGN KEY"],
    ["alertChannelDestinations_user_fk", "FOREIGN KEY"],
  ],
  [DELIVERIES]: [
    ["PRIMARY", "PRIMARY KEY"],
    ["alertChannelDeliveries_person_day_uq", "UNIQUE"],
    ["alertChannelDeliveries_destination_fk", "FOREIGN KEY"],
  ],
};

interface NameRow extends RowDataPacket { name: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; charset: string | null; collation: string | null }
interface IndexRow extends RowDataPacket { name: string; nonUnique: number; columns: string; kind: string; visible: string }
interface ForeignKeyRow extends RowDataPacket { name: string; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface ConstraintRow extends RowDataPacket { name: string; kind: string; enforced: string }
interface SnapshotRow extends RowDataPacket { bytes: string }

const byName = <T extends { name: string }>(rows: readonly T[]) => [...rows].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const refused = { errno: 3141 };
const duplicate = { code: "ER_DUP_ENTRY" };
const missingParent = { code: "ER_NO_REFERENCED_ROW_2" };
const referenced = { code: "ER_ROW_IS_REFERENCED_2" };
const PARENT_DDL: readonly string[] = [
  `CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  `CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  `INSERT INTO canonicalPeople (id, preserved) VALUES (1, 11),(2, 22),(3, 33)`,
  `INSERT INTO users (id, preserved) VALUES (101, 71),(102, 72),(103, 73)`,
];

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_alert_channels\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_alert_channels.sql").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing alert-channels migration");
  const sql = readFileSync(new URL(filename, directory), "utf8");
  const stripped = sql.replace(/^\s*--.*$/gm, "");
  return { filename, filenameNumber: Number(filename.slice(0, 4)), sql, stripped, sha256: createHash("sha256").update(sql).digest("hex") };
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>, parentDdl: readonly string[] = PARENT_DDL) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Alert-channels migration proof requires local MySQL");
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
  const result: Record<string, { definition: unknown[]; rows: unknown[] }> = {};
  for (const { name } of names) {
    const [columns] = await db.execute<NameRow[]>("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [name]);
    const [definition] = await db.query<RowDataPacket[]>(`SHOW CREATE TABLE \`${name}\``);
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
    expect(byName(keys), table).toEqual(byName(FOREIGN_KEYS[table].map(([name, columnName, targetTable, targetColumn, deleteRule, updateRule]) => ({ name, columnName, targetTable, targetColumn, deleteRule, updateRule }))));
    const [constraints] = await db.execute<ConstraintRow[]>("SELECT CONSTRAINT_NAME AS name,CONSTRAINT_TYPE AS kind,ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?", [table]);
    expect(byName(constraints), table).toEqual(byName(CONSTRAINTS[table].map(([name, kind]) => ({ name, kind, enforced: "YES" }))));
  }
}

const lookup = (n: number) => createHash("sha256").update(`destination-${n}`).digest("hex");
const codeHash = (n: number) => createHash("sha256").update(`verify-${n}`).digest("hex");

type Destination = {
  id: number; canonicalPersonId: number; userId: number; channel: string; destinationCiphertext: string;
  destinationLookup: string; destinationHint: string; isActive: number; verifiedAt: string | null;
  verificationCodeHash: string | null; verificationExpiresAt: string | null; verificationAttempts: number;
  verificationSentAt: string | null; createdAt: string; updatedAt: string;
};
type DestinationOverrides = Partial<Omit<Destination, "id">> & { id?: number };

function destination(db: Connection, overrides: DestinationOverrides = {}) {
  const row: Omit<Destination, "id"> & { id?: number } = {
    id: 1, canonicalPersonId: 1, userId: 101, channel: "slack", destinationCiphertext: "iv:encrypted-destination",
    destinationLookup: lookup(1), destinationHint: "hooks.slack.com", isActive: 1, verifiedAt: AT,
    verificationCodeHash: codeHash(1), verificationExpiresAt: LATER, verificationAttempts: 0, verificationSentAt: AT,
    createdAt: AT, updatedAt: AT, ...overrides,
  };
  const columns = ["canonicalPersonId", "userId", "channel", "destinationCiphertext", "destinationLookup", "destinationHint", "isActive", "verifiedAt", "verificationCodeHash", "verificationExpiresAt", "verificationAttempts", "verificationSentAt", "createdAt", "updatedAt"];
  const values = columns.map(column => row[column as keyof typeof row] ?? null);
  if (row.id !== undefined) {
    columns.unshift("id"); values.unshift(row.id);
  }
  return db.execute(`INSERT INTO ${DESTINATIONS} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, values);
}

type Delivery = {
  id: number; canonicalPersonId: number; destinationId: number; channel: string; utcDay: string; status: string;
  leaseOwner: string | null; leaseExpiresAt: string | null; attemptCount: number; sentAt: string | null; createdAt: string; updatedAt: string;
};
type DeliveryOverrides = Partial<Omit<Delivery, "id">> & { id?: number };

function delivery(db: Connection, overrides: DeliveryOverrides = {}) {
  const row: Omit<Delivery, "id"> & { id?: number } = {
    id: 1, canonicalPersonId: 1, destinationId: 1, channel: "slack", utcDay: "2026-12-18", status: "sent",
    leaseOwner: null, leaseExpiresAt: null, attemptCount: 1, sentAt: AT, createdAt: AT, updatedAt: AT, ...overrides,
  };
  const columns = ["canonicalPersonId", "destinationId", "channel", "utcDay", "status", "leaseOwner", "leaseExpiresAt", "attemptCount", "sentAt", "createdAt", "updatedAt"];
  const values = columns.map(column => row[column as keyof typeof row] ?? null);
  if (row.id !== undefined) { columns.unshift("id"); values.unshift(row.id); }
  return db.execute(`INSERT INTO ${DELIVERIES} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, values);
}

test("discovers one nonempty additive migration numbered 0172 or later", () => {
  const { filename, filenameNumber, sql, stripped } = migration();
  expect(filename).toMatch(/^\d{4}_alert_channels\.sql$/);
  expect(filenameNumber).toBeGreaterThanOrEqual(172);
  expect(sql.trim()).not.toBe("");
  expect(stripped).not.toMatch(/\b(?:DROP|TRUNCATE|RENAME)\s+(?:TABLE|DATABASE|COLUMN|INDEX)\b|\bDELETE\s+FROM\b|\bNOW\s*\(/i);
  expect(stripped).not.toMatch(/DEFAULT\s+CURRENT_TIMESTAMP|ON\s+UPDATE\s+CURRENT_TIMESTAMP/i);
});

test("creates exactly both tables on a fresh schema, applies twice and leaves parents untouched", async () => {
  const sql = migration().sql;
  await isolatedDatabase(async db => {
    const beforeParents = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const after = await snapshot(db);
    for (const table of TABLES) expect(after.tables[table]?.rows, table).toEqual([]);
    for (const parent of PARENTS) expect(after.tables[parent]).toEqual(beforeParents.tables[parent]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(after);
    await assertMetadata(db);
  });
});

test("replays twice over stored destinations and deliveries without changing a byte", async () => {
  const sql = migration().sql;
  await isolatedDatabase(async db => {
    await db.query(sql);
    await destination(db);
    await destination(db, { id: 2, canonicalPersonId: 2, userId: 102, channel: "teams", destinationLookup: lookup(2), destinationHint: "outlook.office.com", destinationCiphertext: "iv2:encrypted-two", verifiedAt: null, verificationCodeHash: null, verificationExpiresAt: null, verificationSentAt: null });
    await destination(db, { id: 3, canonicalPersonId: 3, userId: 103, channel: "whatsapp", destinationLookup: lookup(3), destinationHint: "23", destinationCiphertext: "iv3:encrypted-three" });
    await delivery(db);
    await delivery(db, { id: 2, canonicalPersonId: 2, destinationId: 2, channel: "teams", utcDay: "2026-12-17", status: "failed", attemptCount: 2, sentAt: null });
    await delivery(db, { id: 3, canonicalPersonId: 3, destinationId: 3, channel: "whatsapp", status: "leased", leaseOwner: "0b6f7a3c-2d1e-4f5a-8b9c-0123456789ab", leaseExpiresAt: LATER, attemptCount: 1, sentAt: null });
    const before = await snapshot(db);
    expect(before.tables[DESTINATIONS]?.rows).toHaveLength(3);
    expect(before.tables[DELIVERIES]?.rows).toHaveLength(3);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("enforces one destination per person, channel lookup uniqueness, enums, timestamps and parent/cascade rules", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await destination(db);
    await expect(destination(db, { id: 2, userId: 102 })).rejects.toMatchObject(duplicate);
    await expect(destination(db, { id: 3, canonicalPersonId: 2, userId: 102 })).rejects.toMatchObject(duplicate);
    await expect(destination(db, { id: 4, canonicalPersonId: 2, userId: 102, channel: "Slack" })).rejects.toMatchObject({ errno: 1265 });
    await expect(destination(db, { id: 5, canonicalPersonId: 2, userId: 102, channel: "email" })).rejects.toMatchObject({ errno: 1265 });
    await expect(destination(db, { id: 6, canonicalPersonId: 9, userId: 102, destinationLookup: lookup(6) })).rejects.toMatchObject(missingParent);
    await expect(destination(db, { id: 7, canonicalPersonId: 2, userId: 999, destinationLookup: lookup(7) })).rejects.toMatchObject(missingParent);
    await expect(db.execute(`DELETE FROM canonicalPeople WHERE id=1`)).rejects.toMatchObject(referenced);

    await delivery(db);
    await expect(delivery(db, { id: 2 })).rejects.toMatchObject(duplicate);
    await expect(delivery(db, { id: 3, utcDay: "2026-12-17", status: "Sent" })).rejects.toMatchObject({ errno: 1265 });
    await expect(delivery(db, { id: 4, utcDay: "2026-12-17", status: "pending" })).rejects.toMatchObject({ errno: 1265 });
    await expect(delivery(db, { id: 5, utcDay: "2026-12-17", destinationId: 999 })).rejects.toMatchObject(missingParent);
    await expect(db.execute(`DELETE FROM ${DESTINATIONS} WHERE id=1`)).resolves.toBeDefined();
    const [left] = await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${DELIVERIES}`);
    expect(left[0]?.n).toBe(0);
  });
});

test("has no database default for required timestamps and keeps caller-supplied millisecond values", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await destination(db, { id: 9, canonicalPersonId: 2, userId: 102, channel: "whatsapp", destinationLookup: lookup(9), destinationHint: "99", destinationCiphertext: "iv9:payload", isActive: 0, verifiedAt: null, verificationCodeHash: null, verificationExpiresAt: null, verificationAttempts: 4, verificationSentAt: null });
    const [rows] = await db.query<RowDataPacket[]>(`SELECT isActive,verificationAttempts,createdAt FROM ${DESTINATIONS} WHERE id=9`);
    expect(rows[0]).toEqual({ isActive: 0, verificationAttempts: 4, createdAt: AT });
    await expect(db.execute(`INSERT INTO ${DESTINATIONS} (canonicalPersonId,userId,channel,destinationCiphertext,destinationLookup,destinationHint) VALUES (?,?,?,?,?,?)`, [3, 103, "slack", "iv:secret", lookup(10), "hooks.slack.com"])).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    await expect(db.execute(`INSERT INTO ${DELIVERIES} (canonicalPersonId,destinationId,channel,utcDay,status) VALUES (?,?,?,?,?)`, [1, 1, "slack", "2026-12-19", "sent"])).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
  });
});

test("refuses missing or wrong parent keys before DDL and refuses drift on an existing table", async () => {
  await isolatedDatabase(async db => {
    await expect(db.query(migration().sql)).resolves.toBeDefined();
    await db.query(`ALTER TABLE ${DESTINATIONS} ADD COLUMN unexpected INT NULL`);
    await expect(db.query(migration().sql)).rejects.toMatchObject(refused);
  }, [
    `CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
    `CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  ]);
  await isolatedDatabase(async db => {
    await expect(db.query(migration().sql)).rejects.toMatchObject(refused);
  }, [
    `CREATE TABLE canonicalPeople (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
    `CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  ]);
  await isolatedDatabase(async db => {
    await expect(db.query(migration().sql)).rejects.toMatchObject(refused);
  }, [
    `CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  ]);
});
