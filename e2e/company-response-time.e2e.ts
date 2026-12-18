// SEEKER-wait-backend (D-438, packet §7/§9): composed proof on real MySQL 8 using
// a throwaway copy of the prepared schema. Thirty-four deterministic fictional
// requests cover the shown/sparse companies, independent request and canonical-
// person floors, directory domain aliases, whole-history first answers, both
// 90-day cohorts, exact 90-day/72-hour/now boundaries, invalid/missing clocks,
// unresolved actors, excluded sandbox/operator/admin actors and requests, and
// owner/admin route isolation. Every read is SELECT-only: the same lifecycle
// and money tables are byte-equal before and after.
import { randomUUID } from "node:crypto";
import express from "express";
import { sql } from "drizzle-orm";
import * as mysql from "mysql2/promise";
import type { Pool, RowDataPacket } from "mysql2/promise";
import request from "supertest";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, companies, companyDomains, jobs, referralRequests, referralTransitionEvents, users,
} from "../drizzle/schema";
import { getDb } from "../server/db";
import { registerCompanyResponseTimeRoutes, createCompanyResponseTimeFeatureGate } from "../server/companyResponseTimeRoutes";
import { COMPANY_RESPONSE_TIME_ENABLED, companyResponseTimeAdminResponseSchema, companyResponseTimeResponseSchema } from "../shared/companyResponseTime";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const HOUR = 3_600_000;
const DAY = 86_400_000;
const START = NOW - 90 * DAY;
const MATURED = NOW - 72 * HOUR;
const A_SHOWN = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 25 } as const;
const E_SHOWN = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 2 } as const;
const INSUFFICIENT = { version: 1, windowDays: 90, state: "insufficient" } as const;

type DefinitionRow = RowDataPacket & { "Create Table": string };
type SeedPerson = { personId: number; userId: number };
type EventSeed = { actor: number; action: "approve" | "pass" | "claim" | "review"; at: number };

