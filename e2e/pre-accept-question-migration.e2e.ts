import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// CLARIFY-migration (D-475): the two additive tables in
// docs/plans/TOP-ten-ten-gaps.md Feature 1 ("Migration/storage handoff" and
// "Migration storage blueprint (0162)"), proven on real MySQL 8. Every
// expectation below is written out by hand from the packet and the shared
// preAcceptQuestion contracts, never read from the SQL under test.
const QUESTIONS = "preAcceptQuestions";
const OUTBOX = "preAcceptQuestionOutbox";
const TABLES = [QUESTIONS, OUTBOX] as const;
type Table = (typeof TABLES)[number];
const PARENTS = ["canonicalPeople", "referralRequests", "referralTransitionEvents"] as const;
type Parent = (typeof PARENTS)[number];
const AT = "2026-12-17 10:00:00.000";
const DEADLINE = "2026-12-19 10:00:00.000";
const REPLIED_AT = "2026-12-18 09:30:00.000";
const NEXT_ATTEMPT = "2026-12-17 10:00:00.000";
const QID = "5727c0ad-eab8-43c1-b4cf-d97dcf222ff6";
const ASK_KEY = "7ac97209-e246-40ac-b8f3-98e9666e63d6";
const REPLY_KEY = "9b1e5d46-7f2c-4d51-a6e3-1c2b3a4d5e6f";
const LEASE = "0b6f7a3c-2d1e-4f5a-8b9c-0123456789ab";
const HEX = "a".repeat(64);
const HEX_B = "b".repeat(64);
const BIN = ["utf8mb4", "utf8mb4_bin"] as const;
const ASCII = ["ascii", "ascii_bin"] as const;
const NONE = [null, null] as const;

// name, type, nullable, default, extra, [charset, collation]
type Column = readonly [string, string, "YES" | "NO", string | null, string, readonly [string | null, string | null]];
const COLUMNS: Readonly<Record<Table, readonly Column[]>> = {
  [QUESTIONS]: [
    ["questionId", "char(36)", "NO", null, "", ASCII],
    ["referralRequestId", "int", "NO", null, "", NONE],
    ["claimEventId", "int", "NO", null, "", NONE],
    ["referrerCanonicalPersonId", "int", "NO", null, "", NONE],
    ["seekerCanonicalPersonId", "int", "NO", null, "", NONE],
    ["questionText", "varchar(280)", "NO", null, "", BIN],
    ["askedAt", "datetime(3)", "NO", null, "", NONE],
    ["replyDeadlineAt", "datetime(3)", "NO", null, "", NONE],
    ["questionIdempotencyKey", "char(36)", "NO", null, "", ASCII],
    ["questionFingerprint", "char(64)", "NO", null, "", ASCII],
    ["replyText", "varchar(500)", "YES", null, "", BIN],
    ["repliedAt", "datetime(3)", "YES", null, "", NONE],
    ["replyIdempotencyKey", "char(36)", "YES", null, "", ASCII],
    ["replyFingerprint", "char(64)", "YES", null, "", ASCII],
  ],
  [OUTBOX]: [
    ["id", "int", "NO", null, "auto_increment", NONE],
    ["questionId", "char(36)", "NO", null, "", ASCII],
    ["operation", "enum('ask','reply')", "NO", null, "", BIN],
    ["recipientCanonicalPersonId", "int", "NO", null, "", NONE],
    ["status", "enum('pending','leased','sent','failed','unknown')", "NO", "pending", "", BIN],
    ["attemptCount", "int unsigned", "NO", "0", "", NONE],
    ["leaseOwner", "varchar(64)", "YES", null, "", BIN],
    ["leaseExpiresAt", "datetime(3)", "YES", null, "", NONE],
    ["nextAttemptAt", "datetime(3)", "NO", null, "", NONE],
    ["sentAt", "datetime(3)", "YES", null, "", NONE],
    ["providerMessageId", "varchar(255)", "YES", null, "", BIN],
    ["failureCode", "varchar(80)", "YES", null, "", BIN],
    ["createdAt", "datetime(3)", "NO", null, "", NONE],
    ["updatedAt", "datetime(3)", "NO", null, "", NONE],
  ],
};
const INDEXES: Readonly<Record<Table, ReadonlyArray<readonly [string, 0 | 1, readonly string[]]>>> = {
  [QUESTIONS]: [
    ["PRIMARY", 0, ["questionId"]],
    ["pre_accept_questions_claim_uq", 0, ["referralRequestId", "claimEventId"]],
    ["pre_accept_questions_ask_replay_uq", 0, ["referrerCanonicalPersonId", "questionIdempotencyKey"]],
    ["pre_accept_questions_reply_replay_uq", 0, ["seekerCanonicalPersonId", "replyIdempotencyKey"]],
    ["pre_accept_questions_claim_event_idx", 1, ["claimEventId"]],
  ],
  [OUTBOX]: [
    ["PRIMARY", 0, ["id"]],
    ["pre_accept_question_outbox_operation_uq", 0, ["questionId", "operation"]],
    ["pre_accept_question_outbox_recipient_idx", 1, ["recipientCanonicalPersonId", "createdAt"]],
    ["pre_accept_question_outbox_claim_idx", 1, ["status", "nextAttemptAt", "leaseExpiresAt"]],
  ],
};
// name, column, parent, parent column, ON DELETE, ON UPDATE
const FOREIGN_KEYS: Readonly<Record<Table, ReadonlyArray<readonly [string, string, Parent | Table, string, string, string]>>> = {
  [QUESTIONS]: [
    ["pre_accept_questions_request_fk", "referralRequestId", "referralRequests", "id", "CASCADE", "RESTRICT"],
    ["pre_accept_questions_claim_event_fk", "claimEventId", "referralTransitionEvents", "id", "CASCADE", "RESTRICT"],
    ["pre_accept_questions_referrer_fk", "referrerCanonicalPersonId", "canonicalPeople", "id", "RESTRICT", "RESTRICT"],
    ["pre_accept_questions_seeker_fk", "seekerCanonicalPersonId", "canonicalPeople", "id", "RESTRICT", "RESTRICT"],
  ],
  [OUTBOX]: [
    ["pre_accept_question_outbox_question_fk", "questionId", "preAcceptQuestions", "questionId", "CASCADE", "RESTRICT"],
    ["pre_accept_question_outbox_recipient_fk", "recipientCanonicalPersonId", "canonicalPeople", "id", "RESTRICT", "RESTRICT"],
  ],
};
const CONSTRAINTS: Readonly<Record<Table, ReadonlyArray<readonly [string, string]>>> = {
  [QUESTIONS]: [
    ["PRIMARY", "PRIMARY KEY"],
    ["pre_accept_questions_claim_uq", "UNIQUE"],
    ["pre_accept_questions_ask_replay_uq", "UNIQUE"],
    ["pre_accept_questions_reply_replay_uq", "UNIQUE"],
    ["pre_accept_questions_request_fk", "FOREIGN KEY"],
    ["pre_accept_questions_claim_event_fk", "FOREIGN KEY"],
    ["pre_accept_questions_referrer_fk", "FOREIGN KEY"],
    ["pre_accept_questions_seeker_fk", "FOREIGN KEY"],
    ["pre_accept_questions_ids_ck", "CHECK"],
    ["pre_accept_questions_keys_ck", "CHECK"],
    ["pre_accept_questions_fingerprints_ck", "CHECK"],
    ["pre_accept_questions_text_ck", "CHECK"],
    ["pre_accept_questions_window_ck", "CHECK"],
    ["pre_accept_questions_reply_ck", "CHECK"],
  ],
  [OUTBOX]: [
    ["PRIMARY", "PRIMARY KEY"],
    ["pre_accept_question_outbox_operation_uq", "UNIQUE"],
    ["pre_accept_question_outbox_question_fk", "FOREIGN KEY"],
    ["pre_accept_question_outbox_recipient_fk", "FOREIGN KEY"],
    ["pre_accept_question_outbox_recipient_ck", "CHECK"],
    ["pre_accept_question_outbox_lease_ck", "CHECK"],
    ["pre_accept_question_outbox_sent_ck", "CHECK"],
  ],
};

