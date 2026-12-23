import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// AGENT-PAY-migration (D-443, D-475): the additive storage for bounded
// user-scoped agent payment and spend grants, proven on real MySQL 8. Every
// expectation below is written out by hand from docs/plans/TOP-ten-ten-gaps.md
// Feature 3 and shared/agentPaymentGrants.ts, never read from the SQL.
//
// 0158 adds:
//   seekerAgentGrants.paymentScopes / allowPaidBalanceSpend / maxReferralsPerGrant /
//     paidReferralsSpent / allowedBands / allowedPlanIds  (all default off)
//   assistantApprovals.kind gains 'checkout_prepare' at the end of its ENUM
//   agentCheckoutProposals and agentReferralSpends      (both start empty)
const GRANTS = "seekerAgentGrants";
const APPROVALS = "assistantApprovals";
const PROPOSALS = "agentCheckoutProposals";
const SPENDS = "agentReferralSpends";
const PARENTS = ["users", GRANTS, APPROVALS] as const;
const NEW_TABLES = [PROPOSALS, SPENDS] as const;
const NEW_GRANT_COLUMNS = ["paymentScopes", "allowPaidBalanceSpend", "maxReferralsPerGrant", "paidReferralsSpent", "allowedBands", "allowedPlanIds"] as const;

const KEY = "00000000-0000-4000-8000-000000000001";
const OTHER_KEY = "00000000-0000-4000-8000-000000000002";
const BODY_HASH = "a".repeat(64);
const AT = "2026-12-16 01:02:03";

interface ColumnRow extends RowDataPacket {
  COLUMN_NAME: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  EXTRA: string;
  CHARACTER_SET_NAME: string | null;
  COLLATION_NAME: string | null;
}
interface IndexRow extends RowDataPacket { INDEX_NAME: string; NON_UNIQUE: number; COLUMN_NAME: string; SEQ_IN_INDEX: number }
interface ConstraintRow extends RowDataPacket { CONSTRAINT_NAME: string; CONSTRAINT_TYPE: string; ENFORCED: string }
interface NameRow extends RowDataPacket { name: string }
interface GrantRow extends RowDataPacket {
  id: number; userId: number; name: string; keyPrefix: string; keyHash: string;
  canLookup: number; canDraft: number; canSend: number; autoSend: number;
  maxCreditsPerAsk: number; maxCreditsPerDay: number; maxCreditsPerWeek: number; maxAsksPerDay: number;
  paymentScopes: unknown; allowPaidBalanceSpend: number; maxReferralsPerGrant: number;
  paidReferralsSpent: number; allowedBands: unknown; allowedPlanIds: unknown;
}
interface ApprovalRow extends RowDataPacket { id: number; userId: number; grantId: number | null; kind: string }
interface ProposalRow extends RowDataPacket {
  id: number; userId: number; grantId: number; idempotencyKey: string; bodyHash: string; approvalId: number;
  site: string; kind: string; planId: string | null; billingRoute: string; currency: string;
  expectedTotal: number; checkoutIntentId: string; hostedPageId: string | null; checkoutUrl: string | null;
  status: string; failureReason: string | null;
}
interface SpendRow extends RowDataPacket {
  id: number; userId: number; grantId: number; draftId: number; idempotencyKey: string; bodyHash: string;
  acceptedCost: unknown; band: string; units: number; status: string; approvalId: number | null; requestId: number | null;
}
interface Proved extends RowDataPacket { value: number }

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_agent_payment_grants\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_agent_payment_grants.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing the agent payment grants migration");
  return { filename, filenameNumber: Number(filename.slice(0, 4)), sql: readFileSync(new URL(filename, directory), "utf8") };
}

// The exact pre-0158 shape of the two modified tables: 0103 + 0125 + 0126 for
// seekerAgentGrants, and 0072 + 0073 + 0125 for assistantApprovals.
const PRE_GRANTS_DDL = `CREATE TABLE \`${GRANTS}\` (
  \`id\` int AUTO_INCREMENT NOT NULL,
  \`userId\` int NOT NULL,
  \`name\` varchar(120) NOT NULL,
  \`keyPrefix\` varchar(16) NOT NULL,
  \`keyHash\` varchar(64) NOT NULL,
  \`canLookup\` boolean NOT NULL DEFAULT true,
  \`canDraft\` boolean NOT NULL DEFAULT true,
  \`canSend\` boolean NOT NULL DEFAULT false,
  \`autoSend\` boolean NOT NULL DEFAULT false,
  \`maxCreditsPerAsk\` int NOT NULL,
  \`maxCreditsPerDay\` int NOT NULL,
  \`maxCreditsPerWeek\` int NOT NULL,
  \`maxAsksPerDay\` int NOT NULL,
  \`expiresAt\` timestamp NOT NULL,
  \`revokedAt\` timestamp NULL,
  \`lastUsedAt\` timestamp NULL,
  \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT \`seekerAgentGrants_id\` PRIMARY KEY(\`id\`),
  CONSTRAINT \`seeker_agent_grants_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
  UNIQUE INDEX \`seeker_agent_grants_key_hash_unique\`(\`keyHash\`),
  INDEX \`seeker_agent_grants_user_idx\`(\`userId\`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`;

