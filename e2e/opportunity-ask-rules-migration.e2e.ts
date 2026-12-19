import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// RULES-migration (D-517): real-MySQL proof for 0154, the migration-only checkpoint of
// docs/plans/RULES-referrer-posts.md. The expectations below are written out by hand from that
// packet and the locked blueprint in shared/opportunityAskRules.ts, never read from the SQL.
//
// Five nullable columns and one unique key on two existing tables. No backfill: every post
// written before this decision has no rules and keeps today's D-022 flow, and every existing
// request reads NULL in all five columns. No existing row is ever rewritten.
const POSTS = "companyOpportunities";
const REQUESTS = "referralRequests";
const tables = [POSTS, REQUESTS] as const;
type Table = (typeof tables)[number];

const KEY = "referral_requests_opportunity_seeker_unique";
const NEW_COLUMNS: Readonly<Record<Table, readonly string[]>> = {
  [POSTS]: ["askRules", "askRulesVersion"],
  [REQUESTS]: ["askRulesVersion", "askRuleAnswers", "declineRuleIndex"],
};
// name, type, nullable, default, extra
const COLUMN_DEFINITIONS: Readonly<Record<Table, ReadonlyArray<readonly [string, string, "YES" | "NO", string | null, string]>>> = {
  [POSTS]: [
    ["askRules", "json", "YES", null, ""],
    ["askRulesVersion", "varchar(64)", "YES", null, ""],
  ],
  [REQUESTS]: [
    ["askRuleAnswers", "json", "YES", null, ""],
    ["askRulesVersion", "varchar(64)", "YES", null, ""],
    ["declineRuleIndex", "tinyint", "YES", null, ""],
  ],
};
const RULES = JSON.stringify([
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
]);
const ANSWERS = JSON.stringify([
  { kind: "check", met: true },
  { kind: "ask", answer: "I shipped the approvals redesign the post describes." },
]);

interface ColumnRow extends RowDataPacket { COLUMN_NAME: string; COLUMN_TYPE: string; IS_NULLABLE: string; COLUMN_DEFAULT: string | null; EXTRA: string }
interface IndexRow extends RowDataPacket { INDEX_NAME: string; NON_UNIQUE: number; COLUMN_NAME: string; SEQ_IN_INDEX: number }
interface NameRow extends RowDataPacket { name: string }
interface StoredPost extends RowDataPacket { id: number; askRules: unknown; askRulesVersion: string | null }
interface StoredRequest extends RowDataPacket { id: number; askRulesVersion: string | null; askRuleAnswers: unknown; declineRuleIndex: number | null }
interface Fixture { db: Connection; before: Map<Table, RowDataPacket[]>; apply: () => Promise<void> }

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_opportunity_ask_rules\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_opportunity_ask_rules.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing the opportunity ask-rules migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

