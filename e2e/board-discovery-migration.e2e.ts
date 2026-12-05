import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// Read inside the scenario so a missing reservation is a test failure, not a discovery error.
const migration = () => readFileSync(new URL("../drizzle/deploy/0137_board_discovery.sql", import.meta.url), "utf8");
const at = "2026-12-05 01:02:03.123";
const later = "2026-12-06 01:02:03.987";
const maxSafe = "9007199254740991";
const unsafe = "9007199254740992";
const tables = ["boardDiscoveryCandidates", "boardDiscoveryMonths", "boardDiscoveryCursors", "boardDiscoverySources"] as const;
const owner = Buffer.from("00112233445566778899aabbccddeeff", "hex");
type Value = string | number | Buffer | null;
type Values = Record<string, Value>;

interface Column extends RowDataPacket {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  COLUMN_TYPE: string;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  EXTRA: string;
  COLLATION_NAME: string | null;
  GENERATION_EXPRESSION: string;
}
interface Index extends RowDataPacket {
  TABLE_NAME: string;
  INDEX_NAME: string;
  NON_UNIQUE: number;
  SEQ_IN_INDEX: number;
  COLUMN_NAME: string;
  SUB_PART: number | null;
  INDEX_TYPE: string;
  IS_VISIBLE: string;
}
interface Check extends RowDataPacket {
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  CHECK_CLAUSE: string;
  ENFORCED: string;
}
interface ForeignKey extends RowDataPacket {
  TABLE_NAME: string;
  CONSTRAINT_NAME: string;
  COLUMN_NAME: string;
  ORDINAL_POSITION: number;
  REFERENCED_TABLE_NAME: string;
  REFERENCED_COLUMN_NAME: string;
  UPDATE_RULE: string;
  DELETE_RULE: string;
}
interface Definition extends RowDataPacket { "Create Table": string }
interface Count extends RowDataPacket { count: number }
interface DatabaseTable extends RowDataPacket { TABLE_NAME: string; ENGINE: string; TABLE_COLLATION: string }

async function isolatedDatabase(run: (db: Connection, reconnect: () => Promise<Connection>, interruptAfterCreate: (sql: string, table: string) => Promise<Connection>) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Board discovery migration proof requires local MySQL");
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true,
    timezone: "Z", connectTimeout: 5_000,
  };
  const database = `sw_discovery_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  const reconnect = async () => {
    if (db) db.destroy();
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    return db;
  };
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    const initial = await reconnect();
    await initial.query("CREATE TABLE legacySentinel (id INT NOT NULL PRIMARY KEY, label VARCHAR(80) NOT NULL, observedAt DATETIME(3) NOT NULL) ENGINE=InnoDB");
    await initial.execute("INSERT INTO legacySentinel VALUES (1,'保留・sentinel',?)", [at]);
    const interruptAfterCreate = async (sql: string, table: string) => {
      if (!db) throw new Error("Missing isolated connection");
      const threadId = db.threadId;
      // CREATE commits, but the complete multi-statement response is withheld by SLEEP.
      // Kill from the independent local admin connection only after observing that commit.
      const interrupted = db.query(`${sql}; SELECT SLEEP(30)`).then(() => false, () => true);
      await expect.poll(async () => {
        const [rows] = await admin.execute<Count[]>("SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?", [database, table]);
        return rows[0]?.count;
      }).toBe(1);
      await admin.query(`KILL CONNECTION ${threadId}`);
      expect(await interrupted).toBe(true);
      return reconnect();
    };
    await run(initial, reconnect, interruptAfterCreate);
  } finally {
    try { if (db) db.destroy(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function insert(db: Connection, table: string, values: Values) {
  const keys = Object.keys(values);
  await db.execute(`INSERT INTO \`${table}\` (${keys.map(key => `\`${key}\``).join(",")}) VALUES (${keys.map(() => "?").join(",")})`, Object.values(values));
}
async function candidate(db: Connection, changes: Values = {}) {
  await insert(db, "boardDiscoveryCandidates", {
    source: "common_crawl", provider: "greenhouse", token: "fictional-board", boardUrl: "https://job-boards.greenhouse.io/fictional-board",
    firstSeen: at, lastSeen: at, nextEligibleAt: at, ...changes,
  });
}
const company: Values = { source: "wikidata", provider: null, token: null, boardUrl: null, domain: "fictional-discovery.com", name: "架空の会社 · Société fictive 🧭", entityId: "Q123" };
const proof: Values = { resolvedDomain: "fictional-discovery.com", resolvedName: "架空の会社", proofProvider: "greenhouse", proofToken: "fictional-board", proofBoardUrl: "https://job-boards.greenhouse.io/fictional-board" };
async function update(db: Connection, table: string, changes: Values) {
  const keys = Object.keys(changes);
  await db.execute(`UPDATE \`${table}\` SET ${keys.map(key => `\`${key}\`=?`).join(",")}`, Object.values(changes));
}
async function rejectedUpdate(db: Connection, table: string, changes: Values) {
  const before = await snapshot(db);
  await expect(update(db, table, changes)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  expect(await snapshot(db)).toEqual(before);
}
async function metadata(db: Connection) {
  const [columns] = await db.query<Column[]>("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,COLLATION_NAME,GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION");
  const [indexes] = await db.query<Index[]>("SELECT TABLE_NAME,INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME,SUB_PART,INDEX_TYPE,IS_VISIBLE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX");
  const [checks] = await db.query<Check[]>("SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,c.CHECK_CLAUSE,t.ENFORCED FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK' ORDER BY t.TABLE_NAME,t.CONSTRAINT_NAME");
  const [foreignKeys] = await db.query<ForeignKey[]>("SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.ORDINAL_POSITION,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.UPDATE_RULE,r.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION");
  return { columns, indexes, checks, foreignKeys };
}
async function snapshot(db: Connection) {
  const [existing] = await db.query<DatabaseTable[]>("SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  const rows: Record<string, RowDataPacket[]> = {};
  const definitions: Record<string, Definition[]> = {};
  for (const { TABLE_NAME: table } of existing) {
    const quoted = `\`${table.replaceAll("`", "``")}\``;
    [rows[table]] = await db.query<RowDataPacket[]>(`SELECT * FROM ${quoted} ORDER BY 1,2`);
    [definitions[table]] = await db.query<Definition[]>(`SHOW CREATE TABLE ${quoted}`);
  }
  return { existing, rows, definitions, ...await metadata(db) };
}

