// Database-only proof: two independent pools/stores, isolated loopback databases,
// and the unchanged 0127 migration. No browser or application server is needed.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Connection, type ConnectionOptions, type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import type { companyBonusReports } from "../drizzle/schema";
import { createReferralBonusStore, type ReferralBonusStore } from "../server/referralBonusStore";
import { BONUS_REPORTS_PER_DAY, bonusReportInputSchema } from "../shared/referralBonus";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const INPUT = bonusReportInputSchema.parse({ reason: "figure_changed", note: "Private fixture correction", suggestedSourceUrl: null });
const MIGRATION = readFileSync(new URL("../drizzle/deploy/0127_company_referral_bonuses.sql", import.meta.url), "utf8");
type SeedReport = Pick<typeof companyBonusReports.$inferSelect, "companyId" | "reporterUserId" | "status" | "createdAt">;
type Fixture = { readonly pool: Pool; readonly store: ReferralBonusStore; readonly otherStore: ReferralBonusStore; readonly options: ConnectionOptions };
type IdentityLock = { readonly table: "canonicalPeople" | "users"; readonly id: number };
interface CountRow extends RowDataPacket { total: number | string }
interface InsertedRow extends RowDataPacket { createdAt: Date; reporterUserId: number; note: string | null }

function localOptions(): ConnectionOptions {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error("Set E2E_DATABASE_URL explicitly for the local bonus-report proof");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("E2E_DATABASE_URL must be a valid local MySQL URL"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error("Bonus-report proof refuses a non-loopback database");
  if (!["mysql:", "mysql2:"].includes(url.protocol) || !url.username || !url.port) {
    throw new Error("E2E_DATABASE_URL must specify a MySQL user and an explicit local port");
  }
  return { host, port: Number(url.port), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z" };
}

async function withDatabase(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const options = localOptions();
  const database = `sw_bonus_reports_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  const pools: Pool[] = [];
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    const pool = mysql.createPool({ ...options, database, connectionLimit: 6 });
    const otherPool = mysql.createPool({ ...options, database, connectionLimit: 6 });
    pools.push(pool, otherPool);
    // Only the identity/company prerequisites are fixture DDL; bonus tables use the actual SQL.
    await pool.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await pool.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, INDEX users_canonical_person_idx (canonicalPersonId)) ENGINE=InnoDB");
    await pool.query("CREATE TABLE companies (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB");
    await pool.query(MIGRATION);
    await pool.query("INSERT INTO canonicalPeople (id) VALUES (20), (30)");
    await pool.query("INSERT INTO users (id, canonicalPersonId) VALUES (2,20), (3,20), (4,30), (5,NULL), (6,NULL)");
    await pool.query("INSERT INTO companies (id) VALUES (10), (11)");
    await run({ pool, store: createReferralBonusStore(drizzle(pool)), otherStore: createReferralBonusStore(drizzle(otherPool)), options: { ...options, database } });
  } finally {
    try { await Promise.all(pools.map(pool => pool.end())); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); }
      finally { await admin.end(); }
    }
  }
}

function reportsFor(reporterUserId: number, length: number, createdAt = NOW): SeedReport[] {
  return Array.from({ length }, (_, index) => ({ companyId: index % 2 ? 11 : 10, reporterUserId, status: "open", createdAt }));
}

async function seedReports(pool: Pool, reports: readonly SeedReport[]): Promise<void> {
  for (const report of reports) await pool.execute(
    "INSERT INTO companyBonusReports (companyId, reporterUserId, reason, status, createdAt) VALUES (?, ?, 'other', ?, ?)",
    [report.companyId, report.reporterUserId, report.status, report.createdAt],
  );
}

async function reportCount(pool: Pool): Promise<number> {
  const [rows] = await pool.execute<CountRow[]>("SELECT COUNT(*) AS total FROM companyBonusReports");
  return Number(rows[0]?.total ?? 0);
}

/** Force all initial identity reads to precede the competing commits, including the RR failure case. */
async function behindIdentityLock<T>(fixture: Fixture, lock: IdentityLock, waiters: number, start: () => Promise<T>, duringWait?: (blocker: Connection) => Promise<void>): Promise<T> {
  const blocker = await mysql.createConnection(fixture.options);
  let pending: Promise<T> | undefined;
  try {
    await blocker.beginTransaction();
    await blocker.execute(`UPDATE \`${lock.table}\` SET id=id WHERE id=?`, [lock.id]);
    pending = start();
    void pending.catch(() => undefined);
    await expect.poll(async () => {
      const [rows] = await fixture.pool.execute<CountRow[]>(
        "SELECT COUNT(*) AS total FROM information_schema.PROCESSLIST WHERE DB=DATABASE() AND ID<>CONNECTION_ID() AND INFO LIKE ?",
        [`%from \`${lock.table}\`%for update`],
      );
      return Number(rows[0]?.total ?? 0);
    }, { timeout: 5000, intervals: [25, 50, 100], message: "report admissions must be waiting on the held identity lock" }).toBe(waiters);
    if (duringWait) await duringWait(blocker);
    await blocker.commit();
    return await pending;
  } finally {
    await blocker.rollback().catch(() => undefined);
    if (pending) await pending.catch(() => undefined);
    await blocker.end();
  }
}

