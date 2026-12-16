import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migrationUrl = new URL("../drizzle/deploy/0132_reach_telemetry.sql", import.meta.url);
const reachTables = ["reachCompanyDays", "reachResolutionReceipts", "reachDailySearchers", "reachCollectionDays"] as const;
type ReachTable = typeof reachTables[number];

interface TableRow extends RowDataPacket { TABLE_NAME: string; ENGINE: string | null; TABLE_COLLATION: string | null }
interface ColumnRow extends RowDataPacket {
  TABLE_NAME: string; COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null;
  CHARACTER_SET_NAME: string | null; COLLATION_NAME: string | null; ORDINAL_POSITION: number;
}
interface IndexRow extends RowDataPacket { TABLE_NAME: string; INDEX_NAME: string; COLUMN_NAME: string; NON_UNIQUE: number; SEQ_IN_INDEX: number }
interface ForeignKeyRow extends RowDataPacket { TABLE_NAME: string; CONSTRAINT_NAME: string }
interface CountRow extends RowDataPacket { n: number }
interface CompanyRow extends RowDataPacket { id: number; companyKey: string; name: string; preserved: number }
interface UserRow extends RowDataPacket { id: number; email: string; role: string; preserved: number }
interface CompanyDayRow extends RowDataPacket {
  dayUtc: string; companyKey: string; resolvedSearches: number | string; reachableSearches: number | string;
  presentUnavailableSearches: number | string; noReferrerSearches: number | string; unknownSearches: number | string;
}
interface ReceiptRow extends RowDataPacket { actionId: string; dayUtc: string; companyKey: string; evidence: string; expiresAt: string }
interface SearcherRow extends RowDataPacket { dayUtc: string; companyKey: string; searcherHash: string; hashKeyEpoch: string }
interface CollectionDayRow extends RowDataPacket { dayUtc: string; hashKeyEpoch: string | null; distinctState: string; startedAt: string }
interface ProtectedRows { companies: CompanyRow[]; users: UserRow[] }
interface ReachSnapshot {
  companyDays: CompanyDayRow[];
  receipts: ReceiptRow[];
  searchers: SearcherRow[];
  collectionDays: CollectionDayRow[];
}
interface Fixture {
  db: Connection;
  originalTables: string[];
  protectedBefore: ProtectedRows;
  apply: () => Promise<void>;
}
interface ExpectedColumn { name: string; type: string; nullable: "YES" | "NO"; charset?: string; collation?: string }