const sourceType = "enum('common_crawl','wikidata')";
const errorType = "enum('policy_disallowed','http_403','http_429','http_503','network','invalid_schema','over_cap','storage','identity_conflict','no_proof')";
// Independent blueprint: type, nullability and default; no migration-text-derived expectations.
const expectedColumns: Record<string, Record<string, readonly [string, boolean, string | null]>> = {
  boardDiscoveryCandidates: {
    id: ["bigint unsigned", false, null], source: [sourceType, false, null], provider: ["varchar(20)", true, null], token: ["varchar(63)", true, null], boardUrl: ["varchar(2000)", true, null],
    domain: ["varchar(255)", true, null], name: ["varchar(160)", true, null], entityId: ["varchar(21)", true, null], employeeCount: ["bigint unsigned", true, null], conflictBoardUrl: ["varchar(2000)", true, null], conflictEntityId: ["varchar(21)", true, null],
    firstSeen: ["datetime(3)", false, null], lastSeen: ["datetime(3)", false, null], lastTriedMonth: ["char(7)", true, null], nextEligibleAt: ["datetime(3)", false, null], outcome: ["enum('pending','proving','proven','no_proof','source_unavailable','identity_conflict')", false, "pending"],
    liveJobCount: ["int unsigned", true, null], liveJobObservedAt: ["datetime(3)", true, null], resolvedDomain: ["varchar(255)", true, null], resolvedName: ["varchar(160)", true, null], proofProvider: ["varchar(20)", true, null], proofToken: ["varchar(63)", true, null], proofBoardUrl: ["varchar(2000)", true, null],
    leaseOwner: ["binary(16)", true, null], leaseUntil: ["datetime(3)", true, null], fence: ["bigint unsigned", false, "0"], lastError: [errorType, true, null],
  },
  boardDiscoveryMonths: { source: [sourceType, false, null], month: ["char(7)", false, null], requestsUsed: ["smallint unsigned", false, "0"] },
  boardDiscoveryCursors: {
    source: [sourceType, false, null], month: ["char(7)", false, null], scope: ["varchar(80)", false, null], collectionId: ["char(15)", true, null], collectionEndpoint: ["varchar(100)", true, null], totalPages: ["bigint unsigned", true, null], nextPage: ["bigint unsigned", false, "0"], dataDispatches: ["tinyint unsigned", false, "0"], retryCount: ["tinyint unsigned", false, "0"], version: ["bigint unsigned", false, "0"], state: ["enum('pending','reading','complete','capped','source_unavailable')", false, "pending"],
  },
  boardDiscoverySources: {
    source: [sourceType, false, null], leaseOwner: ["binary(16)", true, null], leaseUntil: ["datetime(3)", true, null], fence: ["bigint unsigned", false, "0"], nextDispatchAt: ["datetime(3)", false, null], backoffUntil: ["datetime(3)", true, null], requestSequence: ["bigint unsigned", false, "0"], inflightMonth: ["char(7)", true, null], inflightScope: ["varchar(80)", true, null], inflightPage: ["bigint unsigned", true, null], inflightKind: ["enum('metadata','count','page')", true, null], lastError: [errorType, true, null],
  },
};

