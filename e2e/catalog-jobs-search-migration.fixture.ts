import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect } from "playwright/test";

// JOBS-search-scale-migration (D-501, packet docs/plans/JOBS-global-search.md
// section 4.3): real-MySQL fixtures for 0155. The fixture creates the pre-0155
// catalogJobs shape itself, so the SQL proves its own preflight on an empty or
// populated installation, without borrowing the CI schema or production rows.
export const CATALOG = "catalogJobs";
export const TABLES = ["companies", "companyJobSources", CATALOG] as const;
export const NEW_COLUMNS = ["employmentType", "salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod", "dedupeKey"] as const;
export const NEW_INDEXES = ["catalog_jobs_title_fulltext", "catalog_jobs_dedupe_idx"] as const;

export interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; EXTRA: string; CHARACTER_SET_NAME: string | null; COLLATION_NAME: string | null }
export interface IndexRow extends RowDataPacket { INDEX_NAME: string; NON_UNIQUE: number; COLUMN_NAME: string; SEQ_IN_INDEX: number; COLLATION: string | null; SUB_PART: number | null; INDEX_TYPE: string; IS_VISIBLE: string; EXPRESSION: string | null }
export interface NameRow extends RowDataPacket { name: string }
export interface Fixture {
  db: Connection;
  apply: () => Promise<void>;
  before: { rows: RowDataPacket[]; tables: string[]; columns: ColumnRow[]; indexes: IndexRow[] };
}

export const ROW_ONE = {
  id: 1, companyId: 1, sourceId: 1, externalId: "gh-101", title: "Senior Backend Engineer", rawLocation: "Bengaluru",
  locations: '["Bengaluru, Karnataka, India"]', workMode: "hybrid", department: "Engineering", jobFunction: "engineering",
  level: 3, applyUrl: "https://acme.example.test/jobs/101", snippet: "Build the approvals platform.",
  publishedAt: "2026-01-05 10:00:00", createdAt: "2026-01-06 09:00:00", updatedAt: "2026-01-07 09:00:00",
  firstSeenAt: "2026-01-06 09:00:00", lastSeenAt: "2026-01-08 09:00:00", closedAt: null,
};
export const ROW_TWO = {
  id: 2, companyId: 2, sourceId: 1, externalId: "gh-102", title: "Platform Engineer", rawLocation: null,
  locations: '["Remote"]', workMode: "remote", department: null, jobFunction: null,
  level: 4, applyUrl: "https://beta.example.test/jobs/102", snippet: "Own the deploy pipeline.",
  publishedAt: null, createdAt: "2026-01-07 11:00:00", updatedAt: "2026-01-08 11:00:00",
  firstSeenAt: "2026-01-07 11:00:00", lastSeenAt: "2026-01-09 11:00:00", closedAt: null,
};

export function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_catalog_jobs_search\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_catalog_jobs_search.sql before any MySQL connection").toEqual(["0155_catalog_jobs_search.sql"]);
  return readFileSync(new URL(files[0]!, directory), "utf8");
}

const local = () => {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Catalog jobs search migration proof refuses a non-local database");
  }
  return { host: "127.0.0.1", port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
};