const PRE_APPROVALS_DDL = `CREATE TABLE \`${APPROVALS}\` (
  \`id\` int AUTO_INCREMENT,
  \`userId\` int NOT NULL,
  \`connectionId\` int NULL,
  \`kind\` ENUM('ask_send','credit_spend') NOT NULL,
  \`status\` ENUM('pending','approved','declined','expired') NOT NULL DEFAULT 'pending',
  \`provider\` varchar(80) NOT NULL,
  \`companyDomain\` varchar(255) NULL,
  \`role\` varchar(180) NULL,
  \`note\` text NULL,
  \`creditCount\` int NULL,
  \`slotCount\` int NULL,
  \`targetRoleUrl\` text NULL,
  \`attachmentIds\` text NULL,
  \`idempotencyKey\` varchar(64) NULL,
  \`executedRequestId\` int NULL,
  \`grantId\` int NULL,
  \`decidedBy\` varchar(16) NULL,
  \`expiresAt\` timestamp NOT NULL,
  \`decidedAt\` timestamp NULL,
  \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT \`assistantApprovals_id\` PRIMARY KEY(\`id\`),
  CONSTRAINT \`assistant_approvals_user_fk\` FOREIGN KEY (\`userId\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`assistant_approvals_grant_fk\` FOREIGN KEY (\`grantId\`) REFERENCES \`${GRANTS}\` (\`id\`) ON DELETE SET NULL,
  INDEX \`assistant_approvals_user_idx\`(\`userId\`),
  INDEX \`assistant_approvals_status_idx\`(\`status\`),
  INDEX \`assistant_approvals_expiry_idx\`(\`expiresAt\`),
  INDEX \`assistant_approvals_grant_idx\`(\`grantId\`,\`createdAt\`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`;

// name, type, nullable, default. Collation and extra are asserted separately.
const NEW_GRANT_DEFINITIONS: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null]> = [
  ["allowedBands", "json", "YES", null],
  ["allowedPlanIds", "json", "YES", null],
  ["allowPaidBalanceSpend", "tinyint(1)", "NO", "0"],
  ["maxReferralsPerGrant", "int", "NO", "0"],
  ["paidReferralsSpent", "int", "NO", "0"],
  ["paymentScopes", "json", "YES", null],
];

const PROPOSAL_COLUMNS: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null]> = [
  ["id", "int", "NO", null],
  ["userId", "int", "NO", null],
  ["grantId", "int", "NO", null],
  ["idempotencyKey", "char(36)", "NO", null],
  ["bodyHash", "char(64)", "NO", null],
  ["approvalId", "int", "NO", null],
  ["site", "enum('test','live')", "NO", null],
  ["kind", "enum('plan','referral')", "NO", null],
  ["planId", "enum('early_to_mid','mid_to_senior','senior_to_executive')", "YES", null],
  ["billingRoute", "enum('IN','INTL')", "NO", null],
  ["currency", "enum('INR','USD')", "NO", null],
  ["expectedTotal", "int unsigned", "NO", null],
  ["checkoutIntentId", "varchar(96)", "NO", null],
  ["hostedPageId", "varchar(128)", "YES", null],
  ["checkoutUrl", "varchar(2048)", "YES", null],
  ["status", "enum('creating','awaiting_human_checkout','failed')", "NO", "creating"],
  ["failureReason", "varchar(255)", "YES", null],
  ["createdAt", "timestamp", "NO", "CURRENT_TIMESTAMP"],
  ["updatedAt", "timestamp", "NO", "CURRENT_TIMESTAMP"],
];

const SPEND_COLUMNS: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null]> = [
  ["id", "int", "NO", null],
  ["userId", "int", "NO", null],
  ["grantId", "int", "NO", null],
  ["draftId", "int", "NO", null],
  ["idempotencyKey", "char(36)", "NO", null],
  ["bodyHash", "char(64)", "NO", null],
  ["acceptedCost", "json", "NO", null],
  ["band", "enum('early','mid','senior','executive')", "NO", null],
  ["units", "tinyint unsigned", "NO", null],
  ["status", "enum('admitted','executed','failed')", "NO", "admitted"],
  ["approvalId", "int", "YES", null],
  ["requestId", "int", "YES", null],
  ["failureReason", "varchar(255)", "YES", null],
  ["createdAt", "timestamp", "NO", "CURRENT_TIMESTAMP"],
  ["updatedAt", "timestamp", "NO", "CURRENT_TIMESTAMP"],
];

const sorted = (rows: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null]>) => [...rows].sort((left, right) => left[0].localeCompare(right[0]));

