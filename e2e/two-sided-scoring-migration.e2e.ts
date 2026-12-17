import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import {
  computeReferrerQualityScore,
  computeSeekerSignalScore,
  type ReferrerQualityResult,
  type ReferrerScoreInput,
  type SeekerScoreInput,
  type SeekerSignalResult,
} from "../shared/twoSidedScoring";

// TRUST-scoring-migration (D-478): the locked trustScoreSnapshots blueprint in
// docs/plans/TRUST-two-sided-scoring.md §5, proven on real MySQL 8. The
// expectations below are written out by hand from that blueprint, not read
// from the SQL; the valid rows come from the TRUST-scoring-contracts functions.
const TABLE = "trustScoreSnapshots";
const PARENTS = ["canonicalPeople"] as const;
const AT = "2026-12-10 01:02:03.456";
const UNICODE = ["utf8mb4", "utf8mb4_unicode_ci"] as const;
const NONE = [null, null] as const;
const BANDS = "enum('building_record','needs_check','establishing','strong_signal','standout')";

// name, type, nullable, default, extra, [charset, collation]
const COLUMNS: ReadonlyArray<readonly [string, string, "YES" | "NO", string | null, string, readonly [string | null, string | null]]> = [
  ["id", "int", "NO", null, "auto_increment", NONE],
  ["personId", "int", "NO", null, "", NONE],
  ["role", "enum('referrer','seeker')", "NO", null, "", UNICODE],
  ["scoringVersion", "int", "NO", null, "", NONE],
  ["revision", "int", "NO", null, "", NONE],
  ["confirmedReferrals", "int", "NO", null, "", NONE],
  ["corroboratedInterviews", "int", "NO", null, "", NONE],
  ["offersOrHires", "int", "YES", null, "", NONE],
  ["acceptedClaims", "int", "YES", null, "", NONE],
  ["completedClaims", "int", "YES", null, "", NONE],
  ["lapsedClaims", "int", "YES", null, "", NONE],
  ["reviewedTotal", "int", "YES", null, "", NONE],
  ["repliedWithin3Days", "int", "YES", null, "", NONE],
  ["decidedRequests", "int", "YES", null, "", NONE],
  ["waitingRequests", "int", "YES", null, "", NONE],
  ["pitchReadinessScore", "tinyint", "YES", null, "", NONE],
  ["interviewYieldPct", "tinyint", "YES", null, "", NONE],
  ["perInterviewRatio", "decimal(8,1)", "YES", null, "", NONE],
  ["completionRatePct", "tinyint", "YES", null, "", NONE],
  ["timelyResponsePct", "tinyint", "YES", null, "", NONE],
  ["referralAcceptancePct", "tinyint", "YES", null, "", NONE],
  ["score", "tinyint", "YES", null, "", NONE],
  ["band", BANDS, "NO", null, "", UNICODE],
  ["checkLowInterviewYield", "tinyint(1)", "NO", "0", "", NONE],
  ["checkHighClaimLapse", "tinyint(1)", "NO", "0", "", NONE],
  ["checkLowTimelyReply", "tinyint(1)", "NO", "0", "", NONE],
  ["checkWeakPitchReadiness", "tinyint(1)", "NO", "0", "", NONE],
  ["computedAt", "datetime(3)", "NO", null, "", NONE],
];
const INDEXES: ReadonlyArray<readonly [string, 0 | 1, readonly string[]]> = [
  ["PRIMARY", 0, ["id"]],
  ["trust_snapshot_person_role_uq", 0, ["personId", "role"]],
];
const FOREIGN_KEYS: ReadonlyArray<readonly [string, string, (typeof PARENTS)[number]]> = [
  ["trust_snapshot_person_fk", "personId", "canonicalPeople"],
];
// MySQL 8 canonical CHECK text, byte for byte (information_schema keeps \' inside literals).
const CHECKS: ReadonlyArray<readonly [string, string]> = [
  ["trust_snapshot_counts_ck", "((`confirmedReferrals` >= 0) and (`corroboratedInterviews` between 0 and `confirmedReferrals`))"],
  ["trust_snapshot_flags_ck", "((`checkLowInterviewYield` in (0,1)) and (`checkHighClaimLapse` in (0,1)) and (`checkLowTimelyReply` in (0,1)) and (`checkWeakPitchReadiness` in (0,1)))"],
  ["trust_snapshot_floor_ck", "((`band` = _utf8mb4\\'building_record\\') or ((`role` = _utf8mb4\\'referrer\\') and (`confirmedReferrals` >= 3)) or ((`role` = _utf8mb4\\'seeker\\') and (`decidedRequests` is not null) and (`decidedRequests` >= 3)))"],
  ["trust_snapshot_ratio_ck", "(((`interviewYieldPct` is null) or (`interviewYieldPct` between 0 and 100)) and ((`completionRatePct` is null) or (`completionRatePct` between 0 and 100)) and ((`timelyResponsePct` is null) or (`timelyResponsePct` between 0 and 100)) and ((`referralAcceptancePct` is null) or (`referralAcceptancePct` between 0 and 100)) and ((`perInterviewRatio` is null) or ((`corroboratedInterviews` > 0) and (`perInterviewRatio` >= 1))))"],
  ["trust_snapshot_referrer_ck", "((`role` <> _utf8mb4\\'referrer\\') or ((`offersOrHires` is not null) and (`acceptedClaims` is not null) and (`completedClaims` is not null) and (`lapsedClaims` is not null) and (`reviewedTotal` is not null) and (`repliedWithin3Days` is not null) and (`offersOrHires` between 0 and `corroboratedInterviews`) and (`completedClaims` >= 0) and (`lapsedClaims` >= 0) and ((`completedClaims` + `lapsedClaims`) <= `acceptedClaims`) and (`repliedWithin3Days` between 0 and `reviewedTotal`) and (`decidedRequests` is null) and (`waitingRequests` is null) and (`pitchReadinessScore` is null) and (`referralAcceptancePct` is null) and (`checkWeakPitchReadiness` = 0)))"],
  ["trust_snapshot_score_ck", "(((`band` = _utf8mb4\\'building_record\\') and (`score` is null)) or ((`band` <> _utf8mb4\\'building_record\\') and (`score` is not null) and (`score` between 0 and 100)))"],
  ["trust_snapshot_seeker_ck", "((`role` <> _utf8mb4\\'seeker\\') or ((`decidedRequests` is not null) and (`waitingRequests` is not null) and (`pitchReadinessScore` is not null) and (`confirmedReferrals` <= `decidedRequests`) and (`waitingRequests` >= 0) and (`pitchReadinessScore` between 0 and 3) and (`offersOrHires` is null) and (`acceptedClaims` is null) and (`completedClaims` is null) and (`lapsedClaims` is null) and (`reviewedTotal` is null) and (`repliedWithin3Days` is null) and (`completionRatePct` is null) and (`timelyResponsePct` is null) and (`checkHighClaimLapse` = 0) and (`checkLowTimelyReply` = 0)))"],
  ["trust_snapshot_version_ck", "((`scoringVersion` > 0) and (`revision` > 0))"],
];

