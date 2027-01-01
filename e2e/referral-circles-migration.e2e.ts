import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

// CIRCLE-migration (D-476): 0165_referral_circles.sql on real MySQL 8.
// Additive referralCircles and referralCircleMembers storage only; REFERRAL_CIRCLES_ENABLED = true (shared/clientRouteFlags.ts:7; CIRCLE-release row 0921 is done).
// Applies twice, starts empty, preserves rows and millisecond UTC timestamps across replay,
// enforces identity-bound idempotency, invite state, lifecycle and exact-shape drift refusal.
const migration = () => readFileSync(new URL("../drizzle/deploy/0165_referral_circles.sql", import.meta.url), "utf8");
const createdAt = "2026-12-17 09:15:30.123";
const updatedAt = "2026-12-17 10:00:00.456";
const joinedAt = "2026-12-17 09:15:30.123";
const leftAt = "2026-12-17 10:00:00.456";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const inviteHash = "a".repeat(64);
const otherInviteHash = "b".repeat(64);

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Circle migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_circle_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE canonicalPeople (id INT NOT NULL AUTO_INCREMENT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO canonicalPeople VALUES (1,11),(2,22),(3,33)");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

async function snapshot(db: Connection) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", "referralCircles", "referralCircleMembers"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY 1`);
    result[table] = rows;
  }
  return result;
}

const insertCircle = (db: Connection, id: number, overrides: Partial<{
  name: string;
  kind: string;
  ownerCanonicalPersonId: number;
  operationId: string;
  inviteCodeHash: string | null;
  inviteRevokedAt: string | null;
  inviteOperationId: string | null;
  createdAt: string;
  updatedAt: string;
}> = {}) => {
  const values = {
    id,
    name: "Bay Area Alumni 東京",
    kind: "alumni",
    ownerCanonicalPersonId: 1,
    operationId: uuid(id),
    inviteCodeHash: id === 1 ? inviteHash : otherInviteHash,
    inviteRevokedAt: null,
    inviteOperationId: null,
    createdAt,
    updatedAt,
    ...overrides,
  };
  return db.execute(
    "INSERT INTO referralCircles (id,name,kind,ownerCanonicalPersonId,operationId,inviteCodeHash,inviteRevokedAt,inviteOperationId,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [values.id, values.name, values.kind, values.ownerCanonicalPersonId, values.operationId, values.inviteCodeHash, values.inviteRevokedAt, values.inviteOperationId, values.createdAt, values.updatedAt],
  );
};

const insertMember = (db: Connection, circleId: number, canonicalPersonId: number, overrides: Partial<{
  role: string;
  joinOperationId: string;
  leaveOperationId: string | null;
  joinedAt: string;
  leftAt: string | null;
}> = {}) => {
  const values = {
    circleId,
    canonicalPersonId,
    role: "member",
    joinOperationId: uuid(100 + circleId * 10 + canonicalPersonId),
    leaveOperationId: null,
    joinedAt,
    leftAt: null,
    ...overrides,
  };
  return db.execute(
    "INSERT INTO referralCircleMembers (circleId,canonicalPersonId,role,joinOperationId,leaveOperationId,joinedAt,leftAt) VALUES (?,?,?,?,?,?,?)",
    [values.circleId, values.canonicalPersonId, values.role, values.joinOperationId, values.leaveOperationId, values.joinedAt, values.leftAt],
  );
};