async function seedApprovals(db: Connection) {
  await db.query(
    `INSERT IGNORE INTO \`${APPROVALS}\` (id,userId,kind,status,provider,expiresAt,createdAt) VALUES
     (22,1,'checkout_prepare','pending','agent','2026-12-20 00:00:00','2026-12-16 00:00:00'),
     (23,1,'checkout_prepare','pending','agent','2026-12-20 00:00:00','2026-12-16 00:00:00'),
     (24,1,'checkout_prepare','pending','agent','2026-12-20 00:00:00','2026-12-16 00:00:00')`,
  );
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>, prepare?: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Agent payment grants migration proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_agentpay_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    await db.query(`CREATE TABLE users (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`);
    await db.query(PRE_GRANTS_DDL);
    await db.query(PRE_APPROVALS_DDL);
    await db.query(`INSERT INTO users (id, preserved) VALUES (1, 71), (2, 72)`);
    if (prepare) await prepare(db);
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function seed(db: Connection) {
  await db.query(
    `INSERT INTO \`${GRANTS}\` (id,userId,name,keyPrefix,keyHash,canLookup,canDraft,canSend,autoSend,maxCreditsPerAsk,maxCreditsPerDay,maxCreditsPerWeek,maxAsksPerDay,expiresAt,revokedAt,lastUsedAt,createdAt,updatedAt) VALUES
     (10,1,'Existing agent','swa_abc','${"1".repeat(64)}',TRUE,TRUE,FALSE,FALSE,10,20,50,3,'2026-12-31 00:00:00',NULL,NULL,'2026-12-01 00:00:00','2026-12-02 00:00:00'),
     (11,2,'Auto agent','swa_def','${"2".repeat(64)}',TRUE,FALSE,TRUE,TRUE,5,10,25,2,'2026-12-31 00:00:00','2026-12-10 00:00:00','2026-12-09 00:00:00','2026-12-03 00:00:00','2026-12-04 00:00:00')`,
  );
  await db.query(
    `INSERT INTO \`${APPROVALS}\` (id,userId,connectionId,kind,status,provider,companyDomain,role,note,creditCount,slotCount,targetRoleUrl,attachmentIds,idempotencyKey,executedRequestId,grantId,decidedBy,expiresAt,decidedAt,createdAt) VALUES
     (20,1,NULL,'ask_send','pending','agent','acme.example','Backend Engineer','Existing ask',1,NULL,'https://example.test/jobs/20',NULL,'existing-key-20',NULL,10,NULL,'2026-12-20 00:00:00',NULL,'2026-12-05 00:00:00'),
     (21,2,NULL,'credit_spend','declined','custom','beta.example',NULL,'Existing spend',3,NULL,NULL,NULL,NULL,NULL,11,'seeker','2026-12-20 00:00:00','2026-12-06 00:00:00','2026-12-06 00:00:00')`,
  );
}

async function columnsOf(db: Connection, table: string, names?: readonly string[]) {
  const filter = names ? ` AND COLUMN_NAME IN (${names.map(() => "?").join(",")})` : "";
  const [rows] = await db.execute<ColumnRow[]>(
    `SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?${filter} ORDER BY COLUMN_NAME`,
    [table, ...(names ?? [])],
  );
  return rows;
}

async function indexesOf(db: Connection, table: string) {
  const [rows] = await db.execute<IndexRow[]>(
    "SELECT INDEX_NAME,NON_UNIQUE,COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY INDEX_NAME,SEQ_IN_INDEX",
    [table],
  );
  const grouped = new Map<string, { name: string; unique: boolean; columns: string[] }>();
  for (const row of rows) {
    const entry = grouped.get(row.INDEX_NAME) ?? { name: row.INDEX_NAME, unique: Number(row.NON_UNIQUE) === 0, columns: [] };
    entry.columns.push(row.COLUMN_NAME);
    grouped.set(row.INDEX_NAME, entry);
  }
  return [...grouped.values()];
}

async function constraintsOf(db: Connection, table: string) {
  const [rows] = await db.execute<ConstraintRow[]>(
    "SELECT CONSTRAINT_NAME,CONSTRAINT_TYPE,ENFORCED FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY CONSTRAINT_NAME",
    [table],
  );
  return rows;
}

async function tableNames(db: Connection) {
  const [rows] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  return rows.map(row => row.name);
}

async function rowCount(db: Connection, table: string) {
  const [rows] = await db.query<NameRow[]>(`SELECT COUNT(*) AS name FROM \`${table}\``);
  return Number(rows[0]?.name ?? 0);
}

/** Every byte of every table: used to prove a replay changes nothing at all. TIMESTAMP columns are read in UTC so a session time zone cannot alter the digest. */
async function snapshot(db: Connection) {
  await db.query("SET SESSION time_zone='+00:00'");
  const result: Record<string, { definition: string; rows: string }> = {};
  for (const table of await tableNames(db)) {
    const [defs] = await db.query<RowDataPacket[]>(`SHOW CREATE TABLE \`${table}\``);
    const columns = (await columnsOf(db, table)).map(column => column.COLUMN_NAME);
    const [rows] = await db.query<RowDataPacket[]>(
      `SELECT HEX(CAST(JSON_ARRAY(${columns.map(name => `\`${name}\``).join(",")}) AS BINARY)) AS bytes FROM \`${table}\` ORDER BY bytes`,
    );
    result[table] = { definition: String(defs[0]?.["Create Table"] ?? ""), rows: rows.map(row => String(row.bytes)).join("|") };
  }
  return result;
}

async function grant(db: Connection, id = 10) {
  const [rows] = await db.query<GrantRow[]>(`SELECT * FROM \`${GRANTS}\` WHERE id=?`, [id]);
  return rows[0];
}

function insertGrant(db: Connection, input: { id: number; userId?: number; paymentScopes?: string | null; allowPaidBalanceSpend?: 0 | 1 | number; maxReferralsPerGrant?: number; paidReferralsSpent?: number; allowedBands?: string | null; allowedPlanIds?: string | null } = { id: 30 }) {
  return db.execute(
    `INSERT INTO \`${GRANTS}\` (id,userId,name,keyPrefix,keyHash,maxCreditsPerAsk,maxCreditsPerDay,maxCreditsPerWeek,maxAsksPerDay,expiresAt,paymentScopes,allowPaidBalanceSpend,maxReferralsPerGrant,paidReferralsSpent,allowedBands,allowedPlanIds)
     VALUES (?,?,?,?,?,10,20,50,3,'2026-12-31 00:00:00',?,?,?,?,?,?)`,
    [
      input.id, input.userId ?? 1, `Agent ${input.id}`, `swa_${input.id}`, String(input.id).padStart(64, "0"),
      input.paymentScopes === undefined ? null : input.paymentScopes,
      input.allowPaidBalanceSpend ?? 0,
      input.maxReferralsPerGrant ?? 0,
      input.paidReferralsSpent ?? 0,
      input.allowedBands === undefined ? null : input.allowedBands,
      input.allowedPlanIds === undefined ? null : input.allowedPlanIds,
    ],
  );
}