async function rows(db: Connection, table: Table) {
  const [result] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY id`);
  return result;
}

async function columnsOf(db: Connection, table: Table) {
  const [result] = await db.execute<ColumnRow[]>(
    `SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME IN (${NEW_COLUMNS[table].map(() => "?").join(",")})
     ORDER BY COLUMN_NAME`,
    [table, ...NEW_COLUMNS[table]],
  );
  return result;
}

async function keyParts(db: Connection) {
  const [result] = await db.execute<IndexRow[]>(
    "SELECT INDEX_NAME,NON_UNIQUE,COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=? ORDER BY SEQ_IN_INDEX",
    [REQUESTS, KEY],
  );
  return result;
}

async function allIndexNames(db: Connection, table: Table) {
  const [result] = await db.execute<NameRow[]>("SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY INDEX_NAME", [table]);
  return result.map(row => row.name);
}

async function tableNames(db: Connection) {
  const [result] = await db.query<NameRow[]>("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  return result.map(row => row.name);
}

/** Every original field and row survives; only the five new columns differ by being there. */
async function unchanged(fixture: Fixture) {
  for (const table of tables) {
    const actual = (await rows(fixture.db, table)).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !NEW_COLUMNS[table].includes(key))));
    expect(actual, `${table}: every original field and row is preserved`).toEqual(fixture.before.get(table));
  }
}

async function seed(db: Connection) {
  await db.query(`INSERT INTO ${POSTS} (id,ownerId,companyDomain,kind,roleTitle,targetRoleUrl,location,isActive,expiresAt,showPosterFirstName,createdAt,updatedAt) VALUES
    (101,7,'Fictional Rules Company','hiring_now','Staff Backend Engineer','https://example.test/jobs/101','Bengaluru',TRUE,'2026-01-30 00:00:00',FALSE,'2026-01-01 00:00:00','2026-01-02 00:00:00'),
    (102,7,'Fictional Rules Company','hiring_now','Platform Engineer','https://example.test/jobs/102',NULL,TRUE,'2026-01-30 00:00:00',TRUE,'2026-01-03 00:00:00','2026-01-04 00:00:00')`);
  await db.query(`INSERT INTO ${REQUESTS} (id,jobId,jobSeekerId,personalPitch,status,revision,waitingForCoverage,opportunityId,idempotencyKey,requestFingerprint,createdAt,updatedAt) VALUES
    (201,9001,11,'An unchanged request written from the first post','pending',0,FALSE,101,'rules-proof-201',REPEAT('a',64),'2026-01-05 00:00:00','2026-01-06 00:00:00'),
    (202,9002,12,'An unchanged request written from the second post','approved',3,FALSE,102,'rules-proof-202',REPEAT('b',64),'2026-01-07 00:00:00','2026-01-08 00:00:00'),
    (203,9003,11,'An unchanged ask that names no post at all','pending',1,TRUE,NULL,'rules-proof-203',REPEAT('c',64),'2026-01-09 00:00:00','2026-01-10 00:00:00')`);
}

/**
 * A throwaway database holding the exact pre-0154 shape: the prepared CI schema with this
 * migration's columns and key removed, so every test starts where production starts today.
 */
async function withDatabase(run: (fixture: Fixture) => Promise<void>, { seed: shouldSeed = true } = {}) {
  const sql = migration();
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Opportunity ask-rules migration proof refuses a non-local database");
  const source = url.pathname.slice(1);
  if (!/^[a-zA-Z0-9_]+$/.test(source)) throw new Error("A local E2E schema is required");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true };
  const database = `sw_rules_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    for (const table of tables) await db.query(`CREATE TABLE \`${table}\` LIKE \`${source}\`.\`${table}\``);
    for (const table of tables) {
      for (const column of await columnsOf(db, table)) await db.query(`ALTER TABLE \`${table}\` DROP COLUMN \`${column.COLUMN_NAME}\``);
    }
    if ((await keyParts(db)).length) await db.query(`ALTER TABLE \`${REQUESTS}\` DROP INDEX \`${KEY}\``);
    if (shouldSeed) await seed(db);
    const before = new Map<Table, RowDataPacket[]>();
    for (const table of tables) before.set(table, await rows(db, table));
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

async function expectDefinitions(db: Connection) {
  for (const table of tables) {
    expect(await columnsOf(db, table), table).toEqual(
      COLUMN_DEFINITIONS[table].map(([COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA]) => ({ COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA })),
    );
  }
  expect(await keyParts(db), "one request per seeker per post").toEqual([
    { INDEX_NAME: KEY, NON_UNIQUE: 0, COLUMN_NAME: "opportunityId", SEQ_IN_INDEX: 1 },
    { INDEX_NAME: KEY, NON_UNIQUE: 0, COLUMN_NAME: "jobSeekerId", SEQ_IN_INDEX: 2 },
  ]);
}

async function stored(db: Connection) {
  const [posts] = await db.query<StoredPost[]>(`SELECT id,askRules,askRulesVersion FROM ${POSTS} ORDER BY id`);
  const [requests] = await db.query<StoredRequest[]>(`SELECT id,askRulesVersion,askRuleAnswers,declineRuleIndex FROM ${REQUESTS} ORDER BY id`);
  return { posts, requests };
}

const insertRequest = (db: Connection, id: number, seeker: number, post: number | null) => db.query(
  `INSERT INTO ${REQUESTS} (id,jobId,jobSeekerId,personalPitch,status,revision,waitingForCoverage,opportunityId,requestFingerprint,createdAt,updatedAt)
   VALUES (?,9005,?,'One specific request to this post','pending',0,FALSE,?,REPEAT('d',64),'2026-01-11 00:00:00','2026-01-11 00:00:00')`,
  [id, seeker, post],
);

test("discovery finds exactly one nonempty opportunity ask-rules migration", () => {
  expect(migration().trim()).not.toBe("");
});

test("adds exactly the five nullable columns and the unique key, backfills nothing, and replays unchanged", async () => {
  await withDatabase(async fixture => {
    const originalTables = await tableNames(fixture.db);
    const originalIndexes = await allIndexNames(fixture.db, REQUESTS);
    await fixture.apply();
    await expectDefinitions(fixture.db);
    expect(await stored(fixture.db), "no backfill: every legacy post and request reads NULL").toEqual({
      posts: [{ id: 101, askRules: null, askRulesVersion: null }, { id: 102, askRules: null, askRulesVersion: null }],
      requests: [
        { id: 201, askRulesVersion: null, askRuleAnswers: null, declineRuleIndex: null },
        { id: 202, askRulesVersion: null, askRuleAnswers: null, declineRuleIndex: null },
        { id: 203, askRulesVersion: null, askRuleAnswers: null, declineRuleIndex: null },
      ],
    });
    await unchanged(fixture);
    const once = await stored(fixture.db);
    await fixture.apply();
    expect(await stored(fixture.db), "a replay rewrites nothing and backfills nothing").toEqual(once);
    await expectDefinitions(fixture.db);
    expect(await tableNames(fixture.db), "no table is created or dropped").toEqual(originalTables);
    expect((await allIndexNames(fixture.db, REQUESTS)).sort(), "exactly one key is added and no other is touched").toEqual([...originalIndexes, KEY].sort());
  });
});

test("rules, their version, the answers and the declined rule round-trip exactly", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    await fixture.db.query(`UPDATE ${POSTS} SET askRules=?,askRulesVersion=?,updatedAt=updatedAt WHERE id=101`, [RULES, "9f21c4aa77b31e05"]);
    await fixture.db.query(`UPDATE ${REQUESTS} SET askRulesVersion=?,askRuleAnswers=?,declineRuleIndex=? ,updatedAt=updatedAt WHERE id=201`, ["9f21c4aa77b31e05", ANSWERS, 1]);
    await fixture.db.query(`UPDATE ${REQUESTS} SET declineRuleIndex=0,updatedAt=updatedAt WHERE id=202`);
    await fixture.apply();
    const { posts, requests } = await stored(fixture.db);
    expect(posts.find(row => row.id === 101)).toEqual({ id: 101, askRules: JSON.parse(RULES), askRulesVersion: "9f21c4aa77b31e05" });
    expect(posts.find(row => row.id === 102)).toEqual({ id: 102, askRules: null, askRulesVersion: null });
    expect(requests.find(row => row.id === 201)).toEqual({ id: 201, askRulesVersion: "9f21c4aa77b31e05", askRuleAnswers: JSON.parse(ANSWERS), declineRuleIndex: 1 });
    // 0 is a real rule position and NULL is "Not a fit for this role": the two never collapse.
    expect(requests.find(row => row.id === 202)?.declineRuleIndex).toBe(0);
    expect(requests.find(row => row.id === 203)?.declineRuleIndex).toBeNull();
  });
});