function indexShapes(indexes: Index[], table: string) {
  const grouped = new Map<string, { unique: boolean; columns: string[] }>();
  for (const index of indexes.filter(index => index.TABLE_NAME === table)) {
    expect(index).toMatchObject({ SUB_PART: null, INDEX_TYPE: "BTREE", IS_VISIBLE: "YES" });
    const entry = grouped.get(index.INDEX_NAME) ?? { unique: index.NON_UNIQUE === 0, columns: [] };
    entry.columns.push(index.COLUMN_NAME);
    grouped.set(index.INDEX_NAME, entry);
  }
  return [...grouped.values()];
}

test("empty migration applies twice with exact four-table metadata and no seeded budget", async () => {
  await isolatedDatabase(async db => {
    const legacy = await snapshot(db);
    await db.query(migration());
    const first = await snapshot(db);
    await db.query(migration());
    expect(await snapshot(db)).toEqual(first);
    expect(first.rows.legacySentinel).toEqual(legacy.rows.legacySentinel);
    expect(first.definitions.legacySentinel).toEqual(legacy.definitions.legacySentinel);
    expect(first.existing.map(row => row.TABLE_NAME).sort()).toEqual([...tables, "legacySentinel"].sort());
    for (const table of tables) {
      expect(first.rows[table]).toEqual([]);
      expect(first.existing.find(row => row.TABLE_NAME === table)?.ENGINE).toBe("InnoDB");
      const actual = first.columns.filter(column => column.TABLE_NAME === table);
      expect(actual.map(column => column.COLUMN_NAME)).toEqual(Object.keys(expectedColumns[table] ?? {}));
      for (const column of actual) {
        const expected = expectedColumns[table]?.[column.COLUMN_NAME];
        expect([column.COLUMN_TYPE, column.IS_NULLABLE === "YES", column.COLUMN_DEFAULT]).toEqual(expected);
        expect(column.EXTRA).toBe(column.COLUMN_NAME === "id" ? "auto_increment" : "");
        expect(column.GENERATION_EXPRESSION).toBe("");
        if (/^(?:var)?char\(/.test(column.COLUMN_TYPE)) {
          if (["name", "resolvedName"].includes(column.COLUMN_NAME)) expect(column.COLLATION_NAME).toMatch(/^utf8mb4_/);
          else expect(column.COLLATION_NAME).toBe("ascii_bin");
        }
      }
    }
    expect(indexShapes(first.indexes, tables[0])).toEqual(expect.arrayContaining([
      { unique: true, columns: ["id"] }, { unique: true, columns: ["provider", "token"] }, { unique: true, columns: ["domain"] }, { unique: false, columns: ["outcome", "nextEligibleAt", "id"] },
    ]));
    expect(indexShapes(first.indexes, tables[1])).toEqual([{ unique: true, columns: ["source", "month"] }]);
    expect(indexShapes(first.indexes, tables[2])).toEqual([{ unique: true, columns: ["source", "month", "scope"] }]);
    expect(indexShapes(first.indexes, tables[3])).toEqual([{ unique: true, columns: ["source"] }]);
    expect(first.foreignKeys.map(key => [key.TABLE_NAME, key.COLUMN_NAME, key.REFERENCED_TABLE_NAME, key.REFERENCED_COLUMN_NAME, key.DELETE_RULE, key.UPDATE_RULE])).toEqual([
      [tables[2], "source", tables[1], "source", "RESTRICT", "RESTRICT"], [tables[2], "month", tables[1], "month", "RESTRICT", "RESTRICT"],
    ]);
    for (const table of tables) expect(first.checks.some(check => check.TABLE_NAME === table)).toBe(true);
    expect(first.checks.every(check => check.ENFORCED === "YES" && !/^\(?1\)?$/.test(check.CHECK_CLAUSE))).toBe(true);
  });
});

test("populated apply twice preserves all seven board variants, Unicode companies, defaults and milliseconds", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const variants = [
      ["greenhouse", "https://job-boards.greenhouse.io/fictional-board"], ["lever", "https://jobs.lever.co/fictional-board"], ["ashby", "https://jobs.ashbyhq.com/fictional-board"], ["workable", "https://apply.workable.com/fictional-board/"], ["personio", "https://fictional-board.jobs.personio.de"], ["teamtailor", "https://fictional-board.teamtailor.com"], ["recruitee", "https://fictional-board.recruitee.com"],
    ];
    for (const [provider, boardUrl] of variants) await candidate(db, { provider: provider ?? null, boardUrl: boardUrl ?? null });
    await candidate(db, { ...company, employeeCount: maxSafe, lastSeen: later, lastTriedMonth: "2026-12" });
    await insert(db, tables[1], { source: "common_crawl", month: "2026-12" });
    await insert(db, tables[2], { source: "common_crawl", month: "2026-12", scope: "personio-de" });
    await insert(db, tables[3], { source: "common_crawl", nextDispatchAt: at });
    const before = await snapshot(db);
    expect(before.rows.boardDiscoveryCandidates?.[0]).toMatchObject({ id: 1, outcome: "pending", fence: 0, firstSeen: at, lastSeen: at, nextEligibleAt: at, liveJobCount: null, liveJobObservedAt: null, leaseOwner: null, leaseUntil: null, lastError: null });
    expect(before.rows.boardDiscoveryCandidates?.[7]).toMatchObject({ name: company.name, employeeCount: Number.MAX_SAFE_INTEGER, lastSeen: later });
    expect(before.rows.boardDiscoveryMonths).toEqual([{ source: "common_crawl", month: "2026-12", requestsUsed: 0 }]);
    expect(before.rows.boardDiscoveryCursors?.[0]).toMatchObject({ nextPage: 0, dataDispatches: 0, retryCount: 0, version: 0, state: "pending", collectionId: null, totalPages: null });
    expect(before.rows.boardDiscoverySources?.[0]).toMatchObject({ fence: 0, requestSequence: 0, nextDispatchAt: at, backoffUntil: null, inflightKind: null });
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("candidate source branches reject incomplete, empty, cross-branch and malformed identities", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await candidate(db);
    const invalidBoardChanges: Values[] = [
      { provider: null }, { token: null }, { boardUrl: null }, { provider: "bamboohr" }, { provider: "" }, { token: "" }, { boardUrl: "" },
      { domain: "fictional-discovery.com" }, { name: "Wrong branch" }, { entityId: "Q123" }, { employeeCount: 1 }, { conflictEntityId: "Q456" },
      ...["Uppercase", "has_under", "has.dot", "-leading", "with space", "a".repeat(64)].map(token => ({ token })),
      ...["www", "api", "app", "apply", "jobs", "careers", "help", "support", "status", "blog", "static", "cdn", "assets", "login", "embed", "j", "v0", "v1", "posting-api", "postings"].map(token => ({ token })),
    ];
    for (const changes of invalidBoardChanges) {
      if (changes.token === "a".repeat(64)) {
        await expect(update(db, tables[0], changes)).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
      } else await rejectedUpdate(db, tables[0], changes);
    }
    const beforeNonAscii = await snapshot(db);
    await expect(update(db, tables[0], { token: "é" })).rejects.toMatchObject({
      code: expect.stringMatching(/^(ER_IMPOSSIBLE_STRING_CONVERSION|ER_TRUNCATED_WRONG_VALUE_FOR_FIELD)$/),
    });
    expect(await snapshot(db)).toEqual(beforeNonAscii);
    // Published token grammar allows a trailing hyphen; exact URL roots remain a Zod duty.
    await update(db, tables[0], { token: "a-", boardUrl: "https://job-boards.greenhouse.io/a-" });
    await update(db, tables[0], company);
    const invalidCompanyChanges: Values[] = [
      { domain: null }, { name: null }, { entityId: null }, { domain: "" }, { name: "" }, { entityId: "" }, { name: "   " },
      { provider: "lever" }, { token: "fictional" }, { boardUrl: "https://jobs.lever.co/fictional" }, { conflictBoardUrl: "https://jobs.lever.co/other" },
      ...["Q0", "Q01", "q1", "Q-1", "Q1x", "Q 1"].map(entityId => ({ entityId })),
      ...["UPPER.com", "localhost", "fictional.test", "fictional.example", "fictional.invalid", "fictional.local", "fictional.internal", "fictional.onion", "fictional.arpa", "https://fictional.com", "fictional.com/", "a..com", "-fictional.com"].map(domain => ({ domain })),
    ];
    for (const changes of invalidCompanyChanges) await rejectedUpdate(db, tables[0], changes);
    await update(db, tables[0], { entityId: `Q${"9".repeat(20)}`, employeeCount: 0 });
    await expect(update(db, tables[0], { entityId: `Q${"9".repeat(21)}` })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await expect(update(db, tables[0], { name: "名".repeat(161) })).rejects.toMatchObject({ code: "ER_DATA_TOO_LONG" });
    await update(db, tables[0], { name: "名".repeat(160) });
  });
});

