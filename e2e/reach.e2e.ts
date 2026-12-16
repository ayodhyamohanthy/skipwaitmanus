// Composed HTTP/MySQL release proof. Identity, supply and capture are fixtures;
// the Express routes, crypto, evidence, report, store and migration are real.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { expect, test } from "playwright/test";
import request from "supertest";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord, ReferrerCandidate } from "../server/companyDirectorySource";
import { registerReachRoutes, type ReachFailureCode } from "../server/reachRoutes";
import { createReachStore } from "../server/reachStore";
import { createDrizzleReachRetentionStore, createReachRetention } from "../server/reachRetention";
import { createReachSigner } from "../server/reachTelemetry";
import { reachReportSchema, type ReachResolutionInput } from "../shared/reach";

const ROOT = "composed-reach-fixture-root";
const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const migration = readFileSync(new URL("../drizzle/deploy/0132_reach_telemetry.sql", import.meta.url), "utf8");
const person = { account: { id: 31, role: "user", canonicalPersonId: 41, email: "identity-canary@example.com" } };
const admin = { account: { id: 32, role: "admin", email: "admin@example.com" } };
const company: CompanyRecord = { id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Technology", location: "Global", functions: "[]", blurb: "", status: "listed", sortOrder: 1, updatedAt: new Date(NOW) };
const open: ReferrerCandidate = { userId: 50, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(NOW), paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false };

function harness(pool: Pool) {
  const db = drizzle(pool);
  const store = createReachStore(db);
  const state = { now: NOW, enabled: true, failSupply: false, identityReads: 0, storeReads: 0, directoryReads: 0 };
  const domains: CompanyDomainRecord[] = [{ companyId: 1, domain: "acme.com", isPrimary: true }, { companyId: 1, domain: "acme.io", isPrimary: false }];
  const candidates: ReferrerCandidate[] = [];
  const failures: Array<{ code: ReachFailureCode; route: string }> = [];
  const source: CompanyDirectorySource = {
    loadCompanies: async () => { state.directoryReads++; return [company]; },
    loadDomains: async () => domains,
    loadReferrerCandidates: async wanted => {
      if (state.failSupply) throw new Error("SELECT query-canary FROM private-canary");
      return candidates.filter(candidate => wanted.includes(candidate.workEmailDomain ?? ""));
    },
    loadAllocatedSlotCounts: async () => new Map(),
  };
  const app = express();
  app.use(express.json());
  registerReachRoutes(app, {
    enabled: () => state.enabled, signingRoot: () => ROOT, now: () => state.now,
    store: async () => { state.storeReads++; return store; }, directorySource: async () => source,
    operatorDomains: () => ["skipwait.me"], capture: (code, route) => { failures.push({ code, route }); },
    resolveIdentity: async req => {
      state.identityReads++;
      const actor = req.header("x-reach-fixture");
      if (actor === "admin") return admin;
      if (actor === "person") return person;
      if (actor === "alias") return { account: { ...person.account, id: 33 } };
      return undefined;
    },
  });
  const body = (target: ReachResolutionInput["company"] = { kind: "directory", slug: "acme" }): ReachResolutionInput => ({ version: 1, actionId: randomUUID(), actionAt: new Date(state.now).toISOString(), company: target, distinctAllowed: true });
  const post = (input = body(), actor = "") => request(app).post("/api/search/company-resolution").set("sec-fetch-site", "same-origin").set("x-reach-fixture", actor).send(input);
  const report = (weekStart?: string) => request(app).get("/api/admin/reach").set("x-reach-fixture", "admin").query(weekStart ? { weekStart } : {});
  const count = async (table: "reachResolutionReceipts" | "reachDailySearchers" | "reachCompanyDays") => {
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${table}\``);
    return Number(rows[0]?.n);
  };
  return { app, state, domains, candidates, failures, body, post, report, count, db };
}
type Harness = ReturnType<typeof harness>;