test("a second request from the same person on the same post is refused; another person or another post is not", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    // 201 already exists for seeker 11 on post 101, whatever its state.
    await expect(insertRequest(fixture.db, 301, 11, 101), "one request per canonical person per post, in any state").rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await insertRequest(fixture.db, 302, 13, 101);
    await insertRequest(fixture.db, 303, 11, 102);
    // No post named: today's D-022 flow is untouched, because MySQL allows many NULL keys.
    await insertRequest(fixture.db, 304, 11, null);
    await insertRequest(fixture.db, 305, 11, null);
    expect((await rows(fixture.db, REQUESTS)).map(row => row.id)).toEqual([201, 202, 203, 302, 303, 304, 305]);
  });
});

test("an exact replay of an existing request is the key's only other refusal and changes nothing", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    const replay = () => fixture.db.query(
      `INSERT INTO ${REQUESTS} (id,jobId,jobSeekerId,personalPitch,status,revision,waitingForCoverage,opportunityId,requestFingerprint,createdAt,updatedAt)
       VALUES (201,9001,11,'An unchanged request written from the first post','pending',0,FALSE,101,REPEAT('a',64),'2026-01-05 00:00:00','2026-01-06 00:00:00')`,
    );
    await expect(replay()).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    const [original] = await fixture.db.query<RowDataPacket[]>(`SELECT id,jobSeekerId,opportunityId,personalPitch,DATE_FORMAT(createdAt,'%Y-%m-%d %H:%i:%s') AS createdAt FROM ${REQUESTS} WHERE id=201`);
    expect(original[0]).toMatchObject({ id: 201, jobSeekerId: 11, opportunityId: 101, personalPitch: "An unchanged request written from the first post", createdAt: "2026-01-05 00:00:00" });
  });
});

