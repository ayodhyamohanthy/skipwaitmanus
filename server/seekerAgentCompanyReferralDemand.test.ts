// AGENT-ACT-company-referral-demand (D-443 (2), D-900000000): an agent acting for a signed-in seeker saves
// the grant owner's own "Refer me here" company wish through the same idempotent store and the same
// confirmation sentence as the person's own POST /api/company-referral-demand route. Saving needs the
// existing `send` scope; one audit event records only `alreadySaved` (or "invalid input"), never the
// company name, company slug or role link.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { companyReferralDemandResponseSchema, companyReferralDemandSources } from "../shared/companyReferralDemand";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "b".repeat(64);
const ROUTE = "/api/agent/v1/company-referral-demand";
const PICK_MESSAGE = "Pick a company first.";
const UNAVAILABLE = "We could not save that right now. Please try again.";
const SCOPE_MESSAGE = "This agent cannot save referral wishes";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "hunt-bot", keyPrefix: "swa_bbbb", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type RecordedEvent = { action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null };
type Harness = {
  app: express.Express;
  events: RecordedEvent[];
  record: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  companyReferralDemandDep?: false;
  recordResult?: { alreadySaved: boolean };
  recordError?: unknown;
} = {}): Harness {
  const events: RecordedEvent[] = [];
  const record = vi.fn(async (_userId: number, _input: unknown) => {
    if (options.recordError) throw options.recordError;
    return options.recordResult ?? { alreadySaved: false };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: RecordedEvent) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: userId => userId === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.companyReferralDemandDep === false ? {} : {
      companyReferralDemand: {
        record: record as unknown as NonNullable<SeekerAgentRouteDeps["companyReferralDemand"]>["record"],
      },
    }),
  });
  return { app, events, record, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const saveRequest = (app: express.Express, body: unknown = { companySlug: "acme" }) =>
  auth(request(app).post(ROUTE)).send(body);

describe("shared company-referral-demand additions (D-443 (2), D-900000000)", () => {
  it("adds the agent source and the scope sentence", () => {
    expect(companyReferralDemandSources).toContain("agent");
    expect(AGENT_ERROR.companyReferralDemandScope).toBe(SCOPE_MESSAGE);
  });
});

describe("POST /api/agent/v1/company-referral-demand switch and auth (D-443 (2), D-900000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await saveRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.record).not.toHaveBeenCalled();
  });

  it("refuses missing, invalid, revoked, expired, paused and over-cap keys as the sibling routes do", async () => {
    const missing = makeApp({ grant: undefined });
    const none = await request(missing.app).post(ROUTE).send({ companySlug: "acme" });
    expect(none.status).toBe(401);
    expect(none.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(missing.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const invalid = makeApp({ grant: grantFor({ canSend: true }) });
    const bad = await request(invalid.app).post(ROUTE).set("Authorization", "Bearer not-a-key").send({ companySlug: "acme" });
    expect(bad.status).toBe(401);
    expect(bad.body).toEqual({ error: AGENT_ERROR.badKey, code: "bad_key"});
    expect(invalid.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(invalid.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW, canSend: true }) });
    const revokedRes = await saveRequest(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body).toEqual({ error: AGENT_ERROR.revoked, code: "revoked"});
    expect(revoked.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1), canSend: true }) });
    const expiredRes = await saveRequest(expired.app);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toEqual({ error: AGENT_ERROR.expired, code: "expired"});
    expect(expired.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true, grant: grantFor({ canSend: true }) });
    const pausedRes = await saveRequest(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body).toEqual({ error: AGENT_ERROR.paused, code: "paused"});
    expect(paused.record).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await saveRequest(capped.app)).status).toBe(200);
    }
    const over = await saveRequest(capped.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.record).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });

  it("refuses lookup-only and draft-only grants with 403 and never calls the store", async () => {
    const grants = [
      { canLookup: true, canDraft: true, canSend: false },
      { canLookup: true, canDraft: false, canSend: false },
      { canLookup: false, canDraft: false, canSend: false },
    ];
    for (const scopes of grants) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant: grantFor(scopes) });
      const res = await saveRequest(app.app);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: SCOPE_MESSAGE, code: "company_referral_demand_scope"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(app.record).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.company_referral_demand_saved", outcome: "denied",
      }));
    }
  });

  it("returns 429 with the shared rate-limit sentence when the route limiter is exhausted", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await saveRequest(app.app)).status).toBe(200);
    }
    const limited = await saveRequest(app.app);
    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(limited.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("POST /api/agent/v1/company-referral-demand save (D-443 (2), D-900000000)", () => {
  it("saves with grant.userId, the validated body and the person route's sentence", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await saveRequest(app.app, {
      companySlug: "  Acme ", companyName: "  Acme Corp  ", roleUrl: "https://jobs.example/acme/1",
    });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(companyReferralDemandResponseSchema.parse(res.body)).toEqual({
      companySlug: "acme", alreadySaved: false,
      message: "Saved. We will email you when a verified Acme Corp employee joins SkipWait.",
    });
    expect(app.record).toHaveBeenCalledWith(7, {
      companySlug: "acme", companyName: "Acme Corp", roleUrl: "https://jobs.example/acme/1",
    });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_referral_demand_saved", outcome: "success", userId: 7, grantId: 1, detail: "alreadySaved false",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme Corp|acme|jobs\.example/);
  });

  it("falls back to the title-cased slug like the person route when companyName is omitted", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const res = await saveRequest(app.app, { companySlug: "acme-corp" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      companySlug: "acme-corp", alreadySaved: false,
      message: "Saved. We will email you when a verified Acme Corp employee joins SkipWait.",
    });
    expect(app.record).toHaveBeenCalledWith(7, {
      companySlug: "acme-corp", companyName: "Acme Corp", roleUrl: undefined,
    });
  });

  it("replays a repeat as 200 alreadySaved: true and records only the flag", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }), recordResult: { alreadySaved: true } });
    const res = await saveRequest(app.app, { companySlug: "acme", companyName: "Acme Corp" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      companySlug: "acme", alreadySaved: true,
      message: "Saved. We will email you when a verified Acme Corp employee joins SkipWait.",
    });
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.company_referral_demand_saved", outcome: "success", detail: "alreadySaved true",
    }));
    expect(JSON.stringify(app.events)).not.toMatch(/Acme|acme/);
  });

  it("answers 400 with the person route's sentence for an invalid body and never calls the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: true }) });
    const cases: unknown[] = [
      {},
      { companySlug: "Not A Slug!" },
      { companySlug: "acme", source: "ask" },
      { companySlug: "acme", companyName: 12 },
      { companySlug: "acme", companyName: "" },
      { companySlug: "acme", roleUrl: "notaurl" },
      { companySlug: "acme", extra: true },
      { companySlug: "a".repeat(65) },
    ];
    for (const body of cases) {
      const res = await saveRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: PICK_MESSAGE, code: "company_required"});
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    expect(app.record).not.toHaveBeenCalled();
    expect(app.events).toHaveLength(cases.length);
    for (const event of app.events) {
      expect(event).toMatchObject({
        action: "agent.company_referral_demand_saved", outcome: "denied", detail: "invalid input", userId: 7, grantId: 1,
      });
    }
    expect(JSON.stringify(app.events)).not.toMatch(/Not A Slug|notaurl|ask/);
  });

  it("answers 503 with the fallback when the dep is missing or the store fails", async () => {
    const missing = makeApp({ grant: grantFor({ canSend: true }), companyReferralDemandDep: false });
    const missingRes = await saveRequest(missing.app);
    expect(missingRes.status).toBe(503);
    expect(missingRes.body).toEqual({ error: UNAVAILABLE, code: "company_referral_demand_unavailable"});
    expect(missingRes.headers["cache-control"]).toBe("private, no-store");
    expect(missing.events).toContainEqual(expect.objectContaining({
      action: "agent.company_referral_demand_saved", outcome: "failure",
    }));

    const failing = makeApp({ grant: grantFor({ canSend: true }), recordError: new Error("Database unavailable") });
    const failRes = await saveRequest(failing.app, {
      companySlug: "acme", companyName: "Acme Corp", roleUrl: "https://jobs.example/acme/1",
    });
    expect(failRes.status).toBe(503);
    expect(failRes.body).toEqual({ error: UNAVAILABLE, code: "company_referral_demand_unavailable" });
    expect(failing.events).toContainEqual(expect.objectContaining({
      action: "agent.company_referral_demand_saved", outcome: "failure",
    }));
    expect(JSON.stringify(failing.events)).not.toMatch(/Acme|acme|jobs\.example/);
  });
});