async function withDatabase(run: (h: Harness, pool: Pool) => Promise<void>): Promise<void> {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Reach HTTP proof refuses a non-local database");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), multipleStatements: true, dateStrings: true };
  const database = `sw_reach_http_${randomUUID().replaceAll("-", "")}`;
  const connection = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let created = false;
  try {
    await connection.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    pool = mysql.createPool({ ...options, database, connectionLimit: 12 });
    await pool.query(migration);
    await pool.query("CREATE TABLE unrelated_fixture (id INT PRIMARY KEY, marker VARCHAR(32)); INSERT INTO unrelated_fixture VALUES (1, 'preserved')");
    await run(harness(pool), pool);
    const [rows] = await pool.query<RowDataPacket[]>("SELECT id, marker FROM unrelated_fixture");
    expect(rows.map(row => ({ ...row }))).toEqual([{ id: 1, marker: "preserved" }]);
  } finally {
    try { if (pool) await pool.end(); }
    finally {
      try { if (created) await connection.query(`DROP DATABASE \`${database}\``); }
      finally { await connection.end(); }
    }
  }
}

const accepted = (response: request.Response) => {
  expect(response.status).toBe(202);
  expect(response.body).toEqual({ ok: true });
  expect(response.headers["cache-control"]).toBe("private, no-store");
};

