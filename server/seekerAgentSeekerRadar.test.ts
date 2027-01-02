// AGENT-ACT-seeker-radar (D-443 (2), D-61000): an agent acting for a seeker can read the same
// composed /radar payload the person's signed-in /radar home shows through GET /api/agent/v1/radar,
// under the grant owner's own live grant. The route calls the same loader, query schema, clamp,
// caps and coverage rules as the person's route; its audit event carries the outcome only.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { SEEKER_RADAR_DEFAULT_SINCE_DAYS, SEEKER_RADAR_MAX_SINCE_DAYS, seekerRadarSchema } from "../shared/seekerRadar";
import { buildSeekerRadar, type BuildSeekerRadarInput } from "./seekerRadarRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW_MS = Date.parse("2026-12-30T10:00:00.000Z");
const NOW = new Date(NOW_MS);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEY = "swa_" + "a".repeat(64);
const RADAR_PATH = "/api/agent/v1/radar";

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "radar-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW_MS + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const company = (id: number, slug: string) => ({ id, slug, name: slug.replace(/^\w/, c => c.toUpperCase()), status: "listed" });
const baseRadar = (overrides: Partial<BuildSeekerRadarInput> = {}) => buildSeekerRadar({
  nowMs: NOW_MS,
  since: new Date(NOW_MS - SEEKER_RADAR_DEFAULT_SINCE_DAYS * DAY).toISOString(),
  companies: [company(1, "wipro"), company(2, "stripe")],
  domains: [{ companyId: 1, domain: "wipro.com" }, { companyId: 2, domain: "stripe.com" }],
  presentCompanyIds: new Set([1]),
  alertCompanySlugs: ["wipro"],
  openCompanyIds: [2],
  requests: [],
  roles: [],
  circleCompanySlugs: null,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  load: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  radarDep?: false;
  radarError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const load = vi.fn(async (input: { userId: number; since: string; nowMs: number }) => {
    if (options.radarError) throw options.radarError;
    return baseRadar({ since: input.since, nowMs: input.nowMs });
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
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
    now: () => NOW_MS,
    ...(options.radarDep === false ? {} : {
      seekerRadar: { load: load as unknown as NonNullable<SeekerAgentRouteDeps["seekerRadar"]>["load"] },
    }),
  });
  return { app, events, load, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const getRadar = (app: express.Express, key = KEY) =>
  request(app).get(RADAR_PATH).set("Authorization", `Bearer ${key}`);

describe("agent radar route: switches and grant checks (D-443 (2), D-61000)", () => {
  it("answers 404 before identity or store work when the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    const res = await getRadar(h.app);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.load).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("keeps answering 404 under repeated reads while the agent switch is off", async () => {
    const h = makeApp({ enabled: false });
    for (let i = 0; i < 70; i += 1) expect((await getRadar(h.app)).status).toBe(404);
    expect(h.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(h.load).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });

  it("answers 401 for a missing, malformed or unknown key", async () => {
    const h = makeApp();
    const missing = await request(h.app).get(RADAR_PATH);
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe(AGENT_ERROR.badKey);
    const malformed = await request(h.app).get(RADAR_PATH).set("Authorization", "Bearer not-a-key");
    expect(malformed.status).toBe(401);
    expect(malformed.body.error).toBe(AGENT_ERROR.badKey);
    const unknown = makeApp({ grant: undefined });
    const res = await getRadar(unknown.app);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe(AGENT_ERROR.badKey);
    expect(h.load).not.toHaveBeenCalled();
    expect(unknown.load).not.toHaveBeenCalled();
  });

  it("refuses revoked, expired and paused grants and calls over the per-grant cap", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    const revokedRes = await getRadar(revoked.app);
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.body.error).toBe(AGENT_ERROR.revoked);
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW_MS - 1) }) });
    expect((await getRadar(expired.app)).body.error).toBe(AGENT_ERROR.expired);
    const paused = makeApp({ paused: true });
    const pausedRes = await getRadar(paused.app);
    expect(pausedRes.status).toBe(403);
    expect(pausedRes.body.error).toBe(AGENT_ERROR.paused);
    expect(paused.load).not.toHaveBeenCalled();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await getRadar(capped.app)).status).toBe(200);
    const over = await getRadar(capped.app);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe(AGENT_ERROR.rateLimited);
  });

  it("lets any live grant read the grant owner's own radar regardless of lookup, draft or send scope", async () => {
    for (const grant of [
      grantFor({ id: 11, canLookup: true, canDraft: false, canSend: false }),
      grantFor({ id: 12, canLookup: false, canDraft: true, canSend: false }),
      grantFor({ id: 13, canLookup: false, canDraft: false, canSend: true }),
    ]) {
      const h = makeApp({ grant });
      const res = await getRadar(h.app);
      expect(res.status).toBe(200);
      expect(h.load).toHaveBeenCalledTimes(1);
      expect(h.load.mock.calls[0][0].userId).toBe(grant.userId);
      expect(h.load.mock.calls.every(([input]) => input.userId === grant.userId)).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain("userId");
    }
  });
});