interface NameRow extends RowDataPacket { name: string }
interface TableRow extends RowDataPacket { name: string; engine: string; collation: string; options: string }
interface ColumnRow extends RowDataPacket { name: string; type: string; nullable: string; defaultValue: string | null; extra: string; charset: string | null; collation: string | null }
interface IndexRow extends RowDataPacket { name: string; nonUnique: number; columns: string; kind: string; visible: string }
interface ForeignKeyRow extends RowDataPacket { name: string; columnName: string; targetTable: string; targetColumn: string; deleteRule: string; updateRule: string }
interface CheckRow extends RowDataPacket { name: string; clause: string; enforced: string }
interface DefinitionRow extends RowDataPacket { "Create Table": string }
interface SnapshotRow extends RowDataPacket { bytes: string }
interface IdRow extends RowDataPacket { id: number }
interface StoredRow extends RowDataPacket {
  role: string; interviewYieldPct: number | null; perInterviewRatio: string | null; completionRatePct: number | null; timelyResponsePct: number | null;
  referralAcceptancePct: number | null; score: number | null; band: string; checkLowInterviewYield: number; checkHighClaimLapse: number;
  checkLowTimelyReply: number; checkWeakPitchReadiness: number;
}

type Snapshot = {
  personId: number; role: "referrer" | "seeker"; scoringVersion: number; revision: number;
  confirmedReferrals: number; corroboratedInterviews: number;
  offersOrHires: number | null; acceptedClaims: number | null; completedClaims: number | null; lapsedClaims: number | null;
  reviewedTotal: number | null; repliedWithin3Days: number | null;
  decidedRequests: number | null; waitingRequests: number | null; pitchReadinessScore: number | null;
  interviewYieldPct: number | null; perInterviewRatio: number | null; completionRatePct: number | null; timelyResponsePct: number | null;
  referralAcceptancePct: number | null; score: number | null; band: string;
  checkLowInterviewYield: number; checkHighClaimLapse: number; checkLowTimelyReply: number; checkWeakPitchReadiness: number;
  computedAt: string;
};
const FIELDS = [
  "personId", "role", "scoringVersion", "revision", "confirmedReferrals", "corroboratedInterviews",
  "offersOrHires", "acceptedClaims", "completedClaims", "lapsedClaims", "reviewedTotal", "repliedWithin3Days",
  "decidedRequests", "waitingRequests", "pitchReadinessScore", "interviewYieldPct", "perInterviewRatio",
  "completionRatePct", "timelyResponsePct", "referralAcceptancePct", "score", "band",
  "checkLowInterviewYield", "checkHighClaimLapse", "checkLowTimelyReply", "checkWeakPitchReadiness", "computedAt",
] as const satisfies ReadonlyArray<keyof Snapshot>;