test("two legacy requests already sharing a post and a seeker are refused before any DDL, and nothing changes", async () => {
  await withDatabase(async fixture => {
    // The pre-0154 schema allowed it. The file must never choose which request stays open.
    await fixture.db.query(
      `INSERT INTO ${REQUESTS} (id,jobId,jobSeekerId,personalPitch,status,revision,waitingForCoverage,opportunityId,requestFingerprint,createdAt,updatedAt)
       VALUES (204,9004,12,'A second legacy request on the same post','declined',2,FALSE,102,REPEAT('e',64),'2026-01-12 00:00:00','2026-01-13 00:00:00')`,
    );
    const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
    expect(refusal, "the file refuses rather than deleting, repointing or narrowing the constraint").toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
    expect(String(refusal?.sqlMessage)).toContain("opportunity_request_legacy_duplicate_pairs");
    for (const table of tables) expect(await columnsOf(fixture.db, table), `${table}: a refusal writes no column`).toEqual([]);
    expect(await keyParts(fixture.db), "a refusal writes no key").toEqual([]);
    expect((await rows(fixture.db, REQUESTS)).map(row => row.id), "no request is closed, moved or deleted to make it pass").toEqual([201, 202, 203, 204]);
  });
});

test("a compatible earlier apply keeps every stored rule, answer and decline index", async () => {
  await withDatabase(async fixture => {
    await fixture.db.query(`ALTER TABLE ${POSTS} ADD COLUMN askRules JSON NULL, ADD COLUMN askRulesVersion VARCHAR(64) NULL`);
    await fixture.db.query(`ALTER TABLE ${REQUESTS} ADD COLUMN askRulesVersion VARCHAR(64) NULL, ADD COLUMN askRuleAnswers JSON NULL, ADD COLUMN declineRuleIndex TINYINT NULL`);
    await fixture.db.query(`ALTER TABLE ${REQUESTS} ADD UNIQUE KEY \`${KEY}\` (opportunityId, jobSeekerId)`);
    await fixture.db.query(`UPDATE ${POSTS} SET askRules=?,askRulesVersion=? WHERE id=101`, [RULES, "9f21c4aa77b31e05"]);
    await fixture.db.query(`UPDATE ${REQUESTS} SET askRulesVersion=?,askRuleAnswers=?,declineRuleIndex=0 WHERE id=202`, ["9f21c4aa77b31e05", ANSWERS]);
    await fixture.apply();
    await expectDefinitions(fixture.db);
    const once = await stored(fixture.db);
    expect(once.posts.find(row => row.id === 101)).toMatchObject({ askRules: JSON.parse(RULES), askRulesVersion: "9f21c4aa77b31e05" });
    expect(once.requests.find(row => row.id === 202)).toMatchObject({ askRulesVersion: "9f21c4aa77b31e05", declineRuleIndex: 0 });
    await fixture.apply();
    expect(await stored(fixture.db), "a compatible replay never rewrites a recorded answer").toEqual(once);
  });
});