function insertProposal(db: Connection, input: { key?: string; approvalId?: number; grantId?: number; checkoutIntentId?: string; site?: string; kind?: string; planId?: string | null; total?: number; hostedPageId?: string | null; checkoutUrl?: string | null } = {}) {
  const intent = input.checkoutIntentId ?? `bp_${"c".repeat(48)}`;
  return db.execute(
    `INSERT INTO \`${PROPOSALS}\` (userId,grantId,idempotencyKey,bodyHash,approvalId,site,kind,planId,billingRoute,currency,expectedTotal,checkoutIntentId,hostedPageId,checkoutUrl)
     VALUES (1,?,?,?,?,?,?,?,'INTL','USD',?,?,?,?)`,
    [
      input.grantId ?? 10, input.key ?? KEY, BODY_HASH, input.approvalId ?? 22, input.site ?? "test",
      input.kind ?? "plan", input.planId === undefined ? "early_to_mid" : input.planId, input.total ?? 449, intent,
      input.hostedPageId === undefined ? "page-1" : input.hostedPageId,
      input.checkoutUrl === undefined ? "https://example-test.chargebee.com/pages/v3/page-1/checkout" : input.checkoutUrl,
    ],
  );
}

function insertSpend(db: Connection, input: { key?: string; grantId?: number; approvalId?: number | null; band?: string; units?: number; acceptedCost?: string } = {}) {
  return db.execute(
    `INSERT INTO \`${SPENDS}\` (userId,grantId,draftId,idempotencyKey,bodyHash,acceptedCost,band,units,approvalId)
     VALUES (1,?,?,?,?,?,?,?,?)`,
    [
      input.grantId ?? 10, 5, input.key ?? KEY, BODY_HASH,
      input.acceptedCost ?? JSON.stringify({ units: 1, band: "mid", source: [{ bucket: "purchased", units: 1, cycleKey: null }] }),
      input.band ?? "mid", input.units ?? 1, input.approvalId === undefined ? null : input.approvalId,
    ],
  );
}

test("discovery finds exactly one nonempty agent payment grants migration numbered after the newest applied file", () => {
  const { filename, filenameNumber, sql } = migration();
  expect(filename).toMatch(/^\d{4}_agent_payment_grants\.sql$/);
  expect(filenameNumber).toBeGreaterThanOrEqual(158);
  expect(sql.trim()).not.toBe("");
  expect(sql).not.toMatch(/\b(?:DROP|TRUNCATE|RENAME)\s+(?:TABLE|DATABASE|COLUMN|INDEX)\b|\bDELETE\s+FROM\b/i);
});