const flag = (on: boolean) => (on ? 1 : 0);

function referrerRow(input: ReferrerScoreInput, result: ReferrerQualityResult, personId = 1): Snapshot {
  return {
    personId, role: "referrer", scoringVersion: 1, revision: 1,
    confirmedReferrals: result.confirmedReferrals, corroboratedInterviews: result.corroboratedInterviews,
    offersOrHires: input.offersOrHires ?? 0, acceptedClaims: input.acceptedClaims, completedClaims: input.completedClaims,
    lapsedClaims: input.lapsedClaims, reviewedTotal: input.reviewedTotal, repliedWithin3Days: input.repliedWithin3Days,
    decidedRequests: null, waitingRequests: null, pitchReadinessScore: null,
    interviewYieldPct: result.interviewYieldPct, perInterviewRatio: result.referralsPerInterview,
    completionRatePct: result.completionRatePct, timelyResponsePct: result.timelyResponsePct, referralAcceptancePct: null,
    score: result.score, band: result.band,
    checkLowInterviewYield: flag(result.checks.includes("low_interview_yield")),
    checkHighClaimLapse: flag(result.checks.includes("high_claim_lapse")),
    checkLowTimelyReply: flag(result.checks.includes("low_timely_reply")),
    checkWeakPitchReadiness: 0, computedAt: AT,
  };
}

function seekerRow(input: SeekerScoreInput, result: SeekerSignalResult, personId = 1): Snapshot {
  return {
    personId, role: "seeker", scoringVersion: 1, revision: 1,
    confirmedReferrals: result.confirmedReferrals, corroboratedInterviews: result.corroboratedInterviews,
    offersOrHires: null, acceptedClaims: null, completedClaims: null, lapsedClaims: null, reviewedTotal: null, repliedWithin3Days: null,
    decidedRequests: result.decidedRequests, waitingRequests: result.waitingRequests, pitchReadinessScore: input.pitchReadinessScore,
    interviewYieldPct: result.interviewYieldPct, perInterviewRatio: result.requestsPerInterview,
    completionRatePct: null, timelyResponsePct: null, referralAcceptancePct: result.referralAcceptancePct,
    score: result.score, band: result.band,
    checkLowInterviewYield: flag(result.checks.includes("low_interview_yield")),
    checkHighClaimLapse: 0, checkLowTimelyReply: 0,
    checkWeakPitchReadiness: flag(result.checks.includes("weak_pitch_readiness")), computedAt: AT,
  };
}

const REFERRER_INPUT: ReferrerScoreInput = { confirmedReferrals: 6, corroboratedInterviews: 3, offersOrHires: 1, acceptedClaims: 8, completedClaims: 6, lapsedClaims: 1, reviewedTotal: 10, repliedWithin3Days: 9 };
const SEEKER_INPUT: SeekerScoreInput = { decidedRequests: 7, waitingRequests: 2, confirmedReferrals: 5, corroboratedInterviews: 2, pitchReadinessScore: 3 };
const scoredReferrer = (changes: Partial<Snapshot> = {}): Snapshot => ({ ...referrerRow(REFERRER_INPUT, computeReferrerQualityScore(REFERRER_INPUT)), ...changes });
const scoredSeeker = (changes: Partial<Snapshot> = {}): Snapshot => ({ ...seekerRow(SEEKER_INPUT, computeSeekerSignalScore(SEEKER_INPUT)), ...changes });