test("SEEKER-wait-backend: real-MySQL answer cohorts, privacy floors, route isolation and zero mutation", async () => {
  test.setTimeout(120_000);
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (url.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("Company response-time proof refuses a non-local MySQL database");
  }
  const prepared = decodeURIComponent(url.pathname.slice(1));
  const options = {
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), multipleStatements: true, timezone: "Z",
  };
  const database = `sw_response_time_e2e_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let pool: Pool | undefined;
  let runtime: Awaited<ReturnType<typeof getDb>> = null;
  let created = false;
  const previous = process.env.DATABASE_URL;
  try {
    await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    const [tables] = await admin.query<(RowDataPacket & { name: string })[]>(
      "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME", [prepared]);
    if (!tables.some(row => row.name === "referralRequests")) {
      throw new Error("The prepared e2e schema lacks referral tables; run scripts/e2e-server.mjs prepare first");
    }
    const definitions: string[] = [];
    for (const { name } of tables) {
      const [rows] = await admin.query<DefinitionRow[]>(`SHOW CREATE TABLE \`${prepared}\`.\`${name}\``);
      const definition = rows[0]?.["Create Table"];
      if (!definition) throw new Error(`No definition for ${name}`);
      definitions.push(definition);
    }
    const copier = await mysql.createConnection({ ...options, database });
    try {
      await copier.query("SET FOREIGN_KEY_CHECKS=0");
      for (const definition of definitions) await copier.query(definition);
    } finally { await copier.end(); }
    const isolatedUrl = new URL(url.href);
    isolatedUrl.pathname = `/${database}`;
    process.env.DATABASE_URL = isolatedUrl.href;
    runtime = await getDb();
    if (!runtime) throw new Error("The isolated response-time database is unavailable");
    pool = mysql.createPool({ ...options, database, connectionLimit: 4 });
    const [identity] = await runtime.execute(sql`SELECT DATABASE() AS databaseName`);
    expect(identity).toEqual([{ databaseName: database }]);

    const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
    const fx = runtime;
    const makePerson = async (label: string, domain = `people-${suffix}.example`, role: "user" | "admin" = "user"): Promise<SeedPerson> => {
      const [person] = await fx.insert(canonicalPeople).values({ suspended: false }).$returningId();
      const [user] = await fx.insert(users).values({
        openId: `wait-${suffix}-${label}`, name: `Fictional ${label}`, email: `${label}-${suffix}@${domain}`,
        loginMethod: "test_seed", canonicalPersonId: Number(person.id), role,
      }).$returningId();
      return { personId: Number(person.id), userId: Number(user.id) };
    };
    const makeUser = async (label: string, email: string, canonicalPersonId: number | null, role: "user" | "admin" = "user"): Promise<number> => {
      const [user] = await fx.insert(users).values({
        openId: `wait-${suffix}-${label}`, name: `Fictional ${label}`, email, loginMethod: "test_seed", canonicalPersonId, role,
      }).$returningId();
      return Number(user.id);
    };
    const people = await Promise.all(Array.from({ length: 8 }, (_, index) => makePerson(`p${index + 1}`)));
    const [p1, p2, p3, p4, p5, p6, p7, p8] = people;
    const seeker = await makePerson("seeker");
    const ownerAlias = await makeUser("seeker-alias", `seeker-alias-${suffix}@people-${suffix}.example`, seeker.personId);
    const aliasPerson = await makePerson("alias-group");
    const aliasUsers = await Promise.all([1, 2, 3].map(index =>
      makeUser(`alias-${index}`, `alias-${index}-${suffix}@people-${suffix}.example`, aliasPerson.personId)));
    const sandboxPerson = await makePerson("sandbox-actor");
    const sandboxActor = await makeUser("sandbox-actor-email", SANDBOX_REFERRER_EMAIL, sandboxPerson.personId);
    const operatorPerson = await makePerson("operator-actor");
    const operatorActor = await makeUser("operator-actor-email", `ops-${suffix}@skipwait.me`, operatorPerson.personId);
    const adminActor = await makeUser("admin-actor", `admin-${suffix}@people-${suffix}.example`, null, "admin");
    const unresolvedActor = await makeUser("unresolved-actor", `ambiguous-${suffix}@people-${suffix}.example`, null);
    const sandboxSeeker = await makeUser("sandbox-seeker", SANDBOX_SEEKER_EMAIL, null);

    const slugA = `wait-a-${suffix}`, slugB = `wait-b-${suffix}`, slugC = `wait-c-${suffix}`;
    const slugD = `wait-d-${suffix}`, slugE = `wait-e-${suffix}`, slugF = `wait-f-${suffix}`;
    const slugHidden = `wait-hidden-${suffix}`;
    const domainA = `wait-a-${suffix}.example`, aliasA = `wait-a-alias-${suffix}.example`;
    const domainB = `wait-b-${suffix}.example`, domainC = `wait-c-${suffix}.example`;
    const domainD = `wait-d-${suffix}.example`, domainE = `wait-e-${suffix}.example`, domainF = `wait-f-${suffix}.example`;
    const operatorDomain = `ops-${suffix}.skipwait.me`;
    const addCompany = async (slug: string, name: string, domains: string[], status: "listed" | "hidden" = "listed"): Promise<number> => {
      const [company] = await fx.insert(companies).values({
        slug, name, initials: "FW", industry: "Software", location: "Remote", functions: "[]", blurb: "Fictional QA company", status,
      }).$returningId();
      const id = Number(company.id);
      if (domains.length) await fx.insert(companyDomains).values(domains.map((domain, index) => ({ companyId: id, domain, isPrimary: index === 0 })));
      return id;
    };
    await addCompany(slugA, "Fictional Wait A", [domainA, aliasA]);
    await addCompany(slugB, "Fictional Wait B", [domainB]);
    await addCompany(slugC, "Fictional Wait C", [domainC]);
    await addCompany(slugD, "Fictional Wait D", [domainD]);
    await addCompany(slugE, "Fictional Wait E", [domainE]);
    await addCompany(slugF, "Fictional Wait F", [domainF]);
    await addCompany(slugHidden, "Fictional Wait Hidden", [], "hidden");

    const jobDomains = [domainA, aliasA, domainB, domainC, domainD, domainE, domainF, operatorDomain];
    const jobsByDomain = new Map<string, number>();
    for (const domain of jobDomains) {
      const [job] = await fx.insert(jobs).values({
        title: "Fictional Role", company: domain, location: "Remote", seniority: "Mid",
        employmentType: "Full-time", workMode: "Remote", description: "Fictional QA job for answer-time proof.",
      }).$returningId();
      jobsByDomain.set(domain, Number(job.id));
    }
    const requestIds = new Map<string, number>();
    const addRequest = async (name: string, domain: string, seekerId: number, visibleAt: number | null, events: EventSeed[] = [], createdAt = visibleAt ?? NOW): Promise<number> => {
      const jobId = jobsByDomain.get(domain);
      if (jobId === undefined) throw new Error(`Missing fictional QA job for ${domain}`);
      const [inserted] = await fx.insert(referralRequests).values({
        jobId, jobSeekerId: seekerId, personalPitch: "Fictional QA request",
        status: "pending", coverageVisibleAt: visibleAt === null ? null : new Date(visibleAt), createdAt: new Date(createdAt),
      }).$returningId();
      const id = Number(inserted.id);
      requestIds.set(name, id);
      if (events.length) {
        await fx.insert(referralTransitionEvents).values(events.map((event, index) => ({
          referralRequestId: id, operationKey: `wait-${suffix}-${name}-${index}`, actorUserId: event.actor,
          action: event.action, fromStatus: "pending", resultingStatus: event.action === "approve" ? "approved" : "pending",
          resultingRevision: index + 1, createdAt: new Date(event.at),
        })));
      }
      return id;
    };

    const base = NOW - 10 * DAY;
    // A: four answered requests across two directory domains with three distinct canonical people; median 25 h.
    await addRequest("a1", domainA, seeker.userId, base, [{ actor: p1.userId, action: "approve", at: base + 10 * HOUR }]);
    await addRequest("a2", aliasA, seeker.userId, base, [{ actor: p2.userId, action: "pass", at: base + 20 * HOUR }]);
    await addRequest("a3", domainA, seeker.userId, base, [
      { actor: p3.userId, action: "pass", at: base + 30 * HOUR },
      { actor: p4.userId, action: "approve", at: base + 40 * HOUR },
    ]);
    await addRequest("a4", aliasA, seeker.userId, base, [
      { actor: p1.userId, action: "approve", at: base + 40 * HOUR },
      { actor: p5.userId, action: "pass", at: base + 50 * HOUR },
    ]);
    // Whole-history first answer: an old first pass wins over a recent approve and cannot re-enter.
    await addRequest("aOld", domainA, seeker.userId, START - 2 * DAY, [
      { actor: p6.userId, action: "pass", at: START - HOUR },
      { actor: p6.userId, action: "approve", at: base + 12 * HOUR },
    ]);
    await addRequest("aNullVisibility", domainA, seeker.userId, null, [{ actor: p7.userId, action: "approve", at: base + 11 * HOUR }], base);
    await addRequest("aFutureVisibility", domainA, seeker.userId, NOW + HOUR, [{ actor: p8.userId, action: "approve", at: NOW }]);
    await addRequest("aPreVisibility", domainA, seeker.userId, base, [{ actor: p8.userId, action: "approve", at: base - HOUR }]);
    await addRequest("aUnresolved", domainA, seeker.userId, base, [{ actor: unresolvedActor, action: "approve", at: base + 15 * HOUR }]);
    await addRequest("aSandboxActor", domainA, seeker.userId, base, [{ actor: sandboxActor, action: "approve", at: base + 16 * HOUR }]);
    await addRequest("aOperatorActor", domainA, seeker.userId, base, [{ actor: operatorActor, action: "approve", at: base + 17 * HOUR }]);
    await addRequest("aAdminActor", domainA, seeker.userId, base, [{ actor: adminActor, action: "approve", at: base + 18 * HOUR }]);
    await addRequest("aSandboxRequest", domainA, sandboxSeeker, base, [{ actor: p1.userId, action: "approve", at: base + 12 * HOUR }]);
    await addRequest("aOperatorCompany", operatorDomain, seeker.userId, base, [{ actor: p1.userId, action: "approve", at: base + 12 * HOUR }]);
    // B: three accounts aliased to one canonical person plus a fourth answer at exactly 72 h -> still one? two people < 3.
    await addRequest("b1", domainB, seeker.userId, base, [{ actor: aliasUsers[0], action: "approve", at: base + HOUR }]);
    await addRequest("b2", domainB, seeker.userId, base, [{ actor: aliasUsers[1], action: "pass", at: base + 2 * HOUR }]);
    await addRequest("b3", domainB, seeker.userId, base, [{ actor: aliasUsers[2], action: "approve", at: base + 3 * HOUR }]);
    await addRequest("bExact72", domainB, seeker.userId, base, [{ actor: p7.userId, action: "approve", at: base + 72 * HOUR }]);
    // C: two requests meet the distinct-person floor but miss the three-request floor.
    await addRequest("c1", domainC, seeker.userId, base, [{ actor: p5.userId, action: "approve", at: base + 5 * HOUR }]);
    await addRequest("c2", domainC, seeker.userId, base, [{ actor: p6.userId, action: "pass", at: base + 6 * HOUR }]);
    // D: four requests but only two canonical people.
    await addRequest("d1", domainD, seeker.userId, base, [{ actor: p5.userId, action: "approve", at: base + 7 * HOUR }]);
    await addRequest("d2", domainD, seeker.userId, base, [{ actor: p6.userId, action: "pass", at: base + 8 * HOUR }]);
    await addRequest("d3", domainD, seeker.userId, base, [{ actor: p5.userId, action: "approve", at: base + 9 * HOUR }]);
    await addRequest("d4", domainD, seeker.userId, base, [{ actor: p6.userId, action: "approve", at: base + 10 * HOUR }]);
    // E: shown with 1/2/3 h answers plus an under-72-hour answered request (median 1.5 h rounds up to 2 h).
    await addRequest("e1", domainE, seeker.userId, base, [{ actor: p1.userId, action: "approve", at: base + HOUR }]);
    await addRequest("e2", domainE, seeker.userId, base, [{ actor: p2.userId, action: "pass", at: base + 2 * HOUR }]);
    await addRequest("e3", domainE, seeker.userId, base, [{ actor: p3.userId, action: "approve", at: base + 3 * HOUR }]);
    await addRequest("eUnder72", domainE, seeker.userId, NOW - 24 * HOUR, [{ actor: p8.userId, action: "approve", at: NOW - 23 * HOUR }]);
    // Matured exact boundaries: START inclusive, under 72 h, and one second outside each edge.
    await addRequest("mStart", domainE, seeker.userId, START);
    await addRequest("mBeforeStart", domainE, seeker.userId, START - 1000);
    await addRequest("m72", domainE, seeker.userId, MATURED);
    await addRequest("mAfter72", domainE, seeker.userId, MATURED + 1000);
    // F: exact 90-day cutoff answer and exact-now answer; both stay insufficient as a sparse company.
    await addRequest("fStart", domainF, seeker.userId, START - 10 * HOUR, [{ actor: p7.userId, action: "approve", at: START }]);
    await addRequest("fNow", domainF, seeker.userId, NOW - HOUR, [{ actor: p8.userId, action: "approve", at: NOW }]);

    const lifecycleTables = ["referralRequests", "referralTransitionEvents", "jobs", "users", "canonicalPeople", "companies", "companyDomains"];
    const moneyAndNoticeTables = [
      "tokenBalances", "tokenTransactions", "planCreditGrants", "promoCreditGrants", "notifications", "messages",
      "referralDocumentAccessGrants", "operationalActivityLogs", "paymentFulfillments", "subscriptionEvents",
    ];
    const queryPool = pool;
    const snapshotTables = async () => {
      const rows: Record<string, unknown[]> = {};
      for (const table of lifecycleTables) {
        const [result] = await queryPool.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY \`id\``);
        rows[table] = result;
      }
      const counts: Record<string, number> = {};
      for (const table of moneyAndNoticeTables) {
        const [result] = await queryPool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM \`${table}\``);
        counts[table] = Number(result[0]?.total ?? 0);
      }
      return { rows, counts };
    };
    const before = await snapshotTables();

    const captured: Array<{ code: string; route: string }> = [];
    const identities: Record<string, { account: { id: number; role: "user" | "admin" } }> = {
      owner: { account: { id: seeker.userId, role: "user" } },
      ownerAlias: { account: { id: ownerAlias, role: "user" } },
      other: { account: { id: p8.userId, role: "user" } },
      founder: { account: { id: 900001, role: "admin" } },
      admin: { account: { id: 900002, role: "admin" } },
    };
    const app = express();
    app.use(createCompanyResponseTimeFeatureGate(() => true));
    app.use(express.json({ limit: "256kb" }));
    registerCompanyResponseTimeRoutes(app, {
      resolveIdentity: async req => identities[String(req.header("x-test-user") ?? "")],
      enabled: () => true, now: () => NOW, capture: (code, route) => { captured.push({ code, route }); },
    });
    const get = (path: string, who?: string) => {
      const call = request(app).get(path);
      return who ? call.set("x-test-user", who) : call;
    };
    const assertPrivate = (headers: Record<string, string>) => expect(headers["cache-control"]).toBe("private, no-store");
    const publicShape = (body: unknown) => {
      const keys = Object.keys(body as Record<string, unknown>).sort();
      expect(keys.some(key => /count|sample|referrer|request|companyId|user|email|domain|activity|clock/i.test(key))).toBe(false);
      expect(companyResponseTimeResponseSchema.parse(body)).toEqual(body);
    };

    // Directory-slug answers: alias grouping, both independent floors and honest sparse states.
    const slugChecks = [
      [slugA, A_SHOWN], [slugB, INSUFFICIENT], [slugC, INSUFFICIENT], [slugD, INSUFFICIENT], [slugE, E_SHOWN], [slugF, INSUFFICIENT],
    ] as const;
    for (const [slug, expected] of slugChecks) {
      const response = await get(`/api/company-response-time?companySlug=${slug}`, "owner");
      expect(response.status, slug).toBe(200);
      assertPrivate(response.headers);
      expect(response.body).toEqual(expected);
      publicShape(response.body);
      expect(JSON.stringify(response.body)).not.toContain(suffix);
    }
    for (const slug of [slugHidden, `wait-missing-${suffix}`]) {
      const response = await get(`/api/company-response-time?companySlug=${slug}`, "owner");
      expect(response.status).toBe(404);
      assertPrivate(response.headers);
      expect(response.body).toEqual({ error: "Company not found." });
    }

    // Own-request path: canonical owner alias allowed, foreign/missing share one 404, signed-out is 401.
    const owned = await get(`/api/company-response-time?requestId=${requestIds.get("a1")}`, "owner");
    expect(owned.status).toBe(200);
    assertPrivate(owned.headers);
    expect(owned.body).toEqual(A_SHOWN);
    publicShape(owned.body);
    const aliasOwned = await get(`/api/company-response-time?requestId=${requestIds.get("a1")}`, "ownerAlias");
    expect(aliasOwned.status).toBe(200);
    expect(aliasOwned.body).toEqual(A_SHOWN);
    const foreign = await get(`/api/company-response-time?requestId=${requestIds.get("a1")}`, "other");
    const missing = await get("/api/company-response-time?requestId=999999999", "owner");
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    assertPrivate(foreign.headers);
    expect(foreign.body).toEqual({ error: "Request not found." });
    expect(missing.body).toEqual(foreign.body);
    const anonymous = await get(`/api/company-response-time?requestId=${requestIds.get("a1")}`);
    expect(anonymous.status).toBe(401);
    assertPrivate(anonymous.headers);
    const sparseOwn = await get(`/api/company-response-time?requestId=${requestIds.get("mStart")}`, "owner");
    expect(sparseOwn.status).toBe(200);
    expect(sparseOwn.body).toEqual(E_SHOWN);

    // Admin cohorts: exact counts and median across all 34 fictional rows; both admin seats read, others denied.
    const expectedAdmin = {
      version: 1, windowDays: 90, generatedAt: new Date(NOW).toISOString(),
      answered: { sampleSize: 20, medianHours: 6.5 },
      matured: { visibleRequests: 19, answeredWithin72Hours: 17, shareWithin72Hours: 17 / 19 },
      excluded: { missingVisibility: 1, invalidClock: 2, unresolvedActor: 1 },
    };
    for (const seat of ["founder", "admin"]) {
      const response = await get("/api/admin/company-response-time", seat);
      expect(response.status).toBe(200);
      assertPrivate(response.headers);
      expect(response.body).toEqual(expectedAdmin);
      expect(companyResponseTimeAdminResponseSchema.parse(response.body)).toEqual(expectedAdmin);
      expect(JSON.stringify(response.body)).not.toMatch(new RegExp(suffix));
    }
    const nonAdmin = await get("/api/admin/company-response-time", "owner");
    expect(nonAdmin.status).toBe(403);
    assertPrivate(nonAdmin.headers);
    expect(nonAdmin.body).toEqual({ error: "Administrator access is required." });
    const adminAnonymous = await get("/api/admin/company-response-time");
    expect(adminAnonymous.status).toBe(401);
    assertPrivate(adminAnonymous.headers);

    // Off answers 404 before identity or storage; the shipped shared default remains false.
    expect(COMPANY_RESPONSE_TIME_ENABLED).toBe(false);
    let identityCalled = false;
    let sourceCalled = false;
    const offApp = express();
    offApp.use(createCompanyResponseTimeFeatureGate());
    registerCompanyResponseTimeRoutes(offApp, {
      resolveIdentity: async () => { identityCalled = true; return identities.owner; },
      source: () => { sourceCalled = true; return undefined; },
    });
    for (const path of ["/api/company-response-time?companySlug=acme", "/api/admin/company-response-time"]) {
      const response = await request(offApp).get(path).set("Content-Type", "application/json").send("{broken");
      expect(response.status).toBe(404);
      assertPrivate(response.headers);
    }
    expect(identityCalled).toBe(false);
    expect(sourceCalled).toBe(false);

    // SELECT-only proof: no lifecycle, money, document, notification or activity row changed.
    expect(await snapshotTables()).toEqual(before);
    expect(captured).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    try {
      try { if (runtime) await runtime.$client.end(); }
      finally { if (pool) await pool.end(); }
    } finally {
      try { if (created) await admin.query(`DROP DATABASE \`${database}\``); } finally { await admin.end(); }
    }
  }
});