const expectedColumns: Readonly<Record<ReachTable, readonly ExpectedColumn[]>> = {
  reachCompanyDays: [
    { name: "dayUtc", type: "date", nullable: "NO" },
    { name: "companyKey", type: "varchar(266)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
    { name: "resolvedSearches", type: "bigint unsigned", nullable: "NO" },
    { name: "reachableSearches", type: "bigint unsigned", nullable: "NO" },
    { name: "presentUnavailableSearches", type: "bigint unsigned", nullable: "NO" },
    { name: "noReferrerSearches", type: "bigint unsigned", nullable: "NO" },
    { name: "unknownSearches", type: "bigint unsigned", nullable: "NO" },
  ],
  reachResolutionReceipts: [
    { name: "actionId", type: "char(36)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
    { name: "dayUtc", type: "date", nullable: "NO" },
    { name: "companyKey", type: "varchar(266)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
    { name: "evidence", type: "enum('reachable','present_unavailable','none','unknown')", nullable: "NO" },
    { name: "expiresAt", type: "datetime(3)", nullable: "NO" },
  ],
  reachDailySearchers: [
    { name: "dayUtc", type: "date", nullable: "NO" },
    { name: "companyKey", type: "varchar(266)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
    { name: "searcherHash", type: "char(64)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
    { name: "hashKeyEpoch", type: "char(64)", nullable: "NO", charset: "ascii", collation: "ascii_bin" },
  ],
  reachCollectionDays: [
    { name: "dayUtc", type: "date", nullable: "NO" },
    { name: "hashKeyEpoch", type: "char(64)", nullable: "YES", charset: "ascii", collation: "ascii_bin" },
    { name: "distinctState", type: "enum('ok','unavailable')", nullable: "NO" },
    { name: "startedAt", type: "datetime(3)", nullable: "NO" },
  ],
};

const expectedIndexes: Readonly<Record<ReachTable, { primary: readonly string[]; secondary: readonly string[] | null }>> = {
  reachCompanyDays: { primary: ["dayUtc", "companyKey"], secondary: ["companyKey", "dayUtc"] },
  reachResolutionReceipts: { primary: ["actionId"], secondary: ["expiresAt", "actionId"] },
  reachDailySearchers: { primary: ["dayUtc", "companyKey", "searcherHash"], secondary: ["dayUtc", "searcherHash"] },
  reachCollectionDays: { primary: ["dayUtc"], secondary: null },
};

function migrationSql(): string { return readFileSync(migrationUrl, "utf8"); }

async function tableNames(db: Connection): Promise<string[]> {
  const [rows] = await db.query<TableRow[]>("SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME");
  return rows.map(row => row.TABLE_NAME);
}

async function protectedRows(db: Connection): Promise<ProtectedRows> {
  const [companies] = await db.query<CompanyRow[]>("SELECT id,companyKey,name,preserved FROM companies ORDER BY id");
  const [users] = await db.query<UserRow[]>("SELECT id,email,role,preserved FROM users ORDER BY id");
  return { companies, users };
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  // Read the shipped migration before opening MySQL so missing SQL is a red-first failure, not a skip.
  const sql = migrationSql();
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Reach migration proof refuses a non-local database");
  if (!/^[a-zA-Z0-9_]+$/.test(url.pathname.slice(1))) throw new Error("A local E2E schema is required");
  const options = {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    multipleStatements: true,
    dateStrings: true,
  };
  const database = `sw_reach_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY, companyKey VARCHAR(266) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE, name VARCHAR(120) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, email VARCHAR(160) NOT NULL UNIQUE, role VARCHAR(24) NOT NULL, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.execute("INSERT INTO companies VALUES (1,?,'Synthetic preserved company',73)", [`directory:fixture-${database.slice(-8)}`]);
    await db.execute("INSERT INTO users VALUES (1,?,'admin',91)", [`fixture-${database.slice(-8)}@example.test`]);
    const connection = db;
    const fixture: Fixture = {
      db,
      originalTables: await tableNames(db),
      protectedBefore: await protectedRows(db),
      apply: async () => { await connection.query(sql); },
    };
    await run(fixture);
    expect(await protectedRows(db), "unrelated company and account rows remain byte-for-byte stable").toEqual(fixture.protectedBefore);
    expect(await tableNames(db)).toEqual([...fixture.originalTables, ...reachTables].sort());
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function expectDefinitions(db: Connection): Promise<void> {
  const [tables] = await db.query<TableRow[]>("SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('reachCompanyDays','reachResolutionReceipts','reachDailySearchers','reachCollectionDays') ORDER BY TABLE_NAME");
  expect(tables.map(row => row.TABLE_NAME)).toEqual([...reachTables].sort());
  for (const table of tables) {
    expect(table.ENGINE, `${table.TABLE_NAME} engine`).toBe("InnoDB");
    expect(table.TABLE_COLLATION, `${table.TABLE_NAME} table collation`).toMatch(/^utf8mb4_/);
  }

  const [columns] = await db.query<ColumnRow[]>("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,CHARACTER_SET_NAME,COLLATION_NAME,ORDINAL_POSITION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('reachCompanyDays','reachResolutionReceipts','reachDailySearchers','reachCollectionDays') ORDER BY TABLE_NAME,ORDINAL_POSITION");
  for (const table of reachTables) {
    const actual = columns.filter(column => column.TABLE_NAME === table);
    expect(actual.map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE]), `${table} exact column contract`).toEqual(
      expectedColumns[table].map(column => [column.name, column.type, column.nullable]),
    );
    for (const expected of expectedColumns[table]) {
      if (expected.charset === undefined || expected.collation === undefined) continue;
      const actualKey = actual.find(column => column.COLUMN_NAME === expected.name);
      expect([actualKey?.CHARACTER_SET_NAME, actualKey?.COLLATION_NAME], `${table}.${expected.name} key collation`).toEqual([expected.charset, expected.collation]);
    }
  }
  const countNames = new Set(["resolvedSearches", "reachableSearches", "presentUnavailableSearches", "noReferrerSearches", "unknownSearches"]);
  expect(columns.filter(column => column.TABLE_NAME === "reachCompanyDays" && countNames.has(column.COLUMN_NAME)).map(column => [column.COLUMN_NAME, column.COLUMN_DEFAULT])).toEqual([
    ["resolvedSearches", "0"], ["reachableSearches", "0"], ["presentUnavailableSearches", "0"], ["noReferrerSearches", "0"], ["unknownSearches", "0"],
  ]);

  const [indexes] = await db.query<IndexRow[]>("SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,NON_UNIQUE,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('reachCompanyDays','reachResolutionReceipts','reachDailySearchers','reachCollectionDays') ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX");
  for (const table of reachTables) {
    const grouped = new Map<string, IndexRow[]>();
    for (const index of indexes.filter(row => row.TABLE_NAME === table)) {
      const group = grouped.get(index.INDEX_NAME) ?? [];
      group.push(index);
      grouped.set(index.INDEX_NAME, group);
    }
    const primary = grouped.get("PRIMARY") ?? [];
    expect(primary.map(row => [row.NON_UNIQUE, row.COLUMN_NAME, row.SEQ_IN_INDEX]), `${table} primary key`).toEqual(
      expectedIndexes[table].primary.map((name, index) => [0, name, index + 1]),
    );
    const secondary = [...grouped.entries()].filter(([name]) => name !== "PRIMARY").map(([, rows]) => ({
      unique: rows[0]?.NON_UNIQUE === 0,
      columns: rows.map(row => row.COLUMN_NAME),
    }));
    expect(secondary, `${table} secondary indexes`).toEqual(expectedIndexes[table].secondary === null
      ? []
      : [{ unique: false, columns: expectedIndexes[table].secondary }]);
  }

  const [foreignKeys] = await db.query<ForeignKeyRow[]>("SELECT TABLE_NAME,CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('reachCompanyDays','reachResolutionReceipts','reachDailySearchers','reachCollectionDays') AND REFERENCED_TABLE_NAME IS NOT NULL");
  expect(foreignKeys, "reach tables carry no account, actor, or other foreign keys").toEqual([]);
}

async function rowCount(db: Connection, table: ReachTable): Promise<number> {
  const [rows] = await db.query<CountRow[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return rows[0]?.n ?? -1;
}

async function seedReachRows(db: Connection): Promise<void> {
  await db.query("INSERT INTO reachCompanyDays (dayUtc,companyKey,resolvedSearches,reachableSearches,presentUnavailableSearches,noReferrerSearches,unknownSearches) VALUES ('2026-12-01','directory:Case',3,1,1,1,0),('2026-12-01','directory:case',1,0,0,1,0)");
  await db.query("INSERT INTO reachResolutionReceipts (actionId,dayUtc,companyKey,evidence,expiresAt) VALUES ('00000000-0000-4000-8000-000000000001','2026-12-01','directory:Case','reachable','2026-12-01 00:10:00.000'),('00000000-0000-4000-8000-000000000002','2026-12-01','directory:Case','present_unavailable','2026-12-01 00:10:00.000'),('00000000-0000-4000-8000-000000000003','2026-12-01','directory:case','none','2026-12-01 00:10:00.000'),('00000000-0000-4000-8000-000000000004','2026-12-01','directory:case','unknown','2026-12-01 00:10:00.000')");
  await db.query(`INSERT INTO reachDailySearchers (dayUtc,companyKey,searcherHash,hashKeyEpoch) VALUES ('2026-12-01','directory:Case','${"a".repeat(64)}','${"b".repeat(64)}'),('2026-12-01','directory:case','${"c".repeat(64)}','${"b".repeat(64)}')`);
  await db.query(`INSERT INTO reachCollectionDays (dayUtc,hashKeyEpoch,distinctState,startedAt) VALUES ('2026-12-01','${"b".repeat(64)}','ok','2026-12-01 00:00:00.000'),('2026-11-30',NULL,'unavailable','2026-12-01 00:00:00.000')`);
}

async function reachSnapshot(db: Connection): Promise<ReachSnapshot> {
  const [companyDays] = await db.query<CompanyDayRow[]>("SELECT * FROM reachCompanyDays ORDER BY dayUtc,companyKey");
  const [receipts] = await db.query<ReceiptRow[]>("SELECT * FROM reachResolutionReceipts ORDER BY actionId");
  const [searchers] = await db.query<SearcherRow[]>("SELECT * FROM reachDailySearchers ORDER BY dayUtc,companyKey,searcherHash");
  const [collectionDays] = await db.query<CollectionDayRow[]>("SELECT * FROM reachCollectionDays ORDER BY dayUtc");
  return { companyDays, receipts, searchers, collectionDays };
}

test("the reserved reach migration file exists before any database connection", () => {
  expect(migrationSql().trim().length).toBeGreaterThan(0);
});

test("the actual migration has the exact additive schema, rejects invalid writes, and preserves replayed rows", async () => {
  await withDatabase(async fixture => {
    expect(await tableNames(fixture.db)).toEqual(["companies", "users"]);
    await fixture.apply();
    await expectDefinitions(fixture.db);
    for (const table of reachTables) expect(await rowCount(fixture.db, table), `${table} starts empty`).toBe(0);

    await expect(fixture.db.execute("INSERT INTO reachCompanyDays (dayUtc,companyKey,resolvedSearches,reachableSearches,presentUnavailableSearches,noReferrerSearches,unknownSearches) VALUES ('2026-12-01','directory:mismatch',2,1,0,0,0)"))
      .rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
     await expect(fixture.db.execute("INSERT INTO reachCompanyDays (dayUtc,companyKey,resolvedSearches,unknownSearches) VALUES ('2026-12-01','directory:unsafe',9007199254740992,9007199254740992)"))
       .rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
     await expect(fixture.db.execute("INSERT INTO reachCompanyDays (dayUtc,companyKey,resolvedSearches,reachableSearches,presentUnavailableSearches,noReferrerSearches,unknownSearches) VALUES ('2026-12-02','directory:negative',-1,0,0,0,0)"))
       .rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
     await expect(fixture.db.execute("INSERT INTO reachResolutionReceipts (actionId,dayUtc,companyKey,evidence,expiresAt) VALUES ('00000000-0000-4000-8000-000000000099','2026-12-01','directory:invalid','invented','2026-12-01 00:10:00.000')"))
       .rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    await expect(fixture.db.execute("INSERT INTO reachCollectionDays (dayUtc,hashKeyEpoch,distinctState,startedAt) VALUES ('2026-12-01',NULL,'invented','2026-12-01 00:00:00.000')"))
      .rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    for (const table of reachTables) expect(await rowCount(fixture.db, table), `${table} remains empty after rejected writes`).toBe(0);

    await seedReachRows(fixture.db);
    await expect(fixture.db.execute("INSERT INTO reachCompanyDays (dayUtc,companyKey,resolvedSearches,reachableSearches,presentUnavailableSearches,noReferrerSearches,unknownSearches) VALUES ('2026-12-01','directory:Case',3,1,1,1,0)"))
      .rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
     const [companyKeys] = await fixture.db.query<CompanyDayRow[]>("SELECT * FROM reachCompanyDays WHERE dayUtc='2026-12-01' ORDER BY BINARY companyKey");
     expect(companyKeys.map(row => row.companyKey)).toEqual(["directory:Case", "directory:case"]);
     await expect(fixture.db.execute("INSERT INTO reachResolutionReceipts (actionId,dayUtc,companyKey,evidence,expiresAt) VALUES ('00000000-0000-4000-8000-000000000001','2026-12-02','directory:other','none','2026-12-02 00:10:00.000')"))
       .rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
     await expect(fixture.db.execute(`INSERT INTO reachDailySearchers (dayUtc,companyKey,searcherHash,hashKeyEpoch) VALUES ('2026-12-01','directory:Case','${"a".repeat(64)}','${"c".repeat(64)}')`))
       .rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
     await expect(fixture.db.execute("INSERT INTO reachCollectionDays (dayUtc,hashKeyEpoch,distinctState,startedAt) VALUES ('2026-12-01',NULL,'unavailable','2026-12-02 00:00:00.000')"))
       .rejects.toMatchObject({ code: "ER_DUP_ENTRY" });

     const seeded = await reachSnapshot(fixture.db);
    await fixture.apply();
    expect(await reachSnapshot(fixture.db), "first replay preserves aggregate, receipt, distinctness, and collection rows").toEqual(seeded);
    await fixture.apply();
    expect(await reachSnapshot(fixture.db), "second replay also preserves every seeded row").toEqual(seeded);
    await expectDefinitions(fixture.db);
  });
});

test("a partial apply replay recreates only a missing target table and preserves surviving data", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await seedReachRows(fixture.db);
    const before = await reachSnapshot(fixture.db);
    await fixture.db.query("DROP TABLE reachDailySearchers");
    await fixture.apply();
    await expectDefinitions(fixture.db);
    const after = await reachSnapshot(fixture.db);
    expect(after.companyDays).toEqual(before.companyDays);
    expect(after.receipts).toEqual(before.receipts);
    expect(after.collectionDays).toEqual(before.collectionDays);
    expect(after.searchers).toEqual([]);
    await fixture.apply();
    expect(await reachSnapshot(fixture.db)).toEqual(after);
  });
});