function migration() {
  const directory = new URL("../drizzle/deploy/", import.meta.url);
  const files = readdirSync(directory).filter(name => /^\d{4}_two_sided_scoring\.sql$/.test(name));
  expect(files, "Expected exactly one drizzle/deploy/NNNN_two_sided_scoring.sql before any MySQL connection").toHaveLength(1);
  const filename = files[0];
  if (!filename) throw new Error("Missing two-sided scoring migration");
  return readFileSync(new URL(filename, directory), "utf8");
}

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Trust scoring migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true, connectTimeout: 5_000 };
  const database = `sw_trust_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'; SET SESSION time_zone='+00:00'");
    for (const parent of PARENTS) await db.query(`CREATE TABLE \`${parent}\` (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB; INSERT INTO \`${parent}\` VALUES (1,71),(2,72),(3,73)`);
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
  const [tables] = await db.query<TableRow[]>("SELECT TABLE_NAME AS name,ENGINE AS engine,TABLE_COLLATION AS collation,CREATE_OPTIONS AS options FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
  expect(tables.map(table => table.name)).toEqual([...PARENTS, TABLE].sort());
  expect(tables.find(table => table.name === TABLE)).toEqual({ name: TABLE, engine: "InnoDB", collation: "utf8mb4_unicode_ci", options: "" });
  const [columns] = await db.execute<ColumnRow[]>("SELECT COLUMN_NAME AS name,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION", [TABLE]);
  expect(columns).toEqual(COLUMNS.map(([name, type, nullable, defaultValue, extra, [charset, collation]]) => ({ name, type, nullable, defaultValue, extra, charset, collation })));
  const [indexes] = await db.execute<IndexRow[]>("SELECT INDEX_NAME AS name,MAX(NON_UNIQUE) AS nonUnique,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS columns,MAX(INDEX_TYPE) AS kind,MIN(IS_VISIBLE) AS visible FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? GROUP BY INDEX_NAME ORDER BY INDEX_NAME", [TABLE]);
  expect(indexes).toEqual(INDEXES.map(([name, nonUnique, keyColumns]) => ({ name, nonUnique, columns: keyColumns.join(","), kind: "BTREE", visible: "YES" })).sort((a, b) => a.name.localeCompare(b.name)));
  const [keys] = await db.execute<ForeignKeyRow[]>("SELECT k.CONSTRAINT_NAME AS name,k.COLUMN_NAME AS columnName,k.REFERENCED_TABLE_NAME AS targetTable,k.REFERENCED_COLUMN_NAME AS targetColumn,r.DELETE_RULE AS deleteRule,r.UPDATE_RULE AS updateRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=? ORDER BY k.CONSTRAINT_NAME", [TABLE]);
  expect(keys).toEqual(FOREIGN_KEYS.map(([name, columnName, targetTable]) => ({ name, columnName, targetTable, targetColumn: "id", deleteRule: "CASCADE", updateRule: "NO ACTION" })));
  const [checks] = await db.execute<CheckRow[]>("SELECT t.CONSTRAINT_NAME AS name,c.CHECK_CLAUSE AS clause,t.ENFORCED AS enforced FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME=? AND t.CONSTRAINT_TYPE='CHECK' ORDER BY t.CONSTRAINT_NAME", [TABLE]);
  expect(checks).toEqual(CHECKS.map(([name, clause]) => ({ name, clause, enforced: "YES" })));
}

function write(db: Connection, row: Snapshot) {
  return db.execute(`INSERT INTO ${TABLE} (${FIELDS.join(",")}) VALUES (${FIELDS.map(() => "?").join(",")})`, FIELDS.map(field => row[field]));
}

async function storedFor(db: Connection, personId: number, role: string) {
  const [rows] = await db.execute<StoredRow[]>(`SELECT role,interviewYieldPct,perInterviewRatio,completionRatePct,timelyResponsePct,referralAcceptancePct,score,band,checkLowInterviewYield,checkHighClaimLapse,checkLowTimelyReply,checkWeakPitchReadiness FROM ${TABLE} WHERE personId=? AND role=?`, [personId, role]);
  return rows;
}