test("adds the six default-off grant columns, extends the approval kind at the end, creates both empty tables and replays unchanged", async () => {
  const { sql } = migration();
  await isolatedDatabase(async db => {
    await seed(db);
    const grantsBefore = await db.query<RowDataPacket[]>(`SELECT * FROM \`${GRANTS}\` ORDER BY id`);
    const approvalsBefore = await db.query<RowDataPacket[]>(`SELECT id,userId,connectionId,kind,status,provider,companyDomain,role,note,creditCount,slotCount,targetRoleUrl,attachmentIds,idempotencyKey,executedRequestId,grantId,decidedBy,expiresAt,decidedAt,createdAt FROM \`${APPROVALS}\` ORDER BY id`);
    const tablesBefore = await tableNames(db);

    await db.query(sql);

    expect(await tableNames(db), "only the two additive tables are created").toEqual([...tablesBefore, ...NEW_TABLES].sort());

    // The six grant columns: default off, JSON allowlists nullable, no backfill.
    const grantColumns = await columnsOf(db, GRANTS, NEW_GRANT_COLUMNS);
    expect(grantColumns.map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT])).toEqual(NEW_GRANT_DEFINITIONS.map(definition => [...definition]));
    for (const column of grantColumns) expect(column.EXTRA, column.COLUMN_NAME).toBe("");
    for (const column of grantColumns.filter(row => row.COLUMN_NAME.endsWith("Scopes") || row.COLUMN_NAME.startsWith("allowed"))) {
      expect([column.CHARACTER_SET_NAME, column.COLLATION_NAME], column.COLUMN_NAME).toEqual([null, null]);
    }

    // Every original grant row keeps every original field, and the new columns read as disabled.
    const grantsAfter = await db.query<RowDataPacket[]>(`SELECT * FROM \`${GRANTS}\` ORDER BY id`);
    expect(grantsAfter[0].map(row => Object.fromEntries(Object.entries(row).filter(([name]) => !(NEW_GRANT_COLUMNS as readonly string[]).includes(name))))).toEqual(grantsBefore[0].map(row => Object.fromEntries(Object.entries(row).filter(([name]) => !(NEW_GRANT_COLUMNS as readonly string[]).includes(name)))));
    expect((await grant(db, 10))).toMatchObject({ paymentScopes: null, allowPaidBalanceSpend: 0, maxReferralsPerGrant: 0, paidReferralsSpent: 0, allowedBands: null, allowedPlanIds: null });
    expect((await grant(db, 11))).toMatchObject({ paymentScopes: null, allowPaidBalanceSpend: 0, maxReferralsPerGrant: 0, paidReferralsSpent: 0, allowedBands: null, allowedPlanIds: null });

    // The approval kind keeps its existing values and their ordinals (ask_send=1, credit_spend=2) and adds checkout_prepare=3.
    const [kind] = await columnsOf(db, APPROVALS, ["kind"]);
    expect(kind).toMatchObject({ COLUMN_TYPE: "enum('ask_send','credit_spend','checkout_prepare')", IS_NULLABLE: "NO", COLUMN_DEFAULT: null });
    const approvalsAfter = await db.query<RowDataPacket[]>(`SELECT * FROM \`${APPROVALS}\` ORDER BY id`);
    expect(approvalsAfter[0]).toEqual(approvalsBefore[0]);
    const indexed = await db.query<Proved[]>(`SELECT kind+0 AS value FROM \`${APPROVALS}\` WHERE id=20 UNION ALL SELECT kind+0 FROM \`${APPROVALS}\` WHERE id=21`);
    expect(indexed[0].map(row => row.value)).toEqual([1, 2]);

    // Both new tables start empty and hold the locked columns, keys, foreign keys and checks.
    for (const table of NEW_TABLES) expect(await rowCount(db, table)).toBe(0);
    const proposalColumns = await columnsOf(db, PROPOSALS);
    expect(proposalColumns.map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT])).toEqual(sorted(PROPOSAL_COLUMNS).map(definition => [...definition]));
    const spendColumns = await columnsOf(db, SPENDS);
    expect(spendColumns.map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT])).toEqual(sorted(SPEND_COLUMNS).map(definition => [...definition]));
    for (const column of proposalColumns.filter(row => row.COLUMN_NAME === "idempotencyKey" || row.COLUMN_NAME === "bodyHash")) {
      expect([column.CHARACTER_SET_NAME, column.COLLATION_NAME], column.COLUMN_NAME).toEqual(["ascii", "ascii_bin"]);
    }
    for (const column of spendColumns.filter(row => row.COLUMN_NAME === "idempotencyKey" || row.COLUMN_NAME === "bodyHash")) {
      expect([column.CHARACTER_SET_NAME, column.COLLATION_NAME], column.COLUMN_NAME).toEqual(["ascii", "ascii_bin"]);
    }
    expect(proposalColumns.find(column => column.COLUMN_NAME === "id")?.EXTRA).toBe("auto_increment");
    expect(proposalColumns.find(column => column.COLUMN_NAME === "updatedAt")?.EXTRA).toContain("on update CURRENT_TIMESTAMP");
    expect(spendColumns.find(column => column.COLUMN_NAME === "updatedAt")?.EXTRA).toContain("on update CURRENT_TIMESTAMP");

    expect((await indexesOf(db, PROPOSALS)).map(index => [index.name, index.unique, index.columns.join(",")]).sort()).toEqual([
      ["PRIMARY", true, "id"],
      ["agent_checkout_proposals_approval_unique", true, "approvalId"],
      ["agent_checkout_proposals_grant_idx", false, "grantId"],
      ["agent_checkout_proposals_intent_unique", true, "site,checkoutIntentId"],
      ["agent_checkout_proposals_user_grant_key_unique", true, "userId,grantId,idempotencyKey"],
      ["agent_checkout_proposals_user_idx", false, "userId,createdAt"],
    ].sort());
    expect((await indexesOf(db, SPENDS)).map(index => [index.name, index.unique, index.columns.join(",")]).sort()).toEqual([
      ["PRIMARY", true, "id"],
      ["agent_referral_spends_approval_idx", false, "approvalId"],
      ["agent_referral_spends_grant_idx", false, "grantId,createdAt"],
      ["agent_referral_spends_user_grant_key_unique", true, "userId,grantId,idempotencyKey"],
      ["agent_referral_spends_user_idx", false, "userId,createdAt"],
    ].sort());
    const constraintsByName = (await constraintsOf(db, PROPOSALS)).filter(row => row.CONSTRAINT_TYPE !== "PRIMARY KEY").map(row => [row.CONSTRAINT_NAME, row.CONSTRAINT_TYPE, row.ENFORCED]).sort();
    expect(constraintsByName).toEqual([
      ["agent_checkout_proposals_approval_fk", "FOREIGN KEY", "YES"],
      ["agent_checkout_proposals_approval_unique", "UNIQUE", "YES"],
      ["agent_checkout_proposals_grant_fk", "FOREIGN KEY", "YES"],
      ["agent_checkout_proposals_intent_unique", "UNIQUE", "YES"],
      ["agent_checkout_proposals_page_ck", "CHECK", "YES"],
      ["agent_checkout_proposals_plan_ck", "CHECK", "YES"],
      ["agent_checkout_proposals_total_ck", "CHECK", "YES"],
      ["agent_checkout_proposals_user_fk", "FOREIGN KEY", "YES"],
      ["agent_checkout_proposals_user_grant_key_unique", "UNIQUE", "YES"],
    ].sort());
    const spendConstraints = (await constraintsOf(db, SPENDS)).filter(row => row.CONSTRAINT_TYPE !== "PRIMARY KEY").map(row => [row.CONSTRAINT_NAME, row.CONSTRAINT_TYPE, row.ENFORCED]).sort();
    expect(spendConstraints).toEqual([
      ["agent_referral_spends_approval_fk", "FOREIGN KEY", "YES"],
      ["agent_referral_spends_grant_fk", "FOREIGN KEY", "YES"],
      ["agent_referral_spends_json_ck", "CHECK", "YES"],
      ["agent_referral_spends_units_ck", "CHECK", "YES"],
      ["agent_referral_spends_user_fk", "FOREIGN KEY", "YES"],
      ["agent_referral_spends_user_grant_key_unique", "UNIQUE", "YES"],
    ].sort());
    expect((await constraintsOf(db, GRANTS)).filter(row => row.CONSTRAINT_NAME.startsWith("seeker_agent_grants_payment_")).map(row => [row.CONSTRAINT_NAME, row.CONSTRAINT_TYPE, row.ENFORCED])).toEqual([
      ["seeker_agent_grants_payment_flags_ck", "CHECK", "YES"],
      ["seeker_agent_grants_payment_json_ck", "CHECK", "YES"],
      ["seeker_agent_grants_payment_limits_ck", "CHECK", "YES"],
    ]);

    const once = await snapshot(db);
    await db.query(sql);
    expect(await snapshot(db), "a replay changes nothing, not one byte").toEqual(once);
  });
});

