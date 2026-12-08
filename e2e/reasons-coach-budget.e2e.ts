import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { expect, test } from "playwright/test";
import { createReasonsCoachBudgetStore } from "../server/reasonsCoachBudgetStore";
import type { CoachDatabase } from "../server/reasonsCoachBudgetAuthority";
import { reasonsCoachInputSchema } from "../shared/reasonsCoach";
import type { ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";

const poolId = "00000000-0000-4000-8000-000000000001";
const root = "reasons-coach-e2e-root-key-0123456789abcdef";
const expiry = "2099-12-31T23:59:59.999Z";
const input = reasonsCoachInputSchema.parse({ reasons: ["Built a reliable import", "Reduced manual review", "Enjoy the team's problem"] });
const policy: ReasonsCoachPolicy = {
  inputTokensMax: 1000, billableOutputTokensMax: 240,
  inputMicrosPerMillion: "1000000", outputMicrosPerMillion: "1000000", fixedChargeMicros: "0",
  endpoint: "https://coach.example.test/v1",
  model: "test-model-1",
  termsEvidenceRef: "a".repeat(64), pricingEvidenceRef: "b".repeat(64), tokenBoundEvidenceRef: "c".repeat(64),
  freeEntitlementEvidenceRef: null, evidenceExpiresAt: expiry,
};

async function isolatedDatabase(run: (pool: Pool, database: CoachDatabase) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Coach budget proof requires local MySQL");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: false, supportBigNumbers: true, bigNumberStrings: false, connectTimeout: 5_000 };
  const admin = await mysql.createConnection(options);
  const databaseName = `sw_coach_${randomUUID().replaceAll("-", "")}`;
  let pool: Pool | undefined;
  try {
    await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    pool = mysql.createPool({ ...options, database: databaseName, connectionLimit: 4 });
    await pool.query("SET time_zone='+00:00'");
    await pool.query("CREATE TABLE canonicalPeople (id INT NOT NULL PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE) ENGINE=InnoDB");
    await pool.query("CREATE TABLE users (id INT NOT NULL PRIMARY KEY, canonicalPersonId INT NULL, suspended BOOLEAN NOT NULL DEFAULT FALSE, CONSTRAINT users_person_fk FOREIGN KEY (canonicalPersonId) REFERENCES canonicalPeople(id) ON DELETE RESTRICT) ENGINE=InnoDB");
    await pool.query("INSERT INTO canonicalPeople (id,suspended) VALUES (1,0),(2,0)");
    await pool.query("INSERT INTO users (id,canonicalPersonId,suspended) VALUES (1,1,0),(2,2,0)");
    await pool.query(readFileSync(new URL("../drizzle/deploy/0138_reasons_coach_budget.sql", import.meta.url), "utf8"));
    await run(pool, drizzle(pool));
  } finally {
    if (pool) await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${databaseName}\``);
    await admin.end();
  }
}

function options(database: CoachDatabase, enabled = true) {
  return {
    database: async () => database,
    rootKey: () => root,
    clock: () => ({ now: new Date("2026-12-08T01:00:00.000Z"), trusted: true }),
    enabled: () => enabled,
    configuration: () => ({ poolId, policyRevision: 1 }),
  };
}

async function provision(database: CoachDatabase, enabled = true) {
  const store = createReasonsCoachBudgetStore(options(database, enabled));
  const result = await store.provision({
    funding: {
      state: "authorized", poolId, fundingAccountRef: "d".repeat(64), policyRevision: 1,
      lifetimeCeilingMicros: "1240", consumedMicros: "0", dailyCeilingMicros: "1240", expiresAt: expiry,
      fundingEvidenceRef: "e".repeat(64), hardStopEvidenceRef: "f".repeat(64), policy,
    }, enabled: true, dryRun: false,
  });
  expect(result).toEqual({ state: "applied" });
  return store;
}

test("durable admission serializes the last liability and preserves replay state", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = await provision(database);
    const keys = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
    const attempts = await Promise.all(keys.map(key => store.admit({ accountId: 1, key, input })));
    expect(attempts.filter(result => result.state === "admitted")).toHaveLength(1);
    expect(attempts.filter(result => result.state === "exhausted")).toHaveLength(1);
    const admitted = attempts.find(result => result.state === "admitted");
    if (!admitted || admitted.state !== "admitted") throw new Error("missing admitted attempt");
    const winningKey = keys[attempts.findIndex(result => result.state === "admitted")];
    if (!winningKey) throw new Error("missing winning key");
    expect(await store.admit({ accountId: 1, key: winningKey, input })).toEqual({ state: "replay" });
  });
});

test("a committed capability dispatches once and response loss cannot redispatch", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = await provision(database);
    const admission = await store.admit({ accountId: 1, key: "00000000-0000-4000-8000-000000000003", input });
    expect(admission.state).toBe("admitted");
    if (admission.state !== "admitted") throw new Error("admission failed");
    let calls = 0;
    const result = await store.dispatch({ capability: admission.capability, accountId: 1, input }, async () => {
      calls += 1;
      return { state: "succeeded" as const, value: "bounded" };
    });
    expect(result).toEqual({ state: "completed", outcome: "succeeded", value: "bounded" });
    expect(calls).toBe(1);
    const replay = await store.dispatch({ capability: admission.capability, accountId: 1, input }, async () => {
      calls += 1;
      return { state: "succeeded" as const, value: "should-not-run" };
    });
    expect(replay).toEqual({ state: "unavailable" });
    expect(calls).toBe(1);
  });
});

test("disabled coach performs no storage admission", async () => {
  await isolatedDatabase(async (_pool, database) => {
    const store = createReasonsCoachBudgetStore(options(database, false));
    expect(await store.admit({ accountId: 1, key: "00000000-0000-4000-8000-000000000004", input })).toEqual({ state: "unavailable", reason: "disabled" });
  });
});