const refused = { errno: 3141 };
const violated = { code: "ER_CHECK_CONSTRAINT_VIOLATED" };

test("discovery finds exactly one nonempty two-sided scoring migration", () => {
  expect(migration().trim()).not.toBe("");
});

test("creates exactly the locked table on a fresh schema, touches no parent, and replays unchanged", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    const parents = await snapshot(db);
    await db.query(sql);
    await assertMetadata(db);
    const before = await snapshot(db);
    expect(before.tables[TABLE]?.rows).toEqual([]);
    for (const parent of PARENTS) expect(before.tables[parent]).toEqual(parents.tables[parent]);
    await db.query(sql);
    expect(await snapshot(db)).toEqual(before);
  });
});

test("replays twice over stored snapshots without changing a byte, in another session time zone", async () => {
  const sql = migration();
  await isolatedDatabase(async db => {
    await db.query(sql);
    await write(db, scoredReferrer());
    await write(db, scoredSeeker());
    await write(db, scoredSeeker({ personId: 2, decidedRequests: 1, confirmedReferrals: 0, corroboratedInterviews: 0, interviewYieldPct: 0, perInterviewRatio: null, referralAcceptancePct: 0, score: null, band: "building_record" }));
    const before = await snapshot(db);
    expect(before.tables[TABLE]?.rows).toHaveLength(3);
    await db.query("SET SESSION time_zone='+05:30'");
    for (let replay = 0; replay < 2; replay++) {
      await db.query(sql);
      expect(await snapshot(db)).toEqual(before);
    }
  });
});

test("every TRUST-scoring-contracts result fits the table and reads back unchanged", async () => {
  const referrers: ReferrerScoreInput[] = [];
  for (const confirmedReferrals of [0, 1, 2, 3, 5, 8]) {
    for (const corroboratedInterviews of [0, 1, Math.floor(confirmedReferrals / 2), confirmedReferrals]) {
      if (corroboratedInterviews > confirmedReferrals) continue;
      for (const [acceptedClaims, completedClaims, lapsedClaims] of [[0, 0, 0], [5, 2, 3], [9, 9, 0]] as const) {
        for (const [reviewedTotal, repliedWithin3Days] of [[0, 0], [6, 1], [7, 7]] as const) {
          referrers.push({ confirmedReferrals, corroboratedInterviews, offersOrHires: Math.min(1, corroboratedInterviews), acceptedClaims, completedClaims, lapsedClaims, reviewedTotal, repliedWithin3Days });
        }
      }
    }
  }
  const seekers: SeekerScoreInput[] = [];
  for (const decidedRequests of [0, 1, 2, 3, 5, 9]) {
    for (const confirmedReferrals of [0, Math.floor(decidedRequests / 2), decidedRequests]) {
      for (const corroboratedInterviews of [0, Math.floor(confirmedReferrals / 2), confirmedReferrals]) {
        for (const pitchReadinessScore of [0, 1, 2, 3]) seekers.push({ decidedRequests, waitingRequests: decidedRequests % 4, confirmedReferrals, corroboratedInterviews, pitchReadinessScore });
      }
    }
  }
  const expected = (row: Snapshot) => ({
    role: row.role, interviewYieldPct: row.interviewYieldPct, perInterviewRatio: row.perInterviewRatio === null ? null : row.perInterviewRatio.toFixed(1),
    completionRatePct: row.completionRatePct, timelyResponsePct: row.timelyResponsePct, referralAcceptancePct: row.referralAcceptancePct,
    score: row.score, band: row.band, checkLowInterviewYield: row.checkLowInterviewYield, checkHighClaimLapse: row.checkHighClaimLapse,
    checkLowTimelyReply: row.checkLowTimelyReply, checkWeakPitchReadiness: row.checkWeakPitchReadiness,
  });
  const rows = [
    ...referrers.map(input => referrerRow(input, computeReferrerQualityScore(input))),
    ...seekers.map(input => seekerRow(input, computeSeekerSignalScore(input))),
  ];
  // The grid reaches every band and every check flag, so each stored shape is exercised.
  expect(new Set(rows.map(row => row.band))).toEqual(new Set(["building_record", "needs_check", "establishing", "strong_signal", "standout"]));
  for (const key of ["checkLowInterviewYield", "checkHighClaimLapse", "checkLowTimelyReply", "checkWeakPitchReadiness"] as const) expect(rows.some(row => row[key] === 1), key).toBe(true);
  await isolatedDatabase(async db => {
    await db.query(migration());
    for (const row of rows) {
      await write(db, row);
      expect(await storedFor(db, row.personId, row.role), JSON.stringify(row)).toEqual([expected(row)]);
      await db.execute(`DELETE FROM ${TABLE} WHERE personId=? AND role=?`, [row.personId, row.role]);
    }
  });
});