interface NameRow extends RowDataPacket { name: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; charset: string | null; collation: string | null }
interface IndexRow extends RowDataPacket { name: string; nonUnique: number; columns: string; kind: string; visible: string }
interface ForeignKeyRow extends RowDataPacket { name: string; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface ConstraintRow extends RowDataPacket { name: string; kind: string; enforced: string }
interface SnapshotRow extends RowDataPacket { bytes: string }
interface CountRow extends RowDataPacket { n: number }
interface QuestionRow extends RowDataPacket {
  questionId: string; referralRequestId: number; claimEventId: number; referrerCanonicalPersonId: number; seekerCanonicalPersonId: number;
  questionText: string; askedAt: string; replyDeadlineAt: string; questionIdempotencyKey: string; questionFingerprint: string;
  replyText: string | null; repliedAt: string | null; replyIdempotencyKey: string | null; replyFingerprint: string | null;
}
interface OutboxRow extends RowDataPacket {
  id: number; questionId: string; operation: string; recipientCanonicalPersonId: number; status: string; attemptCount: number;
  leaseOwner: string | null; leaseExpiresAt: string | null; nextAttemptAt: string; sentAt: string | null;
  providerMessageId: string | null; failureCode: string | null; createdAt: string; updatedAt: string;
}
interface Question {
  questionId: string; referralRequestId: number; claimEventId: number; referrerCanonicalPersonId: number; seekerCanonicalPersonId: number;
  questionText: string; askedAt: string; replyDeadlineAt: string; questionIdempotencyKey: string; questionFingerprint: string;
  replyText: string | null; repliedAt: string | null; replyIdempotencyKey: string | null; replyFingerprint: string | null;
}
interface Outbox {
  questionId: string; operation: string; recipientCanonicalPersonId: number; status: string; attemptCount: number;
  leaseOwner: string | null; leaseExpiresAt: string | null; nextAttemptAt: string; sentAt: string | null;
  providerMessageId: string | null; failureCode: string | null; createdAt: string; updatedAt: string;
}

const byName = <T extends { name: string }>(rows: readonly T[]) => [...rows].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const refused = { errno: 3141 };
const checkFailed = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };
const duplicate = { code: "ER_DUP_ENTRY" };
const missingParent = { code: "ER_NO_REFERENCED_ROW_2" };
const referenced = { code: "ER_ROW_IS_REFERENCED_2" };
const PARENT_DDL: readonly string[] = [
  `CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  `CREATE TABLE referralRequests (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  `CREATE TABLE referralTransitionEvents (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`,
  `INSERT INTO canonicalPeople (id, preserved) VALUES (1,71),(2,72),(3,73),(4,74),(5,75),(6,76)`,
  `INSERT INTO referralRequests (id, preserved) VALUES (1,71),(2,72),(3,73),(4,74),(5,75),(6,76)`,
  `INSERT INTO referralTransitionEvents (id, preserved) VALUES (1,71),(2,72),(3,73),(4,74),(5,75),(6,76),(7,77),(8,78),(9,79),(10,80)`,
];

const uuidFor = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const hexFor = (n: number) => n.toString(16).padStart(64, "0");

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_pre_accept_questions\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_pre_accept_questions.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing pre-accept question migration");
  const sql = readFileSync(new URL(filename, directory), "utf8");
  return { filename, filenameNumber: Number(filename.slice(0, 4)), sql, sha256: createHash("sha256").update(sql).digest("hex") };
}

async function isolatedDatabase(run: (db: Connection, connect: () => Promise<Connection>) => Promise<void>, parentDdl: readonly string[] = PARENT_DDL) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Pre-accept question migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
  const database = `sw_clarify_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    for (const ddl of parentDdl) await db.query(ddl);
    await run(db, () => mysql.createConnection({ ...options, database }));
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
  const [triggers] = await db.query<NameRow[]>("SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()");
  expect(triggers).toEqual([]);
}

function question(db: Connection, changes: Partial<Question> = {}) {
  const row: Question = {
    questionId: QID, referralRequestId: 1, claimEventId: 1, referrerCanonicalPersonId: 1, seekerCanonicalPersonId: 2,
    questionText: "Are you open to relocating?", askedAt: AT, replyDeadlineAt: DEADLINE,
    questionIdempotencyKey: ASK_KEY, questionFingerprint: HEX,
    replyText: null, repliedAt: null, replyIdempotencyKey: null, replyFingerprint: null, ...changes,
  };
  return db.execute(
    `INSERT INTO ${QUESTIONS} (questionId,referralRequestId,claimEventId,referrerCanonicalPersonId,seekerCanonicalPersonId,questionText,askedAt,replyDeadlineAt,questionIdempotencyKey,questionFingerprint,replyText,repliedAt,replyIdempotencyKey,replyFingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [row.questionId, row.referralRequestId, row.claimEventId, row.referrerCanonicalPersonId, row.seekerCanonicalPersonId, row.questionText, row.askedAt, row.replyDeadlineAt, row.questionIdempotencyKey, row.questionFingerprint, row.replyText, row.repliedAt, row.replyIdempotencyKey, row.replyFingerprint],
  );
}

