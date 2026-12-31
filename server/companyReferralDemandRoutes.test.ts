// KEYWORD-demand: the "refer me here" record and the admin ranking. Pure route tests over an in-memory
// store: no database, no session, no network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { canonicalPeople, operationalActivityLogs, users } from "../drizzle/schema";
import {
  ADMIN_COMPANY_REFERRAL_DEMAND_PATH, COMPANY_REFERRAL_DEMAND_PATH,
  companyReferralDemandMessage, companyReferralDemandResponseSchema,
} from "../shared/companyReferralDemand";
import {
  createDrizzleCompanyReferralDemandStore, demandActorPersonKey, isRealDemandActor, rankRealDemandRows,
  registerCompanyReferralDemandRoutes,
  type CompanyReferralDemandActor, type CompanyReferralDemandStore, type CompanyReferralDemandWishRow,
} from "./companyReferralDemandRoutes";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getDb: database.getDb,
}));

type Recorded = { userId: number; companySlug: string; companyName: string; source: string; roleUrl?: string };

function memoryStore(): CompanyReferralDemandStore & { rows: Recorded[] } {
  const rows: Recorded[] = [];
  return {
    rows,
    async record(input) {
      const exists = rows.some(row => row.userId === input.userId && row.companySlug === input.companySlug);
      if (exists) return { alreadySaved: true };
      rows.push(input);
      return { alreadySaved: false };
    },
    async ranked(limit) {
      const byCompany = new Map<string, number>();
      rows.forEach(row => byCompany.set(row.companySlug, (byCompany.get(row.companySlug) ?? 0) + 1));
      return [...byCompany.entries()]
        .map(([companySlug, seekers]) => ({ companySlug, seekers, firstAskedAt: "2026-12-23T00:00:00.000Z", lastAskedAt: "2026-12-23T00:00:00.000Z" }))
        .sort((a, b) => b.seekers - a.seekers)
        .slice(0, limit);
    },
  };
}

function appWith(options: { identity?: { account: { id: number; role?: string } } | null; store?: CompanyReferralDemandStore & { rows: Recorded[] }; enabled?: boolean } = {}) {
  const store = options.store ?? memoryStore();
  const app = express();
  app.use(express.json());
  registerCompanyReferralDemandRoutes(app, {
    resolveIdentity: async () => (options.identity === undefined ? { account: { id: 7, role: "user" } } : options.identity),
    store,
    enabled: () => options.enabled ?? true,
    reportError: vi.fn(),
  });
  return { app, store };
}

describe("POST /api/company-referral-demand", () => {
  it("saves the intent once and answers with the promise the product keeps", async () => {
    const { app, store } = appWith();
    const first = await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row", companyName: "Act", roleUrl: "https://jobs.ashbyhq.com/actcareers/f30d94ed" });
    expect(first.status).toBe(200);
    const parsed = companyReferralDemandResponseSchema.parse(first.body);
    expect(parsed.alreadySaved).toBe(false);
    expect(parsed.message).toBe(companyReferralDemandMessage("Act"));
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ userId: 7, companySlug: "act", source: "jobs_row" });
  });

  it("is idempotent per person and company: saying it twice counts once and says so", async () => {
    const { app, store } = appWith();
    await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row" });
    const second = await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "company_page" });
    expect(second.status).toBe(200);
    expect(second.body.alreadySaved).toBe(true);
    expect(store.rows).toHaveLength(1);
  });

  it("counts a different person at the same company as a second seeker", async () => {
    const store = memoryStore();
    const one = appWith({ store, identity: { account: { id: 7 } } });
    const two = appWith({ store, identity: { account: { id: 8 } } });
    await request(one.app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row" });
    await request(two.app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "ask" });
    expect(store.rows).toHaveLength(2);
    expect((await store.ranked(10))[0]).toMatchObject({ companySlug: "act", seekers: 2 });
  });

  it("refuses a signed-out visitor and writes nothing", async () => {
    const { app, store } = appWith({ identity: null });
    const response = await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row" });
    expect(response.status).toBe(401);
    expect(store.rows).toHaveLength(0);
  });

  it("refuses an unknown source and a malformed company", async () => {
    const { app, store } = appWith();
    expect((await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "email" })).status).toBe(400);
    expect((await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "Not A Slug!", source: "jobs_row" })).status).toBe(400);
    expect(store.rows).toHaveLength(0);
  });

  it("answers 404 before identity or storage work while the switch is off", async () => {
    const { app, store } = appWith({ enabled: false });
    expect((await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row" })).status).toBe(404);
    expect(store.rows).toHaveLength(0);
  });

  it("answers 503 and reports when the store fails", async () => {
    const store: CompanyReferralDemandStore = { record: async () => { throw new Error("down"); }, ranked: async () => [] };
    const { app } = appWith({ store: store as CompanyReferralDemandStore & { rows: Recorded[] } });
    const response = await request(app).post(COMPANY_REFERRAL_DEMAND_PATH).send({ companySlug: "act", source: "jobs_row" });
    expect(response.status).toBe(503);
  });
});