test("check flags default to false and no database default supplies a person, count, version, revision or time", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const required = ["personId", "scoringVersion", "revision", "confirmedReferrals", "corroboratedInterviews", "computedAt"] as const;
    const base = "personId,role,scoringVersion,revision,confirmedReferrals,corroboratedInterviews,decidedRequests,waitingRequests,pitchReadinessScore,band,computedAt".split(",");
    const values: Record<string, string | number> = { personId: 1, role: "seeker", scoringVersion: 1, revision: 1, confirmedReferrals: 0, corroboratedInterviews: 0, decidedRequests: 0, waitingRequests: 0, pitchReadinessScore: 2, band: "building_record", computedAt: AT };
    await db.execute(`INSERT INTO ${TABLE} (${base.join(",")}) VALUES (${base.map(() => "?").join(",")})`, base.map(column => values[column] ?? null));
    expect(await storedFor(db, 1, "seeker")).toEqual([{ role: "seeker", interviewYieldPct: null, perInterviewRatio: null, completionRatePct: null, timelyResponsePct: null, referralAcceptancePct: null, score: null, band: "building_record", checkLowInterviewYield: 0, checkHighClaimLapse: 0, checkLowTimelyReply: 0, checkWeakPitchReadiness: 0 }]);
    for (const omitted of required) {
      const columns = base.filter(column => column !== omitted);
      await expect(db.execute(`INSERT INTO ${TABLE} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`, columns.map(column => (column === "personId" ? 2 : values[column]) ?? null)), omitted).rejects.toMatchObject({ code: "ER_NO_DEFAULT_FOR_FIELD" });
    }
    // MySQL gives a NOT NULL ENUM its first member when the column is omitted. An
    // omitted band reads 'building_record' (never a score); an omitted role reads
    // 'referrer'. TRUST-scoring-backend must always bind both; this pin keeps it visible.
    const noBand = base.filter(column => column !== "band");
    await db.execute(`INSERT INTO ${TABLE} (${noBand.join(",")}) VALUES (${noBand.map(() => "?").join(",")})`, noBand.map(column => (column === "personId" ? 2 : values[column]) ?? null));
    expect((await storedFor(db, 2, "seeker")).map(row => [row.band, row.score])).toEqual([["building_record", null]]);
    const noRole = "personId,scoringVersion,revision,confirmedReferrals,corroboratedInterviews,offersOrHires,acceptedClaims,completedClaims,lapsedClaims,reviewedTotal,repliedWithin3Days,band,computedAt";
    await db.execute(`INSERT INTO ${TABLE} (${noRole}) VALUES (3,1,1,0,0,0,0,0,0,0,0,'building_record',?)`, [AT]);
    expect((await storedFor(db, 3, "referrer")).map(row => row.role)).toEqual(["referrer"]);
  });
});

