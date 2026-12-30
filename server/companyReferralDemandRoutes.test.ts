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
  excludeJoinedDemandRows, joinedDemandCompanySlugs, registerCompanyReferralDemandRoutes, type CompanyReferralDemandStore,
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

describe("the wish-demand ranking leaves companies whose verified employee has joined (D-36000000)", () => {
  const NOW = Date.parse("2026-12-31T00:00:00Z");
  const FRESH = new Date("2026-12-20T00:00:00Z");
  const STALE = new Date("2026-10-01T00:00:00Z");
  const OPERATOR = ["skipwait.me", "reviewer.skipwait.me"] as const;

  const joinedFor = (
    companies: Array<{ slug: string; domains: string[] }>,
    employees: Array<{
      accountType?: string | null; workEmailDomain?: string | null; workEmailVerifiedAt?: Date | null;
      workEmailBouncedAt?: Date | null; paused?: boolean | null; referralCapacity?: number | null;
      userSuspended?: boolean | null; personSuspended?: boolean | null; accountEmail?: string | null;
    }>,
  ) => joinedDemandCompanySlugs({ companies, employees, nowMs: NOW, operatorDomains: OPERATOR });

  it("drops a company with a verified, unsuspended, reverify-current referrer on one of its exact registered domains", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      const joined = joinedFor(
        [{ slug: "acme", domains: ["acme.com", "acme.io"] }, { slug: "globex", domains: ["globex.com"] }],
        [{ accountType: "referrer", workEmailDomain: "acme.io", workEmailVerifiedAt: FRESH, workEmailBouncedAt: null, userSuspended: false, personSuspended: false, accountEmail: "person@acme.io" }],
      );
      expect([...joined]).toEqual(["acme"]);
      const rows = [
        { companySlug: "acme", seekers: 9, firstAskedAt: "2026-12-23T00:00:00.000Z", lastAskedAt: "2026-12-23T00:00:00.000Z" },
        { companySlug: "globex", seekers: 3, firstAskedAt: "2026-12-23T00:00:00.000Z", lastAskedAt: "2026-12-23T00:00:00.000Z" },
      ];
      expect(excludeJoinedDemandRows(rows, joined).map(row => row.companySlug)).toEqual(["globex"]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps a company whose only referrer is suspended, stale, bounced, unregistered, on an operator or sandbox domain, or a sandbox account", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      const joined = joinedFor(
        [
          { slug: "suspended", domains: ["suspended.com"] },
          { slug: "person-suspended", domains: ["person-suspended.com"] },
          { slug: "stale", domains: ["stale.com"] },
          { slug: "bounced", domains: ["bounced.com"] },
          { slug: "operator", domains: ["skipwait.me"] },
          { slug: "operator-sub", domains: ["corp.skipwait.me"] },
          { slug: "sandbox-domain", domains: ["reviewer.skipwait.me"] },
          { slug: "sandbox-account", domains: ["sandbox-account.com"] },
          { slug: "alias-only", domains: ["alias.io"] },
          { slug: "non-referrer", domains: ["non-referrer.com"] },
        ],
        [
          { accountType: "referrer", workEmailDomain: "suspended.com", workEmailVerifiedAt: FRESH, userSuspended: true, accountEmail: "a@suspended.com" },
          { accountType: "referrer", workEmailDomain: "person-suspended.com", workEmailVerifiedAt: FRESH, userSuspended: false, personSuspended: true, accountEmail: "a@person-suspended.com" },
          { accountType: "referrer", workEmailDomain: "stale.com", workEmailVerifiedAt: STALE, userSuspended: false, accountEmail: "a@stale.com" },
          { accountType: "referrer", workEmailDomain: "bounced.com", workEmailVerifiedAt: FRESH, workEmailBouncedAt: new Date("2026-12-01T00:00:00Z"), userSuspended: false, accountEmail: "a@bounced.com" },
          { accountType: "referrer", workEmailDomain: "skipwait.me", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "a@skipwait.me" },
          { accountType: "referrer", workEmailDomain: "corp.skipwait.me", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "a@corp.skipwait.me" },
          { accountType: "referrer", workEmailDomain: "reviewer.skipwait.me", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "referrer@reviewer.skipwait.me" },
          { accountType: "referrer", workEmailDomain: "sandbox-account.com", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "referrer@reviewer.skipwait.me" },
          { accountType: "referrer", workEmailDomain: "alias.com", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "a@alias.com" },
          { accountType: "job_seeker", workEmailDomain: "non-referrer.com", workEmailVerifiedAt: FRESH, userSuspended: false, accountEmail: "a@non-referrer.com" },
        ],
      );
      expect([...joined]).toEqual([]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("counts a paused or full referrer as joined, as the directory presence rule does (pause and capacity do not matter)", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      const joined = joinedFor(
        [{ slug: "paused", domains: ["paused.com"] }, { slug: "full", domains: ["full.com"] }],
        [
          { accountType: "referrer", workEmailDomain: "paused.com", workEmailVerifiedAt: FRESH, paused: true, referralCapacity: 3, userSuspended: false, accountEmail: "a@paused.com" },
          { accountType: "referrer", workEmailDomain: "full.com", workEmailVerifiedAt: FRESH, paused: false, referralCapacity: 0, userSuspended: false, accountEmail: "a@full.com" },
        ],
      );
      expect([...joined].sort()).toEqual(["full", "paused"]);
    } finally { vi.unstubAllEnvs(); }
  });

  it("keeps the ranking order and applies the limit to the uncovered rows only", () => {
    const rows = [
      { companySlug: "acme", seekers: 9 },
      { companySlug: "globex", seekers: 5 },
      { companySlug: "initech", seekers: 3 },
      { companySlug: "umbrella", seekers: 1 },
    ];
    const uncovered = excludeJoinedDemandRows(rows, new Set(["acme", "initech"]));
    expect(uncovered.map(row => row.companySlug)).toEqual(["globex", "umbrella"]);
    expect(uncovered.slice(0, 1).map(row => row.companySlug)).toEqual(["globex"]);
    expect(excludeJoinedDemandRows([{ companySlug: "Acme" }], new Set(["acme"]))).toEqual([]);
  });

  it("leaves the admin route's 401, 403, limit clamp and strict schema unchanged", async () => {
    const limits: number[] = [];
    const store: CompanyReferralDemandStore = {
      record: async () => ({ alreadySaved: true }),
      ranked: async limit => {
        limits.push(limit);
        return [{ companySlug: "acme", seekers: 1, firstAskedAt: "2026-12-23T00:00:00.000Z", lastAskedAt: "2026-12-23T00:00:00.000Z" }];
      },
    };
    const admin = appWith({ store: store as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } } });
    expect((await request(admin.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).status).toBe(200);
    expect((await request(admin.app).get(`${ADMIN_COMPANY_REFERRAL_DEMAND_PATH}?limit=999`)).status).toBe(200);
    expect((await request(admin.app).get(`${ADMIN_COMPANY_REFERRAL_DEMAND_PATH}?limit=0`)).status).toBe(200);
    expect(limits).toEqual([50, 200, 1]);
    expect((await request(admin.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH)).headers["cache-control"]).toBe("private, no-store");
    const bad: CompanyReferralDemandStore = {
      record: async () => ({ alreadySaved: true }),
      ranked: async () => [{ companySlug: "acme", seekers: 1, firstAskedAt: "x", lastAskedAt: "y", email: "person@example.com" } as never],
    };
    const badApp = appWith({ store: bad as CompanyReferralDemandStore & { rows: Recorded[] }, identity: { account: { id: 1, role: "admin" } } });
    const response = await request(badApp.app).get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH);
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain("person@example.com");
  });
});