test("a replay twice over populated proposals and spends in another session time zone changes nothing", async () => {
  const { sql } = migration();
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(sql);
    await seedApprovals(db);
    await db.query(`UPDATE \`${GRANTS}\` SET paymentScopes=?,allowPaidBalanceSpend=1,maxReferralsPerGrant=3,paidReferralsSpent=1,allowedBands=?,allowedPlanIds=? WHERE id=10`, [
      JSON.stringify(["spend:referrals"]), JSON.stringify(["mid"]), JSON.stringify(["early_to_mid"]),
    ]);
    await insertProposal(db);
    await insertProposal(db, { key: OTHER_KEY, approvalId: 23, site: "live", kind: "referral", planId: null, hostedPageId: null, checkoutUrl: null } as never);
    await insertSpend(db);
    const before = await snapshot(db);
    expect(before[GRANTS]?.rows).not.toBe("");
    expect(before[PROPOSALS]?.rows).not.toBe("");
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
    expect((await grant(db, 10))).toMatchObject({ paymentScopes: ["spend:referrals"], allowPaidBalanceSpend: 1, maxReferralsPerGrant: 3, paidReferralsSpent: 1, allowedBands: ["mid"], allowedPlanIds: ["early_to_mid"] });
  });
});

test("grant payment columns reject non-boolean consent, an out-of-range cap, a negative counter and non-array JSON", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    const invalid: Array<Record<string, unknown>> = [
      { allowPaidBalanceSpend: 2 }, { allowPaidBalanceSpend: -1 },
      { maxReferralsPerGrant: -1 }, { maxReferralsPerGrant: 11 },
      { paidReferralsSpent: -1 },
      { paymentScopes: JSON.stringify({ scopes: ["spend:referrals"] }) },
      { allowedBands: JSON.stringify("mid") },
      { allowedPlanIds: JSON.stringify(3) },
    ];
    for (const [n, changes] of Array.from(invalid.entries())) {
      await expect(insertGrant(db, { id: 100 + n, ...(changes as never) }), JSON.stringify(changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    // Boundaries and the explicit enabled shape are admitted.
    await insertGrant(db, { id: 200, paymentScopes: JSON.stringify(["spend:referrals", "checkout:prepare"]), allowPaidBalanceSpend: 1, maxReferralsPerGrant: 10, paidReferralsSpent: 10, allowedBands: JSON.stringify(["early", "mid", "senior", "executive"]), allowedPlanIds: JSON.stringify(["early_to_mid", "mid_to_senior", "senior_to_executive"]) });
    await insertGrant(db, { id: 201, paymentScopes: JSON.stringify([]), allowedBands: JSON.stringify([]), allowedPlanIds: JSON.stringify([]) });
    expect((await grant(db, 200))).toMatchObject({ allowPaidBalanceSpend: 1, maxReferralsPerGrant: 10, paidReferralsSpent: 10 });
    expect((await grant(db, 201))).toMatchObject({ allowPaidBalanceSpend: 0, maxReferralsPerGrant: 0, paidReferralsSpent: 0 });
  });
});

test("the approval kind admits checkout_prepare and keeps refusing an unknown kind", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration().sql);
    const insert = (id: number, kind: string) => db.execute(
      `INSERT INTO \`${APPROVALS}\` (id,userId,kind,status,provider,expiresAt,createdAt) VALUES (?,1,?,'pending','agent','2026-12-20 00:00:00','2026-12-16 00:00:00')`,
      [id, kind],
    );
    await insert(30, "checkout_prepare");
    await insert(31, "ask_send");
    await insert(32, "credit_spend");
    await expect(insert(33, "charge_saved_card")).rejects.toMatchObject({ errno: 1265 });
    const [rows] = await db.query<ApprovalRow[]>(`SELECT id,kind FROM \`${APPROVALS}\` WHERE id IN (30,31,32) ORDER BY id`);
    expect(rows).toEqual([{ id: 30, kind: "checkout_prepare" }, { id: 31, kind: "ask_send" }, { id: 32, kind: "credit_spend" }]);
  });
});