for (const [label, columns] of [
  ["only the rules column", `ALTER TABLE ${POSTS} ADD COLUMN askRules JSON NULL`],
  ["only the version column", `ALTER TABLE ${POSTS} ADD COLUMN askRulesVersion VARCHAR(64) NULL`],
  ["all five columns, no key", `ALTER TABLE ${POSTS} ADD COLUMN askRules JSON NULL, ADD COLUMN askRulesVersion VARCHAR(64) NULL; ALTER TABLE ${REQUESTS} ADD COLUMN askRulesVersion VARCHAR(64) NULL, ADD COLUMN askRuleAnswers JSON NULL, ADD COLUMN declineRuleIndex TINYINT NULL`],
] as const) {
  test(`an interrupted apply (${label}) resumes to the exact locked schema`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(columns);
      await fixture.apply();
      await expectDefinitions(fixture.db);
      await fixture.apply();
      await expectDefinitions(fixture.db);
    });
  });
}

for (const [label, table, definition] of [
  ["a narrower version on a post", POSTS, "askRulesVersion VARCHAR(63) NULL"],
  ["a non-JSON rules column on a post", POSTS, "askRules TEXT NULL"],
  ["a required version on a request", REQUESTS, "askRulesVersion VARCHAR(64) NOT NULL DEFAULT ''"],
  ["a non-JSON answers column on a request", REQUESTS, "askRuleAnswers TEXT NULL"],
  ["a wider decline index on a request", REQUESTS, "declineRuleIndex INT NULL"],
] as const) {
  test(`an incompatible column is refused, never rewritten: ${label}`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
      const before = await columnsOf(fixture.db, table);
      const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
      expect(refusal).toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(String(refusal?.sqlMessage)).toContain("definition_mismatch");
      expect(await columnsOf(fixture.db, table), "the drifting column is never modified").toEqual(before);
      for (const other of tables) expect(await columnsOf(fixture.db, other), `${other}: a refusal writes no column`).toEqual(other === table ? before : []);
      expect(await keyParts(fixture.db), "a refusal writes no key").toEqual([]);
    });
  });
}

for (const [label, ddl] of [
  ["a plain key under the same name", `ALTER TABLE ${REQUESTS} ADD KEY \`${KEY}\` (opportunityId, jobSeekerId)`],
  ["the pair in the opposite order", `ALTER TABLE ${REQUESTS} ADD UNIQUE KEY \`${KEY}\` (jobSeekerId, opportunityId)`],
  ["only part of the pair", `ALTER TABLE ${REQUESTS} ADD UNIQUE KEY \`${KEY}\` (opportunityId)`],
] as const) {
  test(`an incompatible existing key is refused, never rewritten: ${label}`, async () => {
    await withDatabase(async fixture => {
      await fixture.db.query(ddl);
      const before = await keyParts(fixture.db);
      const refusal = await fixture.apply().then(() => null, (error: { code?: string; sqlMessage?: string }) => error);
      expect(refusal).toMatchObject({ code: "ER_BAD_FIELD_ERROR" });
      expect(String(refusal?.sqlMessage)).toContain("referral_requests_opportunity_seeker_key_definition_mismatch");
      expect(await keyParts(fixture.db), "the drifting key is never rewritten").toEqual(before);
      for (const table of tables) expect(await columnsOf(fixture.db, table), `${table}: the refusal lands before any column`).toEqual([]);
    });
  });
}

test("the key tolerates a post with no requests and a request with no post, on a fresh empty schema", async () => {
  await withDatabase(async fixture => {
    await fixture.apply();
    // The unique key must not change what an ask without a post looks like (D-022).
    await insertRequest(fixture.db, 401, 21, null);
    await insertRequest(fixture.db, 402, 21, null);
    await insertRequest(fixture.db, 403, 21, 101);
    await expect(insertRequest(fixture.db, 404, 21, 101)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect((await rows(fixture.db, REQUESTS)).map(row => row.id)).toEqual([201, 202, 203, 401, 402, 403]);
  });
});