const answeredQuestion = (db: Connection, changes: Partial<Question> = {}) => question(db, {
  replyText: "Yes, I can relocate after my notice period.", repliedAt: REPLIED_AT,
  replyIdempotencyKey: REPLY_KEY, replyFingerprint: HEX_B, ...changes,
});

function outbox(db: Connection, changes: Partial<Outbox> = {}) {
  const row: Outbox = {
    questionId: QID, operation: "ask", recipientCanonicalPersonId: 2, status: "pending", attemptCount: 0,
    leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NEXT_ATTEMPT, sentAt: null,
    providerMessageId: null, failureCode: null, createdAt: AT, updatedAt: AT, ...changes,
  };
  return db.execute(
    `INSERT INTO ${OUTBOX} (questionId,operation,recipientCanonicalPersonId,status,attemptCount,leaseOwner,leaseExpiresAt,nextAttemptAt,sentAt,providerMessageId,failureCode,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [row.questionId, row.operation, row.recipientCanonicalPersonId, row.status, row.attemptCount, row.leaseOwner, row.leaseExpiresAt, row.nextAttemptAt, row.sentAt, row.providerMessageId, row.failureCode, row.createdAt, row.updatedAt],
  );
}

async function count(db: Connection, table: Table, where = "1=1", values: Array<string | number> = []) {
  const [rows] = await db.execute<CountRow[]>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, values);
  return rows[0]?.n;
}

async function populate(db: Connection) {
  await question(db);
  await answeredQuestion(db, { questionId: uuidFor(1), referralRequestId: 2, claimEventId: 2, referrerCanonicalPersonId: 3, seekerCanonicalPersonId: 4, questionIdempotencyKey: uuidFor(2), replyIdempotencyKey: uuidFor(3) });
  await outbox(db);
  await outbox(db, { operation: "reply", recipientCanonicalPersonId: 1, status: "sent", attemptCount: 1, sentAt: AT, updatedAt: AT });
}

test("discovery finds exactly one nonempty pre-accept question migration numbered 0162", () => {
  const { filename, filenameNumber, sql, sha256 } = migration();
  expect(filename).toMatch(/^\d{4}_pre_accept_questions\.sql$/);
  expect(filenameNumber).toBeGreaterThanOrEqual(162);
  expect(sql.trim()).not.toBe("");
  expect(sql).not.toMatch(/\b(?:DROP|TRUNCATE|RENAME)\s+(?:TABLE|DATABASE|COLUMN|INDEX)\b|\bDELETE\s+FROM\b/i);
  // Published checksum in docs/plans/TOP-ten-ten-gaps.md "Migration storage blueprint (0162)".
  expect(sha256).toBe("5ec19d865aee39af9e44c82682fd4c5dafbe1f55bd1273e12086d877e3db0331");
});

test("creates exactly both locked tables on a fresh schema, touches no parent, and replays unchanged", async () => {
  const sql = migration().sql;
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

test("replays twice over stored questions and outbox rows without changing a byte, in another session time zone", async () => {
  const sql = migration().sql;
  await isolatedDatabase(async db => {
    await db.query(sql);
    await populate(db);
    const before = await snapshot(db);
    expect(before.tables[QUESTIONS]?.rows).toHaveLength(2);
    expect(before.tables[OUTBOX]?.rows).toHaveLength(2);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("no database default supplies an id, request, claim, owner, text, deadline, key, fingerprint or time; only outbox status and attemptCount default", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await db.execute(
      `INSERT INTO ${QUESTIONS} (questionId,referralRequestId,claimEventId,referrerCanonicalPersonId,seekerCanonicalPersonId,questionText,askedAt,replyDeadlineAt,questionIdempotencyKey,questionFingerprint) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [QID, 1, 1, 1, 2, "Are you open to relocating?", AT, DEADLINE, ASK_KEY, HEX],
    );
    const [stored] = await db.query<QuestionRow[]>(`SELECT * FROM ${QUESTIONS}`);
    expect(stored).toEqual([{
      questionId: QID, referralRequestId: 1, claimEventId: 1, referrerCanonicalPersonId: 1, seekerCanonicalPersonId: 2,
      questionText: "Are you open to relocating?", askedAt: AT, replyDeadlineAt: DEADLINE, questionIdempotencyKey: ASK_KEY, questionFingerprint: HEX,
      replyText: null, repliedAt: null, replyIdempotencyKey: null, replyFingerprint: null,
    }]);
    const questionColumns = ["questionId", "referralRequestId", "claimEventId", "referrerCanonicalPersonId", "seekerCanonicalPersonId", "questionText", "askedAt", "replyDeadlineAt", "questionIdempotencyKey", "questionFingerprint"];
    const questionValues: Record<string, string | number> = { questionId: uuidFor(30), referralRequestId: 2, claimEventId: 2, referrerCanonicalPersonId: 3, seekerCanonicalPersonId: 4, questionText: "Designer", askedAt: AT, replyDeadlineAt: DEADLINE, questionIdempotencyKey: uuidFor(31), questionFingerprint: HEX_B };
    for (const omitted of questionColumns) {
      const columns = questionColumns.filter(column => column !== omitted);
      await expect(db.execute(`INSERT INTO ${QUESTIONS} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => questionValues[column] ?? null)), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    // MySQL gives a NOT NULL ENUM its first member when omitted, so an omitted
    // operation would silently read 'ask'. CLARIFY-backend must always bind it;
    // this pin makes that behaviour visible.
    await db.execute(`INSERT INTO ${OUTBOX} (questionId,recipientCanonicalPersonId,nextAttemptAt,createdAt,updatedAt) VALUES (?,?,?,?,?)`, [QID, 2, NEXT_ATTEMPT, AT, AT]);
    const [rows] = await db.query<OutboxRow[]>(`SELECT * FROM ${OUTBOX}`);
    expect(rows).toEqual([{ id: 1, questionId: QID, operation: "ask", recipientCanonicalPersonId: 2, status: "pending", attemptCount: 0, leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: NEXT_ATTEMPT, sentAt: null, providerMessageId: null, failureCode: null, createdAt: AT, updatedAt: AT }]);
    const outboxColumns = ["questionId", "recipientCanonicalPersonId", "nextAttemptAt", "createdAt", "updatedAt"];
    const outboxValues: Record<string, string | number> = { questionId: QID, recipientCanonicalPersonId: 1, nextAttemptAt: NEXT_ATTEMPT, createdAt: AT, updatedAt: AT };
    for (const omitted of outboxColumns) {
      const columns = outboxColumns.filter(column => column !== omitted);
      await expect(db.execute(`INSERT INTO ${OUTBOX} (operation,${columns.join(",")}) VALUES (?,${columns.map(() => "?").join(",")})`, ["reply", ...columns.map(column => outboxValues[column] ?? null)]), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
  });
});

test("text is byte-exact utf8mb4 with exact question/reply limits, and enum members are case-sensitive", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await question(db, { questionId: uuidFor(1), questionIdempotencyKey: uuidFor(2), questionText: "Senior Backend Engineer", referralRequestId: 2, claimEventId: 2 });
    await question(db, { questionId: uuidFor(3), questionIdempotencyKey: uuidFor(4), questionText: "senior backend engineer", referralRequestId: 3, claimEventId: 3 });
    expect(await count(db, QUESTIONS, "questionText = ?", ["Senior Backend Engineer"])).toBe(1);
    await question(db, { questionId: uuidFor(5), questionIdempotencyKey: uuidFor(6), questionText: "x".repeat(280), replyText: "y".repeat(500), repliedAt: REPLIED_AT, replyIdempotencyKey: uuidFor(7), replyFingerprint: HEX_B, referralRequestId: 4, claimEventId: 4, seekerCanonicalPersonId: 4 });
    const [stored] = await db.query<QuestionRow[]>(`SELECT questionText,replyText FROM ${QUESTIONS} WHERE CHAR_LENGTH(questionText) = 280`);
    expect(stored).toEqual([{ questionText: "x".repeat(280), replyText: "y".repeat(500) }]);
    await question(db, { questionId: uuidFor(8), questionIdempotencyKey: uuidFor(9), questionText: "क्या आप स्थान बदल सकते हैं? 🚀", referralRequestId: 5, claimEventId: 5 });
    const [multilingual] = await db.query<QuestionRow[]>(`SELECT questionText FROM ${QUESTIONS} WHERE questionId = ?`, [uuidFor(8)]);
    expect(multilingual).toEqual([{ questionText: "क्या आप स्थान बदल सकते हैं? 🚀" }]);
    await expect(question(db, { questionId: uuidFor(10), questionIdempotencyKey: uuidFor(11), questionText: "x".repeat(281), referralRequestId: 6, claimEventId: 6 })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(question(db, { questionId: uuidFor(12), questionIdempotencyKey: uuidFor(13), questionText: "ok", replyText: "y".repeat(501), repliedAt: REPLIED_AT, replyIdempotencyKey: uuidFor(14), replyFingerprint: HEX_B, referralRequestId: 6, claimEventId: 7 })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(question(db, { questionId: `${uuidFor(15)}0`, questionIdempotencyKey: uuidFor(16) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(outbox(db, { operation: "Ask" })).rejects.toMatchObject({ errno: 1265 });
    await expect(outbox(db, { operation: "other" })).rejects.toMatchObject({ errno: 1265 });
    await expect(outbox(db, { status: "PENDING" })).rejects.toMatchObject({ errno: 1265 });
    expect(await count(db, OUTBOX)).toBe(0);
  });
});

test("one question per referral request and claim event, including a three-worker concurrent race", async () => {
  await isolatedDatabase(async (db, connect) => {
    await db.query(migration().sql);
    await question(db);
    await expect(question(db, { questionId: uuidFor(1), questionIdempotencyKey: uuidFor(2) })).rejects.toMatchObject(duplicate);
    await expect(question(db, { questionId: uuidFor(3), questionIdempotencyKey: uuidFor(4) })).rejects.toMatchObject(duplicate);
    // A different claim on the same request, and the same claim id on another request, are independent rows.
    await question(db, { questionId: uuidFor(5), questionIdempotencyKey: uuidFor(6), claimEventId: 2 });
    await question(db, { questionId: uuidFor(7), questionIdempotencyKey: uuidFor(8), referralRequestId: 2 });
    expect(await count(db, QUESTIONS)).toBe(3);
    const outcomes = await Promise.all([0, 1, 2].map(async index => {
      const connection = await connect();
      try {
        await question(connection, { questionId: uuidFor(100 + index), questionIdempotencyKey: uuidFor(110 + index), referralRequestId: 3, claimEventId: 3 });
        return "inserted";
      } catch (error) { expect(error).toMatchObject(duplicate); return "duplicate"; }
      finally { await connection.end(); }
    }));
    expect(outcomes.sort()).toEqual(["duplicate", "duplicate", "inserted"]);
    expect(await count(db, QUESTIONS, "referralRequestId = 3 AND claimEventId = 3")).toBe(1);
  });
});

test("ask and reply idempotency keys are owner-bound and unique; a seeker's unanswered rows coexist with null reply keys", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await question(db);
    // Same referrer, same ask key, another claim: refused.
    await expect(question(db, { questionId: uuidFor(1), referralRequestId: 2, claimEventId: 2 })).rejects.toMatchObject(duplicate);
    // Another referrer may use the same key on an independent claim.
    await question(db, { questionId: uuidFor(2), claimEventId: 2, referrerCanonicalPersonId: 3, questionIdempotencyKey: ASK_KEY });
    // Seeker 2 replies with REPLY_KEY on the first question.
    await db.execute(`UPDATE ${QUESTIONS} SET replyText=?, repliedAt=?, replyIdempotencyKey=?, replyFingerprint=? WHERE questionId=?`, ["Yes, I can relocate.", REPLIED_AT, REPLY_KEY, HEX_B, QID]);
    // The same seeker cannot reuse REPLY_KEY on another question, while another seeker can.
    await question(db, { questionId: uuidFor(3), referralRequestId: 3, claimEventId: 3, questionIdempotencyKey: uuidFor(4) });
    await expect(db.execute(`UPDATE ${QUESTIONS} SET replyText=?, repliedAt=?, replyIdempotencyKey=?, replyFingerprint=? WHERE questionId=?`, ["Yes.", REPLIED_AT, REPLY_KEY, HEX_B, uuidFor(3)])).rejects.toMatchObject(duplicate);
    await question(db, { questionId: uuidFor(5), referralRequestId: 4, claimEventId: 4, seekerCanonicalPersonId: 4, questionIdempotencyKey: uuidFor(6) });
    await db.execute(`UPDATE ${QUESTIONS} SET replyText=?, repliedAt=?, replyIdempotencyKey=?, replyFingerprint=? WHERE questionId=?`, ["Yes.", REPLIED_AT, REPLY_KEY, HEX_B, uuidFor(5)]);
    // Seeker 2 can own several unanswered questions: NULL reply keys do not collide.
    await question(db, { questionId: uuidFor(7), referralRequestId: 5, claimEventId: 5, questionIdempotencyKey: uuidFor(8) });
    await question(db, { questionId: uuidFor(9), referralRequestId: 6, claimEventId: 6, questionIdempotencyKey: uuidFor(10) });
    expect(await count(db, QUESTIONS, "seekerCanonicalPersonId = 2 AND replyIdempotencyKey IS NULL")).toBe(4);
  });
});

test("UUID keys match the shared z.uuid shapes and fingerprints are lowercase 64-hex", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    const validIds = [uuidFor(1), "aBcDeF01-2345-4aBc-ABcD-aBcDeF012345", "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff"];
    for (const [index, questionId] of validIds.entries()) {
      await answeredQuestion(db, { questionId, questionIdempotencyKey: uuidFor(20 + index), replyIdempotencyKey: uuidFor(30 + index), referralRequestId: 1 + index, claimEventId: 1 + index });
    }
    expect(await count(db, QUESTIONS)).toBe(validIds.length);
    const invalidIds = ["not-a-uuid", "abcdef01-2345-0abc-8abc-abcdef012345", "abcdef01-2345-9abc-8abc-abcdef012345", "abcdef01-2345-4abc-7abc-abcdef012345", "abcdef01-2345-4abc-cabc-abcdef012345", "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF", "00000000-0000-0000-0000-00000000000A"];
    for (const [index, questionId] of invalidIds.entries()) {
      await expect(question(db, { questionId, questionIdempotencyKey: uuidFor(40 + index), referralRequestId: 1 + index, claimEventId: 1 + index }), questionId).rejects.toMatchObject(checkFailed);
    }
    await expect(question(db, { questionId: uuidFor(60), questionIdempotencyKey: "not-a-uuid", referralRequestId: 6, claimEventId: 6 })).rejects.toMatchObject(checkFailed);
    await expect(answeredQuestion(db, { questionId: uuidFor(61), questionIdempotencyKey: uuidFor(62), replyIdempotencyKey: "not-a-uuid", referralRequestId: 6, claimEventId: 7 })).rejects.toMatchObject(checkFailed);
    await expect(question(db, { questionId: uuidFor(63), questionIdempotencyKey: uuidFor(64), questionFingerprint: "A".repeat(64), referralRequestId: 6, claimEventId: 8 })).rejects.toMatchObject(checkFailed);
    await expect(question(db, { questionId: uuidFor(65), questionIdempotencyKey: uuidFor(66), questionFingerprint: "a".repeat(63), referralRequestId: 6, claimEventId: 9 })).rejects.toMatchObject(checkFailed);
    await expect(question(db, { questionId: uuidFor(67), questionIdempotencyKey: uuidFor(68), questionFingerprint: "g".repeat(64), referralRequestId: 6, claimEventId: 10 })).rejects.toMatchObject(checkFailed);
    await expect(answeredQuestion(db, { questionId: uuidFor(69), questionIdempotencyKey: uuidFor(70), replyIdempotencyKey: uuidFor(71), replyFingerprint: "B".repeat(64), referralRequestId: 6, claimEventId: 5 })).rejects.toMatchObject(checkFailed);
  });
});

test("reply text, time, key and fingerprint are all-null or all-set inside the half-open claim window without extension", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await question(db);
    // Reversed or extended deadlines are refused: no answer grace beyond 48 h from the ask.
    await expect(question(db, { questionId: uuidFor(1), questionIdempotencyKey: uuidFor(2), replyDeadlineAt: AT, referralRequestId: 2, claimEventId: 2 })).rejects.toMatchObject(checkFailed);
    await expect(question(db, { questionId: uuidFor(3), questionIdempotencyKey: uuidFor(4), replyDeadlineAt: "2026-12-19 10:00:00.001", referralRequestId: 2, claimEventId: 3 })).rejects.toMatchObject(checkFailed);
    // A one-millisecond remaining claim window is valid and accepts an immediate reply at askedAt.
    await answeredQuestion(db, { questionId: uuidFor(5), questionIdempotencyKey: uuidFor(6), replyDeadlineAt: "2026-12-17 10:00:00.001", repliedAt: AT, replyIdempotencyKey: uuidFor(7), referralRequestId: 2, claimEventId: 4 });
    // Partial reply states are refused one field at a time.
    const replyOnly: Partial<Question>[] = [
      { replyText: "Answer" }, { repliedAt: REPLIED_AT }, { replyIdempotencyKey: REPLY_KEY }, { replyFingerprint: HEX_B },
      { replyText: "Answer", repliedAt: REPLIED_AT, replyIdempotencyKey: REPLY_KEY },
      { replyText: "Answer", repliedAt: REPLIED_AT, replyFingerprint: HEX_B },
      { replyText: "Answer", replyIdempotencyKey: REPLY_KEY, replyFingerprint: HEX_B },
      { repliedAt: REPLIED_AT, replyIdempotencyKey: REPLY_KEY, replyFingerprint: HEX_B },
    ];
    for (const changes of replyOnly) {
      await expect(db.execute(`UPDATE ${QUESTIONS} SET replyText=?,repliedAt=?,replyIdempotencyKey=?,replyFingerprint=? WHERE questionId=?`, [changes.replyText ?? null, changes.repliedAt ?? null, changes.replyIdempotencyKey ?? null, changes.replyFingerprint ?? null, QID]), JSON.stringify(changes)).rejects.toMatchObject(checkFailed);
    }
    // Complete reply states at the window boundaries: before askedAt and at/after the deadline are refused;
    // immediately before the deadline is accepted.
    await expect(db.execute(`UPDATE ${QUESTIONS} SET replyText=?,repliedAt=?,replyIdempotencyKey=?,replyFingerprint=? WHERE questionId=?`, ["Yes.", "2026-12-17 09:59:59.999", REPLY_KEY, HEX_B, QID])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${QUESTIONS} SET replyText=?,repliedAt=?,replyIdempotencyKey=?,replyFingerprint=? WHERE questionId=?`, ["Yes.", DEADLINE, REPLY_KEY, HEX_B, QID])).rejects.toMatchObject(checkFailed);
    await db.execute(`UPDATE ${QUESTIONS} SET replyText=?,repliedAt=?,replyIdempotencyKey=?,replyFingerprint=? WHERE questionId=?`, ["Yes.", "2026-12-19 09:59:59.999", REPLY_KEY, HEX_B, QID]);
    const [stored] = await db.query<QuestionRow[]>(`SELECT replyText,repliedAt,replyIdempotencyKey,replyFingerprint FROM ${QUESTIONS} WHERE questionId=?`, [QID]);
    expect(stored).toEqual([{ replyText: "Yes.", repliedAt: "2026-12-19 09:59:59.999", replyIdempotencyKey: REPLY_KEY, replyFingerprint: HEX_B }]);
    // Clearing one half of a set reply is refused too.
    await expect(db.execute(`UPDATE ${QUESTIONS} SET replyText=NULL WHERE questionId=?`, [QID])).rejects.toMatchObject(checkFailed);
  });
});