test("checkout proposals bind one row per user, grant and idempotency key, per approval and per provider intent", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration().sql);
    await seedApprovals(db);
    await insertProposal(db);
    const [row] = await db.query<ProposalRow[]>(`SELECT * FROM \`${PROPOSALS}\` WHERE idempotencyKey=?`, [KEY]);
    expect(row[0]).toMatchObject({ userId: 1, grantId: 10, idempotencyKey: KEY, bodyHash: BODY_HASH, approvalId: 22, site: "test", kind: "plan", planId: "early_to_mid", billingRoute: "INTL", currency: "USD", expectedTotal: 449, hostedPageId: "page-1", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-1/checkout", status: "creating", failureReason: null });

    // Same user, grant and key cannot be reused, even with a different body hash or approval.
    await expect(insertProposal(db, { approvalId: 23, checkoutIntentId: `bp_${"d".repeat(48)}`, hostedPageId: "page-2", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-2/checkout" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    // One proposal per approval.
    await expect(insertProposal(db, { key: OTHER_KEY, approvalId: 22, checkoutIntentId: `bp_${"d".repeat(48)}`, hostedPageId: "page-2", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-2/checkout" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    // One proposal per provider intent id and site.
    await expect(insertProposal(db, { key: OTHER_KEY, approvalId: 23, hostedPageId: "page-2", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-2/checkout" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    // Another grant or another key is admitted.
    await insertProposal(db, { key: OTHER_KEY, approvalId: 23, grantId: 11, checkoutIntentId: `bp_${"d".repeat(48)}`, hostedPageId: "page-2", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-2/checkout" });
    // Another grant key for the same user is admitted too.
    await insertProposal(db, { key: OTHER_KEY, approvalId: 24, checkoutIntentId: `bp_${"e".repeat(48)}`, hostedPageId: "page-3", checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-3/checkout" });
    expect(await rowCount(db, PROPOSALS)).toBe(3);
  });
});

test("a proposal refuses a zero total, a page without its URL, a URL without its page and a plan with no plan id", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration().sql);
    await seedApprovals(db);
    await expect(insertProposal(db, { total: 0 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertProposal(db, { hostedPageId: "page-1", checkoutUrl: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertProposal(db, { hostedPageId: null, checkoutUrl: "https://example-test.chargebee.com/pages/v3/page-1/checkout" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertProposal(db, { kind: "plan", planId: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    // A referral proposal carries no plan id and may wait for its hosted page.
    await insertProposal(db, { key: OTHER_KEY, approvalId: 23, kind: "referral", planId: null, hostedPageId: null, checkoutUrl: null, total: 229 });
    expect(await rowCount(db, PROPOSALS)).toBe(1);
  });
});

test("proposal rows are owned by their user, grant and approval and leave with them", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration().sql);
    await seedApprovals(db);
    await insertProposal(db);
    // A proposal cannot outlive its approval; removing the approval removes it.
    await db.query(`DELETE FROM \`${APPROVALS}\` WHERE id=22`);
    expect(await rowCount(db, PROPOSALS), "deleting the approval removes its proposal").toBe(0);

    await seedApprovals(db);
    await insertProposal(db);

    await db.query(`DELETE FROM \`${GRANTS}\` WHERE id=10`);
    expect(await rowCount(db, PROPOSALS), "deleting the grant removes its proposals").toBe(0);
    await db.query(`INSERT INTO \`${GRANTS}\` (id,userId,name,keyPrefix,keyHash,maxCreditsPerAsk,maxCreditsPerDay,maxCreditsPerWeek,maxAsksPerDay,expiresAt) VALUES (10,1,'Recreated','swa_abc',?,10,20,50,3,'2026-12-31 00:00:00')`, ["1".repeat(64)]);
    await insertProposal(db);
    await db.query(`DELETE FROM users WHERE id=1`);
    expect(await rowCount(db, PROPOSALS), "deleting the user cascades proposals, grants and approvals").toBe(0);
  });
});

test("referral spend rows bind one admission per user, grant and idempotency key and enforce the exact quote shape", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query(migration().sql);
    await insertSpend(db);
    const [row] = await db.query<SpendRow[]>(`SELECT * FROM \`${SPENDS}\` WHERE idempotencyKey=?`, [KEY]);
    expect(row[0]).toMatchObject({ userId: 1, grantId: 10, draftId: 5, idempotencyKey: KEY, bodyHash: BODY_HASH, acceptedCost: { units: 1, band: "mid", source: [{ bucket: "purchased", units: 1, cycleKey: null }] }, band: "mid", units: 1, status: "admitted", approvalId: null, requestId: null, failureReason: null });

    // Same user, grant and key is refused; another key on the same grant is admitted.
    await expect(insertSpend(db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertSpend(db, { key: OTHER_KEY, band: "early", units: 0, acceptedCost: JSON.stringify({ units: 0, band: "early", source: [] }) });
    expect(await rowCount(db, SPENDS)).toBe(2);

    // Units are only 0 or 1, and acceptedCost must be a JSON object.
    await expect(insertSpend(db, { key: "00000000-0000-4000-8000-000000000003", units: 2 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSpend(db, { key: "00000000-0000-4000-8000-000000000004", units: 0, acceptedCost: JSON.stringify([1]) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSpend(db, { key: "00000000-0000-4000-8000-000000000005", band: "L4" })).rejects.toMatchObject({ errno: 1265 });

    // An approval id is optional and is cleared if that approval is removed; the user cascade removes spends.
    await insertSpend(db, { key: "00000000-0000-4000-8000-000000000006", approvalId: 20 });
    await db.query(`DELETE FROM \`${APPROVALS}\` WHERE id=20`);
    const [survivor] = await db.query<SpendRow[]>(`SELECT approvalId FROM \`${SPENDS}\` WHERE idempotencyKey=?`, ["00000000-0000-4000-8000-000000000006"]);
    expect(survivor[0]?.approvalId).toBeNull();
    await db.query(`DELETE FROM users WHERE id=1`);
    expect(await rowCount(db, SPENDS)).toBe(0);
  });
});

for (const [label, column, definition] of [
  ["a nullable paid-spend cap", "maxReferralsPerGrant", "INT NULL"],
  ["a non-JSON scopes column", "paymentScopes", "TEXT NULL"],
  ["an enabled-by-default consent", "allowPaidBalanceSpend", "boolean NOT NULL DEFAULT TRUE"],
  ["a wider lifetime counter", "paidReferralsSpent", "BIGINT NOT NULL DEFAULT 0"],
] as const) {
  test(`an incompatible existing grant column is refused, never rewritten: ${label}`, async () => {
    await isolatedDatabase(async db => {
      await seed(db);
      await db.query(`ALTER TABLE \`${GRANTS}\` ADD COLUMN \`${column}\` ${definition}`);
      const before = await columnsOf(db, GRANTS);
      const tablesBefore = await tableNames(db);
      const refusal = await db.query(migration().sql).then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
      expect(refusal, "the file refuses rather than altering an existing definition").toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(String(refusal?.sqlMessage)).toContain("seeker_agent_grants_payment_columns_definition_mismatch");
      expect(await columnsOf(db, GRANTS), "the drifting column is never modified").toEqual(before);
      expect(await tableNames(db), "a refusal creates no table").toEqual(tablesBefore);
      expect((await columnsOf(db, APPROVALS, ["kind"]))[0]?.COLUMN_TYPE, "a refusal leaves the approval kind unchanged").toBe("enum('ask_send','credit_spend')");
    });
  });
}

for (const [label, definition] of [
  ["a narrower two-value enum with another extra value", "ENUM('ask_send','credit_spend','other') NOT NULL"],
  ["a nullable kind", "ENUM('ask_send','credit_spend') NULL"],
  ["a reordered enum", "ENUM('credit_spend','ask_send','checkout_prepare') NOT NULL"],
] as const) {
  test(`an incompatible existing approval kind is refused, never rewritten: ${label}`, async () => {
    await isolatedDatabase(async db => {
      await seed(db);
      if (definition.includes("NULL")) await db.query(`ALTER TABLE \`${APPROVALS}\` MODIFY kind ENUM('ask_send','credit_spend') NULL DEFAULT NULL`);
      else await db.query(`ALTER TABLE \`${APPROVALS}\` MODIFY kind ${definition}`);
      await db.query(`UPDATE \`${APPROVALS}\` SET kind='ask_send' WHERE id=21`);
      const before = await columnsOf(db, GRANTS);
      const kindBefore = await columnsOf(db, APPROVALS, ["kind"]);
      const refusal = await db.query(migration().sql).then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
      expect(refusal).toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(String(refusal?.sqlMessage)).toContain("assistant_approvals_kind_enum_definition_mismatch");
      expect(await columnsOf(db, GRANTS), "the refusal lands before any grant column").toEqual(before);
      expect(await columnsOf(db, APPROVALS, ["kind"]), "the drifting enum is never modified").toEqual(kindBefore);
    });
  });
}

const PARTIAL_APPLIES: ReadonlyArray<readonly [string, (db: Connection, sql: string) => Promise<void>]> = [
  ["only some of the grant columns", async db => { await db.query("ALTER TABLE seekerAgentGrants ADD COLUMN paymentScopes JSON NULL, ADD COLUMN allowPaidBalanceSpend boolean NOT NULL DEFAULT FALSE"); }],
  ["all grant columns and the extended enum, no tables", async db => {
    await db.query("ALTER TABLE seekerAgentGrants ADD COLUMN paymentScopes JSON NULL, ADD COLUMN allowPaidBalanceSpend boolean NOT NULL DEFAULT FALSE, ADD COLUMN maxReferralsPerGrant int NOT NULL DEFAULT 0, ADD COLUMN paidReferralsSpent int NOT NULL DEFAULT 0, ADD COLUMN allowedBands JSON NULL, ADD COLUMN allowedPlanIds JSON NULL");
    await db.query("ALTER TABLE assistantApprovals MODIFY kind ENUM('ask_send','credit_spend','checkout_prepare') NOT NULL");
  }],
  ["only one of the two new tables", async (db, sql) => { await db.query(sql); await db.query("DROP TABLE agentReferralSpends"); }],
];

for (const [label, prepare] of PARTIAL_APPLIES) {
  test(`an interrupted compatible apply resumes to the exact locked schema: ${label}`, async () => {
    await isolatedDatabase(async db => {
      await seed(db);
      const { sql } = migration();
      await prepare(db, sql);
      await db.query(sql);
      expect((await columnsOf(db, GRANTS, NEW_GRANT_COLUMNS)).map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT])).toEqual(NEW_GRANT_DEFINITIONS.map(definition => [...definition]));
      expect((await columnsOf(db, APPROVALS, ["kind"]))[0]?.COLUMN_TYPE).toBe("enum('ask_send','credit_spend','checkout_prepare')");
      expect(await rowCount(db, PROPOSALS)).toBe(0);
      expect(await rowCount(db, SPENDS)).toBe(0);
      expect((await grant(db, 10))).toMatchObject({ paymentScopes: null, allowPaidBalanceSpend: 0, maxReferralsPerGrant: 0, paidReferralsSpent: 0 });
      await db.query(sql);
      expect((await columnsOf(db, GRANTS, NEW_GRANT_COLUMNS)).map(column => [column.COLUMN_NAME, column.COLUMN_TYPE, column.IS_NULLABLE, column.COLUMN_DEFAULT])).toEqual(NEW_GRANT_DEFINITIONS.map(definition => [...definition]));
    });
  });
}

test("the locked invariant checks stay refused if a compatible earlier apply had added the columns without them", async () => {
  await isolatedDatabase(async db => {
    await seed(db);
    await db.query("ALTER TABLE seekerAgentGrants ADD COLUMN paymentScopes JSON NULL, ADD COLUMN allowPaidBalanceSpend boolean NOT NULL DEFAULT FALSE, ADD COLUMN maxReferralsPerGrant int NOT NULL DEFAULT 0, ADD COLUMN paidReferralsSpent int NOT NULL DEFAULT 0, ADD COLUMN allowedBands JSON NULL, ADD COLUMN allowedPlanIds JSON NULL");
    await db.query("ALTER TABLE assistantApprovals MODIFY kind ENUM('ask_send','credit_spend','checkout_prepare') NOT NULL");
    await db.query(migration().sql);
    await expect(insertGrant(db, { id: 300, maxReferralsPerGrant: 11 })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertSpend(db, { key: "00000000-0000-4000-8000-000000000007", acceptedCost: JSON.stringify("not-an-object") })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  });
});