describe("GET /api/admin/company-referral-demand", () => {
  it("is admin only: a member is refused, a signed-out visitor is refused", async () => {
    const member = appWith({ identity: { account: { id: 7, role: "user" } } });
    expect((await request(member.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(403);
    const anonymous = appWith({ identity: null });
    expect((await request(anonymous.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(401);
  });

  it("ranks companies by how many people asked to be referred there", async () => {
    const store = memoryStore();
    await store.record({ userId: 1, companySlug: "act", companyName: "Act", source: "jobs_row" });
    await store.record({ userId: 2, companySlug: "act", companyName: "Act", source: "jobs_row" });
    await store.record({ userId: 3, companySlug: "serviceTitan".toLowerCase(), companyName: "ServiceTitan", source: "company_page" });
    const { app } = appWith({ store, identity: { account: { id: 1, role: "admin" } } });
    const response = await request(app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH);
    expect(response.status).toBe(200);
    expect(response.body.companies).toEqual([
      { companySlug: "act", seekers: 2, firstAskedAt: expect.any(String), lastAskedAt: expect.any(String) },
      { companySlug: "servicetitan", seekers: 1, firstAskedAt: expect.any(String), lastAskedAt: expect.any(String) },
    ]);
  });

  it("never exposes the list to a signed-out caller even when the switch is on", async () => {
    const { app } = appWith({ identity: null, enabled: true });
    expect((await request(app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(401);
  });

  it("keeps the switch 404, store 503, limit clamp, private no-store and strict schema unchanged (D-300000000)", async () => {
    const limits: number[] = [];
    const store: CompanyReferralDemandStore = {
      record: async () => ({ alreadySaved: true }),
      ranked: async limit => {
        limits.push(limit);
        return [{ companySlug: "act", seekers: 1, firstAskedAt: "2026-12-23T00:00:00.000Z", lastAskedAt: "2026-12-23T00:00:00.000Z" }];
      },
    };
    const admin = appWith({ store: store as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } } });
    expect((await request(admin.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(200);
    expect((await request(admin.app).get(`${ADMIN_COMPANY_REFERRAL_DEMAND_PATH}?limit=999`)).status).toBe(200);
    expect((await request(admin.app).get(`${ADMIN_COMPANY_REFERRAL_DEMAND_PATH}?limit=0`)).status).toBe(200);
    expect(limits).toEqual([50, 200, 1]);
    expect((await request(admin.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).headers["cache-control"]).toBe("private, no-store");
    const off = appWith({ store: store as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } }, enabled: false });
    expect((await request(off.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(404);
    const broken: CompanyReferralDemandStore = { record: async () => ({ alreadySaved: true }), ranked: async () => { throw new Error("down"); } };
    const down = appWith({ store: broken as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } } });
    expect((await request(down.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(503);
    const bad: CompanyReferralDemandStore = {
      record: async () => ({ alreadySaved: true }),
      ranked: async () => [{ companySlug: "act", seekers: 1, firstAskedAt: "x", lastAskedAt: "y", email: "person@example.com" } as never],
    };
    const badApp = appWith({ store: bad as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } } });
    const response = await request(badApp.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH);
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain("person@example.com");
  });
});

describe("the wish-demand ranking counts real people only (D-300000000)", () => {
  const OPERATOR = ["skipwait.me", "reviewer.skipwait.me", "admin.example"] as const;
  const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`);
  const seeker = (over: Partial<CompanyReferralDemandActor> = {}): CompanyReferralDemandActor => ({
    userId: 11, email: "person@acme.com", role: "user", suspended: false, canonicalPersonId: null, personSuspended: false, ...over,
  });
  const wish = (companySlug: string, actor: CompanyReferralDemandActor | null | undefined, createdAt = at(23)): CompanyReferralDemandWishRow => ({
    companySlug, actor, createdAt,
  });

  it("rejects a missing account, an admin, a suspended account or person, an unusable email, the sandbox and operator domains", () => {
    expect(isRealDemandActor(undefined, OPERATOR)).toBe(false);
    expect(isRealDemandActor(null, OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker(), OPERATOR)).toBe(true);
    expect(isRealDemandActor(seeker({ email: "" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "not-an-email" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "seeker@reviewer.skipwait.me" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "referrer@reviewer.skipwait.me" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ role: "admin" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ suspended: true }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ personSuspended: true, canonicalPersonId: 5 }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "founder@skipwait.me" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "qa@corp.skipwait.me" }), OPERATOR)).toBe(false);
    expect(isRealDemandActor(seeker({ email: "person@admin.example" }), OPERATOR)).toBe(false);
  });

  it("keys a person by the canonical person when known and by the login account otherwise", () => {
    expect(demandActorPersonKey(seeker({ userId: 7, canonicalPersonId: 3 }))).toBe(3);
    expect(demandActorPersonKey(seeker({ userId: 7, canonicalPersonId: null }))).toBe(7);
  });

  it("drops the sandbox seeker, admin, suspended and operator-domain actors from the count and the order", () => {
    const rows = [
      wish("act", seeker({ userId: 1, email: "real@acme.com" }), at(20)),
      wish("act", seeker({ userId: 2, email: "seeker@reviewer.skipwait.me" }), at(21)),
      wish("act", seeker({ userId: 3, role: "admin", email: "admin@acme.com" }), at(22)),
      wish("gestalt", seeker({ userId: 4, email: "a@gestalt.com" }), at(23)),
      wish("gestalt", seeker({ userId: 5, email: "b@gestalt.com" }), at(24)),
    ];
    expect(rankRealDemandRows(rows, 10, OPERATOR)).toEqual([
      { companySlug: "gestalt", seekers: 2, firstAskedAt: at(23).toISOString(), lastAskedAt: at(24).toISOString() },
      { companySlug: "act", seekers: 1, firstAskedAt: at(20).toISOString(), lastAskedAt: at(20).toISOString() },
    ]);
  });

  it("drops a company whose every wish is from excluded actors and keeps dates over eligible rows only", () => {
    const rows = [
      wish("testonly", seeker({ userId: 20, email: "seeker@reviewer.skipwait.me" }), at(1)),
      wish("testonly", seeker({ userId: 21, suspended: true }), at(2)),
      wish("testonly", seeker({ userId: 22, personSuspended: true, canonicalPersonId: 9 }), at(3)),
      wish("testonly", null, at(4)),
      wish("real", seeker({ userId: 30, email: "real@real.com" }), at(10)),
      wish("real", seeker({ userId: 31, email: "x@skipwait.me" }), at(25)),
    ];
    expect(rankRealDemandRows(rows, 10, OPERATOR)).toEqual([
      { companySlug: "real", seekers: 1, firstAskedAt: at(10).toISOString(), lastAskedAt: at(10).toISOString() },
    ]);
  });

  it("counts two login accounts of one canonical person once and two people without a canonical link separately", () => {
    const rows = [
      wish("act", seeker({ userId: 40, canonicalPersonId: 8, email: "a@acme.com" }), at(10)),
      wish("act", seeker({ userId: 41, canonicalPersonId: 8, email: "b@acme.com" }), at(11)),
      wish("act", seeker({ userId: 42, canonicalPersonId: null, email: "c@acme.com" }), at(12)),
    ];
    expect(rankRealDemandRows(rows, 10, OPERATOR)).toEqual([
      { companySlug: "act", seekers: 2, firstAskedAt: at(10).toISOString(), lastAskedAt: at(12).toISOString() },
    ]);
  });

  it("takes the ranking order and the limit over eligible rows only", () => {
    const rows = [
      wish("act", seeker({ userId: 1, email: "a@acme.com" }), at(10)),
      wish("act", seeker({ userId: 2, email: "seeker@reviewer.skipwait.me" }), at(11)),
      wish("globex", seeker({ userId: 3, email: "a@globex.com" }), at(12)),
      wish("globex", seeker({ userId: 4, email: "b@globex.com" }), at(13)),
      wish("initech", seeker({ userId: 5, email: "a@initech.com" }), at(14)),
      wish("initech", seeker({ userId: 6, email: "b@initech.com" }), at(15)),
      wish("initech", seeker({ userId: 7, email: "c@initech.com" }), at(16)),
    ];
    expect(rankRealDemandRows(rows, 10, OPERATOR).map(row => [row.companySlug, row.seekers])).toEqual([
      ["initech", 3], ["globex", 2], ["act", 1],
    ]);
    expect(rankRealDemandRows(rows, 2, OPERATOR).map(row => [row.companySlug, row.seekers])).toEqual([
      ["initech", 3], ["globex", 2],
    ]);
  });

  it("executes the joined wish query: real accounts counted, one canonical person once, excluded and missing users dropped", async () => {
    const dbStore = createInMemoryDrizzle();
    dbStore.reset([
      [canonicalPeople, [
        { id: 1, suspended: false },
        { id: 2, suspended: true },
      ]],
      [users, [
        { id: 10, email: "real@acme.com", role: "user", suspended: false, canonicalPersonId: 1 },
        { id: 11, email: "second@acme.com", role: "user", suspended: false, canonicalPersonId: 1 },
        { id: 12, email: "seeker@reviewer.skipwait.me", role: "user", suspended: false, canonicalPersonId: null },
        { id: 13, email: "admin@acme.com", role: "admin", suspended: false, canonicalPersonId: null },
        { id: 14, email: "gone@acme.com", role: "user", suspended: true, canonicalPersonId: null },
        { id: 15, email: "person-suspended@acme.com", role: "user", suspended: false, canonicalPersonId: 2 },
        { id: 16, email: "ops@skipwait.me", role: "user", suspended: false, canonicalPersonId: null },
        { id: 17, email: "real@globex.com", role: "user", suspended: false, canonicalPersonId: null },
      ]],
      [operationalActivityLogs, [
        { id: 1, actorUserId: 10, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(10) },
        { id: 2, actorUserId: 11, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(11) },
        { id: 3, actorUserId: 12, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(1) },
        { id: 4, actorUserId: 13, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(2) },
        { id: 5, actorUserId: 14, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(3) },
        { id: 6, actorUserId: 15, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(4) },
        { id: 7, actorUserId: 16, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(5) },
        { id: 8, actorUserId: 99, action: "company_referral_demand.request", outcome: "success", resourceId: "act", createdAt: at(6) },
        { id: 9, actorUserId: 17, action: "company_referral_demand.request", outcome: "success", resourceId: "globex", createdAt: at(20) },
        { id: 10, actorUserId: 10, action: "company_referral_demand.request", outcome: "success", resourceId: "globex", createdAt: at(21) },
        { id: 11, actorUserId: 99, action: "company_referral_demand.request", outcome: "success", resourceId: "ghost", createdAt: at(22) },
        { id: 12, actorUserId: 10, action: "other.action", outcome: "success", resourceId: "act", createdAt: at(9) },
      ]],
    ]);
    database.getDb.mockResolvedValue(dbStore.db as never);
    const store = await createDrizzleCompanyReferralDemandStore();
    expect(await store.ranked(10)).toEqual([
      { companySlug: "globex", seekers: 2, firstAskedAt: at(20).toISOString(), lastAskedAt: at(21).toISOString() },
      { companySlug: "act", seekers: 1, firstAskedAt: at(10).toISOString(), lastAskedAt: at(11).toISOString() },
    ]);
    expect(await store.ranked(1)).toEqual([
      { companySlug: "globex", seekers: 2, firstAskedAt: at(20).toISOString(), lastAskedAt: at(21).toISOString() },
    ]);
  });
});