test("participant owners are positive and distinct; parents restrict deletion and cascade only through the owning request and claim event", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await expect(question(db, { referralRequestId: 999 })).rejects.toMatchObject(missingParent);
    await expect(question(db, { claimEventId: 999 })).rejects.toMatchObject(missingParent);
    await expect(question(db, { referrerCanonicalPersonId: 999 })).rejects.toMatchObject(missingParent);
    await expect(question(db, { seekerCanonicalPersonId: 999 })).rejects.toMatchObject(missingParent);
    await expect(question(db, { seekerCanonicalPersonId: 1 })).rejects.toMatchObject(checkFailed);
    await expect(question(db, { referrerCanonicalPersonId: 0, seekerCanonicalPersonId: 0 })).rejects.toMatchObject(checkFailed);
    await question(db);
    await outbox(db);
    await expect(db.query("DELETE FROM canonicalPeople WHERE id=1")).rejects.toMatchObject(referenced);
    await expect(db.query("DELETE FROM canonicalPeople WHERE id=2")).rejects.toMatchObject(referenced);
    await expect(db.query("UPDATE canonicalPeople SET id=20 WHERE id=2")).rejects.toMatchObject(referenced);
    await expect(db.query("DELETE FROM referralTransitionEvents WHERE id=1")).resolves.toBeDefined();
    expect(await count(db, QUESTIONS)).toBe(0);
    expect(await count(db, OUTBOX)).toBe(0);
    // A separate question survives the deletion of another request and disappears
    // with its own request, taking its outbox obligation with it.
    await question(db, { questionId: uuidFor(1), questionIdempotencyKey: uuidFor(2), referralRequestId: 2, claimEventId: 2, referrerCanonicalPersonId: 3, seekerCanonicalPersonId: 4 });
    await outbox(db, { questionId: uuidFor(1), recipientCanonicalPersonId: 4 });
    await db.query("DELETE FROM referralRequests WHERE id=1");
    expect(await count(db, QUESTIONS)).toBe(1);
    expect(await count(db, OUTBOX)).toBe(1);
    await db.query("DELETE FROM referralRequests WHERE id=2");
    expect(await count(db, QUESTIONS)).toBe(0);
    expect(await count(db, OUTBOX)).toBe(0);
  });
});