test("the eight checks refuse impossible counts, mixed roles, out-of-range ratios, unearned scores and non-boolean flags", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const invalid: Array<readonly [string, Snapshot]> = [
      ["version zero", scoredReferrer({ scoringVersion: 0 })],
      ["revision zero", scoredReferrer({ revision: 0 })],
      ["negative referrals", scoredSeeker({ confirmedReferrals: -1, corroboratedInterviews: 0, perInterviewRatio: null })],
      ["more interviews than referrals", scoredReferrer({ corroboratedInterviews: 7 })],
      ["negative interviews", scoredReferrer({ corroboratedInterviews: -1, perInterviewRatio: null })],
      ["referrer missing a claim count", scoredReferrer({ acceptedClaims: null })],
      ["referrer missing replies", scoredReferrer({ repliedWithin3Days: null })],
      ["more offers than interviews", scoredReferrer({ offersOrHires: 4 })],
      ["negative offers", scoredReferrer({ offersOrHires: -1 })],
      ["completed plus lapsed above accepted", scoredReferrer({ completedClaims: 7, lapsedClaims: 2 })],
      ["negative lapsed claims", scoredReferrer({ lapsedClaims: -1 })],
      ["more timely replies than reviews", scoredReferrer({ repliedWithin3Days: 11 })],
      ["referrer with decided requests", scoredReferrer({ decidedRequests: 6 })],
      ["referrer with waiting requests", scoredReferrer({ waitingRequests: 0 })],
      ["referrer with a pitch score", scoredReferrer({ pitchReadinessScore: 3 })],
      ["referrer with an acceptance rate", scoredReferrer({ referralAcceptancePct: 50 })],
      ["referrer with a pitch check", scoredReferrer({ checkWeakPitchReadiness: 1 })],
      ["seeker missing decided requests", scoredSeeker({ decidedRequests: null })],
      ["seeker missing waiting requests", scoredSeeker({ waitingRequests: null })],
      ["seeker missing a pitch score", scoredSeeker({ pitchReadinessScore: null })],
      ["more referrals than decided requests", scoredSeeker({ confirmedReferrals: 8 })],
      ["negative waiting requests", scoredSeeker({ waitingRequests: -1 })],
      ["pitch score above three", scoredSeeker({ pitchReadinessScore: 4 })],
      ["seeker with claims", scoredSeeker({ acceptedClaims: 0 })],
      ["seeker with offers", scoredSeeker({ offersOrHires: 0 })],
      ["seeker with a completion rate", scoredSeeker({ completionRatePct: 100 })],
      ["seeker with a timely rate", scoredSeeker({ timelyResponsePct: 100 })],
      ["seeker with a claim lapse check", scoredSeeker({ checkHighClaimLapse: 1 })],
      ["seeker with a timely reply check", scoredSeeker({ checkLowTimelyReply: 1 })],
      ["yield above 100", scoredReferrer({ interviewYieldPct: 101 })],
      ["negative completion rate", scoredReferrer({ completionRatePct: -1 })],
      ["timely rate above 100", scoredReferrer({ timelyResponsePct: 101 })],
      ["acceptance above 100", scoredSeeker({ referralAcceptancePct: 101 })],
      ["a ratio below one", scoredSeeker({ perInterviewRatio: 0.9 })],
      ["a ratio with no interviews", scoredSeeker({ corroboratedInterviews: 0, perInterviewRatio: 3.5 })],
      ["a score while building a record", scoredSeeker({ decidedRequests: 2, confirmedReferrals: 2, corroboratedInterviews: 1, band: "building_record", score: 40 })],
      ["a scored band without a score", scoredReferrer({ score: null })],
      ["a score above 100", scoredReferrer({ score: 101 })],
      ["a negative score", scoredReferrer({ score: -1 })],
      ["a referrer scored below three referrals", scoredReferrer({ confirmedReferrals: 2, corroboratedInterviews: 1, offersOrHires: 1, perInterviewRatio: 2, band: "needs_check", score: 30 })],
      ["a seeker scored below three decided requests", scoredSeeker({ decidedRequests: 2, confirmedReferrals: 2, corroboratedInterviews: 1, perInterviewRatio: 2, band: "needs_check", score: 30 })],
      ["a yield check of two", scoredReferrer({ checkLowInterviewYield: 2 })],
      ["a lapse check of two", scoredReferrer({ checkHighClaimLapse: 2 })],
      ["a timely check of minus one", scoredReferrer({ checkLowTimelyReply: -1 })],
      ["a pitch check of two", scoredSeeker({ checkWeakPitchReadiness: 2 })],
    ];
    for (const [reason, row] of invalid) await expect(write(db, row), reason).rejects.toMatchObject(violated);
    const valid: Snapshot[] = [
      scoredReferrer(),
      scoredSeeker(),
      // A ratio, a percentage or a score may be left out (fail closed), never invented.
      scoredReferrer({ personId: 2, perInterviewRatio: null, interviewYieldPct: null, completionRatePct: null, timelyResponsePct: null }),
      scoredSeeker({ personId: 2, band: "building_record", score: null }),
      scoredReferrer({ personId: 3, confirmedReferrals: 3, corroboratedInterviews: 0, offersOrHires: 0, perInterviewRatio: null, interviewYieldPct: 0, band: "needs_check", score: 0 }),
    ];
    for (const row of valid) await write(db, row);
    const [rows] = await db.query<IdRow[]>(`SELECT id FROM ${TABLE}`);
    expect(rows).toHaveLength(valid.length);
  });
});

