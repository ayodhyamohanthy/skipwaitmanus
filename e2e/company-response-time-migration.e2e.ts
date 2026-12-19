import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";

const migration = () => readFileSync(new URL("../drizzle/deploy/0166_company_response_time_indexes.sql", import.meta.url), "utf8");

async function isolatedDatabase(run: (db: Connection) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Company response time migration proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_response_time_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let db: Connection | undefined;
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    created = true;
    db = await mysql.createConnection({ ...options, database });
    await db.query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION'");
    await db.query("CREATE TABLE `referralRequests` (`id` INT NOT NULL AUTO_INCREMENT, `coverageVisibleAt` TIMESTAMP NULL, PRIMARY KEY (`id`)) ENGINE=InnoDB");
    await db.query("CREATE TABLE `referralTransitionEvents` (`id` INT NOT NULL AUTO_INCREMENT, `referralRequestId` INT NOT NULL, `action` VARCHAR(40) NOT NULL, `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (`id`), FOREIGN KEY (`referralRequestId`) REFERENCES `referralRequests` (`id`) ON DELETE CASCADE) ENGINE=InnoDB");
    await run(db);
  } finally {
    try { if (db) await db.end(); }
    finally { try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); } }
  }
}

async function indexes(db: Connection) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN ('referral_requests_coverage_visible_idx','referral_transition_action_created_idx') ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX");
  return rows.map(row => ({ table: row.TABLE_NAME, name: row.INDEX_NAME, seq: row.SEQ_IN_INDEX, column: row.COLUMN_NAME, nonUnique: row.NON_UNIQUE }));
}

test("response-time index migration applies twice, preserves existing rows and exposes both exact indexes", async () => {
  await isolatedDatabase(async db => {
    await db.execute("INSERT INTO referralRequests (id, coverageVisibleAt) VALUES (?, ?)", [1, "2026-10-01 00:00:00"]);
    await db.execute("INSERT INTO referralTransitionEvents (id, referralRequestId, action, createdAt) VALUES (?,?,?,?)", [1, 1, "approve", "2026-10-01 01:00:00"]);
    await db.query(migration());
    expect(await indexes(db)).toEqual([
      { table: "referralRequests", name: "referral_requests_coverage_visible_idx", seq: 1, column: "coverageVisibleAt", nonUnique: 1 },
      { table: "referralRequests", name: "referral_requests_coverage_visible_idx", seq: 2, column: "id", nonUnique: 1 },
      { table: "referralTransitionEvents", name: "referral_transition_action_created_idx", seq: 1, column: "action", nonUnique: 1 },
      { table: "referralTransitionEvents", name: "referral_transition_action_created_idx", seq: 2, column: "createdAt", nonUnique: 1 },
      { table: "referralTransitionEvents", name: "referral_transition_action_created_idx", seq: 3, column: "referralRequestId", nonUnique: 1 },
    ]);
    const [requests] = await db.query<RowDataPacket[]>("SELECT id, coverageVisibleAt FROM referralRequests ORDER BY id");
    const [events] = await db.query<RowDataPacket[]>("SELECT id, referralRequestId, action, createdAt FROM referralTransitionEvents ORDER BY id");
    expect(requests).toEqual([{ id: 1, coverageVisibleAt: "2026-10-01 00:00:00" }]);
    expect(events).toEqual([{ id: 1, referralRequestId: 1, action: "approve", createdAt: "2026-10-01 01:00:00" }]);
    await db.query(migration());
    expect(await indexes(db)).toHaveLength(5);
  });
});

test("bounded 90-day ranges use the new indexes with a large historical tail while preserving whole-history earliest answers", async () => {
  await isolatedDatabase(async db => {
    await db.query(migration());
    const history = 3000;
    const requestValues: unknown[][] = [];
    const eventValues: unknown[][] = [];
    for (let i = 1; i <= history; i += 1) {
      requestValues.push([i, `2026-01-${String((i % 28) + 1).padStart(2, "0")} 00:00:00`]);
      eventValues.push([i, i, i % 2 ? "approve" : "pass", `2026-01-${String((i % 28) + 1).padStart(2, "0")} 01:00:00`]);
    }
    // Recent answered requests (in the 90-day window), plus one recent request that was never answered.
    for (let i = history + 1; i <= history + 50; i += 1) {
      requestValues.push([i, "2026-11-15 00:00:00"]);
      eventValues.push([i, i, "approve", "2026-11-15 01:00:00"]);
    }
    requestValues.push([history + 51, "2026-11-15 00:00:00"]);
    const insertRequests = async (start: number) => {
      const chunk = requestValues.slice(start, start + 500);
      if (!chunk.length) return;
      await db.query("INSERT INTO referralRequests (id, coverageVisibleAt) VALUES ?", [chunk]);
      return insertRequests(start + 500);
    };
    const insertEvents = async (start: number) => {
      const chunk = eventValues.slice(start, start + 500);
      if (!chunk.length) return;
      await db.query("INSERT INTO referralTransitionEvents (id, referralRequestId, action, createdAt) VALUES ?", [chunk]);
      return insertEvents(start + 500);
    };
    await insertRequests(0);
    await insertEvents(0);
    await db.query("ANALYZE TABLE referralRequests, referralTransitionEvents");

    const [requestPlan] = await db.query<RowDataPacket[]>("EXPLAIN SELECT id, coverageVisibleAt FROM referralRequests WHERE coverageVisibleAt >= '2026-09-06 00:00:00' AND coverageVisibleAt <= '2026-12-02 00:00:00'");
    expect(requestPlan[0]).toMatchObject({ type: "range", key: "referral_requests_coverage_visible_idx" });
    expect(Number(requestPlan[0].rows)).toBeLessThan(history);

    const [eventPlan] = await db.query<RowDataPacket[]>("EXPLAIN SELECT referralRequestId FROM referralTransitionEvents WHERE action IN ('approve','pass') AND createdAt >= '2026-09-06 00:00:00' AND createdAt <= '2026-12-05 00:00:00'");
    expect(eventPlan[0]).toMatchObject({ key: "referral_transition_action_created_idx" });
    expect(["range", "ref"]).toContain(eventPlan[0].type);
    expect(Number(eventPlan[0].rows)).toBeLessThan(history);

    const [window] = await db.query<RowDataPacket[]>("SELECT id FROM referralRequests WHERE coverageVisibleAt >= '2026-09-06 00:00:00' AND coverageVisibleAt <= '2026-12-02 00:00:00' ORDER BY id");
    expect(window).toHaveLength(51);
    const [answered] = await db.query<RowDataPacket[]>("SELECT DISTINCT referralRequestId FROM referralTransitionEvents WHERE action IN ('approve','pass') AND createdAt >= '2026-09-06 00:00:00' AND createdAt <= '2026-12-05 00:00:00' ORDER BY referralRequestId");
    expect(answered).toHaveLength(50);
    const [earliest] = await db.query<RowDataPacket[]>("SELECT referralRequestId, MIN(createdAt) AS firstAnswer FROM referralTransitionEvents WHERE action IN ('approve','pass') AND referralRequestId IN (1, 3001) GROUP BY referralRequestId ORDER BY referralRequestId");
    expect(earliest).toEqual([
      { referralRequestId: 1, firstAnswer: "2026-01-02 01:00:00" },
      { referralRequestId: 3001, firstAnswer: "2026-11-15 01:00:00" },
    ]);
  });
});