test("outbox holds exactly one obligation per question operation, enforces lease/sent invariants and cascades from its question", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration().sql);
    await question(db);
    await question(db, { questionId: uuidFor(50), referralRequestId: 2, claimEventId: 2, referrerCanonicalPersonId: 3, questionIdempotencyKey: uuidFor(51) });
    await outbox(db);
    await outbox(db, { operation: "reply", recipientCanonicalPersonId: 1 });
    await expect(outbox(db)).rejects.toMatchObject(duplicate);
    await expect(outbox(db, { operation: "reply" })).rejects.toMatchObject(duplicate);
    await expect(outbox(db, { questionId: uuidFor(99) })).rejects.toMatchObject(missingParent);
    await expect(outbox(db, { questionId: uuidFor(50), recipientCanonicalPersonId: 999 })).rejects.toMatchObject(missingParent);
    await expect(outbox(db, { questionId: uuidFor(50), recipientCanonicalPersonId: 0 })).rejects.toMatchObject(checkFailed);
    // Lease and sent columns move together with the matching status.
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='leased' WHERE id=1`)).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='leased',leaseOwner=? WHERE id=1`, [LEASE])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='leased',leaseOwner=?,leaseExpiresAt=? WHERE id=1`, [LEASE, "2026-12-17 10:05:00.000"])).resolves.toBeDefined();
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='sent',sentAt=? WHERE id=1`, [AT])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='sent' WHERE id=1`)).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET leaseOwner=? WHERE id=2`, [LEASE])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET leaseExpiresAt=? WHERE id=2`, ["2026-12-17 10:05:00.000"])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='sent',leaseOwner=NULL,leaseExpiresAt=NULL,sentAt=?,attemptCount=attemptCount+1 WHERE id=1`, [AT])).resolves.toBeDefined();
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='failed',failureCode=? WHERE id=1`, ["provider_timeout"])).rejects.toMatchObject(checkFailed);
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='failed',sentAt=NULL,nextAttemptAt=?,attemptCount=attemptCount+1 WHERE id=1`, ["2026-12-17 10:15:00.000"])).resolves.toBeDefined();
    await expect(db.execute(`UPDATE ${OUTBOX} SET failureCode=? WHERE id=1`, ["x".repeat(81)])).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(db.execute(`UPDATE ${OUTBOX} SET providerMessageId=? WHERE id=1`, ["x".repeat(256)])).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(db.execute(`UPDATE ${OUTBOX} SET attemptCount=-1 WHERE id=1`)).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
    await expect(db.execute(`UPDATE ${OUTBOX} SET status='scheduled' WHERE id=1`)).rejects.toMatchObject({ errno: 1265 });
    expect(await count(db, OUTBOX)).toBe(2);
    await db.query("DELETE FROM preAcceptQuestions WHERE questionId=?", [QID]);
    expect(await count(db, OUTBOX)).toBe(0);
  });
});