test("candidate leases, complete proof intents, observations, month and conflict invariants are enforced", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await candidate(db);
    const invalidStateChanges: Values[] = [
      { firstSeen: later }, { lastTriedMonth: "2026-00" }, { lastTriedMonth: "2026-13" }, { lastTriedMonth: "26-12" },
      { leaseOwner: owner }, { leaseUntil: later }, { outcome: "proving" }, { liveJobCount: 0 }, { liveJobObservedAt: at },
      { resolvedDomain: "fictional-discovery.com" }, { outcome: "proven" }, { ...proof, proofProvider: "lever" }, { ...proof, proofToken: "other" }, { ...proof, proofBoardUrl: "https://job-boards.greenhouse.io/other" },
      { outcome: "identity_conflict" }, { conflictBoardUrl: "https://other.jobs.personio.com" }, { outcome: "identity_conflict", conflictBoardUrl: "https://job-boards.greenhouse.io/fictional-board" },
    ];
    for (const changes of invalidStateChanges) await rejectedUpdate(db, tables[0], changes);
    await update(db, tables[0], { outcome: "proving", leaseOwner: owner, leaseUntil: later, fence: 1, liveJobCount: 0, liveJobObservedAt: at });
    const [leased] = await db.query<RowDataPacket[]>("SELECT outcome,HEX(leaseOwner) AS owner,leaseUntil,liveJobCount,liveJobObservedAt FROM boardDiscoveryCandidates");
    expect(leased).toEqual([{ outcome: "proving", owner: owner.toString("hex").toUpperCase(), leaseUntil: later, liveJobCount: 0, liveJobObservedAt: at }]);
    await update(db, tables[0], { ...proof, outcome: "proven", leaseOwner: null, leaseUntil: null });
    const [proven] = await db.query<RowDataPacket[]>("SELECT outcome,resolvedDomain,resolvedName,proofProvider,proofToken,proofBoardUrl FROM boardDiscoveryCandidates");
    expect(proven).toEqual([{ outcome: "proven", ...proof }]);
    for (const key of Object.keys(proof)) await rejectedUpdate(db, tables[0], { [key]: null });
    await rejectedUpdate(db, tables[0], { outcome: "identity_conflict", conflictBoardUrl: "https://job-boards.greenhouse.io/other" });
    await update(db, tables[0], { ...Object.fromEntries(Object.keys(proof).map(key => [key, null])), outcome: "identity_conflict", conflictBoardUrl: "https://job-boards.greenhouse.io/other", lastError: "identity_conflict" });
    await db.query("DELETE FROM boardDiscoveryCandidates");
    await candidate(db, company);
    await rejectedUpdate(db, tables[0], { ...proof, resolvedDomain: "other-discovery.com", outcome: "proven" });
    const invalidProofChanges: Values[] = [{ ...proof, proofProvider: "bamboohr" }, { ...proof, proofToken: "jobs" }, { ...proof, proofToken: "Uppercase" }, { ...proof, proofToken: "" }, { ...proof, resolvedName: "" }, { ...proof, proofBoardUrl: "" }, { ...proof, resolvedDomain: "UPPER.com" }];
    for (const changes of invalidProofChanges) await rejectedUpdate(db, tables[0], changes);
    await update(db, tables[0], { ...proof, outcome: "proven" });
    await update(db, tables[0], { ...Object.fromEntries(Object.keys(proof).map(key => [key, null])), outcome: "identity_conflict", conflictEntityId: "Q456" });
    await rejectedUpdate(db, tables[0], { conflictEntityId: "Q123" });
    await rejectedUpdate(db, tables[0], { conflictEntityId: "Q0" });
    await rejectedUpdate(db, tables[0], { leaseOwner: owner, leaseUntil: later });
  });
});