async function createBase(db: Connection) {
  await db.query(`CREATE TABLE \`companies\` (\`id\` int NOT NULL AUTO_INCREMENT, \`preserved\` varbinary(16) NOT NULL, PRIMARY KEY (\`id\`)) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE \`companyJobSources\` (\`id\` int NOT NULL AUTO_INCREMENT, \`companyId\` int NOT NULL, \`preserved\` varbinary(16) NOT NULL, PRIMARY KEY (\`id\`), CONSTRAINT \`company_job_sources_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE) ENGINE=InnoDB`);
  await db.query(`CREATE TABLE \`catalogJobs\` (
    \`id\` int AUTO_INCREMENT NOT NULL,
    \`companyId\` int NOT NULL,
    \`sourceId\` int NOT NULL,
    \`externalId\` varchar(190) NOT NULL,
    \`title\` varchar(300) NOT NULL,
    \`rawLocation\` varchar(300) NULL,
    \`locations\` text NOT NULL,
    \`workMode\` enum('onsite','hybrid','remote','unknown') NOT NULL DEFAULT 'unknown',
    \`department\` varchar(200) NULL,
    \`jobFunction\` varchar(60) NULL,
    \`level\` int NOT NULL,
    \`applyUrl\` varchar(2048) NOT NULL,
    \`snippet\` varchar(400) NOT NULL DEFAULT '',
    \`publishedAt\` timestamp NULL,
    \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    \`firstSeenAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`lastSeenAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`closedAt\` timestamp NULL,
    CONSTRAINT \`catalogJobs_id\` PRIMARY KEY(\`id\`),
    CONSTRAINT \`catalog_jobs_company_fk\` FOREIGN KEY (\`companyId\`) REFERENCES \`companies\` (\`id\`) ON DELETE CASCADE,
    CONSTRAINT \`catalog_jobs_source_fk\` FOREIGN KEY (\`sourceId\`) REFERENCES \`companyJobSources\` (\`id\`) ON DELETE CASCADE,
    UNIQUE INDEX \`catalog_jobs_source_external_unique\`(\`sourceId\`,\`externalId\`),
    INDEX \`catalog_jobs_company_closed_idx\`(\`companyId\`,\`closedAt\`),
    INDEX \`catalog_jobs_company_level_idx\`(\`companyId\`,\`level\`)
  ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
}

export async function seedLegacyRows(db: Connection) {
  await db.query(`INSERT INTO \`companies\` (\`id\`,\`preserved\`) VALUES (1,0x01),(2,0x02)`);
  await db.query(`INSERT INTO \`companyJobSources\` (\`id\`,\`companyId\`,\`preserved\`) VALUES (1,1,0x11),(2,2,0x22)`);
  for (const row of [ROW_ONE, ROW_TWO]) {
    await db.query(
      `INSERT INTO \`catalogJobs\` (\`id\`,\`companyId\`,\`sourceId\`,\`externalId\`,\`title\`,\`rawLocation\`,\`locations\`,\`workMode\`,\`department\`,\`jobFunction\`,\`level\`,\`applyUrl\`,\`snippet\`,\`publishedAt\`,\`createdAt\`,\`updatedAt\`,\`firstSeenAt\`,\`lastSeenAt\`,\`closedAt\`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [row.id, row.companyId, row.sourceId, row.externalId, row.title, row.rawLocation, row.locations, row.workMode, row.department, row.jobFunction, row.level, row.applyUrl, row.snippet, row.publishedAt, row.createdAt, row.updatedAt, row.firstSeenAt, row.lastSeenAt, row.closedAt],
    );
  }
}

export async function rowsOf(db: Connection) {
  const [result] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${CATALOG}\` ORDER BY \`id\``);
  return result.map(row => Object.fromEntries(Object.entries(row)));
}

export async function tableNames(db: Connection) {
  const [result] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  return result.map(row => row.name);
}

export async function columnMetadata(db: Connection, table: string) {
  const [result] = await db.query<ColumnRow[]>(
    "SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION",
    [table],
  );
  return result.map(row => ({ ...row }));
}

export async function indexMetadata(db: Connection, table: string) {
  const [result] = await db.query<IndexRow[]>(
    "SELECT INDEX_NAME,NON_UNIQUE,COLUMN_NAME,SEQ_IN_INDEX,COLLATION,SUB_PART,INDEX_TYPE,IS_VISIBLE,EXPRESSION FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY INDEX_NAME,SEQ_IN_INDEX",
    [table],
  );
  return result.map(row => ({ ...row }));
}

export async function addedColumns(db: Connection) {
  return (await columnMetadata(db, CATALOG)).filter(row => (NEW_COLUMNS as readonly string[]).includes(row.COLUMN_NAME));
}

export async function addedIndexes(db: Connection) {
  return (await indexMetadata(db, CATALOG)).filter(row => (NEW_INDEXES as readonly string[]).includes(row.INDEX_NAME));
}

export async function withDatabase(run: (fixture: Fixture) => Promise<void>, { seed = true, prepare = true } = {}) {
  const sql = migration();
  const options = local();
  const database = `sw_cjs_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    if (prepare) {
      await createBase(db);
      if (seed) await seedLegacyRows(db);
    }
    const before = prepare
      ? {
        rows: await rowsOf(db),
        tables: await tableNames(db),
        columns: await columnMetadata(db, CATALOG),
        indexes: await indexMetadata(db, CATALOG),
      }
      : { rows: [], tables: [], columns: [], indexes: [] };
    const connection = db;
    await run({ db, before, apply: async () => { await connection.query(sql); } });
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}
