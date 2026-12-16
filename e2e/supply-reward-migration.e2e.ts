import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0141_supply_reward_grants.sql", import.meta.url), "utf8");
const instant = "2026-12-08 00:00:00.123";

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Supply migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_supply_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    for (const table of ["canonicalPeople", "users", "companyCoverageInvitations"]) {
      await db.query(`CREATE TABLE ${table} (id INT NOT NULL PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB`);
      await db.query(`INSERT INTO ${table} VALUES (1,11),(2,22),(3,33),(4,44),(5,55),(6,66)`);
    }
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

interface GrantInput {
  id: number;
  inviterCanonicalPersonId?: number;
  inviterUserId?: number;
  joinerCanonicalPersonId?: number;
  joinerUserId?: number;
  invitationId?: number;
  companyKey?: string;
}
async function insertGrant(db: Connection, input: GrantInput) {
  await db.execute("INSERT INTO supplyRewardGrants (id,inviterCanonicalPersonId,inviterUserId,joinerCanonicalPersonId,joinerUserId,invitationId,companyKey,companyDomain,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)", [
    input.id, input.inviterCanonicalPersonId ?? 1, input.inviterUserId ?? 1, input.joinerCanonicalPersonId ?? input.id + 1,
    input.joinerUserId ?? input.id + 1, input.invitationId ?? input.id, input.companyKey ?? `company:${input.id}`,
    "lumen.example", instant, instant,
  ]);
}
async function snapshot(db: Connection) {
  const result: Record<string, RowDataPacket[]> = {};
  for (const table of ["canonicalPeople", "users", "companyCoverageInvitations", "supplyRewardGrants"]) {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT * FROM ${table} ORDER BY id`);
    result[table] = rows;
  }
  return result;
}

test("supply SQL applies twice, stays empty, preserves populated receipts and millisecond dates", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const empty = await snapshot(db);
    expect(empty.supplyRewardGrants).toEqual([]);
    for (const table of ["canonicalPeople", "users", "companyCoverageInvitations"]) expect(empty[table]).toHaveLength(6);
    await db.query(migration());
    expect(await snapshot(db)).toEqual(empty);
    await insertGrant(db, { id: 1 });
    const pending = (await snapshot(db)).supplyRewardGrants[0];
    expect(pending).toMatchObject({ status: "pending_first_decision", unitsGranted: 3, unitsRemaining: 0, grantedMonthKey: null, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null, createdAt: instant, updatedAt: instant });
    await db.execute("UPDATE supplyRewardGrants SET status='unlocked',unitsRemaining=2,grantedMonthKey='2026-12',unlockedAt=?,expiresAt='2027-03-08 00:00:00.123',unlockTransitionEventId=9,updatedAt=? WHERE id=1", [instant, instant]);
    const before = await snapshot(db);
    await db.query("SET SESSION time_zone='+05:30'");
    await db.query(migration());
    expect(await snapshot(db)).toEqual(before);
  });
});

test("supply independently enforces canonical-company, canonical-joiner and invitation uniqueness", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    await insertGrant(db, { id: 1 });
    for (const collision of [{ companyKey: "company:1" }, { joinerCanonicalPersonId: 2 }, { invitationId: 1 }]) {
      await expect(insertGrant(db, { id: 2, ...collision })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    }
    await insertGrant(db, { id: 2, inviterCanonicalPersonId: 2, companyKey: "company:1" });
    await expect(insertGrant(db, { id: 3, companyKey: "company:1", inviterUserId: 5 })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await expect(db.execute("UPDATE supplyRewardGrants SET status='invented' WHERE id=1")).rejects.toMatchObject({ code: "WARN_DATA_TRUNCATED" });
  });
});


for (const [column, table, id] of [
  ["inviterCanonicalPersonId", "canonicalPeople", 1], ["inviterUserId", "users", 1],
  ["joinerCanonicalPersonId", "canonicalPeople", 2], ["joinerUserId", "users", 2],
  ["invitationId", "companyCoverageInvitations", 1],
] as const) {
  test(`supply ${column} rejects missing parents and cascades only its own grant`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await expect(insertGrant(db, { id: 1, [column]: 999 })).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await insertGrant(db, { id: 1 });
      await insertGrant(db, { id: 2, inviterCanonicalPersonId: 4, inviterUserId: 4, joinerCanonicalPersonId: 5, joinerUserId: 5, invitationId: 4 });
      await db.execute(`DELETE FROM ${table} WHERE id=?`, [id]);
      const [rows] = await db.query<RowDataPacket[]>("SELECT id FROM supplyRewardGrants ORDER BY id");
      expect(rows).toEqual([{ id: 2 }]);
    });
  });
}

const driftCases = [
  ["amount default", "ALTER TABLE supplyRewardGrants MODIFY unitsGranted INT NOT NULL DEFAULT 4"],
  ["datetime precision", "ALTER TABLE supplyRewardGrants MODIFY unlockedAt DATETIME NULL"],
  ["identity nullability", "ALTER TABLE supplyRewardGrants MODIFY inviterUserId INT NULL"],
  ["company collation", "ALTER TABLE supplyRewardGrants MODIFY companyKey VARCHAR(255) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL"],
  ["unique company", "ALTER TABLE supplyRewardGrants DROP INDEX supply_reward_company_uq, ADD KEY supply_reward_company_uq (inviterCanonicalPersonId,companyKey)"],
  ["index order", "ALTER TABLE supplyRewardGrants DROP INDEX supply_reward_available_idx, ADD KEY supply_reward_available_idx (inviterCanonicalPersonId,expiresAt,status)"],
  ["index visibility", "ALTER TABLE supplyRewardGrants ALTER INDEX supply_reward_month_idx INVISIBLE"],
  ["reference target", "ALTER TABLE supplyRewardGrants DROP FOREIGN KEY supply_reward_invitation_fk; ALTER TABLE supplyRewardGrants ADD CONSTRAINT supply_reward_invitation_fk FOREIGN KEY (invitationId) REFERENCES users(id) ON DELETE CASCADE ON UPDATE RESTRICT"],
  ["reference action", "ALTER TABLE supplyRewardGrants DROP FOREIGN KEY supply_reward_invitation_fk; ALTER TABLE supplyRewardGrants ADD CONSTRAINT supply_reward_invitation_fk FOREIGN KEY (invitationId) REFERENCES companyCoverageInvitations(id) ON DELETE RESTRICT ON UPDATE RESTRICT"],
  ["extra column", "ALTER TABLE supplyRewardGrants ADD extraState INT NULL"],
  ["extra check", "ALTER TABLE supplyRewardGrants ADD CONSTRAINT supply_unexpected CHECK (unitsRemaining>=0)"],
] as const;
for (const [label, drift] of driftCases) {
  test(`supply refuses ${label} drift without rewriting stored receipts`, async () => {
    await isolatedDatabase(async db => {
      await db.query(migration());
      await insertGrant(db, { id: 1 });
      await db.query(drift);
      const before = await snapshot(db);
      await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
      expect(await snapshot(db)).toEqual(before);
    });
  });
}

test("supply refuses an incompatible existing target before making any changes", async () => {
  await isolatedDatabase(async db => {
    await db.query("CREATE TABLE supplyRewardGrants (id INT PRIMARY KEY, preserved INT NOT NULL) ENGINE=InnoDB");
    await db.query("INSERT INTO supplyRewardGrants VALUES (77,88)");
    await expect(db.query(migration())).rejects.toMatchObject({ code: "ER_INVALID_JSON_TEXT_IN_PARAM" });
    const [rows] = await db.query<RowDataPacket[]>("SELECT * FROM supplyRewardGrants");
    expect(rows).toEqual([{ id: 77, preserved: 88 }]);
  });
});