test.describe("reach composed HTTP and real MySQL", () => {
  test("one gesture replays once; real repeats and aliases count with one daily canonical searcher", async () => {
    await withDatabase(async (h, pool) => {
      h.candidates.push(open);
      const action = h.body();
      const responses = await Promise.all(Array.from({ length: 8 }, () => h.post(action, "person")));
      responses.forEach(accepted);
      expect(await h.count("reachResolutionReceipts")).toBe(1);
      accepted(await h.post(h.body(), "alias"));
      accepted(await h.post(h.body()));
      const response = await h.report();
      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      const report = reachReportSchema.parse(response.body);
      expect(report).toMatchObject({ resolvedSearches: 3, reachableSearches: 3, reach: 1 });
      expect(report.dailySignedInSearchers.find(day => day.dayUtc === "2026-12-03")?.count).toBe(1);
      expect(await h.count("reachDailySearchers")).toBe(1);
      const [receipts] = await pool.query<RowDataPacket[]>("SELECT * FROM reachResolutionReceipts");
      const [searchers] = await pool.query<RowDataPacket[]>("SELECT * FROM reachDailySearchers");
      expect(JSON.stringify({ receipts, searchers, report })).not.toMatch(/identity-canary|canonicalPersonId|query-canary|app_session_id/);
      expect(h.failures).toEqual([]);
    });
  });

  test("discovered aliases coalesce to current directory ownership without changing historical reach", async () => {
    await withDatabase(async h => {
      h.domains.splice(0);
      const witness = createReachSigner(ROOT).witness("acme.io", new Date(h.state.now));
      expect(witness).toBeDefined();
      if (!witness) throw new Error("Fixture witness is missing");
      accepted(await h.post(h.body({ kind: "discovered", domain: "acme.io", witness })));
      h.domains.push({ companyId: 1, domain: "acme.io", isPrimary: true });
      accepted(await h.post(h.body()));
      const report = reachReportSchema.parse((await h.report()).body);
      expect(report).toMatchObject({ resolvedSearches: 2, noReferrerSearches: 2, reach: 0 });
      expect(report.topCompaniesWithoutReferrers).toEqual([{ companyKey: "directory:acme", companyName: "Acme", companySlug: "acme", domain: "acme.io", resolvedSearches: 2, noReferrerSearches: 2 }]);
      h.candidates.push({ ...open, workEmailDomain: "acme.io" });
      const joined = reachReportSchema.parse((await h.report()).body);
      expect(joined.topCompaniesWithoutReferrers).toEqual([]);
      expect(joined).toMatchObject({ resolvedSearches: 2, noReferrerSearches: 2, reach: 0 });
    });
  });

  test("UTC midnight and Monday separate daily counts and weekly history", async () => {
    await withDatabase(async h => {
      h.state.now = Date.parse("2026-12-06T23:59:59.000Z");
      accepted(await h.post(h.body(), "person"));
      h.state.now = Date.parse("2026-12-07T00:00:01.000Z");
      accepted(await h.post(h.body(), "person"));
      const current = reachReportSchema.parse((await h.report()).body);
      const previous = reachReportSchema.parse((await h.report("2026-11-30")).body);
      expect(current).toMatchObject({ weekStart: "2026-12-07", resolvedSearches: 1 });
      expect(current.dailySignedInSearchers).toEqual([{ dayUtc: "2026-12-07", count: 1 }]);
      expect(previous).toMatchObject({ weekStart: "2026-11-30", weekEndExclusive: "2026-12-07T00:00:00.000Z", resolvedSearches: 1 });
      expect(previous.dailySignedInSearchers.find(day => day.dayUtc === "2026-12-06")?.count).toBe(1);
      expect(await h.count("reachDailySearchers")).toBe(2);
    });
  });

  test("failed supply remains unknown with honest bounds and unavailable outreach", async () => {
    await withDatabase(async h => {
      h.candidates.push(open);
      accepted(await h.post());
      h.state.failSupply = true;
      accepted(await h.post());
      const report = reachReportSchema.parse((await h.report()).body);
      expect(report).toMatchObject({ resolvedSearches: 2, reachableSearches: 1, unknownSearches: 1, noReferrerSearches: 0, reach: null, reachLowerBound: 0.5, reachUpperBound: 1, outreachState: "unavailable", topCompaniesWithoutReferrers: [] });
      expect(h.failures).toEqual([{ code: "reach_evidence_unknown", route: "/api/search/company-resolution" }, { code: "reach_directory_unavailable", route: "/api/admin/reach" }]);
      expect(JSON.stringify({ report, failures: h.failures })).not.toMatch(/query-canary|private-canary|SELECT|identity-canary/);
    });
  });

  test("denial and switch-off never read storage; retention still purges and old retries stay expired", async () => {
    await withDatabase(async (h, pool) => {
      for (const actor of ["", "person"]) {
        const denied = await request(h.app).get("/api/admin/reach").set("x-reach-fixture", actor);
        expect(denied.status).toBe(actor ? 403 : 401);
        expect(denied.headers["cache-control"]).toBe("private, no-store");
      }
      expect(h.state.storeReads).toBe(0);
      const action = h.body();
      accepted(await h.post(action, "person"));
      const reads = { identity: h.state.identityReads, store: h.state.storeReads, directory: h.state.directoryReads };
      h.state.enabled = false;
      for (const response of [await h.post(), await h.report()]) {
        expect(response.status).toBe(404);
        expect(response.headers["cache-control"]).toBe("private, no-store");
      }
      expect({ identity: h.state.identityReads, store: h.state.storeReads, directory: h.state.directoryReads }).toEqual(reads);
      h.state.now += 9 * 86_400_000;
      const retained = createDrizzleReachRetentionStore(h.db);
      const result = await createReachRetention(async () => retained)({ nowMs: h.state.now, windowKey: "reach-fixture" });
      expect(result).toEqual({ processed: 2, failed: 0 });
      expect(await h.count("reachResolutionReceipts")).toBe(0);
      expect(await h.count("reachDailySearchers")).toBe(0);
      expect(await h.count("reachCompanyDays")).toBe(1);
      h.state.enabled = true;
      const expired = await h.post(action, "person");
      expect(expired.status).toBe(410);
      expect(expired.headers["cache-control"]).toBe("private, no-store");
      expect(await h.count("reachResolutionReceipts")).toBe(0);
      const [rows] = await pool.query<RowDataPacket[]>("SELECT resolvedSearches FROM reachCompanyDays");
      expect(Number(rows[0]?.resolvedSearches)).toBe(1);
    });
  });

  test("a failed transaction leaves no partial count and the same HTTP action recovers once", async () => {
    await withDatabase(async (h, pool) => {
      await pool.query("CREATE TRIGGER fail_reach BEFORE INSERT ON reachCompanyDays FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'query-canary'");
      const action = h.body();
      const failed = await h.post(action, "person");
      expect(failed.status).toBe(503);
      expect(failed.headers["cache-control"]).toBe("private, no-store");
      expect(failed.body).toEqual({ error: "We could not record this right now." });
      expect(h.failures).toEqual([{ code: "reach_store_write_failed", route: "/api/search/company-resolution" }]);
      for (const table of ["reachResolutionReceipts", "reachCompanyDays", "reachDailySearchers"] as const) expect(await h.count(table)).toBe(0);
      await pool.query("DROP TRIGGER fail_reach");
      accepted(await h.post(action, "person"));
      accepted(await h.post(action, "person"));
      expect(await h.count("reachResolutionReceipts")).toBe(1);
      expect(reachReportSchema.parse((await h.report()).body).resolvedSearches).toBe(1);
    });
  });
});
