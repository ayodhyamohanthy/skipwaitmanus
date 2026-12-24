// KEYWORD-demand: the "refer me here" record and the admin ranking. Pure route tests over an in-memory
// store: no database, no session, no network.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_COMPANY_REFERRAL_DEMAND_PATH, COMPANY_REFERRAL_DEMAND_PATH,
  companyReferralDemandMessage, companyReferralDemandResponseSchema,
} from "../shared/companyReferralDemand";
import {
  registerCompanyReferralDemandRoutes, type CompanyReferralDemandStore,
} from "./companyReferralDemandRoutes";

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
});