describe("GET /api/agent/v1/radar (D-443 (2), D-61000)", () => {
  it("answers the strict radar payload with the default window and private, no-store", async () => {
    const h = makeApp();
    const res = await getRadar(h.app);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(seekerRadarSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual(baseRadar({ since: res.body.since }));
    expect(res.body.targets.map((target: { slug: string }) => target.slug)).toEqual(["stripe", "wipro"]);
    expect(h.load).toHaveBeenCalledWith({
      userId: 7,
      since: new Date(NOW_MS - SEEKER_RADAR_DEFAULT_SINCE_DAYS * DAY).toISOString(),
      nowMs: NOW_MS,
    });
  });

  it("keeps a recent since, clamps an older one to 30 days, and passes it to the same loader", async () => {
    const h = makeApp();
    const recent = "2026-12-28T00:00:00.000Z";
    const kept = await request(h.app).get(`${RADAR_PATH}?since=${encodeURIComponent(recent)}`).set("Authorization", `Bearer ${KEY}`);
    expect(kept.status).toBe(200);
    expect(h.load).toHaveBeenLastCalledWith({ userId: 7, since: recent, nowMs: NOW_MS });
    const old = await request(h.app).get(`${RADAR_PATH}?since=2020-01-01T00:00:00.000Z`).set("Authorization", `Bearer ${KEY}`);
    expect(old.status).toBe(200);
    expect(h.load).toHaveBeenLastCalledWith({
      userId: 7,
      since: new Date(NOW_MS - SEEKER_RADAR_MAX_SINCE_DAYS * DAY).toISOString(),
      nowMs: NOW_MS,
    });
  });

  it("answers 400 with the typed query sentence for malformed or unknown query keys, before loading", async () => {
    const h = makeApp();
    for (const query of ["?since=last-week", "?limit=5", "?since=2026-12-28T00:00:00.000Z&extra=1"]) {
      const res = await request(h.app).get(`${RADAR_PATH}${query}`).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: AGENT_ERROR.seekerRadarQuery, code: "seeker_radar_query"});
    }
    expect(h.load).not.toHaveBeenCalled();
  });

  it("keeps circleCoverage null when circles are off (loader rule unchanged)", async () => {
    const h = makeApp();
    const res = await getRadar(h.app);
    expect(res.status).toBe(200);
    const wipro = res.body.targets.find((target: { slug: string }) => target.slug === "wipro");
    expect(wipro.circleCoverage).toBeNull();
  });

  it("answers 503 with the typed unavailable sentence when the loader fails or is missing and never leaks driver text", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = makeApp({ radarError: new Error("database down at private-host") });
    const res = await getRadar(h.app);
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: AGENT_ERROR.seekerRadarUnavailable, code: "seeker_radar_unavailable"});
    expect(JSON.stringify(res.body)).not.toContain("database");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("database");
    expect(h.events).toContainEqual(expect.objectContaining({ action: "agent.seeker_radar_read", outcome: "failure" }));
    const noDep = makeApp({ radarDep: false });
    const missing = await getRadar(noDep.app);
    expect(missing.status).toBe(503);
    expect(missing.body).toEqual({ error: AGENT_ERROR.seekerRadarUnavailable, code: "seeker_radar_unavailable"});
  });

  it("records one outcome-only audit event and never company, role, source, coverage or request data", async () => {
    const h = makeApp();
    const res = await getRadar(h.app);
    expect(res.status).toBe(200);
    expect(h.events).toContainEqual(expect.objectContaining({
      userId: 7, grantId: 1, agentName: "radar-bot", action: "agent.seeker_radar_read", outcome: "success",
    }));
    expect(h.events).toHaveLength(1);
    const eventJson = JSON.stringify(h.events);
    for (const privateValue of ["wipro", "Wipro", "stripe", "Stripe", "saved_alert", "open_to_referrals", "present", "circleCoverage", "newRoles", "requestState"]) {
      expect(eventJson).not.toContain(privateValue);
    }
  });

  it("exposes no POST, PUT, PATCH or DELETE radar route", async () => {
    const h = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await request(h.app)[method](RADAR_PATH).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
    expect(h.load).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });
});