test("provider-token and domain uniqueness reject collisions while regional and entity conflicts remain representable", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await candidate(db, { provider: "personio", boardUrl: "https://fictional-board.jobs.personio.de" });
    const before = await snapshot(db);
    await expect(candidate(db, { provider: "personio", boardUrl: "https://fictional-board.jobs.personio.com" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    expect((await snapshot(db)).rows).toEqual(before.rows);
    await update(db, tables[0], { outcome: "identity_conflict", conflictBoardUrl: "https://fictional-board.jobs.personio.com", lastError: "identity_conflict" });
    await candidate(db, { provider: "lever", boardUrl: "https://jobs.lever.co/fictional-board" });
    await candidate(db, company);
    await expect(candidate(db, { ...company, entityId: "Q456" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await db.execute("UPDATE boardDiscoveryCandidates SET outcome='identity_conflict',conflictEntityId='Q456' WHERE domain=?", [company.domain]);
    const [rows] = await db.query<RowDataPacket[]>("SELECT provider,boardUrl,conflictBoardUrl,domain,entityId,conflictEntityId,outcome FROM boardDiscoveryCandidates ORDER BY id");
    expect(rows[0]).toMatchObject({ provider: "personio", boardUrl: "https://fictional-board.jobs.personio.de", conflictBoardUrl: "https://fictional-board.jobs.personio.com", outcome: "identity_conflict" });
    expect(rows[2]).toMatchObject({ domain: company.domain, entityId: "Q123", conflictEntityId: "Q456", outcome: "identity_conflict" });
    // These are representable durable states, not SQL implementing runtime enqueue/conflict promotion.
  });
});

test("writable BIGINTs enforce safe bounds and an AUTO_INCREMENT identity round-trips the safe boundary", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await candidate(db, { ...company, id: maxSafe });
    const [identity] = await db.query<RowDataPacket[]>("SELECT id FROM boardDiscoveryCandidates");
    expect(identity).toEqual([{ id: Number.MAX_SAFE_INTEGER }]);
    // MySQL forbids CHECK references to AUTO_INCREMENT columns. Generated ids must
    // be validated fail-closed by the future strict store/read boundary instead.
    await insert(db, tables[1], { source: "common_crawl", month: "2026-12" });
    await insert(db, tables[2], { source: "common_crawl", month: "2026-12", scope: "personio-de" });
    await insert(db, tables[3], { source: "common_crawl", nextDispatchAt: at, inflightMonth: "2026-12", inflightScope: "personio-de", inflightKind: "page", inflightPage: 0 });
    for (const [table, columns] of [
      [tables[0], ["employeeCount", "fence"]], [tables[2], ["totalPages", "nextPage", "version"]], [tables[3], ["fence", "requestSequence", "inflightPage"]],
    ] as const) {
      if (table === tables[2]) await update(db, table, { totalPages: maxSafe });
      for (const column of columns) {
        await update(db, table, { [column]: maxSafe });
        await rejectedUpdate(db, table, { [column]: unsafe });
      }
    }
    await expect(update(db, tables[0], { employeeCount: -1 })).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
    await expect(update(db, tables[0], { liveJobCount: -1 })).rejects.toMatchObject({ code: "ER_WARN_DATA_OUT_OF_RANGE" });
  });
});