test("an exact preAcceptQuestions left without the outbox keeps its rows and only the missing table is created", async () => {
  const sql = migration().sql;
  await isolatedDatabase(async db => {
    await db.query(sql);
    await populate(db);
    await db.query(`DROP TABLE ${OUTBOX}`);
    const before = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const after = await snapshot(db);
    expect(after.tables[QUESTIONS]).toEqual(before.tables[QUESTIONS]);
    for (const parent of PARENTS) expect(after.tables[parent]).toEqual(before.tables[parent]);
    expect(after.tables[OUTBOX]?.rows).toEqual([]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(after);
  });
});

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ["an extra questions column", `ALTER TABLE ${QUESTIONS} ADD COLUMN note VARCHAR(10) NULL`],
  ["a missing outbox column", `ALTER TABLE ${OUTBOX} DROP COLUMN failureCode`],
  ["a longer questionText", `ALTER TABLE ${QUESTIONS} MODIFY questionText VARCHAR(300) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`],
  ["a case-insensitive questionText collation", `ALTER TABLE ${QUESTIONS} MODIFY questionText VARCHAR(280) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL`],
  ["a different outbox table collation", `ALTER TABLE ${OUTBOX} DEFAULT COLLATE utf8mb4_unicode_ci`],
  ["a widened operation enum", `ALTER TABLE ${OUTBOX} MODIFY operation ENUM('ask','reply','other') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL`],
  ["a nullable outbox status", `ALTER TABLE ${OUTBOX} MODIFY status ENUM('pending','leased','sent','failed','unknown') CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL`],
  ["a changed outbox status default", `ALTER TABLE ${OUTBOX} ALTER status SET DEFAULT 'failed'`],
  ["a signed attemptCount", `ALTER TABLE ${OUTBOX} MODIFY attemptCount INT NOT NULL DEFAULT 0`],
  ["a database clock default", `ALTER TABLE ${OUTBOX} MODIFY createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)`],
  ["an ON UPDATE clock", `ALTER TABLE ${OUTBOX} MODIFY updatedAt DATETIME(3) NOT NULL ON UPDATE CURRENT_TIMESTAMP(3)`],
  ["a second-precision askedAt", `ALTER TABLE ${QUESTIONS} MODIFY askedAt DATETIME NOT NULL`],
  ["a wider questionFingerprint", `ALTER TABLE ${QUESTIONS} MODIFY questionFingerprint CHAR(65) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`],
  ["a case-insensitive questionFingerprint collation", `ALTER TABLE ${QUESTIONS} MODIFY questionFingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL`],
  ["a missing reply check", `ALTER TABLE ${QUESTIONS} DROP CHECK pre_accept_questions_reply_ck`],
  ["a relaxed window check", `ALTER TABLE ${QUESTIONS} DROP CHECK pre_accept_questions_window_ck, ADD CONSTRAINT pre_accept_questions_window_ck CHECK (replyDeadlineAt > askedAt)`],
  ["a relaxed ids check", `ALTER TABLE ${QUESTIONS} DROP CHECK pre_accept_questions_ids_ck, ADD CONSTRAINT pre_accept_questions_ids_ck CHECK (referralRequestId > 0)`],
  ["an extra questions check", `ALTER TABLE ${QUESTIONS} ADD CONSTRAINT pre_accept_questions_extra_ck CHECK (claimEventId > 0)`],
  ["a non-unique claim key", `ALTER TABLE ${QUESTIONS} DROP INDEX pre_accept_questions_claim_uq, ADD KEY pre_accept_questions_claim_uq (referralRequestId, claimEventId)`],
  ["a reordered claim key", `ALTER TABLE ${QUESTIONS} DROP FOREIGN KEY pre_accept_questions_request_fk, DROP INDEX pre_accept_questions_claim_uq, ADD UNIQUE KEY pre_accept_questions_claim_uq (claimEventId, referralRequestId)`],
  ["an extra questions index", `ALTER TABLE ${QUESTIONS} ADD KEY pre_accept_questions_key_idx (questionIdempotencyKey)`],
  ["an invisible claim key", `ALTER TABLE ${QUESTIONS} ALTER INDEX pre_accept_questions_claim_uq INVISIBLE`],
  ["a missing claim event key", `ALTER TABLE ${QUESTIONS} DROP FOREIGN KEY pre_accept_questions_claim_event_fk`],
  ["a cascading referrer key", `ALTER TABLE ${QUESTIONS} DROP FOREIGN KEY pre_accept_questions_referrer_fk; ALTER TABLE ${QUESTIONS} ADD CONSTRAINT pre_accept_questions_referrer_fk FOREIGN KEY (referrerCanonicalPersonId) REFERENCES canonicalPeople (id) ON DELETE CASCADE ON UPDATE RESTRICT`],
  ["a request key without ON UPDATE RESTRICT", `ALTER TABLE ${QUESTIONS} DROP FOREIGN KEY pre_accept_questions_request_fk; ALTER TABLE ${QUESTIONS} ADD CONSTRAINT pre_accept_questions_request_fk FOREIGN KEY (referralRequestId) REFERENCES referralRequests (id) ON DELETE CASCADE`],
  ["a renamed claim event key", `ALTER TABLE ${QUESTIONS} DROP FOREIGN KEY pre_accept_questions_claim_event_fk; ALTER TABLE ${QUESTIONS} ADD CONSTRAINT pre_accept_questions_event_fk FOREIGN KEY (claimEventId) REFERENCES referralTransitionEvents (id) ON DELETE CASCADE ON UPDATE RESTRICT`],
  ["an outbox question key without cascade", `ALTER TABLE ${OUTBOX} DROP FOREIGN KEY pre_accept_question_outbox_question_fk; ALTER TABLE ${OUTBOX} ADD CONSTRAINT pre_accept_question_outbox_question_fk FOREIGN KEY (questionId) REFERENCES preAcceptQuestions (questionId) ON DELETE RESTRICT ON UPDATE RESTRICT`],
  ["a non-unique outbox operation key", `ALTER TABLE ${OUTBOX} DROP INDEX pre_accept_question_outbox_operation_uq, ADD KEY pre_accept_question_outbox_operation_uq (questionId, operation)`],
  ["a reordered outbox operation key", `ALTER TABLE ${OUTBOX} DROP FOREIGN KEY pre_accept_question_outbox_question_fk, DROP INDEX pre_accept_question_outbox_operation_uq, ADD UNIQUE KEY pre_accept_question_outbox_operation_uq (operation, questionId)`],
  ["an extra outbox check", `ALTER TABLE ${OUTBOX} ADD CONSTRAINT pre_accept_question_outbox_attempts_ck CHECK (attemptCount <= 10)`],
  ["a MyISAM outbox table", `ALTER TABLE ${OUTBOX} DROP FOREIGN KEY pre_accept_question_outbox_question_fk; ALTER TABLE ${OUTBOX} DROP FOREIGN KEY pre_accept_question_outbox_recipient_fk; ALTER TABLE ${OUTBOX} ENGINE=MyISAM`],
  ["a table option", `ALTER TABLE ${QUESTIONS} STATS_PERSISTENT=0`],
  ["a trigger", `CREATE TRIGGER pre_accept_question_outbox_extra_tr BEFORE INSERT ON ${OUTBOX} FOR EACH ROW SET NEW.attemptCount = NEW.attemptCount`],
];

