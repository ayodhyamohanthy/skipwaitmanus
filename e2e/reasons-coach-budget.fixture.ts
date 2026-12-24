// Shared real-MySQL setup for the reasons-coach budget proofs (REASONS-coach-durable-store). Not a test file:
// Playwright collects only *.e2e.ts. Each proof gets its own throwaway database with migration 0138 applied as
// shipped, plus the two identity tables the store locks, so nothing touches the prepared e2e schema.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect } from "playwright/test";
import { createReasonsCoachBudgetStore, type ReasonsCoachBudgetOptions } from "../server/reasonsCoachBudgetStore";
import type { CoachDatabase } from "../server/reasonsCoachBudgetAuthority";
import { reasonsCoachInputSchema, type ReasonsCoachFunding } from "../shared/reasonsCoach";
import type { ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";

export const poolId = "00000000-0000-4000-8000-000000000001";
export const root = "reasons-coach-e2e-root-key-0123456789abcdef";
export const expiry = "2099-12-31T23:59:59.999Z";
export const input = reasonsCoachInputSchema.parse({ reasons: ["Built a reliable import", "Reduced manual review", "Enjoy the team's problem"] });
export const otherInput = reasonsCoachInputSchema.parse({ reasons: ["Led the billing migration", "Cut support tickets", "Like the product"] });
/** Maximum liability of one call under `policy`: ceil((1000 + 240) * 1_000_000 / 1_000_000) + 0 micro-USD. */
export const liability = 1240;
/** The liability of `calls` calls as the decimal string the store and its rows use. */
export function micros(calls: number): string {
  return String(liability * calls);
}
export const policy: ReasonsCoachPolicy = {
  inputTokensMax: 1000, billableOutputTokensMax: 240,
  inputMicrosPerMillion: "1000000", outputMicrosPerMillion: "1000000", fixedChargeMicros: "0",
  endpoint: "https://coach.example.test/v1",
  model: "test-model-1",
  termsEvidenceRef: "a".repeat(64), pricingEvidenceRef: "b".repeat(64), tokenBoundEvidenceRef: "c".repeat(64),
  freeEntitlementEvidenceRef: null, evidenceExpiresAt: expiry,
};
export type AuthorizedFunding = Extract<ReasonsCoachFunding, { state: "authorized" }>;
export function funding(overrides: Partial<AuthorizedFunding> = {}): AuthorizedFunding {
  return {
    state: "authorized", poolId, fundingAccountRef: "d".repeat(64), policyRevision: 1,
    lifetimeCeilingMicros: "1240", consumedMicros: "0", dailyCeilingMicros: "1240", expiresAt: expiry,
    fundingEvidenceRef: "e".repeat(64), hardStopEvidenceRef: "f".repeat(64), policy, ...overrides,
  };
}

/** Accounts 1 and 2 are separate people; 3 and 4 are linked logins of person 3; 5 has no canonical person. */
export async function isolatedDatabase(run: (pool: Pool, database: CoachDatabase, connect: () => Pool) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Coach budget proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: false, supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000 };
  const admin = await mysql.createConnection(options);
  const databaseName = `sw_coach_${randomUUID().replaceAll("-", "")}`;
  const pools: Pool[] = [];
  const connect = () => {
    const created = mysql.createPool({ ...options, database: databaseName, connectionLimit: 4, timezone: "Z" });
    pools.push(created);
    return created;
  };
  try {
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    const pool = connect();
    await pool.query("SET time_zone='+00:00'");
    await pool.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB");
    await pool.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT FALSE, CONSTRAINT users_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT) ENGINE=InnoDB");
    await pool.query("INSERT INTO canonicalPeople (id,suspended) VALUES (1,0),(2,0),(3,0)");
    await pool.query("INSERT INTO users (id,canonicalPersonId,suspended) VALUES (1,1,0),(2,2,0),(3,3,0),(4,3,0),(5,NULL,0)");
    await pool.query(readFileSync(new URL("../drizzle/deploy/0138_reasons_coach_budget.sql", import.meta.url), "utf8"));
    await run(pool, drizzle(pool), connect);
  } finally {
    for (const created of pools) await created.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``);
    await admin.end();
  }
}

export type Clock = { now: Date; trusted: boolean };
export function options(database: CoachDatabase, settings: { enabled?: boolean; clock?: () => Clock; policyRevision?: number } = {}): ReasonsCoachBudgetOptions {
  return {
    database: async () => database,
    rootKey: () => root,
    clock: settings.clock ?? (() => ({ now: new Date("2026-12-08T01:00:00.000Z"), trusted: true })),
    enabled: () => settings.enabled ?? true,
    configuration: () => ({ poolId, policyRevision: settings.policyRevision ?? 1 }),
  };
}

export async function provision(database: CoachDatabase, settings: Parameters<typeof options>[1] = {}, overrides: Partial<AuthorizedFunding> = {}) {
  const store = createReasonsCoachBudgetStore(options(database, settings));
  expect(await store.provision({ funding: funding(overrides), enabled: true, dryRun: false })).toEqual({ state: "applied" });
  return store;
}

/** A fresh key per call, so a proof never reuses a replay key by accident. */
export function key(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

export async function ledger(pool: Pool) {
  const [[pools]] = await pool.query("SELECT CAST(consumedMicros AS CHAR) AS consumed FROM reasonsCoachFundingPools") as unknown as [[{ consumed: string }]];
  const [days] = await pool.query("SELECT DATE_FORMAT(dayUtc,'%Y-%m-%d') AS day, requestCount AS requests, CAST(consumedMicros AS CHAR) AS consumed, CAST(ceilingMicros AS CHAR) AS ceiling FROM reasonsCoachGlobalDays ORDER BY dayUtc") as unknown as [Array<{ day: string; requests: number; consumed: string; ceiling: string }>];
  const [users] = await pool.query("SELECT DATE_FORMAT(dayUtc,'%Y-%m-%d') AS day, principal, requestCount AS requests FROM reasonsCoachUserDays ORDER BY dayUtc, principal") as unknown as [Array<{ day: string; principal: string; requests: number }>];
  const [receipts] = await pool.query("SELECT principal, accountId, state, dispatchedAt IS NOT NULL AS dispatched, CAST(liabilityMicros AS CHAR) AS liability FROM reasonsCoachReceipts ORDER BY principal, accountId, state, keyDigest") as unknown as [Array<{ principal: string; accountId: number; state: string; dispatched: number; liability: string }>];
  return { poolConsumed: pools.consumed, days, users, receipts };
}