async function seedTraversal(db: Connection) {
  await insert(db, tables[1], { source: "common_crawl", month: "2026-12" });
  await insert(db, tables[2], { source: "common_crawl", month: "2026-12", scope: "personio-de" });
  await insert(db, tables[3], { source: "common_crawl", nextDispatchAt: at, backoffUntil: later, lastError: "http_429" });
}

test("month and cursor keys, FK restriction, request/page/retry budgets and collection pairs enforce bounds", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    for (const month of ["2026-00", "2026-13", "2026-1", "abcd-12", "2026/12"]) {
      await expect(insert(db, tables[1], { source: "common_crawl", month })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    }
    await expect(insert(db, tables[2], { source: "common_crawl", month: "2026-12", scope: "personio-de" })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await seedTraversal(db);
    await expect(insert(db, tables[1], { source: "common_crawl", month: "2026-12" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insert(db, tables[2], { source: "common_crawl", month: "2026-12", scope: "personio-de" })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.query("DELETE FROM boardDiscoveryMonths")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("UPDATE boardDiscoveryMonths SET month='2027-01'")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await update(db, tables[1], { requestsUsed: 100 });
    await rejectedUpdate(db, tables[1], { requestsUsed: 101 });
    const invalidCursorChanges: Values[] = [{ scope: "" }, { collectionId: "CC-MAIN-2026-47" }, { collectionEndpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index" }, { dataDispatches: 11 }, { retryCount: 4 }];
    for (const changes of invalidCursorChanges) await rejectedUpdate(db, tables[2], changes);
    await update(db, tables[2], { collectionId: "CC-MAIN-2026-47", collectionEndpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index", totalPages: 10, nextPage: 10, dataDispatches: 10, retryCount: 3, version: 7, state: "capped" });
    await rejectedUpdate(db, tables[2], { nextPage: 11 });
    await rejectedUpdate(db, tables[2], { collectionId: null });
    await rejectedUpdate(db, tables[2], { collectionEndpoint: "" });
    await update(db, tables[2], { totalPages: 0, nextPage: 0, state: "complete" });
  });
});

test("source lease/inflight pairs and all inflight kinds preserve deployment-wide backoff across month creation", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await seedTraversal(db);
    const invalidInflightChanges: Values[] = [
      { leaseOwner: owner }, { leaseUntil: later }, { inflightMonth: "2026-12" }, { inflightScope: "personio-de" }, { inflightKind: "metadata" }, { inflightPage: 0 },
      { inflightMonth: "2026-12", inflightScope: "personio-de", inflightKind: "page" },
      { inflightMonth: "2026-12", inflightScope: "personio-de", inflightKind: "count", inflightPage: 1 },
      { inflightMonth: "2026-13", inflightScope: "personio-de", inflightKind: "metadata" },
      { inflightMonth: "2026-12", inflightScope: "", inflightKind: "metadata" },
    ];
    for (const changes of invalidInflightChanges) await rejectedUpdate(db, tables[3], changes);
    for (const kind of ["metadata", "count", "page"]) {
      await update(db, tables[3], { leaseOwner: owner, leaseUntil: later, fence: 8, requestSequence: 12, inflightMonth: "2026-12", inflightScope: "personio-de", inflightKind: kind, inflightPage: kind === "page" ? 0 : null });
      const [rows] = await db.query<RowDataPacket[]>("SELECT inflightKind,inflightPage,leaseUntil,nextDispatchAt,backoffUntil,lastError FROM boardDiscoverySources");
      expect(rows).toEqual([{ inflightKind: kind, inflightPage: kind === "page" ? 0 : null, leaseUntil: later, nextDispatchAt: at, backoffUntil: later, lastError: "http_429" }]);
    }
    const before = (await snapshot(db)).rows.boardDiscoverySources;
    await insert(db, tables[1], { source: "common_crawl", month: "2027-01" });
    await insert(db, tables[2], { source: "common_crawl", month: "2027-01", scope: "personio-de" });
    await db.query(migration());
    expect((await snapshot(db)).rows.boardDiscoverySources).toEqual(before);
    const [months] = await db.query<RowDataPacket[]>("SELECT month,requestsUsed FROM boardDiscoveryMonths ORDER BY month");
    expect(months).toEqual([{ month: "2026-12", requestsUsed: 0 }, { month: "2027-01", requestsUsed: 0 }]);
  });
});

test("committed partial creation with lost response replays safely on a new connection", async () => {
  await isolatedDatabase(async (db, reconnect, interruptAfterCreate) => {
    await db.query(migration());
    const [definition] = await db.query<Definition[]>("SHOW CREATE TABLE boardDiscoveryCandidates");
    const create = definition[0]?.["Create Table"];
    if (!create) throw new Error("Missing candidate CREATE statement");
    await db.query("DROP TABLE boardDiscoveryCursors,boardDiscoverySources,boardDiscoveryCandidates,boardDiscoveryMonths");
    db = await interruptAfterCreate(create, tables[0]);
    await candidate(db, { lastTriedMonth: "2026-12", fence: 9, nextEligibleAt: later, outcome: "no_proof", lastError: "no_proof" });
    const preserved = (await snapshot(db)).rows;
    await db.query(migration());
    const completed = await snapshot(db);
    expect(completed.rows.boardDiscoveryCandidates).toEqual(preserved.boardDiscoveryCandidates);
    expect(completed.rows.legacySentinel).toEqual(preserved.legacySentinel);
    db = await reconnect();
    await db.query(migration());
    expect(await snapshot(db)).toEqual(completed);
  });
});

async function chooseIndex(db: Connection, table: string, columns: string[]) {
  const { indexes } = await metadata(db);
  const names = [...new Set(indexes.filter(index => index.TABLE_NAME === table).map(index => index.INDEX_NAME))];
  const name = names.find(name => indexes.filter(index => index.TABLE_NAME === table && index.INDEX_NAME === name).map(index => index.COLUMN_NAME).join(",") === columns.join(","));
  if (!name) throw new Error(`Missing expected index ${table}(${columns.join(",")})`);
  return name;
}
async function chooseCheck(db: Connection, table: string, column: string) {
  const { checks } = await metadata(db);
  const check = checks.find(check => check.TABLE_NAME === table && check.CHECK_CLAUSE.includes(column));
  if (!check) throw new Error(`Missing expected CHECK for ${table}.${column}`);
  return check.CONSTRAINT_NAME;
}

const driftCases: ReadonlyArray<readonly [string, (db: Connection) => Promise<void>]> = [
  ["table engine", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates ENGINE=MyISAM"); }],
  ["table collation", async db => { await db.query("ALTER TABLE boardDiscoverySources DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"); }],
  ["column order", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates MODIFY nextEligibleAt DATETIME(3) NOT NULL FIRST"); }],
  ["extra index", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates ADD INDEX invented (lastSeen)"); }],
  ["missing index", async db => { const name = await chooseIndex(db, tables[0], ["outcome", "nextEligibleAt", "id"]); await db.query(`ALTER TABLE boardDiscoveryCandidates DROP INDEX \`${name}\``); }],
  ["invisible index", async db => { const name = await chooseIndex(db, tables[0], ["outcome", "nextEligibleAt", "id"]); await db.query(`ALTER TABLE boardDiscoveryCandidates ALTER INDEX \`${name}\` INVISIBLE`); }],
  ["missing check", async db => { const name = await chooseCheck(db, tables[1], "requestsUsed"); await db.query(`ALTER TABLE boardDiscoveryMonths DROP CHECK \`${name}\``); }],
  ["missing foreign key", async db => {
    const { foreignKeys } = await metadata(db);
    const key = foreignKeys.find(key => key.TABLE_NAME === tables[2]);
    if (!key) throw new Error("Missing cursor foreign key");
    await db.query(`ALTER TABLE boardDiscoveryCursors DROP FOREIGN KEY \`${key.CONSTRAINT_NAME}\``);
  }],
  ["column type", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates MODIFY liveJobCount BIGINT UNSIGNED NULL"); }],
  ["datetime precision", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates MODIFY nextEligibleAt DATETIME NOT NULL"); }],
  ["nullability", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates MODIFY nextEligibleAt DATETIME(3) NULL"); }],
  ["invented default", async db => { await db.query("ALTER TABLE boardDiscoveryMonths ALTER requestsUsed SET DEFAULT 1"); }],
  ["column charset/collation", async db => { await db.query("ALTER TABLE boardDiscoveryCandidates MODIFY boardUrl VARCHAR(2000) CHARACTER SET ascii COLLATE ascii_general_ci NULL"); }],
  ["extra column", async db => { await db.query("ALTER TABLE boardDiscoverySources ADD invented INT NULL"); }],
  ["automatic timestamp update", async db => { await db.query("ALTER TABLE boardDiscoverySources MODIFY nextDispatchAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)"); }],
  ["unique index", async db => { const name = await chooseIndex(db, tables[0], ["provider", "token"]); await db.query(`ALTER TABLE boardDiscoveryCandidates DROP INDEX \`${name}\`, ADD KEY \`${name}\` (provider,token)`); }],
  ["index column order", async db => { const name = await chooseIndex(db, tables[0], ["outcome", "nextEligibleAt", "id"]); await db.query(`ALTER TABLE boardDiscoveryCandidates DROP INDEX \`${name}\`, ADD KEY \`${name}\` (nextEligibleAt,outcome,id)`); }],
  ["index prefix", async db => { const name = await chooseIndex(db, tables[0], ["provider", "token"]); await db.query(`ALTER TABLE boardDiscoveryCandidates DROP INDEX \`${name}\`, ADD UNIQUE KEY \`${name}\` (provider,token(10))`); }],
  ["disabled check", async db => { const name = await chooseCheck(db, tables[1], "requestsUsed"); await db.query(`ALTER TABLE boardDiscoveryMonths ALTER CHECK \`${name}\` NOT ENFORCED`); }],
  ["check expression", async db => { const name = await chooseCheck(db, tables[1], "requestsUsed"); await db.query(`ALTER TABLE boardDiscoveryMonths DROP CHECK \`${name}\`, ADD CONSTRAINT \`${name}\` CHECK(requestsUsed <= 101)`); }],
  ["foreign key action", async db => {
    const { foreignKeys } = await metadata(db);
    const key = foreignKeys.find(key => key.TABLE_NAME === tables[2]);
    if (!key) throw new Error("Missing cursor foreign key");
    await db.query(`ALTER TABLE boardDiscoveryCursors DROP FOREIGN KEY \`${key.CONSTRAINT_NAME}\`; ALTER TABLE boardDiscoveryCursors ADD CONSTRAINT \`${key.CONSTRAINT_NAME}\` FOREIGN KEY (source,month) REFERENCES boardDiscoveryMonths(source,month) ON DELETE CASCADE ON UPDATE RESTRICT`);
  }],
  ["foreign key target", async db => {
    const { foreignKeys } = await metadata(db);
    const key = foreignKeys.find(key => key.TABLE_NAME === tables[2]);
    if (!key) throw new Error("Missing cursor foreign key");
    await db.query("CREATE TABLE alternateMonths LIKE boardDiscoveryMonths; INSERT INTO alternateMonths SELECT * FROM boardDiscoveryMonths");
    await db.query(`ALTER TABLE boardDiscoveryCursors DROP FOREIGN KEY \`${key.CONSTRAINT_NAME}\`; ALTER TABLE boardDiscoveryCursors ADD CONSTRAINT \`${key.CONSTRAINT_NAME}\` FOREIGN KEY (source,month) REFERENCES alternateMonths(source,month) ON DELETE RESTRICT ON UPDATE RESTRICT`);
  }],
];
for (const [label, drift] of driftCases) {
  test(`migration refuses ${label} drift with complete schema and data unchanged`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await candidate(db);
      await seedTraversal(db);
      await drift(db);
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("all targets preflight before DDL: later source drift cannot create an absent earlier candidate table", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await seedTraversal(db);
    await db.query("DROP TABLE boardDiscoveryCandidates; ALTER TABLE boardDiscoverySources ALTER requestSequence SET DEFAULT 1");
    const before = await snapshot(db);
    await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    expect(await snapshot(db)).toEqual(before);
    expect((await snapshot(db)).existing.some(row => row.TABLE_NAME === tables[0])).toBe(false);
  });
});