for (const [drift, statement] of DRIFTS) {
  test(`refuses an existing install with ${drift} and leaves it unchanged`, async () => {
    const sql = migration().sql;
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

test("refuses a drifted outbox table before creating the missing questions table", async () => {
  const sql = migration().sql;
  await isolatedDatabase(async db => {
    await db.query(sql);
    await populate(db);
    await db.query(`ALTER TABLE ${OUTBOX} DROP FOREIGN KEY pre_accept_question_outbox_question_fk`);
    await db.query(`DROP TABLE ${QUESTIONS}`);
    await db.query(`ALTER TABLE ${OUTBOX} MODIFY attemptCount BIGINT UNSIGNED NOT NULL DEFAULT 0`);
    const before = await snapshot(db);
    await expect(db.query(sql)).rejects.toMatchObject(refused);
    expect(await snapshot(db)).toEqual(before);
    expect(Object.keys(before.tables)).not.toContain(QUESTIONS);
  });
});

test("refuses a partial questions table left by an interrupted install and never completes it or adds the outbox", async () => {
  await isolatedDatabase(async db => {
    await db.query(`CREATE TABLE ${QUESTIONS} (questionId CHAR(36) NOT NULL PRIMARY KEY, referralRequestId INT NOT NULL, claimEventId INT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    const before = await snapshot(db);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(db.query(migration().sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("refuses to run with foreign key or unique checks switched off and creates nothing", async () => {
  for (const setting of ["foreign_key_checks", "unique_checks"]) {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await db.query(`SET SESSION ${setting}=0`);
      await expect(db.query(migration().sql), setting).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  }
});

const parentRows = (table: Parent, values: string) => `INSERT INTO \`${table}\` (id, preserved) VALUES ${values}`;
const PARENT_DRIFTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["a missing canonicalPeople table", [PARENT_DDL[1] ?? "", PARENT_DDL[2] ?? "", parentRows("referralRequests", "(1,71)"), parentRows("referralTransitionEvents", "(1,71)")]],
  ["a missing referralRequests table", [PARENT_DDL[0] ?? "", PARENT_DDL[2] ?? "", parentRows("canonicalPeople", "(1,71)"), parentRows("referralTransitionEvents", "(1,71)")]],
  ["a missing referralTransitionEvents table", [PARENT_DDL[0] ?? "", PARENT_DDL[1] ?? "", parentRows("canonicalPeople", "(1,71)"), parentRows("referralRequests", "(1,71)")]],
  ["an unsigned canonicalPeople key", [`CREATE TABLE canonicalPeople (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; ${PARENT_DDL[1] ?? ""}; ${PARENT_DDL[2] ?? ""}; ${parentRows("canonicalPeople", "(1,71)")}; ${parentRows("referralRequests", "(1,71)")}; ${parentRows("referralTransitionEvents", "(1,71)")}`]],
  ["a BIGINT referralRequests key", [`${PARENT_DDL[0] ?? ""}; CREATE TABLE referralRequests (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; ${PARENT_DDL[2] ?? ""}; ${parentRows("canonicalPeople", "(1,71)")}; ${parentRows("referralRequests", "(1,71)")}; ${parentRows("referralTransitionEvents", "(1,71)")}`]],
  ["a referralTransitionEvents id that is only a unique key", [`${PARENT_DDL[0] ?? ""}; ${PARENT_DDL[1] ?? ""}; CREATE TABLE referralTransitionEvents (rowId INT NOT NULL AUTO_INCREMENT PRIMARY KEY, id INT NOT NULL, preserved INT NOT NULL, UNIQUE KEY referral_transition_events_id_uq (id)) ENGINE=InnoDB; ${parentRows("canonicalPeople", "(1,71)")}; ${parentRows("referralRequests", "(1,71)")}; ${parentRows("referralTransitionEvents", "(1,71)")}`]],
  ["a MyISAM canonicalPeople table", [`CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=MyISAM; ${PARENT_DDL[1] ?? ""}; ${PARENT_DDL[2] ?? ""}; ${parentRows("referralRequests", "(1,71)")}; ${parentRows("referralTransitionEvents", "(1,71)")}`]],
];

for (const [drift, parentDdl] of PARENT_DRIFTS) {
  test(`refuses ${drift} and creates neither table`, async () => {
    await isolatedDatabase(async db => {
      const before = await snapshot(db);
      await expect(db.query(migration().sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    }, parentDdl);
  });
}