test("one snapshot per person per role, and a person may hold both", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await write(db, scoredReferrer());
    await expect(write(db, scoredReferrer({ revision: 2 }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await write(db, scoredSeeker());
    await expect(write(db, scoredSeeker({ revision: 2 }))).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await write(db, scoredReferrer({ personId: 2 }));
    await write(db, scoredSeeker({ personId: 2 }));
    const [rows] = await db.query<IdRow[]>(`SELECT id FROM ${TABLE}`);
    expect(rows).toHaveLength(4);
  });
});

test("the foreign key refuses an unknown person and a person's deletion removes only that person's snapshots", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await expect(write(db, scoredReferrer({ personId: 999 }))).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await write(db, scoredReferrer({ personId: 1 }));
    await write(db, scoredSeeker({ personId: 1 }));
    await write(db, scoredSeeker({ personId: 2 }));
    await db.query("DELETE FROM `canonicalPeople` WHERE id=1");
    expect(await storedFor(db, 1, "referrer")).toEqual([]);
    expect(await storedFor(db, 1, "seeker")).toEqual([]);
    expect(await storedFor(db, 2, "seeker")).toHaveLength(1);
  });
});

const DRIFTS: ReadonlyArray<readonly [string, string]> = [
  ["an extra column", `ALTER TABLE ${TABLE} ADD COLUMN note VARCHAR(10) NULL`],
  ["a missing check", `ALTER TABLE ${TABLE} DROP CHECK trust_snapshot_floor_ck`],
  ["a lowered sample floor", `ALTER TABLE ${TABLE} DROP CHECK trust_snapshot_floor_ck, ADD CONSTRAINT trust_snapshot_floor_ck CHECK (band = _utf8mb4'building_record' OR (role = _utf8mb4'referrer' AND confirmedReferrals >= 2) OR (role = _utf8mb4'seeker' AND decidedRequests IS NOT NULL AND decidedRequests >= 2))`],
  ["an unenforced check", `ALTER TABLE ${TABLE} ALTER CHECK trust_snapshot_seeker_ck NOT ENFORCED`],
  ["a widened band", `ALTER TABLE ${TABLE} MODIFY band ENUM('building_record','needs_check','establishing','strong_signal','standout','elite') NOT NULL`],
  ["a different ratio precision", `ALTER TABLE ${TABLE} MODIFY perInterviewRatio DECIMAL(8,2) NULL`],
  ["a nullable computation time", `ALTER TABLE ${TABLE} MODIFY computedAt DATETIME(3) NULL`],
  ["a check flag default of true", `ALTER TABLE ${TABLE} ALTER checkLowInterviewYield SET DEFAULT 1`],
  ["a different table collation", `ALTER TABLE ${TABLE} DEFAULT COLLATE utf8mb4_0900_ai_ci`],
  ["a restricting foreign key", `ALTER TABLE ${TABLE} DROP FOREIGN KEY trust_snapshot_person_fk; ALTER TABLE ${TABLE} ADD CONSTRAINT trust_snapshot_person_fk FOREIGN KEY (personId) REFERENCES canonicalPeople (id) ON DELETE RESTRICT`],
  ["an extra index", `ALTER TABLE ${TABLE} ADD KEY trust_snapshot_band_idx (role, band)`],
  ["a reordered unique key", `ALTER TABLE ${TABLE} ADD KEY trust_snapshot_person_idx (personId), DROP INDEX trust_snapshot_person_role_uq, ADD UNIQUE KEY trust_snapshot_person_role_uq (role, personId)`],
  ["a trigger", `CREATE TRIGGER trust_snapshot_extra_tr BEFORE INSERT ON ${TABLE} FOR EACH ROW SET NEW.revision = NEW.revision`],
];

for (const [drift, statement] of DRIFTS) {
  test(`refuses an existing table with ${drift} and leaves it unchanged`, async () => {
    const sql = migration();
    await isolatedDatabase(async db => {
      await db.query(sql);
      await write(db, scoredReferrer());
      await db.query(statement);
      const before = await snapshot(db);
      await expect(db.query(sql)).rejects.toMatchObject(refused);
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("refuses a partial table left by an interrupted install and never completes it", async () => {
  await isolatedDatabase(async db => {
    await db.query(`CREATE TABLE ${TABLE} (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, personId INT NOT NULL, role ENUM('referrer','seeker') NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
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