test.describe("bonus-report admission on isolated MySQL", () => {
  test("canonical aliases at two companies race from four reports to one admission", async () => {
    await withDatabase(async fixture => {
      const { pool, store, otherStore } = fixture;
      await seedReports(pool, [...reportsFor(2, 2), ...reportsFor(3, 2)]);
      const results = await behindIdentityLock(fixture, { table: "canonicalPeople", id: 20 }, 2, () => Promise.all([
        store.createReport(10, 2, INPUT, NOW), otherStore.createReport(11, 3, INPUT, NOW),
      ]));
      expect(results.filter(result => result === "created")).toHaveLength(1);
      expect(results.filter(result => result === "limited")).toHaveLength(1);
      expect(await reportCount(pool)).toBe(BONUS_REPORTS_PER_DAY);
    });
  });

  test("eight simultaneous reports on empty history admit exactly five across both pools", async () => {
    await withDatabase(async fixture => {
      const { pool, store, otherStore } = fixture;
      const results = await behindIdentityLock(fixture, { table: "canonicalPeople", id: 20 }, 8, () => Promise.all(
        Array.from({ length: 8 }, (_, index) => index % 2
          ? otherStore.createReport(11, 3, INPUT, NOW) : store.createReport(10, 2, INPUT, NOW)),
      ));
      expect(results.filter(result => result === "created")).toHaveLength(BONUS_REPORTS_PER_DAY);
      expect(results.filter(result => result === "limited")).toHaveLength(8 - BONUS_REPORTS_PER_DAY);
      expect(await reportCount(pool)).toBe(BONUS_REPORTS_PER_DAY);
    });
  });

  test("all statuses and the exact cutoff count; expired and other-person rows do not", async () => {
    await withDatabase(async ({ pool, store, otherStore }) => {
      const cutoff = new Date(NOW.getTime() - DAY_MS);
      const current: SeedReport[] = [
        { companyId: 10, reporterUserId: 2, status: "fixed", createdAt: cutoff },
        { companyId: 11, reporterUserId: 3, status: "dismissed", createdAt: NOW },
        ...reportsFor(2, 2),
      ];
      const seed = [...current, ...reportsFor(3, 5, new Date(cutoff.getTime() - 1000)), ...reportsFor(4, 5)];
      await seedReports(pool, seed);
      expect(await store.createReport(11, 3, INPUT, NOW)).toBe("created");
      expect(await otherStore.createReport(10, 2, INPUT, NOW)).toBe("limited");
      expect(await reportCount(pool)).toBe(seed.length + 1);
      const [rows] = await pool.execute<InsertedRow[]>("SELECT reporterUserId, note, createdAt FROM companyBonusReports ORDER BY id DESC LIMIT 1");
      expect(rows[0]?.reporterUserId).toBe(3);
      expect(rows[0]?.note).toBe(INPUT.note);
      expect(rows[0]?.createdAt.getTime()).toBe(NOW.getTime());
    });
  });

  test("legacy null-person calls serialize on their own account and exclude other null accounts", async () => {
    await withDatabase(async fixture => {
      const { pool, store, otherStore } = fixture;
      const seed = [...reportsFor(5, BONUS_REPORTS_PER_DAY - 1), ...reportsFor(6, BONUS_REPORTS_PER_DAY)];
      await seedReports(pool, seed);
      const results = await behindIdentityLock(fixture, { table: "users", id: 5 }, 2, () => Promise.all([
        store.createReport(10, 5, INPUT, NOW), otherStore.createReport(11, 5, INPUT, NOW),
      ]));
      expect(results.filter(result => result === "created")).toHaveLength(1);
      expect(results.filter(result => result === "limited")).toHaveLength(1);
      expect(await reportCount(pool)).toBe(seed.length + 1);
    });
  });

  for (const scenario of [
    { table: "canonicalPeople", id: 20, actor: 2 },
    { table: "users", id: 5, actor: 5 },
  ] as const) test(`rebinding while waiting on ${scenario.table} fails without inserting`, async () => {
    await withDatabase(async fixture => {
      await expect(behindIdentityLock(fixture, scenario, 1,
        () => fixture.store.createReport(10, scenario.actor, INPUT, NOW),
        async blocker => { await blocker.execute("UPDATE users SET canonicalPersonId=30 WHERE id=?", [scenario.actor]); },
      )).rejects.toThrow("Canonical identity changed during bonus reporting");
      expect(await reportCount(fixture.pool)).toBe(0);
    });
  });

  test("missing identity and a failed insert consume nothing; another pool can retry", async () => {
    await withDatabase(async ({ pool, store, otherStore }) => {
      await seedReports(pool, reportsFor(2, BONUS_REPORTS_PER_DAY - 1));
      await expect(store.createReport(10, 999, INPUT, NOW)).rejects.toThrow("Reporter identity is unavailable");
      await expect(store.createReport(999, 2, INPUT, NOW)).rejects.toThrow();
      expect(await reportCount(pool)).toBe(BONUS_REPORTS_PER_DAY - 1);
      expect(await otherStore.createReport(10, 3, INPUT, NOW)).toBe("created");
      expect(await store.createReport(11, 2, INPUT, NOW)).toBe("limited");
      expect(await reportCount(pool)).toBe(BONUS_REPORTS_PER_DAY);
    });
  });
});