test("circle migration applies twice, starts empty, preserves rows and millisecond UTC timestamps", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const initial = await snapshot(db);
    expect(initial.referralCircles).toEqual([]);
    expect(initial.referralCircleMembers).toEqual([]);
    expect(initial.canonicalPeople).toEqual([{ id: 1, preserved: 11 }, { id: 2, preserved: 22 }, { id: 3, preserved: 33 }]);

    await insertCircle(db, 1, { inviteRevokedAt: null, inviteOperationId: uuid(900) });
    await insertMember(db, 1, 2);
    await insertMember(db, 1, 1, { role: "owner", joinOperationId: uuid(901) });

    const before = await snapshot(db);
    expect(before.referralCircles[0]).toMatchObject({
      id: 1, name: "Bay Area Alumni 東京", kind: "alumni", ownerCanonicalPersonId: 1,
      operationId: uuid(1), inviteCodeHash: inviteHash, inviteRevokedAt: null, inviteOperationId: uuid(900),
      createdAt, updatedAt,
    });
    expect(before.referralCircleMembers).toEqual([
      expect.objectContaining({ circleId: 1, canonicalPersonId: 1, role: "owner", joinOperationId: uuid(901), joinedAt, leftAt: null }),
      expect.objectContaining({ circleId: 1, canonicalPersonId: 2, role: "member", joinOperationId: uuid(112), leftAt: null }),
    ]);

    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("circle constraints enforce invite state, idempotency keys, membership uniqueness, lifecycle and FKs", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertCircle(db, 1);
    await insertCircle(db, 2, { ownerCanonicalPersonId: 2, inviteCodeHash: otherInviteHash });
    await insertCircle(db, 3, { ownerCanonicalPersonId: 1, operationId: uuid(3), inviteCodeHash: "2".repeat(64) });

    // Owner-scoped create idempotency and unique active invite hash.
    await expect(insertCircle(db, 3, { ownerCanonicalPersonId: 1, operationId: uuid(1), inviteCodeHash: "c".repeat(64) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertCircle(db, 4, { ownerCanonicalPersonId: 3, operationId: uuid(41234), inviteCodeHash: inviteHash })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertCircle(db, 5, { ownerCanonicalPersonId: 3, operationId: uuid(51234), kind: "company", inviteCodeHash: "d".repeat(64) })).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });

    // Invite is either active (hash, no revocation) or disabled (no hash, revocation timestamp and operation key).
    await expect(insertCircle(db, 6, { ownerCanonicalPersonId: 3, operationId: uuid(61234), inviteCodeHash: null, inviteRevokedAt: null, inviteOperationId: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCircle(db, 7, { ownerCanonicalPersonId: 3, operationId: uuid(71234), inviteCodeHash: "e".repeat(64), inviteRevokedAt: updatedAt, inviteOperationId: uuid(701) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCircle(db, 8, { ownerCanonicalPersonId: 3, operationId: uuid(81234), inviteCodeHash: null, inviteRevokedAt: updatedAt, inviteOperationId: null })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCircle(db, 9, { ownerCanonicalPersonId: 3, operationId: uuid(91234), inviteCodeHash: "F".repeat(64) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCircle(db, 10, { ownerCanonicalPersonId: 3, operationId: uuid(101234), name: "", inviteCodeHash: "f".repeat(64) })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(insertCircle(db, 11, { ownerCanonicalPersonId: 3, operationId: uuid(111234), inviteCodeHash: null, inviteRevokedAt: updatedAt, inviteOperationId: uuid(1101) })).resolves.toBeDefined();
    // Rotation keeps the invite active with a fresh hash and the last invite operation key.
    await db.execute("UPDATE referralCircles SET inviteCodeHash=?, inviteOperationId=?, updatedAt=? WHERE id=2", ["1".repeat(64), uuid(1201), updatedAt]);
    const [rotated] = await db.query<RowDataPacket[]>("SELECT inviteCodeHash, inviteRevokedAt, inviteOperationId FROM referralCircles WHERE id=2");
    expect(rotated[0]).toMatchObject({ inviteCodeHash: "1".repeat(64), inviteRevokedAt: null, inviteOperationId: uuid(1201) });
    // Disabling replaces the hash with NULL and records the time and operation key.
    await db.execute("UPDATE referralCircles SET inviteCodeHash=NULL, inviteRevokedAt=?, inviteOperationId=?, updatedAt=? WHERE id=2", [updatedAt, uuid(1301), updatedAt]);

    // One row per (circle, canonical person); join and leave operation keys are bound to the actor.
    await insertMember(db, 1, 2);
    await expect(insertMember(db, 1, 2)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertMember(db, 2, 2, { joinOperationId: uuid(112) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(insertMember(db, 1, 3, { role: "admin" })).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
    await expect(insertMember(db, 1, 3, { joinOperationId: "short" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await insertMember(db, 1, 3);
    await expect(insertMember(db, 2, 3)).resolves.toBeDefined();
    await expect(db.execute("UPDATE referralCircleMembers SET leftAt=?, leaveOperationId=? WHERE circleId=1 AND canonicalPersonId=2", [leftAt, uuid(1501)])).resolves.toBeDefined();
    await expect(insertMember(db, 3, 2, { joinOperationId: uuid(1322), leaveOperationId: uuid(1501) })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.execute("UPDATE referralCircleMembers SET leftAt=? WHERE circleId=1 AND canonicalPersonId=3", ["2026-12-17 08:00:00.000"])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await expect(db.execute("UPDATE referralCircleMembers SET leftAt=? WHERE circleId=1 AND canonicalPersonId=3", [leftAt])).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    // Rejoining clears leftAt and rotates the join operation key while keeping the leave key for replay detection.
    await db.execute("UPDATE referralCircleMembers SET leftAt=NULL, joinedAt=?, joinOperationId=? WHERE circleId=1 AND canonicalPersonId=2", [updatedAt, uuid(1601)]);
    const [rejoined] = await db.query<RowDataPacket[]>("SELECT leftAt, joinedAt, joinOperationId, leaveOperationId FROM referralCircleMembers WHERE circleId=1 AND canonicalPersonId=2");
    expect(rejoined[0]).toMatchObject({ leftAt: null, joinedAt: updatedAt, joinOperationId: uuid(1601), leaveOperationId: uuid(1501) });

    // Foreign keys reject unknown parents and RESTRICT deletion of referenced circles and canonical people.
    await expect(insertMember(db, 99, 2)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(insertMember(db, 1, 99)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    await expect(db.query("DELETE FROM canonicalPeople WHERE id=2")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    await expect(db.query("DELETE FROM referralCircles WHERE id=1")).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
  });
});

test("circle storage has the exact approved columns, keys, foreign keys and checks", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const [circleColumns] = await db.query<RowDataPacket[]>(
      "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, CHARACTER_SET_NAME, COLLATION_NAME, DATETIME_PRECISION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralCircles' ORDER BY ORDINAL_POSITION",
    );
    expect(circleColumns.map(row => row.COLUMN_NAME)).toEqual([
      "id", "name", "kind", "ownerCanonicalPersonId", "operationId", "inviteCodeHash", "inviteRevokedAt", "inviteOperationId", "createdAt", "updatedAt",
    ]);
    expect(circleColumns.find(row => row.COLUMN_NAME === "name")).toMatchObject({ COLUMN_TYPE: "varchar(80)", CHARACTER_SET_NAME: "utf8mb4", COLLATION_NAME: "utf8mb4_bin", IS_NULLABLE: "NO" });
    expect(circleColumns.find(row => row.COLUMN_NAME === "kind")).toMatchObject({ COLUMN_TYPE: "enum('friends','alumni','cohort','community','layoff_pod')", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" });
    expect(circleColumns.find(row => row.COLUMN_NAME === "operationId")).toMatchObject({ COLUMN_TYPE: "char(36)", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" });
    expect(circleColumns.find(row => row.COLUMN_NAME === "inviteCodeHash")).toMatchObject({ COLUMN_TYPE: "char(64)", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin", IS_NULLABLE: "YES" });
    expect(circleColumns.find(row => row.COLUMN_NAME === "createdAt")).toMatchObject({ COLUMN_TYPE: "datetime(3)", DATETIME_PRECISION: 3, IS_NULLABLE: "NO" });
    expect(circleColumns.every(row => row.COLUMN_DEFAULT === null)).toBe(true);
    expect(circleColumns.some(row => /email|resume|userId|password/i.test(String(row.COLUMN_NAME)))).toBe(false);

    const [memberColumns] = await db.query<RowDataPacket[]>(
      "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, CHARACTER_SET_NAME, COLLATION_NAME, DATETIME_PRECISION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralCircleMembers' ORDER BY ORDINAL_POSITION",
    );
    expect(memberColumns.map(row => row.COLUMN_NAME)).toEqual([
      "circleId", "canonicalPersonId", "role", "joinOperationId", "leaveOperationId", "joinedAt", "leftAt",
    ]);
    expect(memberColumns.find(row => row.COLUMN_NAME === "circleId")).toMatchObject({ COLUMN_TYPE: "int unsigned", IS_NULLABLE: "NO" });
    expect(memberColumns.find(row => row.COLUMN_NAME === "canonicalPersonId")).toMatchObject({ COLUMN_TYPE: "int", IS_NULLABLE: "NO" });
    expect(memberColumns.find(row => row.COLUMN_NAME === "role")).toMatchObject({ COLUMN_TYPE: "enum('owner','member')", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin" });
    expect(memberColumns.find(row => row.COLUMN_NAME === "joinOperationId")).toMatchObject({ COLUMN_TYPE: "char(36)", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin", IS_NULLABLE: "NO" });
    expect(memberColumns.find(row => row.COLUMN_NAME === "leaveOperationId")).toMatchObject({ COLUMN_TYPE: "char(36)", CHARACTER_SET_NAME: "ascii", COLLATION_NAME: "ascii_bin", IS_NULLABLE: "YES" });
    expect(memberColumns.every(row => row.COLUMN_DEFAULT === null)).toBe(true);
    expect(memberColumns.some(row => /email|resume|userId|password/i.test(String(row.COLUMN_NAME)))).toBe(false);

    const [indexes] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('referralCircles','referralCircleMembers') GROUP BY TABLE_NAME, INDEX_NAME ORDER BY TABLE_NAME, INDEX_NAME",
    );
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ TABLE_NAME: "referralCircles", INDEX_NAME: "PRIMARY", NON_UNIQUE: 0, cols: "id" }),
      expect.objectContaining({ TABLE_NAME: "referralCircles", INDEX_NAME: "referralCircles_operation_uq", NON_UNIQUE: 0, cols: "ownerCanonicalPersonId,operationId" }),
      expect.objectContaining({ TABLE_NAME: "referralCircles", INDEX_NAME: "referralCircles_invite_uq", NON_UNIQUE: 0, cols: "inviteCodeHash" }),
      expect.objectContaining({ TABLE_NAME: "referralCircles", INDEX_NAME: "referralCircles_owner_idx", NON_UNIQUE: 1, cols: "ownerCanonicalPersonId,createdAt,id" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", INDEX_NAME: "PRIMARY", NON_UNIQUE: 0, cols: "circleId,canonicalPersonId" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", INDEX_NAME: "referralCircleMembers_join_uq", NON_UNIQUE: 0, cols: "canonicalPersonId,joinOperationId" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", INDEX_NAME: "referralCircleMembers_leave_uq", NON_UNIQUE: 0, cols: "canonicalPersonId,leaveOperationId" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", INDEX_NAME: "referralCircleMembers_person_idx", NON_UNIQUE: 1, cols: "canonicalPersonId,leftAt,circleId" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", INDEX_NAME: "referralCircleMembers_circle_idx", NON_UNIQUE: 1, cols: "circleId,leftAt,joinedAt,canonicalPersonId" }),
    ]));
    expect(indexes).toHaveLength(9);

    const [fks] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, DELETE_RULE, UPDATE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME IN ('referralCircles','referralCircleMembers') ORDER BY TABLE_NAME, CONSTRAINT_NAME",
    );
    expect(fks).toEqual([
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", CONSTRAINT_NAME: "referralCircleMembers_circle_fk", REFERENCED_TABLE_NAME: "referralCircles", DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT" }),
      expect.objectContaining({ TABLE_NAME: "referralCircleMembers", CONSTRAINT_NAME: "referralCircleMembers_person_fk", REFERENCED_TABLE_NAME: "canonicalPeople", DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT" }),
      expect.objectContaining({ TABLE_NAME: "referralCircles", CONSTRAINT_NAME: "referralCircles_person_fk", REFERENCED_TABLE_NAME: "canonicalPeople", DELETE_RULE: "RESTRICT", UPDATE_RULE: "RESTRICT" }),
    ]);

    const [checks] = await db.query<RowDataPacket[]>(
      "SELECT TABLE_NAME, CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('referralCircles','referralCircleMembers') AND CONSTRAINT_TYPE='CHECK' ORDER BY TABLE_NAME, CONSTRAINT_NAME",
    );
    expect(checks.map(row => `${row.TABLE_NAME}:${row.CONSTRAINT_NAME}`)).toEqual([
      "referralCircleMembers:referralCircleMembers_ids_ck",
      "referralCircleMembers:referralCircleMembers_lifecycle_ck",
      "referralCircleMembers:referralCircleMembers_ops_ck",
      "referralCircles:referralCircles_invite_ck",
      "referralCircles:referralCircles_invite_hash_ck",
      "referralCircles:referralCircles_name_ck",
      "referralCircles:referralCircles_person_ck",
      "referralCircles:referralCircles_time_ck",
    ]);
  });
});

test("circle migration refuses incompatible existing tables before any DDL and resumes a compatible partial install", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE referralCircles (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await expect(db.query(migration())).rejects.toThrow();
    const [members] = await db.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralCircleMembers'",
    );
    expect(members[0]?.total).toBe(0);
    const [columns] = await db.query<RowDataPacket[]>(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='referralCircles' ORDER BY ORDINAL_POSITION",
    );
    expect(columns.map(row => row.COLUMN_NAME)).toEqual(["id"]);
  });
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertCircle(db, 1);
    await db.query("DROP TABLE referralCircleMembers");
    await db.query(migration());
    const [circles] = await db.query<RowDataPacket[]>("SELECT id, name, kind FROM referralCircles ORDER BY id");
    expect(circles).toEqual([{ id: 1, name: "Bay Area Alumni 東京", kind: "alumni" }]);
    const [members] = await db.query<RowDataPacket[]>("SELECT * FROM referralCircleMembers");
    expect(members).toEqual([]);
  });
});
